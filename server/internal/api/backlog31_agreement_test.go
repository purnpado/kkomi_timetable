package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestBacklog31MultiPartyAgreementAndDecline는 3인 이상 연쇄 교환의 개별 다자 동의(partnerAgreements),
// 중간 경유 교사 동의 추적, 비참여 교사 차단 및 상대 교사 원클릭 거절(decline) 처리를 검증합니다.
func TestBacklog31MultiPartyAgreementAndDecline(t *testing.T) {
	_, h := newTestServerApp(t)
	tokRequester := loginForToken(t, h, "t06", "1234")
	tokMiddle := loginForToken(t, h, "timetable", "1234")
	tokLast := loginForToken(t, h, "internal", "1234")
	tokOutsider := loginForToken(t, h, "event", "1234")

	// 교사 ID 조회
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/teachers", tokRequester, nil)
	if code != http.StatusOK {
		t.Fatalf("교사 조회 실패: %d", code)
	}
	var teachers []protocol.Teacher
	_ = json.Unmarshal(raw, &teachers)
	idByUser := map[string]string{}
	for _, tc := range teachers {
		idByUser[tc.Username] = tc.ID
	}
	midID := idByUser["timetable"]
	lastID := idByUser["internal"]
	reqID := idByUser["t06"]
	if midID == "" || lastID == "" || reqID == "" {
		t.Fatalf("시드 교사 ID 누락: %+v", idByUser)
	}

	// 1. 삼각(3인) 연쇄 교환 요청 등록 (partnerAgreed: false 기본값)
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokRequester, map[string]interface{}{
		"requestType":   "TRIANGLE",
		"scope":         "DATE_ONLY",
		"sourceDate":    "2026-11-24",
		"targetDate":    "2026-11-24",
		"partnerId":     lastID,
		"partnerName":   "3단계(박평가)",
		"partnerAgreed": false,
		"sourceCell": map[string]interface{}{
			"id": "c-tri-1", "className": "1-1", "dayOfWeek": 1, "period": 1, "subject": "국어", "teacherId": reqID,
		},
		"targetCell": map[string]interface{}{
			"id": "c-tri-3", "className": "1-1", "dayOfWeek": 3, "period": 3, "subject": "영어", "teacherId": lastID,
		},
		"chainSteps": []map[string]interface{}{
			{"step": 1, "cellId": "c-tri-1", "className": "1-1", "subject": "국어", "teacherId": reqID, "teacherName": "강국어", "fromDay": 1, "fromPeriod": 1, "toDay": 2, "toPeriod": 2},
			{"step": 2, "cellId": "c-tri-2", "className": "1-1", "subject": "수학", "teacherId": midID, "teacherName": "이수업", "fromDay": 2, "fromPeriod": 2, "toDay": 3, "toPeriod": 3},
			{"step": 3, "cellId": "c-tri-3", "className": "1-1", "subject": "영어", "teacherId": lastID, "teacherName": "박평가", "fromDay": 3, "fromPeriod": 3, "toDay": 1, "toPeriod": 1},
		},
		"reason": "삼각 연쇄 교환 다자 동의 테스트",
	})
	if code != http.StatusOK {
		t.Fatalf("삼각 연쇄 요청 등록 실패: status=%d, body=%s", code, string(raw))
	}
	var created protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &created)
	if created.PartnerAgreed {
		t.Fatalf("초기 등록 시 PartnerAgreed는 false여야 합니다")
	}
	if len(created.PartnerAgreements) != 2 || created.PartnerAgreements[midID] || created.PartnerAgreements[lastID] {
		t.Fatalf("참여 교사 2명 개별 동의 맵이 false로 초기화되어야 합니다: %+v", created.PartnerAgreements)
	}

	// 2. 비참여 교사(event)의 동의 시도는 차단(400)
	code, _ = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokOutsider, map[string]interface{}{
		"requestId": created.ID,
		"agreed":    true,
	})
	if code != http.StatusBadRequest {
		t.Fatalf("비참여 교사 동의 시도는 400이어야 합니다: got %d", code)
	}

	// 3. 중간 경유 교사(midID)만 동의 → 전체 PartnerAgreed는 여전히 false
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokMiddle, map[string]interface{}{
		"requestId": created.ID,
		"agreed":    true,
	})
	if code != http.StatusOK {
		t.Fatalf("중간 경유 교사 동의 실패: status=%d, body=%s", code, string(raw))
	}
	var afterMid protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &afterMid)
	if !afterMid.PartnerAgreements[midID] || afterMid.PartnerAgreements[lastID] || afterMid.PartnerAgreed {
		t.Fatalf("1명만 동의 시 PartnerAgreed는 false여야 합니다: %+v", afterMid)
	}

	// 4. 최종 참여 교사(lastID)까지 동의 → 전원 동의 완료(PartnerAgreed == true)
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokLast, map[string]interface{}{
		"requestId": created.ID,
		"agreed":    true,
	})
	if code != http.StatusOK {
		t.Fatalf("마지막 참여 교사 동의 실패: status=%d, body=%s", code, string(raw))
	}
	var afterAll protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &afterAll)
	if !afterAll.PartnerAgreed || !afterAll.PartnerAgreements[midID] || !afterAll.PartnerAgreements[lastID] {
		t.Fatalf("참여 교사 전원 동의 시 PartnerAgreed는 true여야 합니다: %+v", afterAll)
	}

	// 5. 별도 요청에서 상대 교사 원클릭 거절(decline: true) → REJECTED 전환 검증
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokRequester, map[string]interface{}{
		"requestType":   "SWAP",
		"scope":         "DATE_ONLY",
		"sourceDate":    "2026-11-25",
		"targetDate":    "2026-11-25",
		"partnerId":     lastID,
		"partnerName":   "박평가",
		"partnerAgreed": false,
		"sourceCell":    map[string]interface{}{"id": "c-dec-1", "className": "1-2", "dayOfWeek": 2, "period": 3, "subject": "국어", "teacherId": reqID},
		"targetCell":    map[string]interface{}{"id": "c-dec-2", "className": "1-2", "dayOfWeek": 4, "period": 1, "subject": "영어", "teacherId": lastID},
		"reason":        "거절 테스트 요청",
	})
	if code != http.StatusOK {
		t.Fatalf("거절 테스트 요청 등록 실패: %d", code)
	}
	var reqDecline protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &reqDecline)

	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokLast, map[string]interface{}{
		"requestId": reqDecline.ID,
		"agreed":    false,
		"decline":   true,
		"note":      "해당 교시 출장 예정",
	})
	if code != http.StatusOK {
		t.Fatalf("상대 교사 거절 처리 실패: status=%d, body=%s", code, string(raw))
	}
	var declined protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &declined)
	if declined.Status != protocol.StatusRejected || declined.PartnerAgreed {
		t.Fatalf("거절 시 Status=REJECTED, PartnerAgreed=false여야 합니다: %+v", declined)
	}
}
