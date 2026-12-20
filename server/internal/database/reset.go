package database

import (
	"fmt"
	"os"
	"strings"

	"golang.org/x/crypto/bcrypt"

	"kkomi-timetable/pkg/pathutil"
	"kkomi-timetable/pkg/protocol"
)

const (
	ResetModeFullFactory   = "FULL_FACTORY_RESET"
	ResetModeAcademicTerm  = "ACADEMIC_TERM_RESET"
	ResetModeTimetableOnly = "TIMETABLE_ONLY_RESET"
	ResetModeDemoSeed      = "DEMO_SEED_RESET"
)

// ClearCollections는 지정된 컬렉션들의 모든 레코드를 삭제합니다.
func (s *Store) ClearCollections(collections ...string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, col := range collections {
		if _, err := s.db.Exec(`DELETE FROM kv_records WHERE collection = ?`, col); err != nil {
			return err
		}
	}
	return nil
}

func buildDefaultAdmin(pwHash string) protocol.Teacher {
	uname := "admin"
	if d := strings.ToLower(strings.TrimSpace(os.Getenv("KKOMI_PUBLIC_DEMO"))); d == "1" || d == "true" {
		uname = "purnpadosori"
	}
	return protocol.Teacher{
		ID:                       "t01",
		Username:                 uname,
		PasswordHash:             pwHash,
		MustChangePassword:       true,
		Name:                     "최고관리자",
		Position:                 "최고관리자",
		IsDepartmentHead:         false,
		Subject:                  "시스템",
		TeacherType:              protocol.TeacherTypeOther,
		HasClasses:               protocol.BoolPtr(false),
		SubstituteExempt:         protocol.BoolPtr(true),
		InternalExamExempt:       true,
		InternalExamExemptReason: "시스템 최고관리자 계정",
		ExemptReasons:            []string{"시스템 최고관리자 계정"},
		Roles: []protocol.Role{
			protocol.RoleMaster,
			protocol.RoleTimetableAdmin,
			protocol.RoleInternalExamAdmin,
			protocol.RoleExternalExamAdmin,
			protocol.RoleEventAdmin,
			protocol.RoleDutyAdmin,
			protocol.RoleTeacher,
		},
	}
}

// EnsureCleanInit은 최초 실행 시 DB가 비어 있으면 최고관리자(admin) 계정,
// 기본 일과시간표 및 학교 기본설정만 원자적으로 생성합니다.
func EnsureCleanInit(s *Store) error {
	cnt, err := s.CountCollection("teachers")
	if err != nil {
		return err
	}
	if cnt > 0 {
		return upgradeLegacyAdminIfNeeded(s)
	}
	hashBytes, err := bcrypt.GenerateFromPassword([]byte("1234"), BcryptCost())
	if err != nil {
		return err
	}
	admin := buildDefaultAdmin(string(hashBytes))
	return s.WithTx(func(tx *TxStore) error {
		if err := tx.SaveRecord("teachers", admin.ID, admin); err != nil {
			return err
		}
		for _, b := range DefaultBellSchedule() {
			if err := tx.SaveRecord("bell_schedule", protocol.BellRecordID(b), b); err != nil {
				return err
			}
		}
		cfg := DefaultSchoolConfig()
		return tx.SaveRecord("school_configs", cfg.ID, cfg)
	})
}

