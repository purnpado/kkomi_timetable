package timetable

import (
	"encoding/json"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestOverlayHoldUnits는 일회성 대강·주차 교환 반영 보류 판정을 단위 검증합니다(overlay_hold.go).
func TestOverlayHoldUnits(t *testing.T) {
	mon := "2026-11-02" // 월요일
	next := "2026-11-09"
	base := []protocol.TimetableCell{
		{ID: "u-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Subject: "국어", TeacherID: "a"},
		{ID: "u-2", DayOfWeek: 1, Period: 2, ClassName: "1-1", Subject: "수학", TeacherID: "b"},
	}
	ev := protocol.SchoolEvent{ID: "ev", Title: "체육대회", Status: protocol.StatusApproved, LinkType: protocol.EventLinkClassBlock,
		EventDate: mon, EndDate: mon, StartPeriod: 1, EndPeriod: 1, TargetClasses: []string{"1-1"}}
	sub := protocol.TimetableChangeRequest{ID: "s1", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved, TargetDate: mon,
		RequesterID: "a", PartnerID: "c", SourceCell: base[0], CommittedAt: "1"}

	// 1. 행사로 막힌 칸의 대강은 반영하지 않고 SOURCE_BLOCKED로 보류(행사 표시는 보존)
	holds := map[string]protocol.OverlayHold{}
	week := buildWeekCellsWithHolds(mon, base, nil, []protocol.TimetableChangeRequest{sub}, []protocol.SchoolEvent{ev}, holds)
	if h := holds["s1"]; h.Code != protocol.OverlayHoldSourceBlocked || h.Kind != protocol.OverlayHoldKindSubstitution {
		t.Fatalf("행사로 막힌 칸의 대강은 보류되어야 합니다: %+v", holds)
	}
	if idx := findEffectiveSlot(week, mon, "1-1", 1); idx < 0 || week[idx].TeacherID != "a" || !strings.Contains(week[idx].ChangeNote, "체육대회") {
		t.Fatalf("막힌 칸은 대강 교사로 바뀌지 않고 행사 표시를 유지해야 합니다: %+v", week)
	}

	// 2. 주차 교환: 상대 칸 교사가 승인 때 예외 확정된 참여 교사(d)로 바뀌었으면 신청 자료 사본이 아니라 실제 수업을 가져옴
	cw := protocol.TimetableChangeRequest{ID: "w1", RequestType: "CROSS_WEEK_SWAP", Status: protocol.StatusApproved, SourceDate: mon, TargetDate: next,
		RequesterID: "a", PartnerID: "b", SourceCell: base[0], TargetCell: base[1], VerifiedParticipantIDs: []string{"b", "d"}, CommittedAt: "2"}
	changed := append([]protocol.TimetableCell(nil), base...)
	changed[1].TeacherID = "d"
	holds = map[string]protocol.OverlayHold{}
	week = buildWeekCellsWithHolds(mon, changed, nil, []protocol.TimetableChangeRequest{cw}, nil, holds)
	if idx := findEffectiveSlot(week, mon, "1-1", 1); idx < 0 || week[idx].TeacherID != "d" || week[idx].Subject != "수학" || len(holds) != 0 {
		t.Fatalf("참여 교사로 바뀐 상대 수업은 실제 값으로 교환되어야 합니다: %+v / %+v", week, holds)
	}
	// 동의하지 않은 교사(e)로 바뀌면 양쪽 모두 보류
	changed[1].TeacherID = "e"
	holds = map[string]protocol.OverlayHold{}
	for _, wk := range []string{mon, next} {
		out := buildWeekCellsWithHolds(wk, changed, nil, []protocol.TimetableChangeRequest{cw}, nil, holds)
		for _, p := range []int{1, 2} {
			idx := findEffectiveSlot(out, DateForWeekday(wk, 1), "1-1", p)
			if idx < 0 || strings.Contains(out[idx].ChangeNote, "[주차교환↔") || out[idx].TeacherID != changed[p-1].TeacherID {
				t.Fatalf("보류된 주차 교환은 어느 주에서도 칸을 바꾸면 안 됩니다(%s %d교시): %+v", wk, p, out)
			}
		}
	}
	if h := holds["w1"]; h.Code != protocol.OverlayHoldParticipantMismatch || h.Date != next || strings.Join(h.ActualTeacherIDs, ",") != "e" {
		t.Fatalf("주차 교환 보류 사유가 올바르지 않습니다: %+v", holds)
	}
	// 과목이 바뀌어도 보류
	changed[1].TeacherID, changed[1].Subject = "b", "과학"
	holds = map[string]protocol.OverlayHold{}
	buildWeekCellsWithHolds(mon, changed, nil, []protocol.TimetableChangeRequest{cw}, nil, holds)
	if holds["w1"].Code != protocol.OverlayHoldLessonChanged {
		t.Fatalf("과목이 바뀐 주차 교환은 보류되어야 합니다: %+v", holds)
	}

	// 3. 기존 호출(buildEffectiveWeekCells)은 그대로 동작하고, 정상 교환은 신청 때와 같은 결과
	out := buildEffectiveWeekCells(mon, base, nil, []protocol.TimetableChangeRequest{cw}, nil, nil)
	if idx := findEffectiveSlot(out, mon, "1-1", 1); idx < 0 || out[idx].TeacherID != "b" || out[idx].Subject != "수학" {
		t.Fatalf("정상 주차 교환은 반영되어야 합니다: %+v", out)
	}

	// 4. 나이스 도우미 항목은 기존 요청 필드를 펼쳐 보내고 보류일 때만 overlayHold를 붙임(하위 호환)
	raw, _ := json.Marshal([]protocol.NEISHelperItem{{TimetableChangeRequest: sub}, {TimetableChangeRequest: cw, OverlayHold: &protocol.OverlayHold{RequestID: "w1", Code: "X"}}})
	var decoded []map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil || decoded[0]["id"] != "s1" || decoded[0]["requestType"] != "SUBSTITUTE" {
		t.Fatalf("나이스 도우미 항목은 요청 필드를 그대로 펼쳐야 합니다: %s", raw)
	}
	if _, ok := decoded[0]["overlayHold"]; ok {
		t.Fatalf("보류가 아니면 overlayHold가 없어야 합니다: %s", raw)
	}
	if h, ok := decoded[1]["overlayHold"].(map[string]any); !ok || h["code"] != "X" {
		t.Fatalf("보류 항목에는 overlayHold가 있어야 합니다: %s", raw)
	}
}
