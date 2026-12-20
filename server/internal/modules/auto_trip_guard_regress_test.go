package modules_test

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 자동 출장 대강 독립 검토 후속 회귀 검증(명시 취소 경고의 연쇄 단계, 지난 날짜 재발행 확인)

// TestAutoTripCancelWarnsChainMiddleStep은 명시 취소 응답의 승인 대기 경고(pendingRelatedIds)가 연쇄 교환의
// 중간 단계 칸 ID(신청 날짜가 달라도 단계 날짜가 같으면 포함)를 놓치지 않고, 다른 주·무관한 신청은 넣지 않는지 검증합니다.
func TestAutoTripCancelWarnsChainMiddleStep(t *testing.T) {
	fixClock(t, "2026-11-10")
	e := newTripEnv(t)
	ev := e.tripEvent("evt-cm", "2026-11-16")
	a := e.approve(e.trips("evt-cm")[0].ID)
	if err := e.cal.DeleteEvent(ev.ID, "정행사"); err != nil {
		t.Fatal(err)
	}
	other := protocol.TimetableCell{ID: "zz-x", ClassName: "9-9", Period: 1, DayOfWeek: 2}
	chain := func(id, date, stepDate, cellID string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{ID: id, RequestType: "CHAIN", Scope: "DATE_ONLY", Status: protocol.StatusStaging,
			SourceDate: date, TargetDate: date, RequesterID: "t05", SourceCell: other, TargetCell: other,
			ChainSteps: []protocol.ChainSwapStep{
				{Step: 1, CellID: "zz-a", ClassName: "9-9", FromDay: 2, FromPeriod: 1, ToDay: 2, ToPeriod: 2},
				{Step: 2, CellID: cellID, ClassName: "9-9", FromDay: 1, FromPeriod: 2, FromDate: stepDate, ToDay: 2, ToPeriod: 1},
				{Step: 3, CellID: "zz-b", ClassName: "9-9", FromDay: 2, FromPeriod: 2, ToDay: 1, ToPeriod: 2},
			}}
	}
	for _, rq := range []protocol.TimetableChangeRequest{
		chain("ch-same", "2026-11-16", "", a.SourceCell.ID),                 // 같은 날짜, 중간 단계만 걸림
		chain("ch-step-date", "2026-11-17", "2026-11-16", a.SourceCell.ID),  // 신청 날짜는 다르고 단계 날짜가 같음
		chain("ch-other-week", "2026-11-23", "2026-11-23", a.SourceCell.ID), // 다른 주
		chain("ch-unrelated", "2026-11-16", "", "zz-c"),                     // 무관한 칸
	} {
		if err := e.store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatal(err)
		}
	}
	res, err := e.tt.CancelStaleAutoTrip(protocol.AutoTripCancelInput{RequestID: a.ID, Reason: "행사 취소"}, "admin", "일과계")
	if err != nil {
		t.Fatalf("명시 취소 실패: %v", err)
	}
	if want := []string{"ch-same", "ch-step-date"}; !slices.Equal(res.PendingRelatedIDs, want) {
		t.Fatalf("연쇄 중간 단계에 걸린 대기 신청 경고가 다릅니다: got %v want %v", res.PendingRelatedIDs, want)
	}
	if !slices.ContainsFunc(res.Warnings, func(w string) bool { return strings.Contains(w, "ch-same") }) {
		t.Fatalf("경고 문구에 대기 신청 ID가 있어야 합니다: %v", res.Warnings)
	}
}

func withdrawal(t *testing.T, e *tripEnv, id string) protocol.AutoTripWithdrawal {
	t.Helper()
	w, err := database.LoadRecord[protocol.AutoTripWithdrawal](e.store, "auto_trip_withdrawals", id)
	if err != nil || w == nil {
		t.Fatalf("철회 기록(%s) 조회 실패: %v", id, err)
	}
	return *w
}

