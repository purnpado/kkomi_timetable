package api_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
	"kkomi-timetable/server/internal/modules/timetable"
)

// EXACT_ID 일회성 대강의 반영 허용 원수업 교사 고정(substitution_source_binding.go) 회귀 테스트입니다.
// 기존 분반 대기 건의 잘못된 참여 교사(다른 분반 수업 교사)가 동의 기록에 남아 있어도, 그 교사가 나중에 고정 수업을 맡으면
// 동의 없이 대강이 반영되지 않고 보류되는지, 레거시 기록은 소급해 바뀌지 않는지 확인합니다.

// setSplitEnglishTeacher는 9-9 화요일 6교시 영어 분반(pc-el-b) 정규 교사를 바꿉니다(승인 뒤 교사 변경).
func setSplitEnglishTeacher(t *testing.T, app *api.ServerApp, teacherID string) {
	t.Helper()
	c := protocol.TimetableCell{ID: "pc-el-b", DayOfWeek: partDay, Period: 6, ClassName: "9-9", Grade: 3, Subject: "영어", TeacherID: teacherID, ElectiveGroup: "A"}
	if err := app.Store.SaveRecord("timetable_cells", c.ID, c); err != nil {
		t.Fatalf("영어 분반 교사 변경 실패: %v", err)
	}
}

// TestLegacySplitStaleParticipantCannotReceiveSubstitution은 옛 첫 칸 찾기로 수학 교사(t07)가 참여 교사·동의 맵에 남은
// 영어 분반 기존 대기 대강을 승인하면 반영 허용 범위가 실제 원수업 교사(t08)로만 고정되고, 이후 t07이 영어 분반을 맡아도
// 대강이 반영되지 않는지(동의 기록·참여 교사 목록은 그대로 보존), 재승인은 거부되어 고정 값이 바뀌지 않는지 검증합니다.
func TestLegacySplitStaleParticipantCannotReceiveSubstitution(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	pending := splitLegacyReq("treq-bind-stale", protocol.StatusStaging)
	if err := app.Store.SaveRecord("timetable_requests", pending.ID, pending); err != nil {
		t.Fatalf("기존 대기 자료 저장 실패: %v", err)
	}
	code, res := commitForgeReq(t, h, tokAdmin, pending.ID, false, "")
	if code != http.StatusOK {
		t.Fatalf("기존 대기 대강 승인 실패: %d", code)
	}
	b := res.SourceTeacherBinding
	if res.SourceSlotRule != timetable.SourceSlotRuleExactID || b == nil || b.LessonID != "pc-el-b" || !slices.Equal(b.TeacherIDs, []string{"t08"}) || b.ForceApproved || b.BoundAt == "" {
		t.Fatalf("반영 허용 교사가 실제 원수업 교사(t08)로 고정되어야 합니다: rule=%q binding=%+v", res.SourceSlotRule, b)
	}
	if !slices.Contains(res.VerifiedParticipantIDs, "t07") || !res.PartnerAgreements["t07"] {
		t.Fatalf("기존 참여 교사·동의 기록은 지우지 않아야 합니다: verified=%v agreements=%v", res.VerifiedParticipantIDs, res.PartnerAgreements)
	}
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-b"] != "t11" || got["pc-el-a"] != "t07" {
		t.Fatalf("승인 직후 대강은 영어 분반에만 반영되어야 합니다: %v", got)
	}
	setSplitEnglishTeacher(t, app, "t07") // 옛 참여 교사가 영어 분반을 맡음
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-b"] != "t07" {
		t.Fatalf("반영 허용 범위 밖 교사(t07) 수업은 대강으로 바뀌면 안 됩니다: %v", got)
	}
	setSplitEnglishTeacher(t, app, "t08") // 원래 교사로 돌아오면 다시 반영
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-b"] != "t11" {
		t.Fatalf("고정 범위 안 교사로 돌아오면 다시 반영되어야 합니다: %v", got)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, pending.ID, true, "재승인 시도"); code == http.StatusOK {
		t.Fatalf("이미 승인된 건의 재승인은 거부되어야 합니다")
	}
	if rq := loadReq(t, app, pending.ID); rq.SourceTeacherBinding == nil || !slices.Equal(rq.SourceTeacherBinding.TeacherIDs, []string{"t08"}) || rq.ForceApproved {
		t.Fatalf("재승인 시도는 고정 값·예외 확정 표시를 바꾸면 안 됩니다: %+v forced=%v", rq.SourceTeacherBinding, rq.ForceApproved)
	}
}

