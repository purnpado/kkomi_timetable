package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/api"
)

// seedSameDayLinkedMakeup은 타교과 미인정 대강 1건과, 그 대강에 연결된 오늘 날짜 승인 보강(빈 교시) 1건을 만듭니다.
func seedSameDayLinkedMakeup(t *testing.T, app *api.ServerApp, h http.Handler, tok, mkID string) protocol.TimetableChangeRequest {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-16", "targetDate": "2026-11-16",
		"requesterId": "t06", "requesterName": "국어교사", "partnerId": "t07", "partnerName": "조수학",
		"sourceCell": map[string]interface{}{"id": "c-sdl-sub-" + mkID, "className": "9-9", "dayOfWeek": 1, "period": 3, "subject": "국어", "teacherId": "t06"},
		"reason":     "출장", "autoApprove": true, "forceApproved": true, "forceApproveReason": "긴급 대리 처리",
	})
	var sub protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &sub); err != nil || code != http.StatusOK || sub.CreditDecision == nil || sub.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 반영 실패: %d %s", code, raw)
	}
	mk := protocol.TimetableChangeRequest{
		ID: mkID, RequestType: "MAKEUP_CLASS", Scope: "DATE_ONLY", Status: protocol.StatusApproved, CommittedAt: "2026-01-01 09:00:00",
		TargetDate: time.Now().Format("2006-01-02"), RequesterID: "t06", RequesterName: "국어교사", Reason: "결손 보강",
		TargetCell:           protocol.TimetableCell{ClassName: "9-9", Grade: 9, Period: 7, Subject: "국어", TeacherID: "t06"},
		LinkedSubstitutionID: sub.ID,
	}
	if err := app.Store.SaveRecord("timetable_requests", mk.ID, mk); err != nil {
		t.Fatalf("보강 저장 실패: %v", err)
	}
	return sub
}

func loadReqForTest(t *testing.T, app *api.ServerApp, id string) protocol.TimetableChangeRequest {
	t.Helper()
	rq, err := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", id)
	if err != nil || rq == nil {
		t.Fatalf("요청(%s) 조회 실패: %v", id, err)
	}
	return *rq
}

// TestLinkedMakeupSameDayConfirmCreditAPI는 대강 인정 사후 변경(/api/timetable/requests/credit)에서
// 당일 승인 연결 보강을 CANCEL할 때 보강별 실제 미실시 확인(confirmSameDayNotHeldMakeupIds)을 강제하는지
// 실제 MariaDB 기반 API로 확인합니다(누락 409·대상 아님 400·전체 롤백·이력 기록·조회 표시).
func TestLinkedMakeupSameDayConfirmCreditAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	const mkID = "req-sdl-credit-mk"
	sub := seedSameDayLinkedMakeup(t, app, h, tok, mkID)

	// 조회: 당일·확인 필요 표시
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id="+sub.ID, tok, nil)
	var view protocol.SubstitutionCreditView
	if err := json.Unmarshal(raw, &view); err != nil || code != http.StatusOK || len(view.LinkedMakeups) != 1 ||
		!view.LinkedMakeups[0].SameDay || !view.LinkedMakeups[0].SameDayConfirmRequired || !view.MakeupDecisionRequired {
		t.Fatalf("연결 보강 조회에 당일·확인 필요 표시가 있어야 합니다: %d %s", code, raw)
	}
	assertUntouched := func(label string) {
		t.Helper()
		mk, s := loadReqForTest(t, app, mkID), loadReqForTest(t, app, sub.ID)
		if mk.Status != protocol.StatusApproved || len(mk.MakeupLinkHistory) != 0 || len(s.CreditHistory) != 1 || s.CreditDecision == nil || s.CreditDecision.Credited {
			t.Fatalf("%s: 거부 시 보강·대강 인정 변경이 모두 롤백되어야 합니다: mk=%+v sub=%+v", label, mk, s)
		}
	}
	post := func(extra map[string]interface{}) (int, []byte) {
		body := map[string]interface{}{"requestId": sub.ID, "creditMode": "CREDIT", "creditReason": "학습지 자율학습 확인"}
		for k, v := range extra {
			body[k] = v
		}
		return doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tok, body)
	}

	// 1. 확인값 없이 당일 CANCEL → 409
	code, raw = post(map[string]interface{}{"makeupActions": map[string]string{mkID: "CANCEL"}})
	if code != http.StatusConflict || !strings.Contains(string(raw), "confirmSameDayNotHeldMakeupIds") || !strings.Contains(string(raw), mkID) {
		t.Fatalf("당일 연동 취소에 확인값이 없으면 409여야 합니다: %d %s", code, raw)
	}
	assertUntouched("확인 누락")
	// 2. 다른 보강 ID만 확인 → 여전히 409(보강별 확인)
	code, raw = post(map[string]interface{}{"makeupActions": map[string]string{mkID: "CANCEL"}, "confirmSameDayNotHeldMakeupIds": []string{"req-sdl-other"}})
	if code != http.StatusConflict {
		t.Fatalf("해당 보강의 확인이 없으면 409여야 합니다: %d %s", code, raw)
	}
	assertUntouched("다른 ID 확인")
	// 3. KEEP인데 확인값을 보냄 → 400(취소 대상 아님)
	code, raw = post(map[string]interface{}{"makeupActions": map[string]string{mkID: "KEEP"}, "confirmSameDayNotHeldMakeupIds": []string{mkID}})
	if code != http.StatusBadRequest {
		t.Fatalf("CANCEL 대상이 아닌 보강의 확인값은 400이어야 합니다: %d %s", code, raw)
	}
	assertUntouched("KEEP 확인값")
	// 4. 확인값과 함께 CANCEL → 200, 이력에 당일·확인 기록
	code, raw = post(map[string]interface{}{"makeupActions": map[string]string{mkID: "CANCEL"}, "confirmSameDayNotHeldMakeupIds": []string{mkID}})
	var res struct {
		MakeupLinkResult protocol.MakeupLinkResult `json:"makeupLinkResult"`
	}
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || len(res.MakeupLinkResult.CancelledMakeupIDs) != 1 {
		t.Fatalf("확인한 당일 연동 취소는 성공해야 합니다: %d %s", code, raw)
	}
	mk := loadReqForTest(t, app, mkID)
	if mk.Status != protocol.StatusCancelled || len(mk.MakeupLinkHistory) != 1 {
		t.Fatalf("연동 취소가 기록되어야 합니다: %+v", mk)
	}
	if d := mk.MakeupLinkHistory[0]; d.Action != protocol.MakeupLinkActionCancel || !d.SameDay || !d.SameDayNotHeldConfirmed || d.Origin != protocol.MakeupLinkOriginCreditChange {
		t.Fatalf("이력에 당일 취소·실제 미실시 확인이 남아야 합니다: %+v", d)
	}
}

