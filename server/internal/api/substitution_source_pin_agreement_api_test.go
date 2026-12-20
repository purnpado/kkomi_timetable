package api_test

import (
	"net/http"
	"slices"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 일회성 대강 원수업 고정(pinSubstitutionSource)과 승인 때 참여 교사 재확인 순서 회귀 테스트입니다.
// 고정이 원수업 교사 값을 실제 칸 값으로 고친 뒤 기존 참여 교사를 계산하면, 신청 뒤 바뀐 원수업 교사가
// 이미 아는 교사로 보여 새 참여 교사 미동의 판정이 빠지던 문제를 막습니다(request_participants.go pinSourceOnApproveTx).

// changeOwnLessonTeacher는 9-9 화요일 4교시 국어 수업 교사를 t06에서 t09로 바꿉니다(신청 뒤 원수업 교사 변경).
func changeOwnLessonTeacher(t *testing.T, app *api.ServerApp) {
	t.Helper()
	changed := protocol.TimetableCell{ID: "pc-own", DayOfWeek: partDay, Period: 4, ClassName: "9-9", Grade: 3, Subject: "국어", TeacherID: "t09"}
	if err := app.Store.SaveRecord("timetable_cells", changed.ID, changed); err != nil {
		t.Fatalf("원수업 교사 변경 실패: %v", err)
	}
}

// TestLegacyPendingSubstituteTeacherChangeNeedsNewAgreement는 개별 동의 맵 없이 PartnerAgreed=true인 기존 대기 대강에서
// 신청 뒤 원수업 교사가 바뀌면 새 교사 동의 없이 일반 승인되지 않고, 예외 확정 때 새 교사가 미동의로 기록되는지 검증합니다.
func TestLegacyPendingSubstituteTeacherChangeNeedsNewAgreement(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	legacy := protocol.TimetableChangeRequest{
		ID: "treq-pin-legacy", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", SourceDate: partDate, TargetDate: partDate,
		RequesterID: "t06", RequesterName: "강국어", PartnerID: "t11", PartnerName: "대강", PartnerAgreed: true,
		SourceCell: protocol.TimetableCell{ID: "pc-own", ClassName: "9-9", DayOfWeek: partDay, Period: 4, Subject: "국어", TeacherID: "t06"},
		TargetCell: protocol.TimetableCell{ID: "pc-own", ClassName: "9-9", DayOfWeek: partDay, Period: 4, Subject: "국어", TeacherID: "t06"},
		Status:     protocol.StatusStaging, CreatedAt: "2026-12-01 09:00:00", Reason: "기존 대기",
	}
	if err := app.Store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 대기 자료 저장 실패: %v", err)
	}
	changeOwnLessonTeacher(t, app)

	if code, _ := commitForgeReq(t, h, tokAdmin, legacy.ID, false, ""); code == http.StatusOK {
		t.Fatalf("새 원수업 교사(t09) 동의 없이 일반 승인되면 안 됩니다")
	}
	if rq := loadReq(t, app, legacy.ID); rq.Status != protocol.StatusStaging {
		t.Fatalf("거부된 승인은 대기 상태를 유지해야 합니다: %s", rq.Status)
	}
	code, res := commitForgeReq(t, h, tokAdmin, legacy.ID, true, "교사 변경 확인")
	if code != http.StatusOK || !res.ForceApproved {
		t.Fatalf("사유 있는 예외 확정은 허용되어야 합니다: code=%d forced=%v", code, res.ForceApproved)
	}
	if v, ok := res.PartnerAgreements["t09"]; !ok || v {
		t.Fatalf("새 원수업 교사 t09는 미동의로 기록되어야 합니다: %v", res.PartnerAgreements)
	}
	if !res.PartnerAgreements["t11"] {
		t.Fatalf("기존 대강 교사 동의(전체 표시)는 유지되어야 합니다: %v", res.PartnerAgreements)
	}
	if !slices.Contains(res.VerifiedParticipantIDs, "t09") || res.SourceCell.TeacherID != "t09" || res.SourceSlotRule != timetable.SourceSlotRuleExactID {
		t.Fatalf("새 교사 확인·원수업 고정 기록 누락: verified=%v src=%s rule=%q", res.VerifiedParticipantIDs, res.SourceCell.TeacherID, res.SourceSlotRule)
	}
}

