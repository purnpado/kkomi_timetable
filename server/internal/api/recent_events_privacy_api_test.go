package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
)

// 최근 알림·WebSocket 개인정보 회귀 검증용 비공개 사유(응답 원문에서 찾기 쉬운 고유 문자열)
const (
	privCancelReason  = "비공개취소사유Q7"
	privReissueReason = "비공개재발행사유Q7"
	privAdminName     = "이수업" // 처리자(일과계 t02)
)

// TestRecentEventsAuditPrivacyAPI는 자동 출장 대강 취소·철회·재발행 뒤 최근 알림(/api/events/recent)과 WebSocket의 공개 범위를 검증합니다.
//   - 일과계: 감사 로그 원본(처리자·사유 포함)을 그대로 받음
//   - 대상 일반 교사(t06): 본인 대상 알림은 받되 처리자·사유·자료(payload)·대상 목록 없음, 최상위 actor는 "일과계"
//   - 대상이 아닌 교사(t03): 남의 대상 알림을 받지 않음
//   - WebSocket 알림도 최상위 actorId·actorName에 처리자를 싣지 않음
func TestRecentEventsAuditPrivacyAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	srv := httptest.NewServer(h)
	defer srv.Close()
	tok := loginForToken(t, h, "timetable", "1234")
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokOther := loginForToken(t, h, "internal", "1234")

	wsConn, _, err := websocket.DefaultDialer.Dial(strings.Replace(srv.URL, "http://", "ws://", 1)+"/ws?token="+url.QueryEscape(tokT06), nil)
	if err != nil {
		if strings.Contains(err.Error(), "operation not permitted") {
			t.Skip("제한된 샌드박스 환경에서 로컬 TCP 연결이 차단되어 WebSocket 테스트를 건너뜁니다")
		}
		t.Fatalf("WebSocket 연결 실패: %v", err)
	}
	defer wsConn.Close()

	// 승인 자동 출장 대강 → 원천 행사 삭제 → 일과계 명시 취소
	trips := commitTripEvent(t, app, "evt-priv-c", "2099-11-16", "t06")
	appr, err := app.Timetable.CommitRequestWithOptions(trips[0].ID, "admin", "일과계", true, "", true, "미배정 확정")
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Calendar.DeleteEvent("evt-priv-c", "정행사"); err != nil {
		t.Fatal(err)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/auto-trip-reviews/cancel", tok,
		map[string]any{"requestId": appr.ID, "reason": privCancelReason}); code != http.StatusOK {
		t.Fatalf("명시 취소 실패: %d %s", code, raw)
	}
	assertWSNoticeHidesActor(t, wsConn, "[출장 대강 취소]")

	// 대기 건 철회(출장 교사 본인) → 일과계 재발행
	wid := commitTripEvent(t, app, "evt-priv-w", "2099-11-23", "t06")[0].ID
	if _, err := app.Timetable.CancelRequest(wid, "t06", "강국어", false); err != nil {
		t.Fatal(err)
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/auto-trip-withdrawals/reissue", tok,
		map[string]any{"requestId": wid, "reason": privReissueReason}); code != http.StatusOK {
		t.Fatalf("재발행 실패: %d %s", code, raw)
	}
	assertWSNoticeHidesActor(t, wsConn, "[자동 출장 대강 재발행]")

	// 일과계: 감사 로그 원본 보존(버스 알림 기록은 비동기 저장이라 잠시 기다림)
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, raw := doRecorderReq(t, h, http.MethodGet, "/api/events/recent", tok, nil)
		s := string(raw)
		if strings.Contains(s, privCancelReason) && strings.Contains(s, privReissueReason) && strings.Contains(s, "처리자: "+privAdminName) &&
			strings.Contains(s, "[자동 출장 대강 철회]") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("일과계 최근 알림에 감사 로그 원본(사유·처리자)이 있어야 합니다: %s", s)
		}
		time.Sleep(50 * time.Millisecond)
	}

	// 대상 일반 교사: 본인 알림만, 처리자·사유·자료 없음
	t06List := getRecentEvents(t, h, tokT06)
	sawCancel, sawReissue := false, false
	for _, e := range t06List {
		raw, _ := json.Marshal(e)
		assertNoPrivate(t, "t06", string(raw))
		if e.Payload != nil || len(e.TargetIDs) > 0 {
			t.Fatalf("일반 교사 최근 알림에 자료·대상 목록이 실렸습니다: %s", raw)
		}
		if strings.HasPrefix(e.Title, "[출장 대강 취소]") || strings.HasPrefix(e.Title, "[자동 출장 대강 재발행]") {
			if e.ActorID != "" || e.ActorName != "일과계" {
				t.Fatalf("일과계 처리 알림의 처리자는 숨겨야 합니다: %s", raw)
			}
			sawCancel = sawCancel || strings.HasPrefix(e.Title, "[출장 대강 취소]")
			sawReissue = sawReissue || strings.HasPrefix(e.Title, "[자동 출장 대강 재발행]")
		}
	}
	if !sawCancel || !sawReissue {
		t.Fatalf("대상 교사는 본인 취소·재발행 알림을 받아야 합니다(취소 %v, 재발행 %v): %+v", sawCancel, sawReissue, t06List)
	}

	// 대상이 아닌 교사: 남의 대상 알림 없음, 전체 알림은 유지
	otherList := getRecentEvents(t, h, tokOther)
	if len(otherList) == 0 {
		t.Fatal("대상이 아닌 교사도 전체 알림(행사 등)은 받아야 합니다")
	}
	for _, e := range otherList {
		raw, _ := json.Marshal(e)
		assertNoPrivate(t, "t03", string(raw))
		if strings.Contains(e.Title, "출장 대강") {
			t.Fatalf("대상이 아닌 교사에게 다른 교사 대상 알림이 노출됐습니다: %s", raw)
		}
	}
}

