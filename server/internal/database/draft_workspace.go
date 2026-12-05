package database

import (
	"fmt"
	"time"

	"kkomi-timetable/pkg/protocol"
)

const draftMetaRecordID = "draft_workspace_meta"

// DraftWorkspaceMeta는 다음 학년도 준비실(병행 작업 공간)의 활성화 상태와 메타 정보를 보관합니다.
type DraftWorkspaceMeta struct {
	Active       bool   `json:"active"`
	AcademicYear int    `json:"academicYear"`
	Semester     int    `json:"semester"`
	CreatedAt    string `json:"createdAt"`
	CreatedBy    string `json:"createdBy"`
}

// DraftView는 운영 DB와 동일 연결을 쓰되 kv_records_draft 테이블만 읽고 쓰는 격리 뷰를 반환합니다.
func (s *Store) DraftView() *Store {
	return &Store{
		db:        s.db,
		dbName:    s.dbName,
		modeLabel: s.modeLabel + " [준비실]",
		masterKey: s.masterKey,
		tableName: "kv_records_draft",
	}
}

// GetDraftMeta는 현재 다음 학년도 준비실의 활성화 여부를 운영 테이블에서 조회합니다.
func (s *Store) GetDraftMeta() DraftWorkspaceMeta {
	meta, err := LoadRecord[DraftWorkspaceMeta](s, "system_settings", draftMetaRecordID)
	if err != nil || meta == nil {
		return DraftWorkspaceMeta{}
	}
	return *meta
}

// CreateDraftWorkspace는 운영 데이터를 전혀 건드리지 않고 교사·기본설정·일과·교외감독 이력만 복사해
// 다음 학년도 1학기 준비실(kv_records_draft)을 생성합니다.
func (s *Store) CreateDraftWorkspace(targetYear int, actorName string) (DraftWorkspaceMeta, error) {
	if targetYear < 2020 || targetYear > 2040 {
		return DraftWorkspaceMeta{}, fmt.Errorf("학년도(%d)가 올바르지 않습니다", targetYear)
	}

	copyCols := []string{
		"teachers",
		"school_configs",
		"bell_schedule",
		"external_exam_notices",
		"external_exam_rules",
		"external_exam_assignments",
	}

	if err := s.WithTx(func(tx *TxStore) error {
		if _, err := tx.Exec(`DELETE FROM kv_records_draft`); err != nil {
			return fmt.Errorf("준비실 초기화 실패: %w", err)
		}
		for _, col := range copyCols {
			if _, err := tx.Exec(
				`INSERT INTO kv_records_draft (collection, id, payload, updated_at)
				 SELECT collection, id, payload, updated_at FROM kv_records WHERE collection = ?`,
				col,
			); err != nil {
				return fmt.Errorf("준비실 데이터 복사(%s) 실패: %w", col, err)
			}
		}
		return nil
	}); err != nil {
		return DraftWorkspaceMeta{}, err
	}

	// 준비실의 학교 설정을 목표 학년도 1학기 + 표준 학사 기간으로 갱신
	draft := s.DraftView()
	cfg, err := LoadRecord[protocol.SchoolConfig](draft, "school_configs", "default")
	if err != nil || cfg == nil {
		cfg = &protocol.SchoolConfig{ID: "default"}
	}
	cfg.AcademicYear = targetYear
	cfg.Semester = 1
	cfg.Semester1Start = fmt.Sprintf("%d-03-02", targetYear)
	cfg.Semester1End = fmt.Sprintf("%d-07-17", targetYear)
	cfg.Semester2Start = fmt.Sprintf("%d-08-24", targetYear)
	cfg.Semester2End = fmt.Sprintf("%d-02-05", targetYear+1)
	cfg.WinterBreakStart = fmt.Sprintf("%d-01-01", targetYear+1)
	cfg.WinterBreakEnd = fmt.Sprintf("%d-01-31", targetYear+1)
	if err := draft.SaveRecord("school_configs", "default", cfg); err != nil {
		return DraftWorkspaceMeta{}, fmt.Errorf("준비실 학교 설정 저장 실패: %w", err)
	}

	meta := DraftWorkspaceMeta{
		Active:       true,
		AcademicYear: targetYear,
		Semester:     1,
		CreatedAt:    time.Now().Format("2006-01-02 15:04"),
		CreatedBy:    actorName,
	}
	if err := s.SaveRecord("system_settings", draftMetaRecordID, meta); err != nil {
		return DraftWorkspaceMeta{}, err
	}
	return meta, nil
}

// DiscardDraftWorkspace는 준비실(kv_records_draft)만 안전하게 비웁니다 (운영 데이터 0% 영향).
func (s *Store) DiscardDraftWorkspace() error {
	if err := s.WithTx(func(tx *TxStore) error {
		_, err := tx.Exec(`DELETE FROM kv_records_draft`)
		return err
	}); err != nil {
		return err
	}
	return s.SaveRecord("system_settings", draftMetaRecordID, DraftWorkspaceMeta{Active: false})
}

// PromoteDraftWorkspace는 운영 데이터를 먼저 AES-256 암호화 백업한 뒤 준비실 데이터를 공식 운영(kv_records)으로 원자적 승격합니다.
func (s *Store) PromoteDraftWorkspace() (preBackupFile string, promotedCount int, err error) {
	meta := s.GetDraftMeta()
	if !meta.Active {
		return "", 0, fmt.Errorf("활성화된 다음 학년도 준비실이 없습니다")
	}

	preBackupFile, err = s.ExportEncryptedBackup(fmt.Sprintf("pre_promote_%d", meta.AcademicYear))
	if err != nil {
		return "", 0, fmt.Errorf("승격 직전 자동 암호화 백업 실패로 승격을 중단합니다: %w", err)
	}

	if err := s.WithTx(func(tx *TxStore) error {
		// 시스템 설정·자동 백업·세션·피드백은 보존하고 학사·시간표·교사·행사·시험 데이터를 준비실 내용으로 원자적 교체
		if _, err := tx.Exec(`DELETE FROM kv_records WHERE collection NOT IN ('demo_feedbacks', 'demo_feedback_config', 'system_config', 'system_settings', 'auth_sessions')`); err != nil {
			return fmt.Errorf("기존 운영 데이터 정리 실패: %w", err)
		}
		res, err := tx.Exec(
			`INSERT INTO kv_records (collection, id, payload, updated_at)
			 SELECT collection, id, payload, updated_at FROM kv_records_draft
			 WHERE collection NOT IN ('demo_feedbacks', 'demo_feedback_config', 'system_config', 'system_settings', 'auth_sessions')`,
		)
		if err != nil {
			return fmt.Errorf("준비실 데이터 공식 반영 실패: %w", err)
		}
		if n, rErr := res.RowsAffected(); rErr == nil {
			promotedCount = int(n)
		}
		if _, err := tx.Exec(`DELETE FROM kv_records_draft`); err != nil {
			return fmt.Errorf("승격 후 준비실 정리 실패: %w", err)
		}
		return nil
	}); err != nil {
		return preBackupFile, 0, err
	}

	_ = s.SaveRecord("system_settings", draftMetaRecordID, DraftWorkspaceMeta{Active: false})
	return preBackupFile, promotedCount, nil
}
