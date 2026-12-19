package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupSourceLessonAPI는 미실시 수업 대체 보강의 원수업 실시 확인 API의 권한(일과계만, 그 밖 403)·입력(400)·
// 없는 신청(404)·상태 충돌(409)·성공 응답과 확인 대상 목록, 원장 API 반영을 실제 MariaDB 기반으로 확인합니다.
func TestMakeupSourceLessonAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	const path = "/api/timetable/requests/makeup-source-lesson"

	d := time.Now().AddDate(0, 0, -21)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	src := protocol.TimetableCell{ClassName: "1-1", Grade: 1, DayOfWeek: 1, Period: 9, Subject: "과학", TeacherID: "t07"}
	rq := protocol.TimetableChangeRequest{
		ID: "req-sl-api", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, Scope: "DATE_ONLY",
		TargetDate: d.Format("2006-01-02"), Status: protocol.StatusNotHeld, RequesterID: "t06", RequesterName: "보강교사",
		PartnerID: "t07", SourceCell: src, Reason: "보강",
		TargetCell: protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: 9, Subject: "국어", TeacherID: "t06"},
		NotHeldHistory: []protocol.MakeupNotHeldCorrection{{Action: protocol.MakeupNotHeldActionMark, PrevStatus: protocol.StatusApproved,
			NewStatus: protocol.StatusNotHeld, Reason: "병가", DecidedAt: "2026-01-01 09:00:00"}},
	}
	if err := app.Store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
		t.Fatalf("미실시 보강 저장 실패: %v", err)
	}
	body := func(id, result, reason string) map[string]string {
		return map[string]string{"requestId": id, "result": result, "reason": reason}
	}
	cases := []struct {
		name string
		tok  string
		body map[string]string
		want int
	}{
		{"일반 교사", tokTeacher, body("req-sl-api", "HELD", "확인"), http.StatusForbidden},
		{"사유 없음", tokAdmin, body("req-sl-api", "HELD", " "), http.StatusBadRequest},
		{"잘못된 결과", tokAdmin, body("req-sl-api", "MAYBE", "x"), http.StatusBadRequest},
		{"없는 신청", tokAdmin, body("req-없음", "HELD", "x"), http.StatusNotFound},
		{"취소할 기록 없음", tokAdmin, body("req-sl-api", "CLEAR", "x"), http.StatusConflict},
	}
	for _, c := range cases {
		if code, raw := doRecorderReq(t, h, http.MethodPost, path, c.tok, c.body); code != c.want {
			t.Fatalf("%s: %d이어야 합니다: %d %s", c.name, c.want, code, raw)
		}
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, path, tokTeacher, nil); code != http.StatusForbidden {
		t.Fatalf("일반 교사 목록 조회는 403이어야 합니다: %d", code)
	}
	code, raw := doRecorderReq(t, h, http.MethodGet, path+"?pending=1", tokAdmin, nil)
	var items []protocol.SourceLessonReviewItem
	if err := json.Unmarshal(raw, &items); err != nil || code != http.StatusOK || len(items) != 1 || items[0].RequestID != "req-sl-api" || items[0].Result != "" {
		t.Fatalf("확인 대상 목록이 이상합니다: %d %s", code, raw)
	}

	code, raw = doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-sl-api", "NOT_HELD", "자습으로 진행"))
	var res protocol.SourceLessonConfirmResult
	if err := json.Unmarshal(raw, &res); err != nil || code != http.StatusOK || res.Request.SourceLessonResult != protocol.SourceLessonNotHeld ||
		res.Confirmation.DecidedBy == "" || res.Confirmation.NotHeldMarkedAt != "2026-01-01 09:00:00" || len(res.Warnings) == 0 {
		t.Fatalf("원수업 확인 응답이 이상합니다: %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, path, tokAdmin, body("req-sl-api", "NOT_HELD", "중복")); code != http.StatusConflict {
		t.Fatalf("같은 결과 재확인은 409여야 합니다: %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/makeup-not-held", tokAdmin,
		map[string]string{"requestId": "req-sl-api", "action": "RESTORE", "reason": "착오"}); code != http.StatusConflict {
		t.Fatalf("원수업 확인 기록이 있으면 되돌리기는 409여야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/ledger", tokAdmin, nil)
	var rep protocol.SemesterLedgerReport
	if err := json.Unmarshal(raw, &rep); err != nil || code != http.StatusOK {
		t.Fatalf("원장 조회 실패: %d %s", code, raw)
	}
	if rep.Summary["makeupNotHeldSourceNotHeldCount"] != 1 || rep.Summary["makeupNotHeldSourceUncertainCount"] != 0 {
		t.Fatalf("원장 요약에 원수업 미실시 확인이 반영되어야 합니다: %+v", rep.Summary)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokTeacher, nil)
	var reqs []protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &reqs); err != nil || code != http.StatusOK {
		t.Fatalf("일반 교사 목록 조회 실패: %d %s", code, raw)
	}
	for _, r := range reqs {
		if r.ID == "req-sl-api" && (len(r.SourceLessonHistory) != 1 || r.SourceLessonHistory[0].Reason != "" || r.SourceLessonHistory[0].DecidedBy != "") {
			t.Fatalf("일반 교사 목록은 원수업 확인 사유·처리자를 숨겨야 합니다: %+v", r.SourceLessonHistory)
		}
	}
}
