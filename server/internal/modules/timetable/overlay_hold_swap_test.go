package timetable

import (
	"fmt"
	"reflect"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// 주차 교환 반영 보류의 독립 검토 결함 회귀 테스트입니다(week_engine.go, overlay_hold.go).

func swapTestSlot(t *testing.T, cells []protocol.TimetableCell, date string, period int) protocol.TimetableCell {
	t.Helper()
	i := findEffectiveSlot(cells, date, "1-1", period)
	if i < 0 {
		t.Fatalf("%s %d교시 칸이 없습니다", date, period)
	}
	return cells[i]
}

// TestCrossWeekSwapChainedWeeksConsistent는 3주에 걸쳐 이어진 주차 교환이 어느 주를 조회해도 같은 반영·보류 결과인지 검증합니다.
// (이전: 상대 주를 다시 만들 때 그 안의 다른 교환을 확인 없이 반영해, S2가 1주차에서는 보류·2주차에서는 반영되어 수업이 겹치거나 사라짐)
func TestCrossWeekSwapChainedWeeksConsistent(t *testing.T) {
	base := []protocol.TimetableCell{
		{ID: "k", DayOfWeek: 1, Period: 3, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "A"},
		{ID: "m", DayOfWeek: 1, Period: 4, ClassName: "1-1", Grade: 1, Subject: "수학", TeacherID: "B"},
		{ID: "s", DayOfWeek: 1, Period: 5, ClassName: "1-1", Grade: 1, Subject: "과학", TeacherID: "D"},
	}
	w1, w2, w3 := "2026-03-02", "2026-03-09", "2026-03-16"
	// X: 3주차 4교시 수학을 C가 대강 → S1(1주차 3교시 국어 ↔ 3주차 4교시 수학)의 상대 칸 교사가 동의 대상 아님 → S1 보류
	x := protocol.TimetableChangeRequest{ID: "X", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved,
		TargetDate: w3, RequesterID: "B", PartnerID: "C", SourceCell: base[1], TargetCell: protocol.TimetableCell{Subject: "수학"}, CommittedAt: "2026-02-01 00:00:00"}
	s1 := protocol.TimetableChangeRequest{ID: "S1", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved,
		SourceDate: w1, TargetDate: w3, RequesterID: "A", PartnerID: "B", SourceCell: base[0], TargetCell: base[1], CommittedAt: "2026-02-02 00:00:00"}
	// S2: S1이 반영됐다고 가정한 1주차 3교시 수학(B) ↔ 2주차 5교시 과학 → S1 보류라 1주차 3교시는 국어(A) → S2도 양쪽 보류
	s2src := base[1]
	s2src.Period = 3
	s2 := protocol.TimetableChangeRequest{ID: "S2", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved,
		SourceDate: w1, TargetDate: w2, RequesterID: "B", PartnerID: "D", SourceCell: s2src, TargetCell: base[2], CommittedAt: "2026-02-03 00:00:00"}
	reqs := []protocol.TimetableChangeRequest{s2, x, s1} // 저장 순서와 무관하게 확정 시각순 적용

	perWeek := map[string]map[string]protocol.OverlayHold{}
	weeks := map[string][]protocol.TimetableCell{}
	for _, w := range []string{w1, w2, w3} {
		h := map[string]protocol.OverlayHold{}
		weeks[w] = buildWeekCellsWithHolds(w, base, nil, reqs, nil, h)
		perWeek[w] = h
	}
	for _, w := range []string{w2, w3} {
		if !reflect.DeepEqual(perWeek[w1], perWeek[w]) {
			t.Fatalf("조회한 주마다 보류 판정이 다릅니다: %s=%v / %s=%v", w1, perWeek[w1], w, perWeek[w])
		}
	}
	if perWeek[w1]["S1"].Code != protocol.OverlayHoldParticipantMismatch || perWeek[w1]["S2"].Code != protocol.OverlayHoldParticipantMismatch {
		t.Fatalf("S1·S2 모두 보류되어야 합니다: %v", perWeek[w1])
	}
	if c := swapTestSlot(t, weeks[w1], w1, 3); c.Subject != "국어" || c.TeacherID != "A" {
		t.Fatalf("1주차 3교시는 원래 국어여야 합니다: %+v", c)
	}
	if c := swapTestSlot(t, weeks[w2], w2, 5); c.Subject != "과학" || c.TeacherID != "D" {
		t.Fatalf("2주차 5교시는 S2 보류로 원래 과학이어야 합니다(한쪽만 반영 금지): %+v", c)
	}
	if c := swapTestSlot(t, weeks[w3], w3, 4); c.Subject != "수학" || c.TeacherID != "C" {
		t.Fatalf("3주차 4교시는 대강(C)만 반영되어야 합니다: %+v", c)
	}
	if all := overlayHoldsFor(base, nil, reqs, nil); len(all) != 2 || all["S1"].Code != perWeek[w1]["S1"].Code || all["S2"].Code != perWeek[w1]["S2"].Code {
		t.Fatalf("전체 보류 계산이 주별 계산과 달라서는 안 됩니다: %v", all)
	}

	// X가 없으면 S1·S2 모두 반영(3주가 함께 맞물려 돌아감)
	h := map[string]protocol.OverlayHold{}
	ok1 := buildWeekCellsWithHolds(w1, base, nil, []protocol.TimetableChangeRequest{s1, s2}, nil, h)
	ok2 := buildWeekCellsWithHolds(w2, base, nil, []protocol.TimetableChangeRequest{s1, s2}, nil, h)
	if len(h) != 0 || swapTestSlot(t, ok1, w1, 3).Subject != "과학" || swapTestSlot(t, ok2, w2, 5).Subject != "수학" {
		t.Fatalf("맞물린 정상 교환은 모두 반영되어야 합니다: holds=%v w1=%+v w2=%+v", h, swapTestSlot(t, ok1, w1, 3), swapTestSlot(t, ok2, w2, 5))
	}
}

// TestCrossWeekSwapIntoBlockedSlotHeld는 승인 뒤 행사로 막힌 칸과의 주차 교환을 양쪽 모두 보류하는지 검증합니다.
// (이전: 막힌 칸의 수업이 다른 주로 옮겨져 한 과목은 늘고 다른 과목 수업은 막힌 칸에서 사라짐)
func TestCrossWeekSwapIntoBlockedSlotHeld(t *testing.T) {
	base := []protocol.TimetableCell{
		{ID: "k", DayOfWeek: 1, Period: 3, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "A"},
		{ID: "m", DayOfWeek: 1, Period: 4, ClassName: "1-1", Grade: 1, Subject: "수학", TeacherID: "B"},
	}
	w1, w2 := "2026-03-02", "2026-03-09"
	ev := protocol.SchoolEvent{ID: "e", Title: "체육대회", EventDate: w2, Status: protocol.StatusApproved, LinkType: protocol.EventLinkClassBlock, TargetGrades: []int{1}}
	s := protocol.TimetableChangeRequest{ID: "S", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved,
		SourceDate: w1, TargetDate: w2, RequesterID: "A", PartnerID: "B", SourceCell: base[0], TargetCell: base[1], CommittedAt: "2026-02-02 00:00:00"}
	for _, view := range []string{w1, w2} {
		h := map[string]protocol.OverlayHold{}
		week := buildWeekCellsWithHolds(view, base, nil, []protocol.TimetableChangeRequest{s}, []protocol.SchoolEvent{ev}, h)
		if h["S"].Code != protocol.OverlayHoldSourceBlocked || h["S"].Date != w2 {
			t.Fatalf("%s 조회: 막힌 칸과의 교환은 SOURCE_BLOCKED 보류여야 합니다: %v", view, h)
		}
		if view == w1 {
			if c := swapTestSlot(t, week, w1, 3); c.Subject != "국어" || c.TeacherID != "A" {
				t.Fatalf("1주차 칸은 바뀌면 안 됩니다: %+v", c)
			}
		} else if c := swapTestSlot(t, week, w2, 4); c.Subject != "수학" || c.BlockedBy != "체육대회" {
			t.Fatalf("막힌 칸은 원래 수업·행사 표시를 유지해야 합니다: %+v", c)
		}
	}
}

// TestPastOverlayHoldsNotRetroactivelyExcluded는 지난 날짜 보류가 집계에서 소급 제외되지 않고 확인 필요로만 표시되는지 검증합니다.
func TestPastOverlayHoldsNotRetroactivelyExcluded(t *testing.T) {
	reqs := []protocol.TimetableChangeRequest{
		{ID: "past", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved, TargetDate: "2026-03-02"},
		{ID: "pastBlocked", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved, TargetDate: "2026-03-02"},
		{ID: "today", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved, TargetDate: "2026-03-10"},
		{ID: "swapHalf", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved, SourceDate: "2026-03-03", TargetDate: "2026-03-17"},
		{ID: "future", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved, SourceDate: "2026-03-11", TargetDate: "2026-03-18"},
	}
	holds := map[string]protocol.OverlayHold{
		"past":        {RequestID: "past", Code: protocol.OverlayHoldParticipantMismatch},
		"pastBlocked": {RequestID: "pastBlocked", Code: protocol.OverlayHoldSourceBlocked},
		"today":       {RequestID: "today", Code: protocol.OverlayHoldNoSourceLesson},
		"swapHalf":    {RequestID: "swapHalf", Code: protocol.OverlayHoldLessonChanged, Date: "2026-03-17"},
		"future":      {RequestID: "future", Code: protocol.OverlayHoldNoSourceLesson},
	}
	markPastOverlayHolds(holds, reqs, "2026-03-10")
	// 한쪽만 지난 주차 교환(swapHalf)은 남은 쪽이 시간표에 반영되지 않으므로 집계에서 빼고 지난 쪽 확인 필요(PartialPast)로 표시
	want := map[string]bool{"past": true, "pastBlocked": false, "today": false, "swapHalf": false, "future": false}
	for id, review := range want {
		if holds[id].PastReview != review || overlayHoldExcluded(holds[id]) == review {
			t.Fatalf("%s: pastReview=%v 기대 %v (%+v)", id, holds[id].PastReview, review, holds[id])
		}
	}
	if !holds["swapHalf"].PartialPast || !holds["swapHalf"].HistoryMissing || !holds["past"].HistoryMissing || holds["future"].PartialPast {
		t.Fatalf("한쪽만 지난 교환·기록 없는 지난 건 표시가 올바르지 않습니다: %+v", holds)
	}
}

// TestOverlayHoldsPerformance는 많은 승인 요청(주차 교환 포함)에서도 보류 판정이 주마다 다시 계산되지 않고 빠른지 확인합니다.
// (이전: 주차 교환마다 상대 주를 처음부터 다시 만들어 3,000건에 수 초)
func TestOverlayHoldsPerformance(t *testing.T) {
	var base []protocol.TimetableCell
	for c := 1; c <= 30; c++ {
		for d := 1; d <= 5; d++ {
			for p := 1; p <= 7; p++ {
				base = append(base, protocol.TimetableCell{ID: fmt.Sprintf("c%d-%d-%d", c, d, p), DayOfWeek: d, Period: p,
					ClassName: fmt.Sprintf("1-%d", c), Grade: 1, Subject: fmt.Sprintf("S%d", (c+d+p)%9), TeacherID: fmt.Sprintf("T%d", (c*7+d*3+p)%60)})
			}
		}
	}
	start, _ := time.Parse("2006-01-02", "2026-03-02")
	var reqs []protocol.TimetableChangeRequest
	for i := 0; i < 3000; i++ {
		w := i % 18
		cell := base[(i*37)%len(base)]
		d := start.AddDate(0, 0, w*7+cell.DayOfWeek-1).Format("2006-01-02")
		rq := protocol.TimetableChangeRequest{ID: fmt.Sprintf("r%04d", i), Status: protocol.StatusApproved, CommittedAt: fmt.Sprintf("2026-02-01 %08d", i),
			RequesterID: cell.TeacherID, SourceCell: cell}
		if i%5 == 0 {
			other := base[(i*53)%len(base)]
			rq.RequestType, rq.SourceDate = "CROSS_WEEK_SWAP", d
			rq.TargetDate = start.AddDate(0, 0, ((w+3)%18)*7+other.DayOfWeek-1).Format("2006-01-02")
			rq.TargetCell, rq.PartnerID = other, other.TeacherID
		} else {
			rq.RequestType, rq.Scope, rq.TargetDate, rq.PartnerID = "SUBSTITUTE", "DATE_ONLY", d, "TX"
		}
		reqs = append(reqs, rq)
	}
	t0 := time.Now()
	overlayHoldsFor(base, nil, reqs, nil)
	heldMakeupIDs(base, nil, reqs, nil)
	buildEffectiveWeekCells("2026-03-09", base, nil, reqs, nil, nil)
	if el := time.Since(t0); el > 1500*time.Millisecond {
		t.Fatalf("보류 판정이 너무 느립니다: %v", el)
	}
}