// TestLinkedMakeupSameDayConfirmPolicyAPI는 학교 정책 변경(/api/timetable/requests/credit/policy)의 APPLY 연동 취소에서도
// 당일 승인 보강의 실제 미실시 확인을 강제하고, 누락 시 설정·인정 변경까지 전부 롤백하는지 확인합니다.
func TestLinkedMakeupSameDayConfirmPolicyAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	const mkID = "req-sdl-policy-mk"
	sub := seedSameDayLinkedMakeup(t, app, h, tok, mkID)

	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit/policy?crossSubjectSubCredit=true", tok, nil)
	var imp protocol.SubstitutionCreditPolicyImpact
	if err := json.Unmarshal(raw, &imp); err != nil || code != http.StatusOK {
		t.Fatalf("정책 영향 미리보기 실패: %d %s", code, raw)
	}
	found := false
	for _, it := range imp.Items {
		for _, lm := range it.LinkedMakeups {
			if lm.RequestID == mkID {
				found = lm.SameDay && lm.SameDayConfirmRequired
			}
		}
	}
	if !found {
		t.Fatalf("정책 미리보기의 연결 보강에 당일·확인 필요 표시가 있어야 합니다: %s", raw)
	}
	body := map[string]interface{}{"crossSubjectSubCredit": true, "defaultAction": "APPLY", "reason": "내규 변경",
		"impactToken": imp.ImpactToken, "makeupActions": map[string]string{mkID: "CANCEL"}}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit/policy", tok, body); code != http.StatusConflict ||
		!strings.Contains(string(raw), "confirmSameDayNotHeldMakeupIds") {
		t.Fatalf("정책 변경의 당일 연동 취소도 확인값이 없으면 409여야 합니다: %d %s", code, raw)
	}
	if mk, s := loadReqForTest(t, app, mkID), loadReqForTest(t, app, sub.ID); mk.Status != protocol.StatusApproved || len(mk.MakeupLinkHistory) != 0 ||
		len(s.CreditHistory) != 1 || s.CreditDecision == nil || s.CreditDecision.Credited {
		t.Fatalf("409 거부 시 보강·대강 인정이 롤백되어야 합니다: mk=%+v sub=%+v", mk, s)
	}
	if cfg, _ := app.Timetable.GetSchoolConfig(); cfg.CrossSubjectSubCredit {
		t.Fatal("409 거부 시 학교 설정도 롤백되어야 합니다")
	}
	body["confirmSameDayNotHeldMakeupIds"] = []string{mkID, "req-sdl-unrelated"}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit/policy", tok, body); code != http.StatusBadRequest {
		t.Fatalf("취소 대상이 아닌 확인 ID가 섞이면 400이어야 합니다: %d %s", code, raw)
	}
	body["confirmSameDayNotHeldMakeupIds"] = []string{mkID}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit/policy", tok, body)
	var res protocol.SubstitutionCreditPolicyChangeResult
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || len(res.CancelledMakeupIDs) != 1 || res.CancelledMakeupIDs[0] != mkID {
		t.Fatalf("확인한 정책 변경 연동 취소는 성공해야 합니다: %d %s", code, raw)
	}
	mk := loadReqForTest(t, app, mkID)
	if mk.Status != protocol.StatusCancelled || len(mk.MakeupLinkHistory) != 1 || !mk.MakeupLinkHistory[0].SameDay ||
		!mk.MakeupLinkHistory[0].SameDayNotHeldConfirmed || mk.MakeupLinkHistory[0].Origin != protocol.MakeupLinkOriginPolicyApply {
		t.Fatalf("정책 변경 연동 취소 이력에 당일·확인 기록이 남아야 합니다: %+v", mk.MakeupLinkHistory)
	}
}
