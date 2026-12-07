package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestTimetableRequestCancelAPI는 대기(STAGING) 중인 수업 변경·결보강 신청의
// 본인 취소 성공, 타인 취소 403 차단, 관리자 취소 성공, 이미 확정된 건 취소 400 차단을 검증합니다.
func TestTimetableRequestCancelAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokInternal := loginForToken(t, h, "internal", "1234")

	submitReq := func(tok, reason string) string {
		t.Helper()
		code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, map[string]interface{}{
			"requestType": "SUBSTITUTE",
			"scope":       "DATE_ONLY",
			"targetDate":  "2026-12-08",
			"partnerId":   "t02",
			"partnerName": "이수업",
			"reason":      reason,
			"sourceCell": map[string]interface{}{
				"id": "cell-cancel-1", "dayOfWeek": 2, "period": 1, "className": "1-1", "grade": 1, "subject": "국어", "teacherId": "t06",
			},
		})
		if code != http.StatusOK {
			t.Fatalf("수업 변경 신청 등록 실패: status=%d, body=%s", code, string(raw))
		}
		var saved protocol.TimetableChangeRequest
		if err := json.Unmarshal(raw, &saved); err != nil {
			t.Fatalf("응답 파싱 실패: %v", err)
		}
		return saved.ID
	}

	// 1) 타인(internal, 비관리자)이 t06의 신청을 취소하려 하면 403 차단
	reqID1 := submitReq(tokT06, "본인 취소 테스트")
	if code, _ := doRecorderReq(t, h, http.MethodDelete, "/api/timetable/requests?id="+reqID1, tokInternal, nil); code != http.StatusForbidden {
		t.Fatalf("타인의 신청 취소 시도는 403이어야 합니다: got=%d", code)
	}

	// 2) 신청자 본인(t06)이 취소하면 200 성공 및 목록에서 제거
	if code, raw := doRecorderReq(t, h, http.MethodDelete, "/api/timetable/requests?id="+reqID1, tokT06, nil); code != http.StatusOK {
		t.Fatalf("본인 신청 취소 실패: status=%d, body=%s", code, string(raw))
	}
	if code, _ := doRecorderReq(t, h, http.MethodDelete, "/api/timetable/requests?id="+reqID1, tokT06, nil); code != http.StatusNotFound {
		t.Fatalf("이미 취소된 신청 재취소는 404여야 합니다: got=%d", code)
	}

	// 3) 시간표 관리자(admin)는 타인의 대기 신청도 취소 가능
	reqID2 := submitReq(tokT06, "관리자 취소 테스트")
	if code, raw := doRecorderReq(t, h, http.MethodDelete, "/api/timetable/requests?id="+reqID2, tokAdmin, nil); code != http.StatusOK {
		t.Fatalf("관리자 신청 취소 실패: status=%d, body=%s", code, string(raw))
	}

	// 4) 이미 승인(APPROVED) 완료된 건은 취소 불가 (400)
	_ = app.Store.SaveRecord("timetable_requests", "treq-approved-fixed", protocol.TimetableChangeRequest{
		ID: "treq-approved-fixed", RequesterID: "t06", RequesterName: "정국어", Status: protocol.StatusApproved,
	})
	if code, _ := doRecorderReq(t, h, http.MethodDelete, "/api/timetable/requests?id=treq-approved-fixed", tokT06, nil); code != http.StatusBadRequest {
		t.Fatalf("이미 승인된 신청 취소는 400이어야 합니다: got=%d", code)
	}
}
