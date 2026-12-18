package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestSubstitutionCreditPolicyAPI는 타교과 대강 인정 설정 변경의 영향 미리보기·선택 반영 API와
// 일반 학교 설정 저장의 조용한 소급 차단(409)을 검증합니다.
func TestSubstitutionCreditPolicyAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	tokKor := loginForToken(t, h, "t06", "1234")

	// 일반 기준(타교과 미인정)으로 즉시 반영된 타교과 대강 1건
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-23", "targetDate": "2026-11-23",
		"requesterId": "t02", "requesterName": "이수업", "partnerId": "t07", "partnerName": "조수학",
		"sourceCell": map[string]interface{}{"id": "c-pl-api", "className": "1-3", "dayOfWeek": 1, "period": 3, "subject": "국어", "teacherId": "t06"},
		"reason":     "출장", "autoApprove": true, "forceApproved": true, "forceApproveReason": "긴급 대리 처리",
	})
	var created protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &created)
	if code != http.StatusOK || created.Status != protocol.StatusApproved || created.CreditDecision == nil || created.CreditDecision.Credited {
		t.Fatalf("일반 기준 대강 반영 실패: %d %s", code, raw)
	}

	// 1. 일반 학교 설정 저장으로 타교과 인정을 켜면 409, 설정은 그대로
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/config", tokAdmin, nil)
	var cfg map[string]interface{}
	if code != http.StatusOK || json.Unmarshal(raw, &cfg) != nil {
		t.Fatalf("학교 설정 조회 실패: %d %s", code, raw)
	}
	cfg["crossSubjectSubCredit"] = true
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/config", tokAdmin, cfg); code != http.StatusConflict {
		t.Fatalf("영향 있는 설정 변경은 409여야 합니다: %d %s", code, raw)
	}

	// 2. 영향 미리보기는 일과계만
	if code, _ = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit/policy", tokKor, nil); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 영향 미리보기는 403이어야 합니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit/policy?crossSubjectSubCredit=true", tokAdmin, nil)
	var imp protocol.SubstitutionCreditPolicyImpact
	_ = json.Unmarshal(raw, &imp)
	found := false
	for _, it := range imp.Items {
		found = found || (it.RequestID == created.ID && !it.CurrentCredited && it.NewCredited)
	}
	if code != http.StatusOK || imp.CurrentCrossSubjectSubCredit || !imp.NewCrossSubjectSubCredit || !found || imp.ImpactToken == "" {
		t.Fatalf("영향 미리보기 결과가 올바르지 않습니다: %d %s", code, raw)
	}

	// 3. 확인값이 다르면 409, 일반 교사는 403
	body := map[string]interface{}{"crossSubjectSubCredit": true, "defaultAction": "PRESERVE", "reason": "지난 대강은 당시 기준 유지", "impactToken": "stale"}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit/policy", tokAdmin, body); code != http.StatusConflict {
		t.Fatalf("확인값 불일치는 409여야 합니다: %d %s", code, raw)
	}
	body["impactToken"] = imp.ImpactToken
	if code, _ = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit/policy", tokKor, body); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 설정 변경은 403이어야 합니다: %d", code)
	}

	// 4. 기존 결과 보존을 선택해 변경 → 설정은 바뀌고 지난 대강은 미인정 유지, 원수업 교사도 근거를 볼 수 있다
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit/policy", tokAdmin, body)
	var res protocol.SubstitutionCreditPolicyChangeResult
	_ = json.Unmarshal(raw, &res)
	if code != http.StatusOK || !res.CrossSubjectSubCredit || len(res.PreservedIDs) != imp.AffectedCount || len(res.AppliedIDs) != 0 {
		t.Fatalf("보존 선택 설정 변경 실패: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/config", tokAdmin, nil)
	var after protocol.SchoolConfig
	if _ = json.Unmarshal(raw, &after); code != http.StatusOK || !after.CrossSubjectSubCredit {
		t.Fatalf("학교 설정이 변경되어야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id="+created.ID, tokKor, nil)
	var view protocol.SubstitutionCreditView
	_ = json.Unmarshal(raw, &view)
	if code != http.StatusOK || view.Credited || view.Decision == nil || view.Decision.Origin != protocol.SubstitutionCreditOriginPolicyPreserve ||
		len(view.History) != 2 || view.History[1].Stage != protocol.SubstitutionCreditStagePolicy {
		t.Fatalf("보존 판정과 이력이 조회되어야 합니다: %d %s", code, raw)
	}
}
