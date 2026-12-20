package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// TestAutoTripReservedIDAndReviewsAPI는 자동 출장 대강 전용 값의 위조를 막는지 API로 검증합니다.
//   - 일과계라도 evt-trip-·ext-trip- 접두어 ID와 autoTripOrigin을 보내면 서버 ID로 바꾸고 출처를 지워,
//     위장 신청이 행사 수정·삭제 동기화에 섞여 지워지거나 갱신되지 않습니다.
//   - 대상에서 빠진 승인 출장 대강 확인 목록(GET /api/timetable/auto-trip-reviews)은 일과계 전용입니다.
func TestAutoTripReservedIDAndReviewsAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	const forged = "evt-trip-evt-forge-t02-c-forge"
	body := map[string]interface{}{
		"id": forged, "requestType": "EVENT_TRIP", "scope": "DATE_ONLY", "sourceDate": "2026-11-16", "targetDate": "2026-11-16",
		"requesterId": "t02", "requesterName": "이수업", "partnerName": "보강교사 미배정",
		"sourceCell":     map[string]interface{}{"id": "c-forge", "className": "1-4", "dayOfWeek": 1, "period": 4, "subject": "국어", "teacherId": "t02"},
		"reason":         "위장 자동 출장",
		"autoTripOrigin": map[string]interface{}{"kind": "SCHOOL_EVENT", "sourceId": "evt-forge", "date": "2026-11-16", "teacherId": "t02", "cellId": "c-forge"},
	}
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, body)
	var got protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &got)
	if code != http.StatusOK || got.ID == forged || strings.HasPrefix(got.ID, "evt-trip-") || got.AutoTripOrigin != nil {
		t.Fatalf("예약 접두어 ID·출처는 서버가 바꾸고 지워야 합니다: %d %s", code, raw)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", forged); rec != nil {
		t.Fatalf("예약 접두어 ID로 저장됐습니다: %+v", rec)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", got.ID); rec == nil || rec.AutoTripOrigin != nil {
		t.Fatalf("저장된 신청에 출처 기록이 남았습니다: %+v", rec)
	}

	teacherTok := loginForToken(t, h, "t06", "1234")
	if code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-reviews", teacherTok, nil); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 확인 목록 조회는 403이어야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-reviews", tok, nil)
	var list []protocol.AutoTripReview
	if code != http.StatusOK || json.Unmarshal(raw, &list) != nil {
		t.Fatalf("일과계 확인 목록 조회 실패: %d %s", code, raw)
	}
}

