package timetable

import (
	"slices"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestPendingRequestsTouchingSlotChainSteps는 승인 대기 신청 경고가 sourceCell·targetCell뿐 아니라 연쇄 교환 중간 단계의
// 칸 ID·출발/도착 칸까지 보고, 단계 날짜·정규(날짜 없는) 신청을 날짜·요일 기준으로 판정하는지 검증합니다.
func TestPendingRequestsTouchingSlotChainSteps(t *testing.T) {
	const date = "2026-11-16" // 월요일
	slot := pendingSlot{excludeID: "self", date: date, className: "1-4", period: 4, cellIDs: []string{"c-src", "", "c-reg"}}
	other := protocol.TimetableCell{ID: "x", ClassName: "9-9", Period: 1, DayOfWeek: 2}
	stg := func(id, src, tgt string, steps ...protocol.ChainSwapStep) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{ID: id, Status: protocol.StatusStaging, Scope: "DATE_ONLY", RequestType: "CHAIN",
			SourceDate: src, TargetDate: tgt, SourceCell: other, TargetCell: other, ChainSteps: steps}
	}
	step := func(n int, cellID, cls string, fromP int, fromDate string) protocol.ChainSwapStep {
		return protocol.ChainSwapStep{Step: n, CellID: cellID, ClassName: cls, FromDay: 1, FromPeriod: fromP, FromDate: fromDate, ToDay: 3, ToPeriod: 6}
	}
	reqs := []protocol.TimetableChangeRequest{
		// 중간 단계 칸 ID만 걸림(같은 날짜) → 경고
		stg("mid-id", date, date, step(1, "a", "9-9", 1, ""), step(2, "c-src", "9-9", 2, ""), step(3, "b", "9-9", 3, "")),
		// 정규 칸 ID(자동 생성 때 칸)만 중간 단계에 걸림 → 경고
		stg("mid-reg", date, date, step(1, "a", "9-9", 1, ""), step(2, "c-reg", "9-9", 2, ""), step(3, "b", "9-9", 3, "")),
		// 신청 날짜는 다르지만 중간 단계 출발 날짜가 그 날짜(여러 주 연쇄) → 경고
		stg("mid-date", "2026-11-17", "2026-11-17", step(1, "a", "9-9", 1, ""), step(2, "c-src", "9-9", 4, date), step(3, "b", "9-9", 3, "")),
		// 칸 ID 없이 중간 단계 출발 칸(학급·교시·요일)이 같음 → 경고
		stg("mid-slot", date, date, step(1, "a", "9-9", 1, ""), step(2, "", "1-4", 4, ""), step(3, "b", "9-9", 3, "")),
		// 같은 칸 ID라도 다른 주(날짜)의 연쇄 → 경고 없음
		stg("other-week", "2026-11-23", "2026-11-23", step(1, "a", "9-9", 1, ""), step(2, "c-src", "9-9", 2, "2026-11-23"), step(3, "b", "9-9", 3, "")),
		// 같은 날짜, 무관한 칸 → 경고 없음
		stg("unrelated", date, date, step(1, "a", "9-9", 1, ""), step(2, "b", "2-1", 4, ""), step(3, "c", "1-4", 5, "")),
		// 정규(날짜 없는) 신청이 같은 학급·교시·요일 → 경고, 요일이 다르면 경고 없음
		{ID: "perm-hit", Status: protocol.StatusStaging, RequestType: "MOVE", SourceCell: protocol.TimetableCell{ID: "p1", ClassName: "1-4", Period: 4, DayOfWeek: 1}},
		{ID: "perm-miss", Status: protocol.StatusStaging, RequestType: "MOVE", SourceCell: protocol.TimetableCell{ID: "p2", ClassName: "1-4", Period: 4, DayOfWeek: 2}},
		// 대기 아님·자기 자신 → 제외
		{ID: "approved", Status: protocol.StatusApproved, Scope: "DATE_ONLY", SourceDate: date, SourceCell: protocol.TimetableCell{ID: "c-src"}},
		{ID: "self", Status: protocol.StatusStaging, Scope: "DATE_ONLY", SourceDate: date, SourceCell: protocol.TimetableCell{ID: "c-src"}},
	}
	got := pendingRequestsTouchingSlot(slot, reqs)
	want := []string{"mid-date", "mid-id", "mid-reg", "mid-slot", "perm-hit"}
	if !slices.Equal(got, want) {
		t.Fatalf("승인 대기 경고 대상이 다릅니다: got %v want %v", got, want)
	}
}

// TestPendingRequestsOnMakeupSlotChainMiddle는 보강 취소 경고도 같은 공통 판정을 써서 중간 단계 칸 ID를 놓치지 않는지 확인합니다.
func TestPendingRequestsOnMakeupSlotChainMiddle(t *testing.T) {
	mk := protocol.TimetableChangeRequest{ID: "mk1", RequestType: "MAKEUP_CLASS", TargetDate: "2026-11-16",
		TargetCell: protocol.TimetableCell{ID: "mk-cell", ClassName: "1-4", Period: 7}}
	chain := protocol.TimetableChangeRequest{ID: "ch1", Status: protocol.StatusStaging, Scope: "DATE_ONLY", SourceDate: "2026-11-16", TargetDate: "2026-11-16",
		SourceCell: protocol.TimetableCell{ID: "x", ClassName: "9-9", Period: 1}, TargetCell: protocol.TimetableCell{ID: "y", ClassName: "9-9", Period: 2},
		ChainSteps: []protocol.ChainSwapStep{{Step: 1, CellID: "x"}, {Step: 2, CellID: "mk-cell"}, {Step: 3, CellID: "y"}}}
	if got := pendingRequestsOnMakeupSlot(mk, []protocol.TimetableChangeRequest{chain}); !slices.Equal(got, []string{"ch1"}) {
		t.Fatalf("보강 칸을 거치는 연쇄 대기 신청을 경고해야 합니다: %v", got)
	}
}
