package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupRescheduleAPI는 기존 신청·승인 API로 보강 일정을 재편성할 때 HTTP 계약을 실제 MariaDB 기반으로 확인합니다.
//   - 신청: 관련 없는 일반 교사 403, 형식 오류 400, 지난·중복 409, 성공 200(기존 보강은 승인 유지·서버 기록 위조 무시)
//   - 승인: 일과계 승인 200(기존 보강 CANCELLED·rescheduledToId), 이미 대체된 보강의 재편성 409
//   - 즉시 반영: 기존 보강이 오늘이면 confirmOriginalSameDayNotHeld 없이는 409(대기 신청 삭제·기존 보강 유지), 있으면 200
func TestMakeupRescheduleAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokOwner := loginForToken(t, h, "t07", "1234") // 기존 보강의 보강 교사
	tokOther := loginForToken(t, h, "t08", "1234") // 관련 없는 교사
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	const submitPath, commitPath = "/api/timetable/requests", "/api/timetable/commit"

	day := func(offsetWeeks int) string {
		d := time.Now().AddDate(0, 0, 7*offsetWeeks)
		for d.Weekday() != time.Monday {
			d = d.AddDate(0, 0, 1)
		}
		return d.Format("2006-01-02")
	}
	future, today := day(2), time.Now().Format("2006-01-02")
	save := func(id, date string, period int) {
		t.Helper()
		rq := protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", Scope: "DATE_ONLY", TargetDate: date, Status: protocol.StatusApproved,
			RequesterID: "t07", RequesterName: "조수학", Reason: "보강", CommittedAt: "2026-01-01 09:00:00",
			TargetCell: protocol.TimetableCell{ClassName: "1-1", Grade: 1, Period: period, Subject: "수학", TeacherID: "t07"},
		}
		if err := app.Store.SaveRecord("timetable_requests", id, rq); err != nil {
			t.Fatalf("승인 보강 저장 실패: %v", err)
		}
	}
	save("req-rs-api-orig", future, 9)
	save("req-rs-api-past", day(-3), 9)
	body := func(orig, date string, period int, subj string) map[string]interface{} {
		return map[string]interface{}{
			"requestType": "MAKEUP_CLASS", "targetDate": date, "reason": "일정 변경", "reschedulesMakeupId": orig,
			"targetCell":       map[string]interface{}{"className": "1-1", "grade": 1, "period": period, "subject": subj, "teacherId": "t07"},
			"rescheduleRecord": map[string]interface{}{"originalId": "위조", "approvedAt": "위조"},
		}
	}
	cases := []struct {
		name string
		tok  string
		body map[string]interface{}
		want int
	}{
		{"관련 없는 교사", tokOther, body("req-rs-api-orig", future, 10, "수학"), http.StatusForbidden},
		{"다른 과목", tokOwner, body("req-rs-api-orig", future, 10, "국어"), http.StatusBadRequest},
		{"없는 기존 보강", tokOwner, body("req-없음", future, 10, "수학"), http.StatusBadRequest},
		{"지난 기존 보강", tokOwner, body("req-rs-api-past", future, 10, "수학"), http.StatusConflict},
	}
	for _, c := range cases {
		if code, raw := doRecorderReq(t, h, http.MethodPost, submitPath, c.tok, c.body); code != c.want {
			t.Fatalf("%s: %d이어야 합니다: %d %s", c.name, c.want, code, raw)
		}
	}
	code, raw := doRecorderReq(t, h, http.MethodPost, submitPath, tokOwner, body("req-rs-api-orig", future, 10, "수학"))
	var staged protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &staged); err != nil || code != http.StatusOK || staged.RescheduleRecord == nil ||
		staged.RescheduleRecord.OriginalID != "req-rs-api-orig" || staged.RescheduleRecord.ApprovedAt != "" {
		t.Fatalf("재편성 신청 응답이 이상합니다(서버 기록이어야 함): %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, submitPath, tokOwner, body("req-rs-api-orig", future, 11, "수학")); code != http.StatusConflict {
		t.Fatalf("중복 재편성 신청은 409여야 합니다: %d %s", code, raw)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, commitPath, tokOwner, map[string]interface{}{"requestId": staged.ID, "approve": true}); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 승인은 403이어야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, commitPath, tokAdmin, map[string]interface{}{"requestId": staged.ID, "approve": true})
	var approved protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &approved); err != nil || code != http.StatusOK || approved.Status != protocol.StatusApproved || approved.RescheduleRecord.ApprovedAt == "" {
		t.Fatalf("재편성 승인 응답이 이상합니다: %d %s", code, raw)
	}
	statusOf := func(id string) protocol.TimetableChangeRequest {
		t.Helper()
		var out protocol.TimetableChangeRequest
		code, raw := doRecorderReq(t, h, http.MethodGet, submitPath, tokAdmin, nil)
		var reqs []protocol.TimetableChangeRequest
		if err := json.Unmarshal(raw, &reqs); err != nil || code != http.StatusOK {
			t.Fatalf("신청 목록 조회 실패: %d %s", code, raw)
		}
		for _, rq := range reqs {
			if rq.ID == id {
				out = rq
			}
		}
		return out
	}
	if o := statusOf("req-rs-api-orig"); o.Status != protocol.StatusCancelled || len(o.CancelHistory) != 1 || o.CancelHistory[0].RescheduledToID != staged.ID {
		t.Fatalf("기존 보강은 재편성 기록과 함께 취소되어야 합니다: %+v", o)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, submitPath, tokOwner, body("req-rs-api-orig", future, 11, "수학")); code != http.StatusConflict {
		t.Fatalf("이미 대체된 보강의 재편성은 409여야 합니다: %d %s", code, raw)
	}

	// 일과계 즉시 반영: 오늘 기존 보강은 미실시 확인이 있어야 함
	save("req-rs-api-today", today, 9)
	auto := body("req-rs-api-today", future, 12, "수학")
	auto["autoApprove"] = true
	auto["partnerAgreed"] = true // 일과계 즉시 반영은 수업교환과 같이 교사 확인 표시를 함께 보냄
	if code, raw := doRecorderReq(t, h, http.MethodPost, submitPath, tokAdmin, auto); code != http.StatusConflict {
		t.Fatalf("미실시 확인 없는 당일 재편성 즉시 반영은 409여야 합니다: %d %s", code, raw)
	}
	if o := statusOf("req-rs-api-today"); o.Status != protocol.StatusApproved {
		t.Fatalf("실패 시 기존 당일 보강은 승인 상태로 남아야 합니다: %+v", o)
	}
	auto["confirmOriginalSameDayNotHeld"] = true
	code, raw = doRecorderReq(t, h, http.MethodPost, submitPath, tokAdmin, auto)
	var done protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &done); err != nil || code != http.StatusOK || done.Status != protocol.StatusApproved || !done.RescheduleRecord.SameDayNotHeldConfirmed {
		t.Fatalf("미실시 확인한 당일 재편성 즉시 반영은 200이어야 합니다: %d %s", code, raw)
	}
	if o := statusOf("req-rs-api-today"); o.Status != protocol.StatusCancelled || !o.CancelHistory[0].SameDay {
		t.Fatalf("당일 기존 보강이 취소 기록과 함께 대체되어야 합니다: %+v", o)
	}
}
