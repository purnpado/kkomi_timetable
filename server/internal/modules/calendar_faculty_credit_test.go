package modules_test

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestCalendarFacultyAndCountsAsClass는
// 1) 교직원 대상(FACULTY) 행사가 학생 교실보드에서 자동 비공개 처리됨을 검증하고,
// 2) CLASS_BLOCK 행사가 기본값(교과수업 이수 인정=true)일 때 학기 시수 원장에 결손 부채를 만들지 않음을 검증합니다.
func TestCalendarFacultyAndCountsAsClass(t *testing.T) {
	store, bus := setupTestEnv(t)
	ttSvc := timetable.NewService(store, bus)
	calSvc := event_calendar.NewService(store, bus)

	facultyEv := protocol.SchoolEvent{
		ID:             "evt-faculty-meeting",
		Title:          "전교직원 협의회",
		Department:     "교무기획부",
		EventDate:      "2026-12-10",
		TargetAudience: "FACULTY",
		LinkType:       protocol.EventLinkSimpleNotice,
		StudentVisible: protocol.BoolPtr(true), // 실수로 true가 들어와도 FACULTY면 비공개 강제
	}
	if facultyEv.IsStudentVisible() {
		t.Fatal("교직원 대상(FACULTY) 행사는 학생 교실보드에 비공개여야 합니다")
	}

	cells, _ := ttSvc.ListCells()
	if len(cells) == 0 {
		t.Fatal("시드 시간표 셀이 비어 있습니다")
	}
	c1 := cells[0]
	wdDate := timetable.DateForWeekday("2026-11-23", c1.DayOfWeek)

	// 기본값(CountsAsClass nil -> true): 수업 이수 인정으로 미보충 부채가 생기지 않아야 함
	evRecognized, err := calSvc.ProposeEvent(protocol.SchoolEvent{
		ID:            "evt-counts-as-class",
		Title:         "가을 체육대회",
		Department:    "체육부",
		EventDate:     wdDate,
		StartPeriod:   c1.Period,
		EndPeriod:     c1.Period,
		TargetClasses: []string{c1.ClassName},
		LinkType:      protocol.EventLinkClassBlock,
	})
	if err != nil {
		t.Fatalf("행사 등록 실패: %v", err)
	}
	_, _ = calSvc.CommitEvent(evRecognized.ID, "행사담당", true)

	report, err := ttSvc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("학기 시수 원장 계산 실패: %v", err)
	}
	for _, d := range report.Debts {
		if d.Reason == "[행사 결손] 가을 체육대회" {
			t.Fatalf("교과수업 이수 인정 행사에서 결손 부채가 생성되었습니다: %+v", d)
		}
	}
}
