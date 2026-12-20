package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 기존 대기 대강의 원수업이 승인 뒤 수업 대체 보강으로 바뀐 경우, 승인 때 동의 재확인이 보강 교사를 원수업 교사로 추가해
// 반영 결속 범위가 넓어진 뒤 예외 확정하면 보강 칸이 덮이던 결함의 회귀 테스트입니다(commit_tx.go 동의 재확인 뒤 보강 덮어쓰기 재검사).

// seedReplaceMakeupOnSplit은 9-9 화요일 6교시 수학 분반(pc-el-a, t07)을 과학 보강(t10)으로 바꾼 승인 수업 대체 보강을 저장합니다.
func seedReplaceMakeupOnSplit(t *testing.T, app *api.ServerApp) protocol.TimetableChangeRequest {
	t.Helper()
	mk := protocol.TimetableChangeRequest{
		ID: "treq-mf-mk", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, Scope: "DATE_ONLY",
		SourceDate: partDate, TargetDate: partDate, Status: protocol.StatusApproved, RequesterID: "t10", RequesterName: "보강교사",
		PartnerID: "t07", PartnerName: "수학", PartnerAgreed: true, Reason: "보강", CreatedAt: "2026-12-01 07:00:00", CommittedAt: "2026-12-01 07:30:00",
		SourceCell: protocol.TimetableCell{ID: "pc-el-a", ClassName: "9-9", Grade: 3, DayOfWeek: partDay, Period: 6, Subject: "수학", TeacherID: "t07"},
		TargetCell: protocol.TimetableCell{ClassName: "9-9", Grade: 3, DayOfWeek: partDay, Period: 6, Subject: "과학", TeacherID: "t10"},
	}
	if err := app.Store.SaveRecord("timetable_requests", mk.ID, mk); err != nil {
		t.Fatalf("승인 보강 저장 실패: %v", err)
	}
	return mk
}

// pendingSplitSub는 9-9 화요일 6교시 분반 수업 cellID를 대강하는 규칙 없는 기존 대기 대강입니다(대강 교사 t11 동의).
func pendingSplitSub(id, cellID, subject, teacher string) protocol.TimetableChangeRequest {
	return protocol.TimetableChangeRequest{
		ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", SourceDate: partDate, TargetDate: partDate,
		RequesterID: teacher, RequesterName: "원수업", PartnerID: "t11", PartnerName: "대강",
		PartnerAgreed: true, PartnerAgreements: map[string]bool{"t11": true},
		SourceCell: protocol.TimetableCell{ID: cellID, ClassName: "9-9", DayOfWeek: partDay, Period: 6, Subject: subject, TeacherID: teacher},
		TargetCell: protocol.TimetableCell{ID: cellID, ClassName: "9-9", DayOfWeek: partDay, Period: 6, Subject: subject, TeacherID: "t11"},
		Status:     protocol.StatusStaging, CreatedAt: "2026-11-30 08:00:00", Reason: "기존 대강",
	}
}