// commitTripEvent는 인솔 출장 행사를 확정해 자동 출장 대기 건을 만들고 돌려줍니다.
func commitTripEvent(t *testing.T, a *api.ServerApp, id, date, lead string) []protocol.TimetableChangeRequest {
	t.Helper()
	ev, err := a.Calendar.ProposeEvent(protocol.SchoolEvent{ID: id, Title: "인솔", Department: "체육부", EventDate: date,
		StartPeriod: 1, EndPeriod: 7, LeadTeachers: []string{lead}, LinkType: protocol.EventLinkTeacherTrip})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := a.Calendar.CommitEvent(ev.ID, "정행사", true); err != nil {
		t.Fatal(err)
	}
	reqs, _ := a.Timetable.ListRequests()
	var out []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if rq.AutoTripOrigin != nil && rq.AutoTripOrigin.SourceID == id && rq.Status == protocol.StatusStaging {
			out = append(out, rq)
		}
	}
	if len(out) == 0 {
		t.Fatalf("자동 출장 대기 건이 만들어지지 않았습니다(%s, %s)", id, lead)
	}
	return out
}

func getRecentEvents(t *testing.T, h http.Handler, tok string) []protocol.DomainEvent {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/events/recent", tok, nil)
	var list []protocol.DomainEvent
	if code != http.StatusOK || json.Unmarshal(raw, &list) != nil {
		t.Fatalf("최근 알림 조회 실패: %d %s", code, raw)
	}
	return list
}

func assertNoPrivate(t *testing.T, who, raw string) {
	t.Helper()
	for _, s := range []string{privCancelReason, privReissueReason, "처리자", "[자동 출장 대강 철회]", "[자동 출장 대강 취소]"} {
		if strings.Contains(raw, s) {
			t.Fatalf("%s 최근 알림에 감사 원문(%q)이 노출됐습니다: %s", who, s, raw)
		}
	}
}

// assertWSNoticeHidesActor는 제목이 prefix로 시작하는 WebSocket 알림을 기다려 처리자·사유가 없는지 확인합니다.
func assertWSNoticeHidesActor(t *testing.T, c *websocket.Conn, prefix string) {
	t.Helper()
	_ = c.SetReadDeadline(time.Now().Add(5 * time.Second))
	for {
		_, msg, err := c.ReadMessage()
		if err != nil {
			t.Fatalf("WebSocket 알림(%s)을 받지 못했습니다: %v", prefix, err)
		}
		var e protocol.DomainEvent
		if json.Unmarshal(msg, &e) != nil || !strings.HasPrefix(e.Title, prefix) {
			continue
		}
		s := string(msg)
		if e.ActorID != "" || e.ActorName != "일과계" || strings.Contains(s, privAdminName) ||
			strings.Contains(s, privCancelReason) || strings.Contains(s, privReissueReason) {
			t.Fatalf("WebSocket 알림(%s)에 처리자·사유가 실렸습니다: %s", prefix, s)
		}
		return
	}
}