// TestAutoTripCancelAndReissueAPI는 승인 자동 출장 대강 명시 취소·철회 기록·재발행 API의 권한과 응답 코드를 검증합니다.
//   - 일반 교사 403, 사유 누락 400, 없는 요청 404, 원천이 지금도 대상인 건·중복 취소·이미 재발행 409
//   - 행사 삭제 뒤 확인 목록(doubleApplied 등 계산 값 포함) → 명시 취소 200(CANCELLED), 출장 교사 철회 → 철회 기록 → 재발행 200(새 ID)
func TestAutoTripCancelAndReissueAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	teacherTok := loginForToken(t, h, "t06", "1234")
	ev, err := app.Calendar.ProposeEvent(protocol.SchoolEvent{ID: "evt-api-ac", Title: "인솔", Department: "체육부", EventDate: "2099-11-16",
		StartPeriod: 1, EndPeriod: 7, LeadTeachers: []string{"t02"}, LinkType: protocol.EventLinkTeacherTrip})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := app.Calendar.CommitEvent(ev.ID, "정행사", true); err != nil {
		t.Fatal(err)
	}
	reqs, _ := app.Timetable.ListRequests()
	var trips []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if rq.AutoTripOrigin != nil && rq.AutoTripOrigin.SourceID == ev.ID {
			trips = append(trips, rq)
		}
	}
	if len(trips) < 2 {
		t.Fatalf("검증에는 자동 출장 대기 2건 이상이 필요합니다: %d", len(trips))
	}
	appr, err := app.Timetable.CommitRequestWithOptions(trips[0].ID, "admin", "일과계", true, "", true, "미배정 확정")
	if err != nil {
		t.Fatal(err)
	}
	cancelURL := "/api/timetable/auto-trip-reviews/cancel"
	if code, raw := doRecorderReq(t, h, http.MethodPost, cancelURL, tok, map[string]any{"requestId": appr.ID, "reason": "x"}); code != http.StatusConflict {
		t.Fatalf("원천이 지금도 대상인 건 취소는 409여야 합니다: %d %s", code, raw)
	}
	if err := app.Calendar.DeleteEvent(ev.ID, "정행사"); err != nil {
		t.Fatal(err)
	}
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-reviews", tok, nil)
	var views []protocol.AutoTripReviewView
	if code != http.StatusOK || json.Unmarshal(raw, &views) != nil || len(views) != 1 || views[0].ExecutionState != protocol.AutoTripExecFuture || views[0].Replacements == nil {
		t.Fatalf("확인 목록 계산 값이 올바르지 않습니다: %d %s", code, raw)
	}
	for _, c := range []struct {
		tok  string
		body map[string]any
		want int
	}{
		{teacherTok, map[string]any{"requestId": appr.ID, "reason": "x"}, http.StatusForbidden},
		{tok, map[string]any{"requestId": appr.ID}, http.StatusBadRequest},
		{tok, map[string]any{"requestId": "nope", "reason": "x"}, http.StatusNotFound},
		{tok, map[string]any{"requestId": appr.ID, "reason": "행사 취소", "expectedStatus": "APPROVED"}, http.StatusOK},
		{tok, map[string]any{"requestId": appr.ID, "reason": "행사 취소"}, http.StatusConflict},
	} {
		if code, raw := doRecorderReq(t, h, http.MethodPost, cancelURL, c.tok, c.body); code != c.want {
			t.Fatalf("취소 API %v: %d(기대 %d) %s", c.body, code, c.want, raw)
		}
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", appr.ID); rec == nil || rec.Status != protocol.StatusCancelled || len(rec.CancelHistory) != 1 {
		t.Fatalf("취소 상태·이력이 저장되지 않았습니다: %+v", rec)
	}

	// 철회 → 재발행
	ev2, _ := app.Calendar.ProposeEvent(protocol.SchoolEvent{ID: "evt-api-wd", Title: "인솔2", Department: "체육부", EventDate: "2099-11-23",
		StartPeriod: 1, EndPeriod: 7, LeadTeachers: []string{"t02"}, LinkType: protocol.EventLinkTeacherTrip})
	if _, err := app.Calendar.CommitEvent(ev2.ID, "정행사", true); err != nil {
		t.Fatal(err)
	}
	reqs, _ = app.Timetable.ListRequests()
	wid := ""
	for _, rq := range reqs {
		if rq.AutoTripOrigin != nil && rq.AutoTripOrigin.SourceID == ev2.ID {
			wid = rq.ID
		}
	}
	if _, err := app.Timetable.CancelRequest(wid, "t02", "이수업", false); err != nil {
		t.Fatal(err)
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-withdrawals", teacherTok, nil); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 철회 기록 조회는 403이어야 합니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-withdrawals", tok, nil)
	var ws []protocol.AutoTripWithdrawal
	if code != http.StatusOK || json.Unmarshal(raw, &ws) != nil || len(ws) != 1 || ws[0].RequestID != wid {
		t.Fatalf("철회 기록 조회 실패: %d %s", code, raw)
	}
	reURL := "/api/timetable/auto-trip-withdrawals/reissue"
	if code, _ := doRecorderReq(t, h, http.MethodPost, reURL, teacherTok, map[string]any{"requestId": wid, "reason": "x"}); code != http.StatusForbidden {
		t.Fatalf("일반 교사 재발행은 403이어야 합니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, reURL, tok, map[string]any{"requestId": wid, "reason": "출장 확정"})
	var re protocol.TimetableChangeRequest
	if code != http.StatusOK || json.Unmarshal(raw, &re) != nil || re.ID == wid || re.Status != protocol.StatusStaging {
		t.Fatalf("재발행 실패: %d %s", code, raw)
	}
	if code, _ := doRecorderReq(t, h, http.MethodPost, reURL, tok, map[string]any{"requestId": wid, "reason": "다시"}); code != http.StatusConflict {
		t.Fatalf("중복 재발행은 409여야 합니다: %d", code)
	}
}
