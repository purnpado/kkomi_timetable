package timetable

import (
	"kkomi-timetable/pkg/protocol"
	"testing"
)

func TestCurriculumTargetHours(t *testing.T) {
	cfg := protocol.SchoolConfig{Semester: 1, CurriculumSubjects: []protocol.CurriculumSubject{{Subject: "수학", GradeHours: map[int]int{1: 3}}}}
	if n, ok := curriculumTargetHours(cfg, 1, 1, 17, "수학"); !ok || n != 51 {
		t.Fatalf("기준 시수 = %d, 확인 = %v", n, ok)
	}
	if _, ok := curriculumTargetHours(cfg, 2, 1, 17, "수학"); ok {
		t.Fatal("다른 학기 편제를 추정하면 안 됩니다")
	}
	cfg.CurriculumSubjects = append(cfg.CurriculumSubjects, cfg.CurriculumSubjects[0])
	if _, ok := curriculumTargetHours(cfg, 1, 1, 17, "수학"); ok {
		t.Fatal("중복 과목을 임의로 고르면 안 됩니다")
	}
}

func TestProjectedClassHoursSemesterAndVacation(t *testing.T) {
	cells := []protocol.TimetableCell{{ClassName: "1-1", Subject: "수학", DayOfWeek: 1, Period: 1}}
	got, ok := projectedClassHours("2026-03-02", "2026-03-16", "1-1", cells, nil, nil, nil, "2026-03-09", "2026-03-09", nil)
	if !ok || got["수학"] != 2 {
		t.Fatalf("학기·방학 반영 결과 = %v, 확인 = %v", got, ok)
	}
	if _, ok := projectedClassHours("2026-03-16", "2026-03-02", "1-1", cells, nil, nil, nil, "", "", nil); ok {
		t.Fatal("역순 학기 기간을 허용하면 안 됩니다")
	}
}

func TestProjectionCountsClassBlock(t *testing.T) {
	cell := protocol.TimetableCell{ClassName: "1-1", Grade: 1, LessonDate: "2026-03-02", Period: 1, BlockedBy: "행사"}
	event := protocol.SchoolEvent{EventDate: "2026-03-02", LinkType: protocol.EventLinkClassBlock, Status: protocol.StatusApproved, TargetGrades: []int{1}}
	if !projectionCountsCell(cell, []protocol.SchoolEvent{event}) {
		t.Fatal("이수 인정 행사는 시수에 포함해야 합니다")
	}
	no := false
	event.CountsAsClass = &no
	if projectionCountsCell(cell, []protocol.SchoolEvent{event}) {
		t.Fatal("미인정 행사는 시수에서 제외해야 합니다")
	}
	event.LinkType = protocol.EventLinkHoliday
	if projectionCountsCell(cell, []protocol.SchoolEvent{event}) {
		t.Fatal("휴업일은 시수에서 제외해야 합니다")
	}
}

func TestProjectedClassHoursLongHolidayUncertain(t *testing.T) {
	event := protocol.SchoolEvent{EventDate: "2026-03-01", EndDate: "2026-05-20", Status: protocol.StatusApproved, LinkType: protocol.EventLinkHoliday}
	if _, ok := projectedClassHours("2026-03-02", "2026-06-01", "1-1", nil, nil, nil, []protocol.SchoolEvent{event}, "", "", nil); ok {
		t.Fatal("60일 초과 휴업일은 자동 산정을 보류해야 합니다")
	}
}

func TestProjectedClassHoursInfersGradeForEvents(t *testing.T) {
	cells := []protocol.TimetableCell{{ClassName: "1-1", Subject: "수학", DayOfWeek: 1, Period: 1}}
	no := false
	event := protocol.SchoolEvent{Title: "행사", EventDate: "2026-03-02", Status: protocol.StatusApproved, LinkType: protocol.EventLinkClassBlock, TargetGrades: []int{1}, CountsAsClass: &no}
	got, ok := projectedClassHours("2026-03-02", "2026-03-02", "1-1", cells, nil, nil, []protocol.SchoolEvent{event}, "", "", nil)
	if !ok || got["수학"] != 0 {
		t.Fatalf("학년별 행사 누락: %v %v", got, ok)
	}
	if cells[0].Grade != 0 {
		t.Fatal("원본 시간표가 변경되면 안 됩니다")
	}
}