// TestExactIDApprovedWithoutBindingKeepsLegacyRule은 이 기록 도입 전에 승인된 EXACT_ID 대강(고정 기록 없음)은
// 소급해 바꾸지 않고 예전 결속 검사(참여 교사면 반영)를 그대로 쓰는지 검증합니다.
func TestExactIDApprovedWithoutBindingKeepsLegacyRule(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	old := splitLegacyReq("treq-bind-old", protocol.StatusApproved)
	old.SourceSlotRule = timetable.SourceSlotRuleExactID
	old.SourceCell.TeacherID = "t08"
	if err := app.Store.SaveRecord("timetable_requests", old.ID, old); err != nil {
		t.Fatalf("기존 승인 자료 저장 실패: %v", err)
	}
	setSplitEnglishTeacher(t, app, "t07")
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-b"] != "t11" {
		t.Fatalf("고정 기록 없는 기존 승인 건은 예전 검사 결과를 유지해야 합니다: %v", got)
	}
	if rq := loadReq(t, app, old.ID); rq.SourceTeacherBinding != nil {
		t.Fatalf("기존 승인 건에 고정 기록을 소급해 만들면 안 됩니다: %+v", rq.SourceTeacherBinding)
	}
}

// TestForcedCoTeacherBindingHoldsOutsideTeachers는 다른 교사 수업(t09+협력 t10) 대강을 원수업 교사 미동의로 예외 확정하면
// 반영 허용 범위가 그 시점 원수업 교사 전원(협력 포함)·예외 확정 표시로 고정되고, 협력 교사가 범위 밖 교사(참여 교사인 대강 교사 t11)로 바뀌면 보류되는지 검증합니다.
func TestForcedCoTeacherBindingHoldsOutsideTeachers(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	got := submitForgeReq(t, h, tokT06, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
		"partnerId": "t11", "partnerName": "대강", "sourceCell": partCell("pc-src", 1, "과학", "t09"),
		"targetCell": partCell("pc-src", 1, "과학", "t09"), "reason": "대리 신청",
	})
	if agreeAs(t, h, tokT11, got.ID) != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패")
	}
	code, res := commitForgeReq(t, h, tokAdmin, got.ID, true, "원수업 교사 출장")
	if code != http.StatusOK || !res.ForceApproved {
		t.Fatalf("예외 확정 실패: %d", code)
	}
	b := res.SourceTeacherBinding
	if b == nil || !b.ForceApproved || !sameSet(b.TeacherIDs, []string{"t09", "t10"}) {
		t.Fatalf("반영 허용 범위는 원수업 교사·협력 교사와 예외 확정 표시여야 합니다: %+v", b)
	}
	if teacherOfCell(t, h, tokAdmin, "pc-src") != "t11" {
		t.Fatalf("승인 직후 대강이 반영되어야 합니다")
	}
	moved := protocol.TimetableCell{ID: "pc-src", DayOfWeek: partDay, Period: 1, ClassName: "9-9", Grade: 3, Subject: "과학", TeacherID: "t09", CoTeacherID: "t11"}
	if err := app.Store.SaveRecord("timetable_cells", moved.ID, moved); err != nil {
		t.Fatalf("협력 교사 변경 실패: %v", err)
	}
	if got := teacherOfCell(t, h, tokAdmin, "pc-src"); got != "t09" {
		t.Fatalf("협력 교사가 범위 밖 교사(t11)로 바뀌면 대강을 반영하지 않아야 합니다: %s", got)
	}
}

// TestSubmittedSourceBindingIsDiscarded는 일과계·일반 교사가 신청 자료로 보낸 반영 허용 고정 값을 저장하지 않는지 검증합니다.
func TestSubmittedSourceBindingIsDiscarded(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	forged := map[string]interface{}{"lessonId": "pc-own", "teacherIds": []string{"t06", "t07", "t09"}, "boundAt": "2026-01-01 00:00:00"}
	for _, user := range []string{"t06", "timetable"} {
		tok := loginForToken(t, h, user, "1234")
		got := submitForgeReq(t, h, tok, map[string]interface{}{
			"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
			"requesterId": "t06", "requesterName": "강국어", "partnerId": "t11", "partnerName": "대강",
			"sourceCell": partCell("pc-own", 4, "국어", "t06"), "targetCell": partCell("pc-own", 4, "국어", "t06"),
			"reason": "위조 고정 값", "sourceTeacherBinding": forged,
		})
		if got.SourceTeacherBinding != nil || loadReq(t, app, got.ID).SourceTeacherBinding != nil {
			t.Fatalf("%s 신청의 고정 값은 저장되면 안 됩니다: %+v", user, got.SourceTeacherBinding)
		}
	}
}

func sameSet(a, b []string) bool {
	a, b = slices.Clone(a), slices.Clone(b)
	slices.Sort(a)
	slices.Sort(b)
	return slices.Equal(a, b)
}

// teacherOfCell은 partDate 주차 시간표에서 수업 id의 주 교사입니다.
func teacherOfCell(t *testing.T, h http.Handler, tok, id string) string {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/cells?weekStart="+partDate, tok, nil)
	var cells []protocol.TimetableCell
	if code != http.StatusOK || json.Unmarshal(raw, &cells) != nil {
		t.Fatalf("주차 시간표 조회 실패: %d", code)
	}
	for _, c := range cells {
		if c.ID == id && c.LessonDate == partDate {
			return c.TeacherID
		}
	}
	return ""
}