// ResetSystem은 전체 초기화 전에 AES-256 암호화 백업을 반드시 먼저 생성한 뒤,
// 지정된 모드에 따라 단일 트랜잭션으로 시스템 데이터를 안전하게 초기화합니다.
func (s *Store) ResetSystem(mode string) (string, error) {
	backupPath, err := s.ExportEncryptedBackup("pre_reset")
	if err != nil {
		return "", fmt.Errorf("초기화 전 안전 백업 생성 실패로 초기화를 중단합니다: %w", err)
	}

	timetableCollections := []string{
		"timetable_cells",
		"timetable_requests",
		"teaching_loads",
		"teacher_constraints",
		"timetable_scenarios",
		"timetable_history",
		"timetable_workflow",
		"dept_load_submissions",
		"draft_feedbacks",
		"semester_ledger_config",
		"semester_debt_resolved",
		// 원수업 미실시 반영 방식 변경 이력(timetable/source_not_held_policy.go): 방식을 담은 semester_ledger_config와
		// 대상 요청이 함께 지워지므로 이력만 남으면 현재 방식(REFERENCE)과 어긋남. 감사 로그(audit_logs)와 초기화 전 백업에는 남음
		"semester_ledger_source_policy",
		"overlay_hold_history",  // 반영 보류 판정 기록(timetable/overlay_hold_history.go)
		"auto_trip_reviews",     // 대상에서 빠진 승인 자동 출장 대강 확인 기록(timetable/auto_trip_sync.go)
		"auto_trip_withdrawals", // 철회한 자동 출장 대기 건 기록(timetable/auto_trip_withdraw.go): 대상 요청과 함께 지움, 감사 로그·백업에 남음
	}

	// 신학기 초기화 대상: 교외 시험감독(external_exams)과 생활·안전지도 구역설정(duty_configs)은 보존하고 학기 당번표만 비웁니다.
	academicTermCollections := append(
		append([]string(nil), timetableCollections...),
		"exam_configs",
		"exam_specs",
		"exam_slots",
		"school_events",
		"room_bookings",
		"duty_assignments",
		"duty_swaps",
	)

	// 전체 초기화·데모 시드 복원 대상(교외 시험감독·생활지도 설정 포함)
	allOperationalCollections := append(
		append([]string(nil), academicTermCollections...),
		"external_exams",
		"duty_configs",
	)

	switch mode {
	case ResetModeTimetableOnly:
		// 시간표·시수만 초기화: 교사·학교설정·일과·교외/교내 시험감독·학사일정·특별실 예약은 모두 보존하고 시간표/결보강/시수만 삭제
		if err := s.WithTx(func(tx *TxStore) error {
			return tx.ClearCollections(timetableCollections...)
		}); err != nil {
			return backupPath, err
		}
		return backupPath, nil

	case ResetModeAcademicTerm:
		// 신학기 초기화: 교사 명렬표·학교 기본설정·일과시간표 및 교외 시험감독 공고/파견 이력은 보존하고 학기 운영 데이터만 원자적으로 삭제
		if err := s.WithTx(func(tx *TxStore) error {
			return tx.ClearCollections(academicTermCollections...)
		}); err != nil {
			return backupPath, err
		}
		return backupPath, nil

	case ResetModeDemoSeed:
		// 체험 데이터 초기화 시 현재 시스템 절대관리자(purnpadosori/admin) 계정 자체와 비밀번호 해시를 보존합니다.
		savedAdmin := captureSystemAdmin(s)

		// 체험 서버 기준 스냅샷(backups/demo_golden.kbackup)이 있으면 24학급 풀 데이터셋 상태로 100% 복원
		if backupDir, bErr := pathutil.BackupDir(); bErr == nil {
			goldenPath := pathutil.SafeJoin(backupDir, "demo_golden.kbackup")
			if info, statErr := os.Stat(goldenPath); statErr == nil && !info.IsDir() {
				if _, _, rErr := s.RestoreEncryptedBackup("demo_golden.kbackup"); rErr == nil {
					ensureSystemAdminPreserved(s, savedAdmin)
					return backupPath, nil
				}
			}
		}
		// 기준 스냅샷이 없을 때만 기본 예시 시드 복원
		all := append([]string{"teachers", "bell_schedule", "school_configs"}, allOperationalCollections...)
		if err := s.WithTx(func(tx *TxStore) error {
			return tx.ClearCollections(all...)
		}); err != nil {
			return backupPath, err
		}
		if err := SeedIfEmpty(s); err != nil {
			return backupPath, err
		}
		ensureSystemAdminPreserved(s, savedAdmin)
		return backupPath, nil

	default:
		// FULL_FACTORY_RESET: 모든 데이터를 비우고 초기 admin + 기본 일과시간/학교설정만 원자적으로 생성
		// 단, 기존 최고관리자 계정의 비밀번호 해시와 변경 여부(MustChangePassword)는 1234로 되돌리지 않고 그대로 보존합니다.
		var preservedAdminHash string
		var preservedAdminMustChange bool
		if curTeachers, tErr := LoadCollection[protocol.Teacher](s, "teachers"); tErr == nil {
			for _, tc := range curTeachers {
				u := strings.ToLower(strings.TrimSpace(tc.Username))
				if protocol.IsSystemAdminAccount(tc) || u == "purnpadosori" || u == "admin" {
					preservedAdminHash = tc.PasswordHash
					preservedAdminMustChange = tc.MustChangePassword
					break
				}
			}
		}

		all := append([]string{"teachers", "bell_schedule", "school_configs"}, allOperationalCollections...)
		pwHash := preservedAdminHash
		if pwHash == "" {
			hashBytes, err := bcrypt.GenerateFromPassword([]byte("1234"), BcryptCost())
			if err != nil {
				return backupPath, err
			}
			pwHash = string(hashBytes)
		}
		admin := buildDefaultAdmin(pwHash)
		if preservedAdminHash != "" {
			admin.MustChangePassword = preservedAdminMustChange
		}
		if err := s.WithTx(func(tx *TxStore) error {
			if err := tx.ClearCollections(all...); err != nil {
				return err
			}
			if err := tx.SaveRecord("teachers", admin.ID, admin); err != nil {
				return err
			}
			for _, b := range DefaultBellSchedule() {
				if err := tx.SaveRecord("bell_schedule", protocol.BellRecordID(b), b); err != nil {
					return err
				}
			}
			cfg := DefaultSchoolConfig()
			return tx.SaveRecord("school_configs", cfg.ID, cfg)
		}); err != nil {
			return backupPath, err
		}
		return backupPath, nil
	}
}

