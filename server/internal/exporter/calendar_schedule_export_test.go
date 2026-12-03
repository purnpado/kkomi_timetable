package exporter

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

func boolPtr(v bool) *bool { return &v }

func TestCalendarScheduleExportsExcludeTeacherTripAndSupport3Layouts(t *testing.T) {
	events := []protocol.SchoolEvent{
		{
			ID:             "ev-1",
			Title:          "학부모 공개수업",
			Department:     "교무기획부",
			ManagerName:    "김교무",
			EventDate:      "2026-04-13",
			EndDate:        "2026-04-13",
			StartPeriod:    3,
			EndPeriod:      4,
			Location:       "각 교실",
			TargetGrades:   []int{1, 2, 3},
			LinkType:       protocol.EventLinkClassBlock,
			Status:         protocol.StatusApproved,
			StudentVisible: boolPtr(true),
		},
		{
			ID:             "ev-2",
			Title:          "교직원 협의회",
			Department:     "연구부",
			ManagerName:    "이연구",
			EventDate:      "2026-04-15",
			StartPeriod:    7,
			EndPeriod:      7,
			Location:       "회의실",
			LinkType:       protocol.EventLinkSimpleNotice,
			Status:         protocol.StatusApproved,
			StudentVisible: boolPtr(false),
		},
		{
			ID:          "ev-trip",
			Title:       "교사 연수 출장(근무상황)",
			Department:  "교육정보부",
			ManagerName: "박정보",
			EventDate:   "2026-04-14",
			StartPeriod: 1,
			EndPeriod:   4,
			LinkType:    protocol.EventLinkTeacherTrip,
			Status:      protocol.StatusApproved,
		},
		{
			ID:        "ev-rej",
			Title:     "반려된 행사",
			EventDate: "2026-04-16",
			LinkType:  protocol.EventLinkSimpleNotice,
			Status:    protocol.StatusRejected,
		},
	}

	// 1. 학생 교실보드 공개 여부 판별 검증
	if !events[0].IsStudentVisible() {
		t.Fatalf("일반 공개 행사는 학생 교실보드에 공개되어야 합니다")
	}
	if events[1].IsStudentVisible() {
		t.Fatalf("StudentVisible=false 행사는 학생 교실보드에서 비공개여야 합니다")
	}
	if events[2].IsStudentVisible() {
		t.Fatalf("TEACHER_TRIP 행사는 학생 교실보드에서 항상 비공개여야 합니다")
	}

	// 2. 근무상황(TEACHER_TRIP) 및 반려 행사 제외 검증
	filtered := FilterPublicScheduleEvents(events, "2026-04-13", "2026-04-18")
	if len(filtered) != 2 {
		t.Fatalf("순수 주중 행사는 2건이어야 합니다. got=%d", len(filtered))
	}

	// 3. 표준 A: 주중 요일별 HWPX / HTML / XLSX
	weekDayData, weekDayName := BuildWeeklyDayHWPXData("꼬미중학교", "2026-04-15", events)
	if !strings.Contains(weekDayName, "2026-04-13") {
		t.Fatalf("주중 요일별 파일명에 월요일 날짜가 포함되어야 합니다. got=%s", weekDayName)
	}
	if raw, err := BuildHWPXBytes(weekDayData); err != nil || len(raw) == 0 {
		t.Fatalf("표준 A HWPX 생성 실패: %v", err)
	}
	weekDayHTML := BuildWeeklyDayPrintHTML("꼬미중학교", "2026-04-15", events)
	if !strings.Contains(weekDayHTML, "학부모 공개수업") || strings.Contains(weekDayHTML, "교사 연수 출장") {
		t.Fatalf("표준 A HTML에 공개 행사는 포함되고 근무상황은 제외되어야 합니다")
	}
	if raw, _, err := BuildWeeklyDayXLSX("꼬미중학교", "2026-04-15", events); err != nil || len(raw) == 0 {
		t.Fatalf("표준 A XLSX 생성 실패: %v", err)
	}

	// 4. 표준 B: 주중 부서×요일 매트릭스 HWPX / HTML
	weekDeptData, _ := BuildWeeklyDeptHWPXData("꼬미중학교", "2026-04-15", events, []string{"교무기획부", "연구부"})
	if raw, err := BuildHWPXBytes(weekDeptData); err != nil || len(raw) == 0 {
		t.Fatalf("표준 B HWPX 생성 실패: %v", err)
	}
	weekDeptHTML := BuildWeeklyDeptPrintHTML("꼬미중학교", "2026-04-15", events, []string{"교무기획부", "연구부"})
	if !strings.Contains(weekDeptHTML, "교무기획부") || !strings.Contains(weekDeptHTML, "교직원 협의회") || strings.Contains(weekDeptHTML, "교사 연수 출장") {
		t.Fatalf("표준 B HTML 검증 실패")
	}

	// 5. 표준 C: 월중 A4 가로 달력 HTML / HWPX / XLSX
	monthHTML := BuildMonthlyCalendarPrintHTML("꼬미중학교", "2026-04", events)
	if !strings.Contains(monthHTML, "2026년 04월 월중 행사표") || !strings.Contains(monthHTML, "학부모 공개수업") || strings.Contains(monthHTML, "교사 연수 출장") {
		t.Fatalf("표준 C 월중 달력 HTML 검증 실패")
	}
	monthData, _ := BuildMonthlyHWPXData("꼬미중학교", "2026-04", events)
	if raw, err := BuildHWPXBytes(monthData); err != nil || len(raw) == 0 {
		t.Fatalf("표준 C HWPX 생성 실패: %v", err)
	}
	if raw, _, err := BuildMonthlyXLSX("꼬미중학교", "2026-04", events); err != nil || len(raw) == 0 {
		t.Fatalf("표준 C XLSX 생성 실패: %v", err)
	}
}