// TestAutoTripReissuePastNeedsConfirm은 지난 날짜(서버 기준) 발생분 재발행이 confirmPastReissue 없이는 409이고 아무것도 바꾸지 않으며,
// 확인하면 새 대기 건·철회 기록(reissuePastConfirmed)·감사 로그에 사후 등록 확인이 남는지, 오늘 발생분은 예전처럼 사유만으로 되는지,
// 같은 기록을 동시에 재발행하면 한 건만 성공하는지 검증합니다.
func TestAutoTripReissuePastNeedsConfirm(t *testing.T) {
	fixClock(t, "2026-11-23")
	e := newTripEnv(t)
	e.tripEvent("evt-rp", "2026-11-16")
	past := e.trips("evt-rp")
	if len(past) < 2 {
		t.Fatalf("검증에는 자동 출장 대기 2건 이상이 필요합니다: %d", len(past))
	}
	for _, p := range past[:2] {
		if _, err := e.tt.CancelRequest(p.ID, "t02", "출장교사", false); err != nil {
			t.Fatalf("철회 실패: %v", err)
		}
	}
	w := past[0]
	before := len(e.trips("evt-rp"))
	if _, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: w.ID, Reason: "사후 등록"}, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripReissueConflict) {
		t.Fatalf("지난 날짜 재발행은 사후 등록 확인 없이 409여야 합니다: %v", err)
	}
	if got := withdrawal(t, e, w.ID); got.ReissuedAt != "" || got.ReissuePastConfirmed {
		t.Fatalf("거부된 재발행이 철회 기록을 바꿨습니다: %+v", got)
	}
	if got := len(e.trips("evt-rp")); got != before {
		t.Fatalf("거부된 재발행이 대기 건을 만들었습니다: %d→%d", before, got)
	}

	// 동시 재발행: 확인값과 함께 같은 기록을 동시에 보내면 하나만 성공
	var wg sync.WaitGroup
	results := make([]error, 4)
	ids := make([]string, 4)
	for i := range results {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			r, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: w.ID, Reason: "그날 실제 출장, 사후 등록", ConfirmPastReissue: true}, "admin", "일과계")
			results[i], ids[i] = err, r.ID
		}(i)
	}
	wg.Wait()
	ok, newID := 0, ""
	for i, err := range results {
		switch {
		case err == nil:
			ok, newID = ok+1, ids[i]
		case !errors.Is(err, timetable.ErrAutoTripReissueConflict):
			t.Fatalf("동시 재발행의 실패는 409여야 합니다: %v", err)
		}
	}
	if ok != 1 || newID == "" || newID == w.ID {
		t.Fatalf("동시 재발행은 정확히 한 건만 성공해야 합니다: 성공 %d, %v", ok, results)
	}
	got := withdrawal(t, e, w.ID)
	if !got.ReissuePastConfirmed || got.ReissuedRequestID != newID || got.ReissueReason == "" {
		t.Fatalf("지난 날짜 사후 등록 확인이 철회 기록에 남아야 합니다: %+v", got)
	}
	logs, err := e.store.ListAuditLogs(200)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(logs, func(l protocol.DomainEvent) bool {
		return strings.Contains(l.Title, "재발행") && strings.Contains(l.Message, newID) && strings.Contains(l.Message, "지난 날짜 사후 등록 확인: true")
	}) {
		t.Fatalf("감사 로그에 지난 날짜 사후 등록 확인이 남아야 합니다")
	}

	// 오늘 발생분: 확인값 없이도 예전처럼 재발행되고 사후 등록 확인은 기록하지 않음(보내도 무시)
	e.tripEvent("evt-rt", "2026-11-23")
	today := e.trips("evt-rt")[0]
	if _, err := e.tt.CancelRequest(today.ID, "t02", "출장교사", false); err != nil {
		t.Fatal(err)
	}
	re, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: today.ID, Reason: "출장 확정", ConfirmPastReissue: true}, "admin", "일과계")
	if err != nil || re.Status != protocol.StatusStaging {
		t.Fatalf("오늘 발생분 재발행은 사유만으로 되어야 합니다: %v %+v", err, re)
	}
	if got := withdrawal(t, e, today.ID); got.ReissuePastConfirmed {
		t.Fatalf("오늘 발생분은 지난 날짜 사후 등록 확인을 기록하지 않아야 합니다: %+v", got)
	}
}

// TestAutoTripCancelAmbiguousLegacyID는 출처 기록이 없는 예전 ID가 여러 날 행사 'lgx'(11-16~17)와 하루 행사 'lgx-2026-11-16'
// 둘로 해석될 때, 해석기가 고른 하루 행사가 날짜를 옮겨 대상이 아니게 되었더라도 여러 날 행사가 지금도 그 발생분을 대상으로 하면
// 명시 취소를 409로 막는지 검증합니다(지금 대상인 수업을 잘못 취소하지 않음).
func TestAutoTripCancelAmbiguousLegacyID(t *testing.T) {
	fixClock(t, "2026-11-10")
	e := newTripEnv(t)
	multi, err := e.cal.ProposeEvent(protocol.SchoolEvent{ID: "lgx", Title: "인솔 lgx", Department: "체육부", EventDate: "2026-11-16", EndDate: "2026-11-17",
		StartPeriod: 1, EndPeriod: 7, LeadTeachers: []string{"t02"}, LinkType: protocol.EventLinkTeacherTrip})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.cal.CommitEvent(multi.ID, "정행사", true); err != nil {
		t.Fatal(err)
	}
	single := e.tripEvent("lgx-2026-11-16", "2026-11-16")
	base := e.trips("lgx-2026-11-16")[0]
	legacy := base
	legacy.ID = "evt-trip-lgx-2026-11-16-t02-" + base.SourceCell.ID
	legacy.AutoTripOrigin = nil
	legacy.Status, legacy.ReviewedBy, legacy.CommittedAt = protocol.StatusApproved, "일과계", "2026-11-09 09:00:00"
	if err := e.store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatal(err)
	}
	// 하루 행사를 다른 날짜로 옮김: 해석기가 고르는 'lgx-2026-11-16'은 대상이 아니지만, 'lgx'는 여전히 11-16을 대상으로 함
	single.EventDate, single.EndDate = "2026-11-30", "2026-11-30"
	e.update(single)
	_, err = e.tt.CancelStaleAutoTrip(protocol.AutoTripCancelInput{RequestID: legacy.ID, Reason: "행사 날짜 변경"}, "admin", "일과계")
	if !errors.Is(err, timetable.ErrAutoTripCancelConflict) || !strings.Contains(err.Error(), "lgx") {
		t.Fatalf("다른 해석의 원천이 지금도 대상이면 취소를 막아야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](e.store, "timetable_requests", legacy.ID); rec == nil || rec.Status != protocol.StatusApproved {
		t.Fatalf("거부된 취소가 승인 기록을 바꿨습니다: %+v", rec)
	}
}
