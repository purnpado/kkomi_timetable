package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestAutoTripReissuePastConfirmAPI는 지난 날짜(서버 시각 기준) 자동 출장 발생분 재발행 API가
// 일반 교사 403, 사후 등록 확인(confirmPastReissue) 없음 409, 확인 시 200(reissuePastConfirmed 기록)인지 검증합니다.
// 날짜는 요청 자료가 아니라 서버 시각으로 판정하므로 클라이언트가 날짜를 보내 우회할 수 없습니다.
func TestAutoTripReissuePastConfirmAPI(t *testing.T) {
	day, _ := time.ParseInLocation("2006-01-02", "2026-11-23", time.Local)
	t.Cleanup(timetable.SetClockForTest(func() time.Time { return day.Add(10 * time.Hour) }))
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	teacherTok := loginForToken(t, h, "t06", "1234")
	ev, err := app.Calendar.ProposeEvent(protocol.SchoolEvent{ID: "evt-api-rp", Title: "인솔", Department: "체육부", EventDate: "2026-11-16",
		StartPeriod: 1, EndPeriod: 7, LeadTeachers: []string{"t02"}, LinkType: protocol.EventLinkTeacherTrip})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := app.Calendar.CommitEvent(ev.ID, "정행사", true); err != nil {
		t.Fatal(err)
	}
	reqs, _ := app.Timetable.ListRequests()
	wid := ""
	for _, rq := range reqs {
		if rq.AutoTripOrigin != nil && rq.AutoTripOrigin.SourceID == ev.ID {
			wid = rq.ID
			break
		}
	}
	if wid == "" {
		t.Fatal("자동 출장 대기 건이 만들어지지 않았습니다")
	}
	if _, err := app.Timetable.CancelRequest(wid, "t02", "이수업", false); err != nil {
		t.Fatal(err)
	}
	reURL := "/api/timetable/auto-trip-withdrawals/reissue"
	for _, c := range []struct {
		tok  string
		body map[string]any
		want int
	}{
		{teacherTok, map[string]any{"requestId": wid, "reason": "x", "confirmPastReissue": true}, http.StatusForbidden},
		{tok, map[string]any{"requestId": wid, "confirmPastReissue": true}, http.StatusBadRequest},
		{tok, map[string]any{"requestId": wid, "reason": "사후 등록"}, http.StatusConflict},
		{tok, map[string]any{"requestId": wid, "reason": "사후 등록", "confirmPastReissue": false}, http.StatusConflict},
	} {
		if code, raw := doRecorderReq(t, h, http.MethodPost, reURL, c.tok, c.body); code != c.want {
			t.Fatalf("재발행 API %v: %d(기대 %d) %s", c.body, code, c.want, raw)
		}
	}
	code, raw := doRecorderReq(t, h, http.MethodPost, reURL, tok, map[string]any{"requestId": wid, "reason": "그날 실제 출장, 사후 등록", "confirmPastReissue": true})
	var re protocol.TimetableChangeRequest
	if code != http.StatusOK || json.Unmarshal(raw, &re) != nil || re.ID == wid || re.Status != protocol.StatusStaging {
		t.Fatalf("확인한 지난 날짜 재발행 실패: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-withdrawals", tok, nil)
	var ws []protocol.AutoTripWithdrawal
	if code != http.StatusOK || json.Unmarshal(raw, &ws) != nil || len(ws) != 1 || !ws[0].ReissuePastConfirmed || ws[0].ReissuedRequestID != re.ID {
		t.Fatalf("철회 기록에 사후 등록 확인이 남아야 합니다: %d %s", code, raw)
	}
}
