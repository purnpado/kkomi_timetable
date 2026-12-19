package timetable

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestSubstitutionTargetsConsentedLesson은 대강 반영 시점 동의 결속 판정을 검증합니다(substitution_overlay_guard.go).
func TestSubstitutionTargetsConsentedLesson(t *testing.T) {
	coTaught := protocol.TimetableCell{ClassName: "9-9", Period: 1, TeacherID: "t09", CoTeacherID: "t10"}
	cases := []struct {
		name string
		slot protocol.TimetableCell
		rq   protocol.TimetableChangeRequest
		want bool
	}{
		{"본인 수업(주 교사)", coTaught, protocol.TimetableChangeRequest{RequesterID: "t09", PartnerID: "t11"}, true},
		{"본인 수업(협력 교사)", coTaught, protocol.TimetableChangeRequest{RequesterID: "t10", PartnerID: "t11"}, true},
		{"확인된 원수업 교사 전원 참여", coTaught, protocol.TimetableChangeRequest{RequesterID: "t06", PartnerID: "t11", VerifiedParticipantIDs: []string{"t09", "t10"}}, true},
		{"기존 자료: 신청 자료 원수업 교사가 참여", coTaught, protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", RequesterID: "t06", PartnerID: "t11",
			SourceCell: protocol.TimetableCell{TeacherID: "t09", CoTeacherID: "t10"}}, true},
		{"협력 교사 미참여", coTaught, protocol.TimetableChangeRequest{RequesterID: "t06", PartnerID: "t11", VerifiedParticipantIDs: []string{"t09"}}, false},
		{"빈 칸을 본인 수업이라 적은 신청이 다른 교사 수업에 적용", coTaught, protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", RequesterID: "t06", PartnerID: "t11",
			SourceCell: protocol.TimetableCell{TeacherID: "t06"}}, false},
		{"교사 없는 칸", protocol.TimetableCell{ClassName: "9-9", Period: 2}, protocol.TimetableChangeRequest{RequesterID: "t06", PartnerID: "t11"}, true},
	}
	for _, tc := range cases {
		if got := substitutionTargetsConsentedLesson(tc.slot, tc.rq); got != tc.want {
			t.Errorf("%s: got=%v want=%v", tc.name, got, tc.want)
		}
	}

	// 미반영 칸은 교사·과목을 바꾸지 않고 표시만 남김
	slot := coTaught
	slot.Subject = "과학"
	applySubstitutionOverlay(&slot, protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", RequesterID: "t06", PartnerID: "t11",
		SourceCell: protocol.TimetableCell{TeacherID: "t06"}, TargetCell: protocol.TimetableCell{Subject: "국어"}}, "[일일보강]")
	if slot.TeacherID != "t09" || slot.CoTeacherID != "t10" || slot.Subject != "과학" || slot.ChangeNote != substitutionOverlayNote {
		t.Fatalf("동의 결속 위반 대강은 칸을 바꾸지 않아야 합니다: %+v", slot)
	}
}