// captureSystemAdmin은 복원·초기화 직전 현재 DB의 시스템 절대관리자(purnpadosori/admin) 계정을 스냅샷합니다.
func captureSystemAdmin(s *Store) *protocol.Teacher {
	list, err := LoadCollection[protocol.Teacher](s, "teachers")
	if err != nil {
		return nil
	}
	for _, tc := range list {
		u := strings.ToLower(strings.TrimSpace(tc.Username))
		if protocol.IsSystemAdminAccount(tc) || u == "purnpadosori" || u == "admin" {
			copied := tc
			return &copied
		}
	}
	return nil
}

// ensureSystemAdminPreserved는 백업·체험 복원 후 시스템 절대관리자(purnpadosori/admin)가
// 백업 파일에 빠져 있더라도 절대 사라지지 않도록 복구·보장하고 기존 비밀번호 해시를 유지합니다.
func ensureSystemAdminPreserved(s *Store, saved *protocol.Teacher) {
	_ = upgradeLegacyAdminIfNeeded(s)
	list, err := LoadCollection[protocol.Teacher](s, "teachers")
	if err != nil {
		return
	}
	for _, tc := range list {
		u := strings.ToLower(strings.TrimSpace(tc.Username))
		if protocol.IsSystemAdminAccount(tc) || u == "purnpadosori" || u == "admin" {
			if saved != nil && saved.PasswordHash != "" {
				tc.PasswordHash = saved.PasswordHash
				tc.MustChangePassword = saved.MustChangePassword
				_ = s.SaveRecord("teachers", tc.ID, tc)
			}
			return
		}
	}
	// 복원된 스냅샷에 시스템 절대관리자가 아예 없으면 기존 계정 또는 기본 계정을 즉시 복구
	if saved != nil {
		rec := *saved
		if rec.ID == "" {
			rec.ID = "t01"
		}
		if d := strings.ToLower(strings.TrimSpace(os.Getenv("KKOMI_PUBLIC_DEMO"))); d == "1" || d == "true" {
			rec.Username = "purnpadosori"
		}
		_ = s.SaveRecord("teachers", rec.ID, rec)
		return
	}
	if hashBytes, hErr := bcrypt.GenerateFromPassword([]byte("1234"), BcryptCost()); hErr == nil {
		admin := buildDefaultAdmin(string(hashBytes))
		_ = s.SaveRecord("teachers", admin.ID, admin)
	}
}
