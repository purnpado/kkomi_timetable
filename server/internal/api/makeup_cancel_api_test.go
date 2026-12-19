package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupCancelAPI는 승인 보강 개별 취소 API의 권한(일과계만, 403)·입력(400)·없는 신청(404)·
// 지난 보강/화면 상태 불일치/재취소(409)·메서드(405)·성공 응답과 목록 공개 범위(일반 교사에게 사유·처리자 숨김)를
// 실제 MariaDB 기반으로 확인합니다.
func TestMakeupCancelAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	const path = "/api/timetable/requests/makeup-cancel"

	day := func(offsetWeeks int) string {
		d := time.Now().AddDate(0, 0, 7*offsetWeeks)
		for d.Weekday() != time.Monday {
			d = d.AddDate(0, 0, 1)
		}
		return d.Format("2006-01-02")
	}
	save := func(id, date string, period int) {
		t.Helper()
		rq := protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", Scope: "DATE_ONLY", TargetDate: date, Status: protocol.StatusApproved,
			RequesterID: "t06", RequesterName: "보강교사", Reason: "보강", CommittedAt: "2026-01-01 09:00:00",
			TargetCell: protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: period, Subject: "국어", TeacherID: "t06"},
		}
		if err := app.Store.SaveRecord("timetable_requests", id, rq); err != nil {
			t.Fatalf("승인 보강 저장 실패: %v", err)
		}
	}
	save("req-mc-api-past", day(-3), 9)
	save("req-mc-api-future", day(2), 9)
	body := func(id, reason, expected string) map[string]string {
		return map[string]string{"requestId": id, "reason": reason, "expectedStatus": expected}
	}

	cases := []struct {
		name string
		tok  string
		body map[string]string
		want int
	}{
		{"일반 교사", tokTeacher, body("req-mc-api-future", "취소", ""), http.StatusForbidden},
		{"사유 없음", tokAdmin, body("req-mc-api-future", " ", ""), http.StatusBadRequest},
		{"ID 없음", tokAdmin, body("", "취소", ""), http.StatusBadRequest},
		{"없는 신청", tokAdmin, body("req-없음", "취소", ""), http.StatusNotFound},
		{"지난 보강", tokAdmin, body("req-mc-api-past", "취소", ""), http.StatusConflict},
		{"화면 상태 불일치", tokAdmin, body("req-mc-api-future", "취소", "STAGING"), http.StatusConflict},
	}
	for _, c := range cases {
		if code, raw := doRecorderReq(t, h, http.MethodPost, path, c.tok, c.body); code != c.want {
			t.Fatalf("%s: %d이어야 합니다: %d %s", c.name, c.want, code, raw)
		}
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, path, tokAdmin, nil); code != http.StatusMethodNotAllowed {
		t.Fatalf("GET은 405여야 합니다: %d", code)
	}

	code, raw := doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-mc-api-future", "학년 행사로 보강 불필요", "approved"))
	var res protocol.MakeupCancelResult
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || res.Request.Status != protocol.StatusCancelled ||
		res.Cancellation.DecidedBy == "" || res.Cancellation.Reason != "학년 행사로 보강 불필요" || res.Warnings == nil || res.PendingRelatedIDs == nil {
		t.Fatalf("개별 취소 응답이 이상합니다: %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-mc-api-future", "중복", "")); code != http.StatusConflict {
		t.Fatalf("재취소는 409여야 합니다: %d %s", code, raw)
	}
	history := func(tok string) (protocol.MakeupCancellation, bool) {
		t.Helper()
		code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tok, nil)
		var reqs []protocol.TimetableChangeRequest
		if err := json.Unmarshal(raw, &reqs); err != nil || code != http.StatusOK {
			t.Fatalf("신청 목록 조회 실패: %d %s", code, raw)
		}
		for _, rq := range reqs {
			if rq.ID == "req-mc-api-future" && rq.Status == protocol.StatusCancelled && len(rq.CancelHistory) == 1 {
				return rq.CancelHistory[0], true
			}
		}
		return protocol.MakeupCancellation{}, false
	}
	if c, ok := history(tokTeacher); !ok || c.Reason != "" || c.DecidedBy != "" || c.DecidedByID != "" || c.DecidedAt == "" {
		t.Fatalf("취소 기록은 보존하되 일반 교사에게는 사유·처리자를 숨겨야 합니다: %+v %v", c, ok)
	}
	if c, ok := history(tokAdmin); !ok || c.Reason != "학년 행사로 보강 불필요" || c.DecidedBy == "" {
		t.Fatalf("일과계 목록에는 취소 사유·처리자가 보여야 합니다: %+v %v", c, ok)
	}
	// 당일 보강: 실제 미실시 확인값이 없거나 false면 409, true면 200(다른 날짜는 확인값 무시)
	save("req-mc-api-today", time.Now().Format("2006-01-02"), 9)
	for _, b := range []map[string]interface{}{
		{"requestId": "req-mc-api-today", "reason": "보강 교사 병가"},
		{"requestId": "req-mc-api-today", "reason": "보강 교사 병가", "confirmSameDayNotHeld": false},
	} {
		if code, raw := doRecorderReq(t, h, http.MethodPost, path, tokAdmin, b); code != http.StatusConflict {
			t.Fatalf("미실시 확인 없는 당일 취소는 409여야 합니다: %d %s", code, raw)
		}
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, path, tokAdmin, map[string]interface{}{
		"requestId": "req-mc-api-today", "reason": "보강 교사 병가", "confirmSameDayNotHeld": true,
	})
	var today protocol.MakeupCancelResult
	if err := json.Unmarshal(raw, &today); err != nil || code != http.StatusOK || !today.Cancellation.SameDay || !today.Cancellation.SameDayNotHeldConfirmed {
		t.Fatalf("미실시 확인한 당일 취소는 200이어야 합니다: %d %s", code, raw)
	}
	// 신청 단계에서 보낸 취소 이력은 서버가 지웁니다
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokTeacher, map[string]interface{}{
		"requestType": "MOVE", "targetDate": day(3), "reason": "이동",
		"cancelHistory": []map[string]string{{"reason": "위조", "decidedBy": "가짜"}},
	})
	var submitted protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &submitted); err != nil || code != http.StatusOK || len(submitted.CancelHistory) != 0 {
		t.Fatalf("신청에 담긴 취소 이력은 저장하지 않아야 합니다: %d %s", code, raw)
	}
}
