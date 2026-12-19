package timetable

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestSourceLessonConfirmWeekAndProjection은 미실시 수업 대체 보강의 원수업 확인 결과가 주차 시간표 칸과 예상 시수에
// 일관되게 반영되는지 확인합니다(확인 전: 실시 확인 필요·수동, 실시: 정상 수업, 미실시: 미실시 확인·그 칸 제외).
// 보강이 승인 상태로 돌아가면 저장된 결과가 있어도 효력이 없어야 합니다(기존 자료 호환).
func TestSourceLessonConfirmWeekAndProjection(t *testing.T) {
	cells := []protocol.TimetableCell{{ID: "c-sl-1", ClassName: "1-1", Grade: 1, Subject: "과학", TeacherID: "t-sci", DayOfWeek: 1, Period: 1}}
	rq := protocol.TimetableChangeRequest{
		ID: "req-sl-1", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, Scope: "DATE_ONLY",
		TargetDate: "2026-03-02", Status: protocol.StatusNotHeld, SourceCell: cells[0], PartnerID: "t-sci",
		TargetCell: protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: 1, Subject: "수학", TeacherID: "t-mth"},
	}
	week := func() protocol.TimetableCell {
		t.Helper()
		w := buildEffectiveWeekCells("2026-03-02", cells, nil, []protocol.TimetableChangeRequest{rq}, nil, nil)
		if len(w) != 1 {
			t.Fatalf("주차 칸이 1개여야 합니다: %+v", w)
		}
		return w[0]
	}
	project := func() (map[string]int, bool) {
		return projectedClassHours("2026-03-02", "2026-03-06", "1-1", cells, nil, []protocol.TimetableChangeRequest{rq}, nil, "", "", nil)
	}

	rq.SourceLessonResult = protocol.SourceLessonHeld
	if c := week(); c.LessonUncertain || c.LessonNotHeld || c.Subject != "과학" || !strings.Contains(c.ChangeNote, "원수업 실시 확인") ||
		strings.Contains(c.ChangeNote, "확인 필요") || !protocol.CellCountsAsLesson(c) {
		t.Fatalf("실시 확인 원수업은 정상 수업이어야 합니다: %+v", c)
	}
	if got, ok := project(); !ok || got["과학"] != 1 || got["수학"] != 0 {
		t.Fatalf("실시 확인 원수업은 예상 시수에 들어가야 합니다: %v %v", got, ok)
	}

	rq.SourceLessonResult = protocol.SourceLessonNotHeld
	if c := week(); c.LessonUncertain || !c.LessonNotHeld || !strings.Contains(c.ChangeNote, "원수업 미실시 확인") || protocol.CellCountsAsLesson(c) {
		t.Fatalf("미실시 확인 원수업은 미실시 표시여야 합니다: %+v", c)
	}
	if got, ok := project(); !ok || got["과학"] != 0 || got["수학"] != 0 {
		t.Fatalf("미실시 확인 원수업은 수동 확인 없이 예상 시수에서 빠져야 합니다: %v %v", got, ok)
	}

	rq.SourceLessonResult = "" // 확인 전·이 기능 이전 자료
	if c := week(); !c.LessonUncertain || c.LessonNotHeld {
		t.Fatalf("확인 전 원수업은 실시 확인 필요여야 합니다: %+v", c)
	}
	if _, ok := project(); ok {
		t.Fatal("확인 전 원수업이 있으면 예상 시수는 수동 확인이어야 합니다")
	}

	rq.SourceLessonResult, rq.Status = protocol.SourceLessonNotHeld, protocol.StatusApproved
	if c := week(); c.LessonNotHeld || c.LessonUncertain || c.Subject != "수학" {
		t.Fatalf("승인 상태 보강은 원수업 확인 결과와 관계없이 보강 칸이어야 합니다: %+v", c)
	}
	if effectiveSourceLessonResult(rq) != "" {
		t.Fatal("승인 상태에서는 원수업 확인 결과가 효력이 없어야 합니다")
	}
}
