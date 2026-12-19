package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupNotHeldAPI는 승인 보강 사후 미실시 정정 API의 권한(일과계만 403)·입력(400)·없는 신청(404)·
// 날짜 전/재정정(409)·성공 응답과 원장 API 반영, 되돌리기를 실제 MariaDB 기반으로 확인합니다.
func TestMakeupNotHeldAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	const path = "/api/timetable/requests/makeup-not-held"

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
			RequesterID: "t06", RequesterName: "보강교사", Reason: "보강",
			TargetCell: protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: period, Subject: "국어", TeacherID: "t06"},
		}
		if err := app.Store.SaveRecord("timetable_requests", id, rq); err != nil {
			t.Fatalf("승인 보강 저장 실패: %v", err)
		}
	}
	save("req-nh-api-past", day(-3), 9)
	save("req-nh-api-future", day(2), 9)
	body := func(id, action, reason string) map[string]string {
		return map[string]string{"requestId": id, "action": action, "reason": reason}
	}

	cases := []struct {
		name string
		tok  string
		body map[string]string
		want int
	}{
		{"일반 교사", tokTeacher, body("req-nh-api-past", "", "미실시"), http.StatusForbidden},
		{"사유 없음", tokAdmin, body("req-nh-api-past", "", " "), http.StatusBadRequest},
		{"없는 신청", tokAdmin, body("req-없음", "", "미실시"), http.StatusNotFound},
		{"날짜 전", tokAdmin, body("req-nh-api-future", "", "미실시"), http.StatusConflict},
		{"승인 상태 되돌리기", tokAdmin, body("req-nh-api-past", "RESTORE", "x"), http.StatusConflict},
	}
	for _, c := range cases {
		if code, raw := doRecorderReq(t, h, http.MethodPost, path, c.tok, c.body); code != c.want {
			t.Fatalf("%s: %d이어야 합니다: %d %s", c.name, c.want, code, raw)
		}
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, path, tokAdmin, nil); code != http.StatusMethodNotAllowed {
		t.Fatalf("GET은 405여야 합니다: %d", code)
	}

	code, raw := doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-nh-api-past", "", "보강 교사 병가로 미실시"))
	var res protocol.MakeupNotHeldResult
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || res.Request.Status != protocol.StatusNotHeld ||
		res.Correction.Action != protocol.MakeupNotHeldActionMark || res.Correction.DecidedBy == "" || res.Warnings == nil {
		t.Fatalf("미실시 정정 응답이 이상합니다: %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-nh-api-past", "", "중복")); code != http.StatusConflict {
		t.Fatalf("재정정은 409여야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/ledger", tokAdmin, nil)
	var rep protocol.SemesterLedgerReport
	if err := json.Unmarshal(raw, &rep); err != nil || code != http.StatusOK || rep.Summary["makeupNotHeldCount"] != 1 ||
		len(rep.NotHeldMakeupIDs) != 1 || rep.NotHeldMakeupIDs[0] != "req-nh-api-past" {
		t.Fatalf("원장 API에 미실시 정정이 반영되어야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokTeacher, nil)
	var reqs []protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &reqs)
	found := false
	for _, rq := range reqs {
		if rq.ID == "req-nh-api-past" {
			found = rq.Status == protocol.StatusNotHeld && len(rq.NotHeldHistory) == 1 &&
				rq.NotHeldHistory[0].Reason == "" && rq.NotHeldHistory[0].DecidedBy == "" && rq.NotHeldHistory[0].DecidedByID == ""
		}
	}
	if code != http.StatusOK || !found {
		t.Fatalf("정정된 보강 기록(상태·이력)은 보존하되 일반 교사에게는 사유·처리자를 숨겨야 합니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokAdmin, nil)
	reqs = nil
	_ = json.Unmarshal(raw, &reqs)
	found = false
	for _, rq := range reqs {
		if rq.ID == "req-nh-api-past" {
			found = len(rq.NotHeldHistory) == 1 && rq.NotHeldHistory[0].Reason == "보강 교사 병가로 미실시" && rq.NotHeldHistory[0].DecidedBy != ""
		}
	}
	if code != http.StatusOK || !found {
		t.Fatalf("일과계 목록에는 정정 사유·처리자가 보여야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-nh-api-past", "RESTORE", "실시 확인"))
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || res.Request.Status != protocol.StatusApproved || len(res.Request.NotHeldHistory) != 2 {
		t.Fatalf("되돌리기 응답이 이상합니다: %d %s", code, raw)
	}
}
