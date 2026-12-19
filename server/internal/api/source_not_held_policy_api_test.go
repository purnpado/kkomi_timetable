package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestSourceNotHeldPolicyAPI는 원수업 미실시 원장 반영 방식 API의 권한(일과계만)·입력(400)·확인값/같은 방식(409)·성공과
// 일반 원장 설정 저장의 방식 변경 거부(409), 원장 API 반영, 없는 결손 보충완료 거부(409)를 실제 MariaDB 기반으로 확인합니다.
func TestSourceNotHeldPolicyAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	const path = "/api/timetable/ledger/source-not-held-policy"

	d := time.Now().AddDate(0, 0, -21)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	src := protocol.TimetableCell{ID: "c-snl-api", ClassName: "1-1", Grade: 1, DayOfWeek: 1, Period: 9, Subject: "과학", TeacherID: "t07"}
	if err := app.Store.SaveRecord("timetable_cells", src.ID, src); err != nil { // 원수업 칸(현재 시간표에 있어야 차감 대상)
		t.Fatalf("원수업 칸 저장 실패: %v", err)
	}
	rq := protocol.TimetableChangeRequest{
		ID: "req-snl-api", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, Scope: "DATE_ONLY",
		TargetDate: d.Format("2006-01-02"), Status: protocol.StatusNotHeld, RequesterID: "t06", PartnerID: "t07", SourceCell: src, Reason: "보강",
		TargetCell:         protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: 9, Subject: "국어", TeacherID: "t06"},
		SourceLessonResult: protocol.SourceLessonNotHeld,
		SourceLessonHistory: []protocol.SourceLessonConfirmation{{Action: protocol.SourceLessonNotHeld, NewResult: protocol.SourceLessonNotHeld,
			Reason: "자습", DecidedAt: "2026-01-01 10:00:00"}},
	}
	if err := app.Store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
		t.Fatalf("미실시 보강 저장 실패: %v", err)
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, path, tokTeacher, nil); code != http.StatusForbidden {
		t.Fatalf("일반 교사 미리보기는 403이어야 합니다: %d", code)
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, path+"?mode=MAYBE", tokAdmin, nil); code != http.StatusBadRequest {
		t.Fatalf("알 수 없는 방식은 400이어야 합니다: %d", code)
	}
	code, raw := doRecorderReq(t, h, http.MethodGet, path+"?mode=DEDUCT_WITH_DEBT", tokAdmin, nil)
	var imp protocol.SourceNotHeldPolicyImpact
	if err := json.Unmarshal(raw, &imp); err != nil || code != http.StatusOK || imp.CurrentMode != protocol.SourceNotHeldLedgerReference ||
		len(imp.Items) != 1 || imp.ImpactKey == "" || imp.DebtCountDelta != 1 || imp.Items[0].DebtID != protocol.SourceNotHeldDebtPrefix+"req-snl-api-1" {
		t.Fatalf("미리보기 응답이 이상합니다: %d %s", code, raw)
	}
	body := func(mode, reason, key string) map[string]string {
		return map[string]string{"mode": mode, "reason": reason, "impactKey": key}
	}
	cases := []struct {
		name string
		tok  string
		body map[string]string
		want int
	}{
		{"일반 교사", tokTeacher, body("DEDUCT_WITH_DEBT", "x", imp.ImpactKey), http.StatusForbidden},
		{"사유 없음", tokAdmin, body("DEDUCT_WITH_DEBT", " ", imp.ImpactKey), http.StatusBadRequest},
		{"확인값 다름", tokAdmin, body("DEDUCT_WITH_DEBT", "x", "stale"), http.StatusConflict},
		{"같은 방식", tokAdmin, body("REFERENCE", "x", imp.ImpactKey), http.StatusConflict},
	}
	for _, c := range cases {
		if code, raw := doRecorderReq(t, h, http.MethodPost, path, c.tok, c.body); code != c.want {
			t.Fatalf("%s: %d이어야 합니다: %d %s", c.name, c.want, code, raw)
		}
	}
	// 일반 원장 설정 저장으로 방식 변경은 409, 방식 값을 빼면 기존 값 유지
	cfgBody := map[string]interface{}{"semesterName": "2026학년도 2학기", "totalWeeks": 17, "minRatioPct": 95, "includeCurrent": true, "sourceNotHeldLedgerMode": "DEDUCT"}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/config", tokAdmin, cfgBody); code != http.StatusConflict {
		t.Fatalf("일반 설정으로 방식 변경은 409여야 합니다: %d %s", code, raw)
	}
	delete(cfgBody, "sourceNotHeldLedgerMode")
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/config", tokAdmin, cfgBody); code != http.StatusOK {
		t.Fatalf("방식 값 없는 일반 설정 저장은 성공해야 합니다: %d %s", code, raw)
	}

	code, raw = doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("DEDUCT_WITH_DEBT", "학교 결정", imp.ImpactKey))
	var res protocol.SourceNotHeldPolicyChangeResult
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || res.Config.SourceNotHeldLedgerMode != protocol.SourceNotHeldLedgerDeductDebt ||
		res.Change.DeductedCount != 1 || res.Change.DecidedBy == "" {
		t.Fatalf("방식 변경 응답이 이상합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/ledger", tokAdmin, nil)
	var rep protocol.SemesterLedgerReport
	if err := json.Unmarshal(raw, &rep); err != nil || code != http.StatusOK || rep.SourceNotHeldLedgerMode != protocol.SourceNotHeldLedgerDeductDebt ||
		rep.Summary["makeupNotHeldSourceDeductedCount"] != 1 || rep.Summary["makeupNotHeldSourceDebtCount"] != 1 {
		t.Fatalf("원장에 반영 방식이 적용되어야 합니다: %d %+v", code, rep.Summary)
	}
	debt := "/api/timetable/ledger/debt"
	if code, raw := doRecorderReq(t, h, http.MethodPost, debt, tokAdmin, map[string]interface{}{"debtId": protocol.SourceNotHeldDebtPrefix + "req-snl-api-0", "resolved": true}); code != http.StatusConflict {
		t.Fatalf("현재 원장에 없는 원수업 결손 보충완료는 409여야 합니다: %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, debt, tokAdmin, map[string]interface{}{"debtId": protocol.SourceNotHeldDebtPrefix + "req-snl-api-1", "resolved": true}); code != http.StatusOK {
		t.Fatalf("현재 원수업 결손 보충완료는 성공해야 합니다: %d %s", code, raw)
	}
}
