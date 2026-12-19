package timetable

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// defaultSemesterLedgerConfig는 기준 설정이 저장되지 않았을 때의 기본값입니다.
func defaultSemesterLedgerConfig() protocol.SemesterLedgerConfig {
	return protocol.SemesterLedgerConfig{
		ID:             "default",
		SemesterName:   "2026학년도 1학기",
		TotalWeeks:     protocol.DefaultLedgerWeeks,
		MinRatioPct:    95,
		IncludeCurrent: true,
	}
}

// withActiveSemester는 응답 전용 값(현재 학기·적용 기준 주수)을 채웁니다.
func withActiveSemester(cfg protocol.SemesterLedgerConfig, semester int) protocol.SemesterLedgerConfig {
	if semester != 1 && semester != 2 {
		semester = 1
	}
	cfg.ActiveSemester = semester
	cfg.EffectiveWeeks = cfg.WeeksForSemester(semester)
	cfg.SourceNotHeldLedgerMode = effectiveSourceNotHeldMode(cfg, "") // 빈 값·알 수 없는 값은 REFERENCE로 보여 줌
	return cfg
}

// GetSemesterLedgerConfig는 학기 시수 원장 기준(공통·학기별 수업 주수, 최소 확보율 경고치)을 반환합니다.
// 학기별 주수가 없는 기존 설정은 공통 TotalWeeks를 두 학기에 그대로 적용합니다.
func (s *Service) GetSemesterLedgerConfig() (protocol.SemesterLedgerConfig, error) {
	cfg := defaultSemesterLedgerConfig()
	loaded, err := database.LoadRecord[protocol.SemesterLedgerConfig](s.store, "semester_ledger_config", "default")
	if err == nil && loaded != nil && loaded.TotalWeeks > 0 {
		cfg = *loaded
	}
	school, _ := s.GetSchoolConfig()
	return withActiveSemester(cfg, school.Semester), nil
}

// loadLedgerConfigTx는 트랜잭션 안에서 기준 설정을 읽습니다(없으면 기본값).
func loadLedgerConfigTx(tx *database.TxStore) (protocol.SemesterLedgerConfig, error) {
	loaded, err := database.LoadRecordTx[protocol.SemesterLedgerConfig](tx, "semester_ledger_config", "default")
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return protocol.SemesterLedgerConfig{}, err
	}
	if loaded != nil && loaded.TotalWeeks > 0 {
		return *loaded, nil
	}
	return defaultSemesterLedgerConfig(), nil
}

// SaveSemesterLedgerConfig는 학기 시수 원장 기준을 저장합니다.
// 학기별 주수는 1·2학기만, 1~30주만 받으며 0은 "공통 값 사용"으로 지웁니다. 응답 전용 값은 저장하지 않습니다.
// 원수업 미실시 반영 방식은 저장된 값을 유지합니다(값을 보내지 않으면 그대로, 다른 값이면 ErrSourceNotHeldPolicyViaConfig·409).
func (s *Service) SaveSemesterLedgerConfig(cfg protocol.SemesterLedgerConfig) (protocol.SemesterLedgerConfig, error) {
	cfg.ID = "default"
	if strings.TrimSpace(cfg.SemesterName) == "" {
		cfg.SemesterName = "2026학년도 1학기"
	}
	if cfg.TotalWeeks < 1 {
		cfg.TotalWeeks = protocol.DefaultLedgerWeeks
	}
	if cfg.TotalWeeks > protocol.MaxLedgerWeeks {
		return cfg, fmt.Errorf("기준 주수는 %d주 이하여야 합니다", protocol.MaxLedgerWeeks)
	}
	if cfg.MinRatioPct <= 0 || cfg.MinRatioPct > 100 {
		cfg.MinRatioPct = 95
	}
	weeks := map[int]int{}
	for sem, w := range cfg.SemesterWeeks {
		if sem != 1 && sem != 2 {
			return cfg, fmt.Errorf("학기별 기준 주수는 1·2학기만 지정할 수 있습니다(받은 학기: %d)", sem)
		}
		if w < 0 || w > protocol.MaxLedgerWeeks {
			return cfg, fmt.Errorf("%d학기 기준 주수는 0(공통 값 사용)~%d주여야 합니다", sem, protocol.MaxLedgerWeeks)
		}
		if w > 0 {
			weeks[sem] = w
		}
	}
	cfg.SemesterWeeks = nil
	if len(weeks) > 0 {
		cfg.SemesterWeeks = weeks
	}
	cfg.ActiveSemester, cfg.EffectiveWeeks = 0, 0
	var semester int
	err := s.store.WithTx(func(tx *database.TxStore) error {
		stored, lErr := loadLedgerConfigTx(tx)
		if lErr != nil {
			return lErr
		}
		cur := effectiveSourceNotHeldMode(stored, "")
		if in := strings.TrimSpace(cfg.SourceNotHeldLedgerMode); in != "" {
			if next, ok := protocol.NormalizeSourceNotHeldLedgerMode(in); !ok || next != cur {
				return fmt.Errorf("%w (현재: %s, 받은 값: %s)", ErrSourceNotHeldPolicyViaConfig, cur, in)
			}
		}
		cfg.SourceNotHeldLedgerMode = stored.SourceNotHeldLedgerMode
		semester = loadSchoolConfigTx(tx).Semester
		return tx.SaveRecord("semester_ledger_config", cfg.ID, cfg)
	})
	if err != nil {
		return cfg, err
	}
	return withActiveSemester(cfg, semester), nil
}

// semesterWindow는 날짜가 속한 학기와 그 학기 기간을 학교 설정에서 찾습니다.
func semesterWindow(cfg protocol.SchoolConfig, date string) (int, string, string, bool) {
	if !validProjectionDate(date) {
		return 0, "", "", false
	}
	for _, w := range []struct {
		sem        int
		start, end string
	}{{1, cfg.Semester1Start, cfg.Semester1End}, {2, cfg.Semester2Start, cfg.Semester2End}} {
		if validProjectionDate(w.start) && validProjectionDate(w.end) && date >= w.start && date <= w.end {
			return w.sem, w.start, w.end, true
		}
	}
	return 0, "", "", false
}
