package duty

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

func TestDutyAutoAssignSwapAndDayBeforeAlerts(t *testing.T) {
	t.Setenv("KKOMI_BASE_DIR", t.TempDir())
	store, err := database.Open()
	if err != nil {
		t.Fatalf("DB 열기 실패: %v", err)
	}
	defer store.Close()

	// 생활·안전지도 모듈 활성화
	sc := database.DefaultSchoolConfig()
	sc.EnableDutyModule = true
	if err := store.SaveRecord("school_configs", sc.ID, sc); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}

	// 교사 4명 (교장 1명 자동제외 + 교과교사 3명)
	teachers := []protocol.Teacher{
		{ID: "t_prin", Name: "교장선생님", Position: "교장", TeacherType: protocol.TeacherTypeSubject},
		{ID: "t1", Name: "김교사", Position: "교사", TeacherType: protocol.TeacherTypeSubject},
		{ID: "t2", Name: "이교사", Position: "교사", TeacherType: protocol.TeacherTypeSubject},
		{ID: "t3", Name: "박교사", Position: "교사", TeacherType: protocol.TeacherTypeSubject},
	}
	for _, tc := range teachers {
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}

	// 2026-05-04(월)을 재량휴업일로 등록 -> 2026-05-01(금)의 다음 등교일은 2026-05-05(화)가 되어야 함
	_ = store.SaveRecord("school_events", "ev-hol", protocol.SchoolEvent{
		ID:        "ev-hol",
		Title:     "재량휴업일",
		EventDate: "2026-05-04",
		EndDate:   "2026-05-04",
		LinkType:  protocol.EventLinkHoliday,
	})

	svc := NewService(store, nil)
	// 등교 정문지도(정문 1구역)만 활성화해 테스트
	cfg := DefaultDutyConfig()
	cfg.Types = []protocol.DutyTypeConfig{
		{ID: "morning_gate", Name: "등교 정문지도", TimeRange: "08:00~08:30", Zones: []string{"정문"}, Weekdays: []int{1, 2, 3, 4, 5}, Enabled: true},
	}
	if _, err := svc.SaveConfig(cfg); err != nil {
		t.Fatalf("설정 저장 실패: %v", err)
	}

	created, err := svc.AutoAssign("2026-05-01", "2026-05-06", nil, true)
	if err != nil {
		t.Fatalf("자동 편성 실패: %v", err)
	}
	// 5/1(금), 5/5(화), 5/6(수) 총 3일만 배정되어야 함 (5/2~3 주말, 5/4 휴업일 제외)
	if len(created) != 3 {
		t.Fatalf("휴업일·주말 제외 후 3건이어야 하는데 %d건 생성됨: %+v", len(created), created)
	}
	for _, c := range created {
		if c.TeacherID == "t_prin" {
			t.Fatalf("교장은 자동 편성에서 제외되어야 합니다")
		}
		if c.Date == "2026-05-04" {
			t.Fatalf("재량휴업일(2026-05-04)에 배정되면 안 됩니다")
		}
	}

	// 5/5(화) 당번 교사 확인 후, 5/1(금) 기준으로 D-1(다음 등교일) 사전 알림이 정확히 5/5(화)를 가리키는지 검증
	tueRec := created[1]
	if tueRec.Date != "2026-05-05" {
		t.Fatalf("두 번째 등교일이 2026-05-05가 아닙니다: %s", tueRec.Date)
	}
	alerts, err := svc.MyAlerts(tueRec.TeacherID, "2026-05-01")
	if err != nil {
		t.Fatalf("알림 조회 실패: %v", err)
	}
	if alerts.NextSchoolDayDate != "2026-05-05" || len(alerts.NextSchoolDay) != 1 {
		t.Fatalf("금요일 기준 다음 등교일(D-1) 사전 알림 계산 오류: %+v", alerts)
	}

	// 1:1 당번 교대 요청 및 승인 검증
	otherID := "t1"
	if tueRec.TeacherID == "t1" {
		otherID = "t2"
	}
	sw, err := svc.CreateSwapRequest(tueRec.ID, tueRec.TeacherID, otherID, "관외 출장")
	if err != nil {
		t.Fatalf("교대 요청 실패: %v", err)
	}
	if _, err := svc.ResolveSwapRequest(sw.ID, true); err != nil {
		t.Fatalf("교대 승인 실패: %v", err)
	}
	afterAlerts, _ := svc.MyAlerts(otherID, "2026-05-01")
	if len(afterAlerts.NextSchoolDay) != 1 || !afterAlerts.NextSchoolDay[0].IsSwapped {
		t.Fatalf("교대 승인 후 새 담당 교사에게 당번이 이관되지 않았습니다: %+v", afterAlerts)
	}

	// 구두 확인 1:1 맞교대 즉시 교체 검증 (5/1 vs 5/6)
	friRec, wedRec := created[0], created[2]
	if friRec.TeacherID != wedRec.TeacherID {
		verbalReq, err := svc.CreateSwapWithOptions(SwapRequestInput{
			AssignmentID:       friRec.ID,
			TargetAssignmentID: wedRec.ID,
			FromTeacherID:      friRec.TeacherID,
			Reason:             "구두 합의 완료",
			VerbalConfirmed:    true,
		})
		if err != nil || verbalReq.Status != "APPROVED" || !verbalReq.VerbalConfirmed {
			t.Fatalf("구두 확인 1:1 맞교대 실패: err=%v, req=%+v", err, verbalReq)
		}
	}

	// 월별 당번표 초기화 및 기본 프리셋 복원 검증
	deleted, err := svc.ClearAssignments("2026-05", "morning_gate")
	if err != nil || deleted != 3 {
		t.Fatalf("월별 당번표 초기화 실패: deleted=%d, err=%v", deleted, err)
	}
	if defCfg, err := svc.ResetConfig(); err != nil || len(defCfg.Types) < 4 {
		t.Fatalf("기본 프리셋 복원 실패: err=%v, cfg=%+v", err, defCfg)
	}
}
