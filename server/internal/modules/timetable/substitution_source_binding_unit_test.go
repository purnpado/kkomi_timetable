package timetable

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestSourceBindingAllows는 승인 때 고정한 반영 허용 범위 판정(고정 없음·빈 범위·협력 교사·교사 없는 칸)을 검증합니다.
func TestSourceBindingAllows(t *testing.T) {
	slot := protocol.TimetableCell{ID: "c1", TeacherID: "t1", CoTeacherIDs: []string{"t2"}}
	cases := []struct {
		name    string
		binding *protocol.SubstitutionSourceBinding
		slot    protocol.TimetableCell
		want    bool
	}{
		{"고정 기록 없는 기존 승인 건은 예전 검사만", nil, slot, true},
		{"원수업 교사·협력 교사 모두 범위 안", &protocol.SubstitutionSourceBinding{TeacherIDs: []string{"t1", "t2"}}, slot, true},
		{"협력 교사가 범위 밖", &protocol.SubstitutionSourceBinding{TeacherIDs: []string{"t1"}}, slot, false},
		{"승인 때 칸이 비어 빈 범위면 나중 수업은 보류", &protocol.SubstitutionSourceBinding{}, slot, false},
		{"교사 없는 칸은 바꿀 교사가 없어 통과", &protocol.SubstitutionSourceBinding{}, protocol.TimetableCell{ID: "c2"}, true},
	}
	for _, tc := range cases {
		rq := protocol.TimetableChangeRequest{SourceTeacherBinding: tc.binding}
		if got := sourceBindingAllows(tc.slot, rq); got != tc.want {
			t.Errorf("%s: got %v want %v", tc.name, got, tc.want)
		}
	}
	exact := protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", SourceSlotRule: SourceSlotRuleExactID}
	if !needsSourceBinding(exact) {
		t.Fatalf("EXACT_ID 일회성 대강은 승인 때 고정 대상입니다")
	}
	for _, rq := range []protocol.TimetableChangeRequest{
		{RequestType: "SUBSTITUTE", Scope: "DATE_ONLY"},                                          // 규칙 없는 기존 기록
		{RequestType: "SUBSTITUTE", SourceSlotRule: SourceSlotRuleExactID},                       // 정규 대강
		{RequestType: "SWAP", Scope: "DATE_ONLY", SourceSlotRule: SourceSlotRuleExactID},         // 교환
		{RequestType: "MAKEUP_CLASS", Scope: "DATE_ONLY", SourceSlotRule: SourceSlotRuleExactID}, // 보강
	} {
		if needsSourceBinding(rq) {
			t.Fatalf("고정 대상이 아니어야 합니다: %+v", rq)
		}
	}
}