// TestNewSubstituteTeacherChangeForceRecordsNewTeacher는 개별 동의 기록이 있는 새 신청에서 신청 뒤 원수업 교사가 바뀌면
// 일반 승인은 거부되고, 예외 확정 때 새 교사가 확인된 참여 교사·미동의로 기록되는지 검증합니다.
func TestNewSubstituteTeacherChangeForceRecordsNewTeacher(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	got := submitForgeReq(t, h, tokT06, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
		"partnerId": "t11", "partnerName": "대강", "sourceCell": partCell("pc-own", 4, "국어", "t06"),
		"targetCell": partCell("pc-own", 4, "국어", "t06"), "reason": "연수",
	})
	if agreeAs(t, h, tokT11, got.ID) != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패")
	}
	changeOwnLessonTeacher(t, app)

	if code, _ := commitForgeReq(t, h, tokAdmin, got.ID, false, ""); code == http.StatusOK {
		t.Fatalf("새 원수업 교사(t09) 동의 없이 일반 승인되면 안 됩니다")
	}
	code, res := commitForgeReq(t, h, tokAdmin, got.ID, true, "교사 변경 확인")
	if code != http.StatusOK || !res.ForceApproved {
		t.Fatalf("사유 있는 예외 확정은 허용되어야 합니다: code=%d forced=%v", code, res.ForceApproved)
	}
	if v, ok := res.PartnerAgreements["t09"]; !ok || v {
		t.Fatalf("새 원수업 교사 t09는 미동의로 기록되어야 합니다: %v", res.PartnerAgreements)
	}
	if !res.PartnerAgreements["t11"] || !slices.Contains(res.VerifiedParticipantIDs, "t09") {
		t.Fatalf("대강 교사 동의 유지·새 교사 확인 기록 누락: agreements=%v verified=%v", res.PartnerAgreements, res.VerifiedParticipantIDs)
	}
}

// TestLegacySplitSubstituteMakeupCheckUsesPinnedSlot은 분반 칸 한 수업(수학)이 승인된 수업 대체 보강으로 바뀐 주에
// 다른 분반 수업(영어)의 기존 대기 대강(반영 칸 규칙 없음)을 승인할 때, 보강 덮어쓰기 검사가 예전 첫 칸(보강 칸)이 아니라
// 고정된 원수업 칸 기준으로 판정해 승인되고 보강은 유지되는지 검증합니다(pin을 checkMakeupOverwriteTx보다 먼저 수행).
func TestLegacySplitSubstituteMakeupCheckUsesPinnedSlot(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	mk := protocol.TimetableChangeRequest{
		ID: "treq-pin-split-mk", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, Scope: "DATE_ONLY",
		SourceDate: partDate, TargetDate: partDate, Status: protocol.StatusApproved, RequesterID: "t10", RequesterName: "보강교사",
		PartnerID: "t07", PartnerName: "수학", PartnerAgreed: true, Reason: "보강", CreatedAt: "2026-12-01 07:00:00", CommittedAt: "2026-12-01 07:30:00",
		SourceCell: protocol.TimetableCell{ID: "pc-el-a", ClassName: "9-9", Grade: 3, DayOfWeek: partDay, Period: 6, Subject: "수학", TeacherID: "t07"},
		TargetCell: protocol.TimetableCell{ClassName: "9-9", Grade: 3, DayOfWeek: partDay, Period: 6, Subject: "과학", TeacherID: "t10"},
	}
	if err := app.Store.SaveRecord("timetable_requests", mk.ID, mk); err != nil {
		t.Fatalf("승인 보강 저장 실패: %v", err)
	}
	if got := splitTeachers(t, h, tokAdmin); got["makeup-"+mk.ID] != "t10" || got["pc-el-b"] != "t08" {
		t.Fatalf("수업 대체 보강이 수학 분반 칸에 반영되어야 합니다: %v", got)
	}
	// 예전 기록이 보강 교사(t10)까지 참여 교사로 적어 둔 경우: 예전 첫 칸 찾기로 검사하면 보강 칸을 대강이 덮는 것으로 판정됨
	pending := splitLegacyReq("treq-pin-split-wait", protocol.StatusStaging)
	pending.VerifiedParticipantIDs = append(pending.VerifiedParticipantIDs, "t10")
	pending.PartnerAgreements["t10"] = true
	if err := app.Store.SaveRecord("timetable_requests", pending.ID, pending); err != nil {
		t.Fatalf("기존 대기 자료 저장 실패: %v", err)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, pending.ID, false, ""); code != http.StatusOK {
		t.Fatalf("영어 분반 기존 대기 대강은 보강 칸을 덮지 않으므로 승인되어야 합니다: %d", code)
	}
	if rq := loadReq(t, app, pending.ID); rq.SourceSlotRule != timetable.SourceSlotRuleExactID || rq.SourceCell.ID != "pc-el-b" {
		t.Fatalf("원수업 ID 칸으로 고정되어야 합니다: rule=%q src=%s", rq.SourceSlotRule, rq.SourceCell.ID)
	}
	if got := splitTeachers(t, h, tokAdmin); got["makeup-"+mk.ID] != "t10" || got["pc-el-b"] != "t11" {
		t.Fatalf("보강은 유지되고 대강은 영어 분반에만 반영되어야 합니다: %v", got)
	}
}
