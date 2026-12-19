package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// TestLinkedMakeupCancelConflictAPI는 대강 인정 사후 변경(/api/timetable/requests/credit)의 연결 보강 CANCEL이
// 시간표 정합성(되살아나는 원수업 교사의 이중 배정)을 어기면 409로 거부되고 인정 변경·보강 상태가 모두 롤백되는지
// 실제 MariaDB 기반 API로 확인합니다.
func TestLinkedMakeupCancelConflictAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	src := protocol.TimetableCell{ID: "c-lmc-api-src", DayOfWeek: 1, Period: 8, ClassName: "9-9", Grade: 9, Subject: "수학", TeacherID: "t07"}
	if err := app.Store.SaveRecord("timetable_cells", src.ID, src); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-16", "targetDate": "2026-11-16",
		"requesterId": "t06", "requesterName": "국어교사", "partnerId": "t07", "partnerName": "조수학",
		"sourceCell": map[string]interface{}{"id": "c-lmc-api-sub", "className": "9-9", "dayOfWeek": 1, "period": 3, "subject": "국어", "teacherId": "t06"},
		"reason":     "출장", "autoApprove": true, "forceApproved": true, "forceApproveReason": "긴급 대리 처리",
	})
	var sub protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &sub); err != nil || code != http.StatusOK || sub.CreditDecision == nil || sub.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 반영 실패: %d %s", code, raw)
	}
	d := time.Now().AddDate(0, 0, 14)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	future := d.Format("2006-01-02")
	save := func(rq protocol.TimetableChangeRequest, committedAt string) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = protocol.StatusApproved, "DATE_ONLY", committedAt
		if err := app.Store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("보강 저장 실패: %v", err)
		}
	}
	save(protocol.TimetableChangeRequest{
		ID: "req-lmc-api-replace", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future,
		RequesterID: "t06", RequesterName: "국어교사", PartnerID: "t07", PartnerName: "조수학", SourceCell: src,
		TargetCell:           protocol.TimetableCell{ClassName: "9-9", Grade: 9, Period: 8, Subject: "국어", TeacherID: "t06"},
		LinkedSubstitutionID: sub.ID, Reason: "결손 보강",
	}, "2026-01-01 09:00:00")
	save(protocol.TimetableChangeRequest{
		ID: "req-lmc-api-dep", RequestType: "MAKEUP_CLASS", TargetDate: future, RequesterID: "t07", RequesterName: "조수학", Reason: "수학 보강",
		TargetCell: protocol.TimetableCell{ClassName: "9-8", Grade: 9, Period: 8, Subject: "수학", TeacherID: "t07"},
	}, "2026-01-02 09:00:00")

	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokAdmin, map[string]interface{}{
		"requestId": sub.ID, "creditMode": "CREDIT", "creditReason": "학습지 자율학습 확인",
		"makeupActions": map[string]string{"req-lmc-api-replace": "CANCEL"},
	})
	if code != http.StatusConflict {
		t.Fatalf("정합성 위반 연동 취소는 409여야 합니다: %d %s", code, raw)
	}
	mk, _ := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", "req-lmc-api-replace")
	s, _ := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", sub.ID)
	if mk == nil || mk.Status != protocol.StatusApproved || len(mk.MakeupLinkHistory) != 0 || s == nil || len(s.CreditHistory) != 1 || s.CreditDecision == nil || s.CreditDecision.Credited { // 승인 단계 기록 1건만
		t.Fatalf("409 거부 시 보강·대강 인정 변경이 모두 롤백되어야 합니다: mk=%+v sub=%+v", mk, s)
	}
}
