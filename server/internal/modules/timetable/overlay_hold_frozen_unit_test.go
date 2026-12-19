package timetable

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestFrozenHoldPartialPastUnits는 한쪽만 지난 주차 교환의 기록 보류(frozen)가
//   - 지난 쪽 판정이 보류로 기록되면 남은(미래) 쪽도 반영하지 않고, 미래 쪽 기록도 보류로 이어 쓰며
//   - 보강 예상 시수(projectedClassHours) 계산에도 시간표 조회와 같게 반영되는지 단위 검증합니다.
func TestFrozenHoldPartialPastUnits(t *testing.T) {
	w1, w2 := "2026-11-02", "2026-11-09" // 월요일
	base := []protocol.TimetableCell{
		{ID: "p-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Subject: "국어", TeacherID: "a"},
		{ID: "p-2", DayOfWeek: 1, Period: 2, ClassName: "1-1", Subject: "수학", TeacherID: "b"},
	}
	cw := protocol.TimetableChangeRequest{ID: "cw", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved, SourceDate: w1, TargetDate: w2,
		RequesterID: "a", PartnerID: "b", SourceCell: base[0], TargetCell: base[1], CommittedAt: "1"}
	reqs := []protocol.TimetableChangeRequest{cw}
	today := "2026-11-04" // w1 쪽만 지남
	hist := map[string]overlayHoldRecord{"cw": {ID: "cw", Sides: map[string]overlayHoldSide{
		w1: {Held: true, Code: protocol.OverlayHoldParticipantMismatch, ObservedOn: "2026-11-01"},
		w2: {Held: true, Code: protocol.OverlayHoldParticipantMismatch, ObservedOn: "2026-11-01"},
	}}}
	frozen := frozenHoldsFrom(reqs, hist, today)
	if h, ok := frozen["cw"]; !ok || h.Date != w1 || !h.Recorded {
		t.Fatalf("지난 쪽이 보류로 기록된 교환은 확정 보류여야 합니다: %+v", frozen)
	}

	// 현재 상태로는 반영 가능하지만 기록 기준으로는 양쪽 미반영
	free := buildEffectiveWeekCells(w2, base, nil, reqs, nil, nil)
	kept := buildEffectiveWeekCells(w2, base, nil, reqs, nil, frozen)
	if i := findEffectiveSlot(free, "2026-11-09", "1-1", 2); i < 0 || free[i].Subject != "국어" {
		t.Fatalf("frozen 없이는 교환이 반영되는 상황이어야 합니다: %+v", free)
	}
	if i := findEffectiveSlot(kept, "2026-11-09", "1-1", 2); i < 0 || kept[i].Subject != "수학" || kept[i].TeacherID != "b" {
		t.Fatalf("기록 보류된 교환의 남은 쪽은 반영하면 안 됩니다: %+v", kept)
	}

	// 미래 쪽 판정은 기록 기준 보류로 계속 기록(지난 쪽은 고정)
	holds := overlayHoldsWith(base, nil, reqs, nil, hist, frozen, today)
	ups := overlayHoldHistoryUpdates(reqs, holds, hist, today, "now")
	if len(ups) != 0 {
		t.Fatalf("같은 보류 판정은 다시 기록하지 않아야 합니다: %+v", ups)
	}
	if h := holds["cw"]; !h.Recorded || h.PartialPast || h.PastReview || !overlayHoldExcluded(h) {
		t.Fatalf("기록 보류는 집계 제외 보류여야 합니다: %+v", h)
	}

	// 보강 예상 시수: 다음 주(w2)만 세면 frozen 기준 국어 1·수학 1, frozen 없이 세면 국어 2
	got, ok := projectedClassHours(w2, "2026-11-13", "1-1", base, nil, reqs, nil, "", "", frozen)
	if !ok || got["국어"] != 1 || got["수학"] != 1 {
		t.Fatalf("예상 시수는 시간표 조회와 같은 기록 기준이어야 합니다: %v ok=%v", got, ok)
	}
	if raw, _ := projectedClassHours(w2, "2026-11-13", "1-1", base, nil, reqs, nil, "", "", nil); raw["국어"] != 2 {
		t.Fatalf("frozen 없는 계산과 구분되어야 시험이 의미 있습니다: %v", raw)
	}
}
