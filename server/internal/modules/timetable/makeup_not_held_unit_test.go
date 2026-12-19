package timetable

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestProjectedClassHoursNotHeldReplaceUncertain은 미실시로 정정된 수업 대체 보강의 원수업을 실시한 수업으로 단정하지 않고
// 예상 시수 자동 계산을 수동 확인으로 돌리는지 확인합니다(승인 상태일 때는 계산 가능).
func TestProjectedClassHoursNotHeldReplaceUncertain(t *testing.T) {
	cells := []protocol.TimetableCell{{ID: "c-u-1", ClassName: "1-1", Grade: 1, Subject: "과학", TeacherID: "t-sci", DayOfWeek: 1, Period: 1}}
	rq := protocol.TimetableChangeRequest{
		ID: "req-u-1", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, Scope: "DATE_ONLY",
		TargetDate: "2026-03-02", Status: protocol.StatusApproved, SourceCell: cells[0], PartnerID: "t-sci",
		TargetCell: protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: 1, Subject: "수학", TeacherID: "t-mth"},
	}
	if got, ok := projectedClassHours("2026-03-02", "2026-03-06", "1-1", cells, nil, []protocol.TimetableChangeRequest{rq}, nil, "", "", nil); !ok || got["수학"] != 1 || got["과학"] != 0 {
		t.Fatalf("승인 수업 대체 보강은 계산되어야 합니다: %v %v", got, ok)
	}
	rq.Status = protocol.StatusNotHeld
	week := buildEffectiveWeekCells("2026-03-02", cells, nil, []protocol.TimetableChangeRequest{rq}, nil, nil)
	if len(week) != 1 || !week[0].LessonUncertain || strings.Contains(week[0].ChangeNote, rq.ID) {
		t.Fatalf("미실시 원수업 칸은 요청 ID 없이 실시 확인 필요여야 합니다: %+v", week)
	}
	if _, ok := projectedClassHours("2026-03-02", "2026-03-06", "1-1", cells, nil, []protocol.TimetableChangeRequest{rq}, nil, "", "", nil); ok {
		t.Fatal("미실시 원수업이 있으면 예상 시수는 수동 확인이어야 합니다")
	}
}
