package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupSlotAndDebtAPI는 기존 학급 수업과 겹치는 보강 신청·승인 거부(409)와
// 연결 보강이 있는 미인정 대강 결손의 수동 보충완료 표시 거부(409)를 API로 검증합니다.
func TestMakeupSlotAndDebtAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	d := time.Now().AddDate(0, 0, 14)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	mon := d.Format("2006-01-02")
	makeup := func(cls string, period int, teacher, subID string, auto bool) map[string]interface{} {
		return map[string]interface{}{
			"requestType": "MAKEUP_CLASS", "targetDate": mon, "requesterId": teacher, "requesterName": "보강교사",
			"targetCell":           map[string]interface{}{"className": cls, "period": period, "subject": "국어", "teacherId": teacher},
			"linkedSubstitutionId": subID, "reason": "보강", "autoApprove": auto,
		}
	}

	// 1. 시드 1-1반 월 1교시(국어)와 겹치는 보강 신청은 409, 저장되지 않음
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, makeup("1-1", 1, "t06", "", false)); code != http.StatusConflict {
		t.Fatalf("기존 학급 수업과 겹치는 보강은 409여야 합니다: %d %s", code, raw)
	}

	// 2. 승인 시점 재확인: 대기 보강과 같은 교시에 다른 보강이 먼저 반영되면 승인 409
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, makeup("1-1", 8, "t06", "", false))
	var first protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &first)
	if code != http.StatusOK || first.Status != protocol.StatusStaging || first.Scope != "DATE_ONLY" {
		t.Fatalf("빈 교시 보강 신청 실패: %d %s", code, raw)
	}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, makeup("1-1", 8, "t05", "", true)); code != http.StatusOK {
		t.Fatalf("같은 교시 다른 보강 즉시 반영 실패: %d %s", code, raw)
	}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tok, map[string]interface{}{
		"requestId": first.ID, "approve": true, "forceApprove": true, "forceApproveReason": "테스트",
	}); code != http.StatusConflict {
		t.Fatalf("승인 시점에 겹치는 보강은 409여야 합니다: %d %s", code, raw)
	}

	// 3. 미인정 대강 + 연결 보강이 있으면 결손 수동 보충완료 표시 409
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-16", "targetDate": "2026-11-16",
		"requesterId": "t02", "requesterName": "이수업", "partnerId": "t07", "partnerName": "조수학",
		"sourceCell": map[string]interface{}{"id": "c-ms-api", "className": "1-4", "dayOfWeek": 1, "period": 4, "subject": "국어", "teacherId": "t06"},
		"reason":     "출장", "autoApprove": true, "forceApproved": true, "forceApproveReason": "긴급 대리 처리",
	})
	var sub protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &sub)
	if code != http.StatusOK || sub.CreditDecision == nil || sub.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 반영 실패: %d %s", code, raw)
	}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, makeup("1-4", 9, "t06", sub.ID, true)); code != http.StatusOK {
		t.Fatalf("연결 보강 반영 실패: %d %s", code, raw)
	}
	debt := map[string]interface{}{"debtId": "debt-diffsub-" + sub.ID, "resolved": true}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/debt", tok, debt); code != http.StatusConflict {
		t.Fatalf("연결 보강이 있는 결손의 수동 보충완료는 409여야 합니다: %d %s", code, raw)
	}
	debt["resolved"] = false
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/debt", tok, debt); code != http.StatusOK {
		t.Fatalf("보충완료 해제는 허용되어야 합니다: %d %s", code, raw)
	}
}
