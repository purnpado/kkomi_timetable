package timetable

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestOverlayHoldSameDayUnits는 판정 기록의 당일 전환(AppliedSameDay) 규칙을 단위 검증합니다.
//   - 당일 반영→보류 전환, 전날까지 승인됐는데 기록 없이 당일 처음 보류: 당일 전환
//   - 날짜 전 보류 전환, 당일 승인과 동시에 보류: 일반 보류(확정 가능)
//   - 당일 전환 쪽은 날짜가 지나도 확정 보류(frozen)로 쓰지 않음
func TestOverlayHoldSameDayUnits(t *testing.T) {
	day := "2026-11-03"
	sub := func(id, committed string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved,
			TargetDate: day, SourceDate: day, SourceCell: protocol.TimetableCell{ClassName: "1-1", Period: 1, DayOfWeek: 2}, CommittedAt: committed}
	}
	reqs := []protocol.TimetableChangeRequest{sub("flip", "2026-11-01 09:00:00"), sub("prior", "2026-11-01 09:00:00"),
		sub("nohist-old", "2026-11-01 09:00:00"), sub("nohist-today", day+" 08:00:00")}
	hist := map[string]overlayHoldRecord{
		"flip":  {ID: "flip", Sides: map[string]overlayHoldSide{day: {Held: false, ObservedOn: "2026-11-01"}}},
		"prior": {ID: "prior", Sides: map[string]overlayHoldSide{day: {Held: true, Code: protocol.OverlayHoldNoSourceLesson, ObservedOn: "2026-11-02"}}},
	}
	holds := map[string]protocol.OverlayHold{}
	for _, rq := range reqs {
		holds[rq.ID] = protocol.OverlayHold{RequestID: rq.ID, Code: protocol.OverlayHoldNoSourceLesson}
	}
	got := map[string]overlayHoldSide{}
	for _, rec := range overlayHoldHistoryUpdates(reqs, holds, hist, day, "now") {
		got[rec.ID] = rec.Sides[day]
	}
	if !got["flip"].AppliedSameDay || !got["nohist-old"].AppliedSameDay || got["nohist-today"].AppliedSameDay {
		t.Fatalf("당일 전환 판정이 올바르지 않습니다: %+v", got)
	}
	if _, changed := got["prior"]; changed {
		t.Fatalf("날짜 전 보류 기록은 바뀌면 안 됩니다: %+v", got["prior"])
	}
	// 당일 전환 표시는 같은 날 코드가 바뀌어도 유지
	hist["flip"] = overlayHoldRecord{ID: "flip", Sides: map[string]overlayHoldSide{day: got["flip"]}}
	holds["flip"] = protocol.OverlayHold{RequestID: "flip", Code: protocol.OverlayHoldParticipantMismatch}
	for _, rec := range overlayHoldHistoryUpdates(reqs[:1], holds, hist, day, "now") {
		if side := rec.Sides[day]; !side.AppliedSameDay || side.Code != protocol.OverlayHoldParticipantMismatch {
			t.Fatalf("같은 날 사유가 바뀌어도 당일 전환 표시는 유지해야 합니다: %+v", side)
		}
	}
	// 날짜가 지난 뒤: 당일 전환 쪽은 확정 보류가 아니고, 현재 계산이 보류면 집계 유지 + 확인 필요
	next := "2026-11-04"
	hist["flip"] = overlayHoldRecord{ID: "flip", Sides: map[string]overlayHoldSide{day: got["flip"]}}
	if fz := frozenHoldsFrom(reqs, hist, next); len(fz) != 1 || fz["prior"].RequestID != "prior" {
		t.Fatalf("당일 전환 쪽은 확정 보류로 쓰면 안 됩니다: %+v", fz)
	}
	cur := map[string]protocol.OverlayHold{"flip": {RequestID: "flip", Code: protocol.OverlayHoldSourceBlocked}}
	settlePastOverlayHolds(cur, reqs, hist, next)
	if h := cur["flip"]; !h.PastReview || !h.Recorded || overlayHoldExcluded(h) {
		t.Fatalf("당일 전환 건은 행사로 막혀도 확인 필요(집계 유지)여야 합니다: %+v", h)
	}
}
