package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

// 반영 보류(overlay_hold.go)가 기간 통계·교실보드 학급 알림·나이스 결보강대장 내보내기에서
// 정상 처리로 오인되지 않는지(원장·나이스 도우미와 같은 서버 기준) 실제 MariaDB와 HTTP 경로로 검증합니다.

func mondayOf(d time.Time) time.Time {
	off := int(d.Weekday()) - 1
	if off < 0 {
		off = 6
	}
	return d.AddDate(0, 0, -off)
}

// TestOverlayHoldExcludedFromStatsBoardAndExport는 다음을 검증합니다.
//   - 행사로 막힌 칸의 승인 대강(SOURCE_BLOCKED): 날짜가 지나도 보류. 통계 실적·교실보드 알림에서 빠지고 내보내기에 '미반영'
//   - 원수업 없는 칸의 미래 대강(NO_SOURCE_LESSON): 보류
//   - 원수업 없는 칸의 지난 대강: 현재 시간표 기준 판정이라 소급 제외하지 않고 실적 유지 + 확인 필요(reviewChangeIds)
func TestOverlayHoldExcludedFromStatsBoardAndExport(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	now := time.Now()
	boardMon := mondayOf(now) // 교실보드 '이번 주'(서버 time.Now 기준)
	day := boardMon.Format("2006-01-02")
	past := boardMon.AddDate(0, 0, -14).Format("2006-01-02")
	future := boardMon.AddDate(0, 0, 21).Format("2006-01-02")

	cells := []protocol.TimetableCell{
		{ID: "ohr-1", DayOfWeek: 1, Period: 1, ClassName: "9-8", Grade: 9, Subject: "국어", TeacherID: "t06"},
		{ID: "ohr-2", DayOfWeek: 1, Period: 2, ClassName: "9-8", Grade: 9, Subject: "국어", TeacherID: "t06"},
	}
	for _, c := range cells {
		if err := app.Store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	ev := protocol.SchoolEvent{ID: "ohr-ev", Title: "체육대회", Status: protocol.StatusApproved, LinkType: protocol.EventLinkClassBlock,
		EventDate: day, EndDate: day, StartPeriod: 1, EndPeriod: 1, TargetClasses: []string{"9-8"}}
	if err := app.Store.SaveRecord("school_events", ev.ID, ev); err != nil {
		t.Fatalf("행사 저장 실패: %v", err)
	}
	sub := func(id, date string, period int, subj string) protocol.TimetableChangeRequest {
		src := protocol.TimetableCell{ClassName: "9-8", Grade: 9, DayOfWeek: 1, Period: period, Subject: "국어", TeacherID: "t06"}
		return protocol.TimetableChangeRequest{ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved,
			SourceDate: date, TargetDate: date, RequesterID: "t06", RequesterName: "신청", PartnerID: "t09", PartnerName: "대강",
			SourceCell: src, TargetCell: protocol.TimetableCell{Subject: subj}, CommittedAt: date + " 00:00:00", Reason: "출장"}
	}
	reqs := []protocol.TimetableChangeRequest{
		sub("ohr-ok", day, 2, "정상대강"),
		sub("ohr-blocked", day, 1, "막힌대강"),
		sub("ohr-future-empty", future, 5, "미래빈칸"),
		sub("ohr-past-empty", past, 5, "지난빈칸"),
	}
	for _, rq := range reqs {
		if err := app.Store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("요청 저장 실패: %v", err)
		}
	}

	// 1. 기간 통계: 보류 2건은 실적에서 빠지고 heldChanges로, 지난 빈칸 대강은 실적 유지 + 확인 필요
	from, to := boardMon.AddDate(0, 0, -21).Format("2006-01-02"), boardMon.AddDate(0, 0, 28).Format("2006-01-02")
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/stats/summary?mode=CUSTOM&startDate="+from+"&endDate="+to, tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("기간 통계 조회 실패: %d %s", code, raw)
	}
	var rep protocol.PeriodStatsReport
	if err := json.Unmarshal(raw, &rep); err != nil {
		t.Fatalf("기간 통계 해석 실패: %v", err)
	}
	approved := map[string]bool{}
	for _, rq := range rep.ApprovedChanges {
		approved[rq.ID] = true
	}
	held := map[string]bool{}
	for _, rq := range rep.HeldChanges {
		held[rq.ID] = true
	}
	if rep.TotalSubstitutes != 2 || rep.TotalHeldChanges != 2 || !approved["ohr-ok"] || !approved["ohr-past-empty"] ||
		!held["ohr-blocked"] || !held["ohr-future-empty"] || rep.HeldReasons["ohr-blocked"] == "" || rep.HoldIndexError != "" {
		t.Fatalf("기간 통계가 보류 건을 정상 처리로 집계했습니다: total=%d held=%d approved=%v held=%v reasons=%v err=%q",
			rep.TotalSubstitutes, rep.TotalHeldChanges, approved, held, rep.HeldReasons, rep.HoldIndexError)
	}
	if strings.Join(rep.ReviewChangeIDs, ",") != "ohr-past-empty" {
		t.Fatalf("지난 날짜 보류는 확인 필요로 표시되어야 합니다: %v", rep.ReviewChangeIDs)
	}
	for _, st := range rep.TeacherStats {
		if st.TeacherID == "t09" && st.SubstituteGivenCount != 2 {
			t.Fatalf("대강 교사 실적은 반영된 2건만이어야 합니다: %+v", st)
		}
	}

	// 1-1. 학기 원장도 같은 기준: 보류 대강 2건, 지난 날짜 확인 필요 1건(집계 유지)
	led, err := app.Timetable.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("원장 계산 실패: %v", err)
	}
	if led.Summary["substitutionHeldCount"] != 2 || led.Summary["overlayHoldReviewCount"] != 1 || strings.Join(led.HeldSubstitutionIDs, ",") != "ohr-blocked,ohr-future-empty" {
		t.Fatalf("원장 보류·확인 필요 건수가 통계와 다릅니다: %v / %v", led.Summary, led.HeldSubstitutionIDs)
	}

	// 2. 교실보드 학급 알림: 행사로 막혀 반영되지 않은 대강은 띄우지 않음
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/public/classroom?class=9-8", "", nil)
	if code != http.StatusOK {
		t.Fatalf("교실보드 조회 실패: %d %s", code, raw)
	}
	var board struct {
		WeeklyChanges []struct {
			To string `json:"to"`
		} `json:"weeklyChanges"`
	}
	_ = json.Unmarshal(raw, &board)
	var tos []string
	for _, c := range board.WeeklyChanges {
		tos = append(tos, c.To)
	}
	if got := strings.Join(tos, ","); got != "정상대강" {
		t.Fatalf("교실보드에는 실제 반영된 대강만 보여야 합니다: %q", got)
	}

	// 3. 나이스 결보강대장 내보내기: 행은 보존하되 '시간표 반영' 열로 구분
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/export/xlsx", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("결보강대장 내보내기 실패: %d", code)
	}
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("엑셀 해석 실패: %v", err)
	}
	defer func() { _ = f.Close() }()
	rows, _ := f.GetRows("나이스_결보강대장")
	labels := map[string]string{}
	heldCount := ""
	for _, r := range rows {
		if len(r) >= 11 {
			labels[r[6]] = r[10]
		}
		if len(r) >= 2 && r[0] == "시간표 미반영(보류)" {
			heldCount = r[1]
		}
	}
	if !strings.HasPrefix(labels["정상대강 (대강)"], "반영") || !strings.HasPrefix(labels["막힌대강 (대강)"], "미반영") ||
		!strings.HasPrefix(labels["미래빈칸 (대강)"], "미반영") || !strings.HasPrefix(labels["지난빈칸 (대강)"], "확인 필요") || heldCount != "2" {
		t.Fatalf("결보강대장 반영 상태 표시가 올바르지 않습니다: %v / 미반영 %q", labels, heldCount)
	}
}
