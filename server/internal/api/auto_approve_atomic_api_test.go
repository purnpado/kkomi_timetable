package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// TestAutoApproveAtomicAPI는 일과계 즉시 반영(autoApprove)이 신청 저장과 승인을 한 트랜잭션으로 처리하는지 API로 검증합니다.
//   - 승인 단계에서 거부되면(동의·예외 확정 없음) 신청이 저장되지 않고 '승인 대기 등록' 알림(이벤트·감사 기록 원천)도 나가지 않습니다.
//   - 같은 ID로 다시 보내면 남은 기록이 없으므로 ID 충돌 없이 반영됩니다.
//   - 성공하면 예전과 같이 신청 등록 알림 → 승인 알림 순서로 나가고 응답·저장 기록은 승인 상태입니다.
func TestAutoApproveAtomicAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	const reqID = "treq-atomic-auto-1"
	const reason = "즉시반영 원자성 검사"
	body := func(force bool) map[string]interface{} {
		b := map[string]interface{}{
			"id": reqID, "requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-16", "targetDate": "2026-11-16",
			"requesterId": "t02", "requesterName": "이수업", "partnerId": "t07", "partnerName": "조수학",
			"sourceCell": map[string]interface{}{"id": "c-atomic-api", "className": "1-4", "dayOfWeek": 1, "period": 4, "subject": "국어", "teacherId": "t06"},
			"reason":     reason, "autoApprove": true,
		}
		if force {
			b["forceApproved"], b["forceApproveReason"] = true, "긴급 대리 처리"
		}
		return b
	}
	eventsFor := func() []protocol.DomainEvent { // 오래된 순서
		recent := app.Bus.RecentEvents(0)
		var out []protocol.DomainEvent
		for i := len(recent) - 1; i >= 0; i-- {
			if p, ok := recent[i].Payload.(protocol.TimetableChangeRequest); ok && p.ID == reqID {
				out = append(out, recent[i])
			}
		}
		return out
	}

	// 1. 원수업 교사 미동의 + 예외 확정 없음 → 승인 단계 거부. 예전에는 저장 커밋·알림 뒤 삭제했음
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, body(false))
	if code == http.StatusOK {
		t.Fatalf("미동의 즉시 반영은 승인 단계에서 거부돼야 합니다: %d %s", code, raw)
	}
	if code == http.StatusInternalServerError {
		t.Fatalf("승인 단계 거부는 예전처럼 승인 오류 코드(400/409)여야 합니다: %d %s", code, raw)
	}
	if rec, err := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", reqID); err == nil && rec != nil {
		t.Fatalf("거부된 즉시 반영 신청이 저장돼 남았습니다: %+v", rec)
	}
	if evs := eventsFor(); len(evs) != 0 {
		t.Fatalf("거부된 즉시 반영 신청의 알림이 나갔습니다(유령 알림): %+v", evs)
	}

	// 2. 같은 ID로 예외 확정을 붙여 다시 보내면 남은 기록 없이 반영됨
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, body(true))
	var got protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &got)
	if code != http.StatusOK || got.ID != reqID || got.Status != protocol.StatusApproved || !got.ForceApproved {
		t.Fatalf("예외 확정 즉시 반영 실패: %d %s", code, raw)
	}
	rec, err := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", reqID)
	if err != nil || rec == nil || rec.Status != protocol.StatusApproved || rec.ReviewedBy == "" {
		t.Fatalf("즉시 반영 기록이 승인 상태로 저장되지 않았습니다: %+v %v", rec, err)
	}
	evs := eventsFor()
	if len(evs) < 2 || evs[0].Type != protocol.EventTimetableRequested || evs[1].Type != protocol.EventTimetableApproved {
		types := make([]string, 0, len(evs))
		for _, e := range evs {
			types = append(types, string(e.Type))
		}
		t.Fatalf("즉시 반영 알림은 신청 등록 → 승인 순서여야 합니다: %s", strings.Join(types, ","))
	}
	if p := evs[0].Payload.(protocol.TimetableChangeRequest); p.Status != protocol.StatusStaging {
		t.Fatalf("신청 등록 알림 자료는 예전처럼 승인 대기 상태여야 합니다: %s", p.Status)
	}

	// 3. 이미 있는 ID로 즉시 반영하면 신청 단계 409, 기존 승인 기록은 그대로
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, body(true)); code != http.StatusConflict {
		t.Fatalf("기존 ID 즉시 반영은 409여야 합니다: %d %s", code, raw)
	}
	if rec2, _ := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", reqID); rec2 == nil || rec2.Status != protocol.StatusApproved {
		t.Fatalf("ID 충돌 거부 후 기존 승인 기록이 바뀌었습니다: %+v", rec2)
	}
}
