package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestAutoTripReviewsServerClockAPI는 확인 목록(GET /api/timetable/auto-trip-reviews)의 executionState가
// 명시 취소와 같은 서버 기준일(주입 가능한 시계)로 계산되는지 자정 경계에서 검증합니다.
//   - 전날 23:59:59 FUTURE → 당일 00:00:01 SAME_DAY(이때 당일 미실시 확인 없는 취소는 409) → 다음날 00:00:01 PAST(지난 날짜 확인 없는 취소 409)
func TestAutoTripReviewsServerClockAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tok := loginForToken(t, h, "timetable", "1234")
	trips := commitTripEvent(t, app, "evt-clock", "2099-11-16", "t02")
	appr, err := app.Timetable.CommitRequestWithOptions(trips[0].ID, "admin", "일과계", true, "", true, "미배정 확정")
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Calendar.DeleteEvent("evt-clock", "정행사"); err != nil {
		t.Fatal(err)
	}
	day, _ := time.ParseInLocation("2006-01-02", "2099-11-16", time.Local)
	cancel := map[string]any{"requestId": appr.ID, "reason": "행사 취소"}
	for _, c := range []struct {
		at         time.Time
		want       string
		cancelWant int // 0이면 취소 시도 안 함
	}{
		{day.Add(-time.Second), protocol.AutoTripExecFuture, 0},
		{day.Add(time.Second), protocol.AutoTripExecSameDay, http.StatusConflict},
		{day.Add(24*time.Hour + time.Second), protocol.AutoTripExecPast, http.StatusConflict},
	} {
		restore := timetable.SetClockForTest(func() time.Time { return c.at })
		code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/auto-trip-reviews", tok, nil)
		var views []protocol.AutoTripReviewView
		if code != http.StatusOK || json.Unmarshal(raw, &views) != nil || len(views) != 1 || views[0].ExecutionState != c.want {
			restore()
			t.Fatalf("%s 기준 확인 목록 executionState는 %s여야 합니다: %d %s", c.at.Format(time.DateTime), c.want, code, raw)
		}
		if c.cancelWant != 0 {
			if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/auto-trip-reviews/cancel", tok, cancel); code != c.cancelWant {
				restore()
				t.Fatalf("%s 기준 날짜 확인값 없는 취소는 %d여야 합니다: %d %s", c.at.Format(time.DateTime), c.cancelWant, code, raw)
			}
		}
		restore()
	}
}
