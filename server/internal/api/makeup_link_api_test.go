package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupLinkAPI는 보강의 대강 연결 신청 검증(400), 연결 보강 결정 없는 인정 변경 거부(409),
// 조회 응답의 연결 보강 표시와 인정 변경 시 보강 취소(응답 makeupLinkResult)를 API로 검증합니다.
func TestMakeupLinkAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	tokKor := loginForToken(t, h, "t06", "1234")

	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-16", "targetDate": "2026-11-16",
		"requesterId": "t02", "requesterName": "이수업", "partnerId": "t07", "partnerName": "조수학",
		"sourceCell": map[string]interface{}{"id": "c-ml-api", "className": "1-4", "dayOfWeek": 1, "period": 4, "subject": "국어", "teacherId": "t06"},
		"reason":     "출장", "autoApprove": true, "forceApproved": true, "forceApproveReason": "긴급 대리 처리",
	})
	var sub protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &sub)
	if code != http.StatusOK || sub.Status != protocol.StatusApproved || sub.CreditDecision == nil || sub.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 반영 실패: %d %s", code, raw)
	}
	future := time.Now().AddDate(0, 0, 5).Format("2006-01-02")
	makeup := func(cls string) map[string]interface{} {
		return map[string]interface{}{
			"requestType": "MAKEUP_CLASS", "scope": "DATE_ONLY", "targetDate": future, "requesterId": "t06", "requesterName": "국어교사",
			"targetCell":           map[string]interface{}{"className": cls, "period": 7, "subject": "국어", "teacherId": "t06"},
			"linkedSubstitutionId": sub.ID, "reason": "결손 보강", "autoApprove": true,
		}
	}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, makeup("1-5")); code != http.StatusBadRequest {
		t.Fatalf("학급이 다른 보강 연결은 400이어야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, makeup("1-4"))
	var mk protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &mk)
	if code != http.StatusOK || mk.Status != protocol.StatusApproved || mk.LinkedSubstitutionID != sub.ID {
		t.Fatalf("연결 보강 반영 실패: %d %s", code, raw)
	}

	// 원수업 교사도 연결 보강과 결정 필요 여부를 조회할 수 있음
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id="+sub.ID, tokKor, nil)
	var view protocol.SubstitutionCreditView
	_ = json.Unmarshal(raw, &view)
	if code != http.StatusOK || len(view.LinkedMakeups) != 1 || view.LinkedMakeups[0].RequestID != mk.ID || !view.MakeupDecisionRequired {
		t.Fatalf("연결 보강 조회 실패: %d %s", code, raw)
	}

	change := map[string]interface{}{"requestId": sub.ID, "creditMode": "CREDIT", "creditReason": "학습지 자율학습 확인"}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokAdmin, change); code != http.StatusConflict {
		t.Fatalf("연결 보강 결정 없는 인정 변경은 409여야 합니다: %d %s", code, raw)
	}
	change["makeupActions"] = map[string]string{mk.ID: "CANCEL"}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokAdmin, change)
	var resp struct {
		protocol.TimetableChangeRequest
		MakeupLinkResult protocol.MakeupLinkResult `json:"makeupLinkResult"`
	}
	_ = json.Unmarshal(raw, &resp)
	if code != http.StatusOK || resp.ID != sub.ID || resp.SameSubjectSub == nil || !*resp.SameSubjectSub ||
		len(resp.MakeupLinkResult.CancelledMakeupIDs) != 1 || resp.MakeupLinkResult.CancelledMakeupIDs[0] != mk.ID {
		t.Fatalf("인정 변경과 보강 취소 응답이 올바르지 않습니다: %d %s", code, raw)
	}

	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokKor, nil)
	var list []protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &list)
	found := false
	for _, rq := range list {
		if rq.ID == mk.ID {
			found = rq.Status == protocol.StatusCancelled && len(rq.MakeupLinkHistory) == 1 && rq.MakeupLinkHistory[0].Reason == "" && rq.MakeupLinkHistory[0].DecidedBy == "" && rq.MakeupLinkHistory[0].DecidedByID == ""
		}
	}
	if code != http.StatusOK || !found {
		t.Fatalf("취소된 보강은 보존되고 일반 교사에게 사유와 처리자는 숨겨져야 합니다: %d", code)
	}
}