// TestPendingSubstituteCannotOverwriteReplaceMakeup은 보강으로 바뀐 원수업을 대강하는 기존 대기 건이 일반 승인·예외 확정·결근 대책 일괄 승인
// 어느 경로로도 승인 보강 칸을 덮지 못하고(409·대기 유지·저장 없음), 규칙 없는 기존 승인 대강 이력은 그대로 반영되는지 검증합니다.
func TestPendingSubstituteCannotOverwriteReplaceMakeup(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	mk := seedReplaceMakeupOnSplit(t, app)
	// 같은 날 3교시 영어(pc-third, t08)를 대강한 규칙 없는 기존 승인 대강(예전 칸 찾기로 반영되는 이력)
	history := protocol.TimetableChangeRequest{
		ID: "treq-mf-history", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", SourceDate: partDate, TargetDate: partDate,
		RequesterID: "t08", RequesterName: "영어", PartnerID: "t09", PartnerName: "대강", PartnerAgreed: true,
		SourceCell: protocol.TimetableCell{ID: "pc-third", ClassName: "9-9", DayOfWeek: partDay, Period: 3, Subject: "영어", TeacherID: "t08"},
		TargetCell: protocol.TimetableCell{ID: "pc-third", ClassName: "9-9", DayOfWeek: partDay, Period: 3, Subject: "영어", TeacherID: "t09"},
		Status:     protocol.StatusApproved, CreatedAt: "2026-11-20 08:00:00", CommittedAt: "2026-11-20 09:00:00", Reason: "기존 승인",
	}
	if err := app.Store.SaveRecord("timetable_requests", history.ID, history); err != nil {
		t.Fatalf("기존 승인 이력 저장 실패: %v", err)
	}
	makeupKey := "makeup-" + mk.ID
	before := splitTeachers(t, h, tokAdmin)
	if before[makeupKey] != "t10" {
		t.Fatalf("시작 상태에서 보강 칸이 적용되어 있어야 합니다: %v", before)
	}
	pending := pendingSplitSub("treq-mf-wait", "pc-el-a", "수학", "t07")
	if err := app.Store.SaveRecord("timetable_requests", pending.ID, pending); err != nil {
		t.Fatalf("기존 대기 대강 저장 실패: %v", err)
	}

	for _, force := range []bool{false, true} {
		code, _ := commitForgeReq(t, h, tokAdmin, pending.ID, force, "검토 재현")
		if code != http.StatusConflict {
			t.Fatalf("보강 칸을 덮는 대강 승인은 409여야 합니다(force=%v): %d", force, code)
		}
		if rq := loadReq(t, app, pending.ID); rq.Status != protocol.StatusStaging || rq.ForceApproved || rq.SourceSlotRule != "" {
			t.Fatalf("거부된 승인은 대기 자료를 바꾸지 않아야 합니다(force=%v): status=%s forced=%v rule=%q", force, rq.Status, rq.ForceApproved, rq.SourceSlotRule)
		}
		if got := splitTeachers(t, h, tokAdmin); got[makeupKey] != "t10" || got["pc-el-b"] != before["pc-el-b"] {
			t.Fatalf("거부 뒤 보강 칸·다른 분반이 그대로여야 합니다(force=%v): %v → %v", force, before, got)
		}
	}

	// 결근 대책 일괄 등록 즉시 승인도 같은 승인 경로(commitRequestTx): 전체 롤백·저장 없음
	countReqs := func() int {
		list, err := database.LoadCollection[protocol.TimetableChangeRequest](app.Store, "timetable_requests")
		if err != nil {
			t.Fatalf("신청 목록 조회 실패: %v", err)
		}
		return len(list)
	}
	n := countReqs()
	item := map[string]interface{}{"mode": "SUBSTITUTE", "sourceDate": partDate, "targetDate": partDate, "partnerId": "t11", "partnerName": "대강",
		"sourceCell": partCell("pc-el-a", 6, "수학", "t07"), "targetCell": partCell("pc-el-a", 6, "수학", "t07"), "reason": "결근 대강"}
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/absence-apply", tokAdmin, map[string]interface{}{
		"requesterId": "t07", "requesterName": "수학", "autoApprove": true, "items": []interface{}{item},
	})
	if code != http.StatusConflict {
		t.Fatalf("보강 칸을 덮는 일괄 즉시 승인은 409여야 합니다: %d %s", code, raw)
	}
	if got := countReqs(); got != n {
		t.Fatalf("실패한 일괄 등록이 저장되었습니다: %d → %d", n, got)
	}
	if got := splitTeachers(t, h, tokAdmin); got[makeupKey] != "t10" {
		t.Fatalf("일괄 승인 거부 뒤 보강 칸이 그대로여야 합니다: %v", got)
	}

	assertSlotTeacher(t, h, tokAdmin, 3, "pc-third", "t09") // 기존 승인 이력 반영 유지
	if rq := loadReq(t, app, history.ID); rq.Status != protocol.StatusApproved || rq.SourceSlotRule != "" || rq.CommittedAt != history.CommittedAt {
		t.Fatalf("기존 승인 대강 이력은 바뀌지 않아야 합니다: status=%s rule=%q at=%s", rq.Status, rq.SourceSlotRule, rq.CommittedAt)
	}
}

// TestPendingSplitSubstituteBesideMakeupApproves는 같은 칸의 다른 분반이 보강으로 바뀌었어도 보강과 무관한 분반 수업 대강은
// 일반 승인되어 그 분반에만 반영되고 보강 칸은 유지되는지 검증합니다.
func TestPendingSplitSubstituteBesideMakeupApproves(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	mk := seedReplaceMakeupOnSplit(t, app)
	pending := pendingSplitSub("treq-mf-ok", "pc-el-b", "영어", "t08")
	if err := app.Store.SaveRecord("timetable_requests", pending.ID, pending); err != nil {
		t.Fatalf("기존 대기 대강 저장 실패: %v", err)
	}
	code, res := commitForgeReq(t, h, tokAdmin, pending.ID, false, "")
	if code != http.StatusOK || res.ForceApproved || res.SourceSlotRule != timetable.SourceSlotRuleExactID || res.SourceCell.ID != "pc-el-b" {
		t.Fatalf("보강과 무관한 분반 대강은 일반 승인·원수업 고정되어야 합니다: code=%d forced=%v rule=%q src=%s", code, res.ForceApproved, res.SourceSlotRule, res.SourceCell.ID)
	}
	if got := splitTeachers(t, h, tokAdmin); got["makeup-"+mk.ID] != "t10" || got["pc-el-b"] != "t11" {
		t.Fatalf("영어 분반만 대강되고 보강 칸은 유지되어야 합니다: %v", got)
	}
	raw, _ := json.Marshal(res.VerifiedParticipantIDs)
	t.Logf("verified=%s agreements=%v", raw, res.PartnerAgreements)
}
