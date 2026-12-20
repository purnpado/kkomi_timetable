package modules_test

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 자동 출장 대강 독립 검토 재현(R1·R2·R3) 회귀 검증

func fixClock(t *testing.T, day string) {
	t.Helper()
	d, err := time.ParseInLocation("2006-01-02", day, time.Local)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(timetable.SetClockForTest(func() time.Time { return d.Add(10 * time.Hour) }))
}

func weekJSON(t *testing.T, e *tripEnv, mon string) string {
	t.Helper()
	cells, err := e.tt.ListWeekCells(mon)
	if err != nil {
		t.Fatalf("주차 시간표 조회 실패: %v", err)
	}
	b, _ := json.Marshal(cells)
	return string(b)
}

func (e *tripEnv) view(today, id string) (protocol.AutoTripReviewView, bool) {
	e.t.Helper()
	list, err := e.tt.ListAutoTripReviewViews(today)
	if err != nil {
		e.t.Fatalf("확인 목록 조회 실패: %v", err)
	}
	for _, v := range list {
		if v.RequestID == id {
			return v, true
		}
	}
	return protocol.AutoTripReviewView{}, false
}

// TestAutoTripStaleApprovedExplicitCancel(R3): 날짜를 옮긴 행사의 옛 날짜 승인 건은 자동 취소되지 않고,
// 새 날짜 건까지 승인하면 확인 목록이 두 날짜 동시 반영(doubleApplied)을 알려 주며, 일과계 명시 취소는
// 사유·상태 확인·중복 방지·후속 대상 여부를 검사한 뒤 CANCELLED·이력·확인 기록 해제로 주차 시간표를 승인 전으로 되돌리는지 검증합니다.
func TestAutoTripStaleApprovedExplicitCancel(t *testing.T) {
	fixClock(t, "2026-11-10")
	e := newTripEnv(t)
	ev := e.tripEvent("evt-sc", "2026-11-16")
	list := e.trips("evt-sc")
	weekBefore := weekJSON(t, e, "2026-11-16")
	a := e.approve(list[0].ID)
	if weekJSON(t, e, "2026-11-16") == weekBefore {
		t.Fatalf("승인한 출장 대강이 주차 시간표에 반영되지 않아 검증할 수 없습니다")
	}
	ev.EventDate, ev.EndDate = "2026-11-23", "2026-11-23"
	e.update(ev)

	v, ok := e.view("2026-11-10", a.ID)
	if !ok || v.ExecutionState != protocol.AutoTripExecFuture || v.DoubleApplied || len(v.Replacements) != 1 ||
		v.Replacements[0].Status != protocol.StatusStaging || v.Replacements[0].Date != "2026-11-23" {
		t.Fatalf("옛 승인 건 확인 항목에 새 날짜 대기 건이 대응 건으로 나와야 합니다: %+v", v)
	}
	b := e.approve(v.Replacements[0].RequestID)
	if v, _ = e.view("2026-11-10", a.ID); !v.DoubleApplied || v.Replacements[0].Status != protocol.StatusApproved {
		t.Fatalf("새 날짜 건 승인 뒤에는 두 날짜 동시 반영(doubleApplied)을 알려야 합니다: %+v", v)
	}
	if got, _ := database.LoadRecord[protocol.TimetableChangeRequest](e.store, "timetable_requests", a.ID); got.Status != protocol.StatusApproved {
		t.Fatalf("새 날짜 승인이 옛 승인 건을 자동으로 바꿨습니다: %+v", got)
	}

	in := protocol.AutoTripCancelInput{RequestID: a.ID}
	if _, err := e.tt.CancelStaleAutoTrip(in, "admin", "일과계"); err == nil || errors.Is(err, timetable.ErrAutoTripCancelConflict) {
		t.Fatalf("사유 없는 취소는 입력 오류여야 합니다: %v", err)
	}
	in.Reason, in.ExpectedStatus = "행사 날짜가 11-23으로 변경됨", protocol.StatusStaging
	if _, err := e.tt.CancelStaleAutoTrip(in, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripCancelConflict) {
		t.Fatalf("화면 상태와 다르면 409여야 합니다: %v", err)
	}
	if _, err := e.tt.CancelStaleAutoTrip(protocol.AutoTripCancelInput{RequestID: b.ID, Reason: "x"}, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripCancelConflict) {
		t.Fatalf("원천이 지금도 대상으로 하는 건은 취소하면 안 됩니다: %v", err)
	}
	in.ExpectedStatus = protocol.StatusApproved
	res, err := e.tt.CancelStaleAutoTrip(in, "admin", "일과계")
	if err != nil {
		t.Fatalf("명시 취소 실패: %v", err)
	}
	c := res.Cancellation
	if res.Request.Status != protocol.StatusCancelled || c.Reason != in.Reason || c.DecidedBy != "일과계" || c.AutoTripReviewReason != protocol.AutoTripReviewNotTarget || c.PastNotHeldConfirmed {
		t.Fatalf("취소 기록이 올바르지 않습니다: %+v", res)
	}
	if _, still := e.reviews()[a.ID]; still {
		t.Fatalf("취소한 건의 확인 기록이 남았습니다")
	}
	if got := weekJSON(t, e, "2026-11-16"); got != weekBefore {
		t.Fatalf("취소 뒤 11-16 주 시간표가 승인 전과 같아야 합니다")
	}
	if _, err := e.tt.CancelStaleAutoTrip(in, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripCancelConflict) {
		t.Fatalf("중복 취소는 409여야 합니다: %v", err)
	}

	// 행사를 다시 11-16으로 되돌리면 취소 기록은 보존하고 새 ID 대기 건을 만듦(같은 ID 재사용 없음)
	ev.EventDate, ev.EndDate = "2026-11-16", "2026-11-16"
	e.update(ev)
	var reborn []protocol.TimetableChangeRequest
	for _, rq := range e.trips("evt-sc") {
		if rq.AutoTripOrigin.CellID == a.AutoTripOrigin.CellID && rq.SourceDate == "2026-11-16" {
			reborn = append(reborn, rq)
		}
	}
	if len(reborn) != 2 {
		t.Fatalf("취소 건과 새 대기 건이 함께 있어야 합니다: %+v", reborn)
	}
	for _, rq := range reborn {
		if rq.ID == a.ID && rq.Status != protocol.StatusCancelled {
			t.Fatalf("취소 기록이 바뀌었습니다: %+v", rq)
		}
		if rq.ID != a.ID && (rq.Status != protocol.StatusStaging || !strings.HasPrefix(rq.ID, a.ID+"-v")) {
			t.Fatalf("되돌린 날짜에는 새 ID 대기 건이 있어야 합니다: %+v", rq)
		}
	}
}

// TestAutoTripCancelDateGuards(R3): 오늘·지난 날짜 건은 실제 미실시 확인값 없이는 409이고, 확인값과 함께면 이력에 남는지 검증합니다.
func TestAutoTripCancelDateGuards(t *testing.T) {
	fixClock(t, "2026-11-23")
	e := newTripEnv(t)
	ev := e.tripEvent("evt-dg", "2026-11-23")
	list := e.trips("evt-dg")
	today := e.approve(list[0].ID)
	if err := e.cal.DeleteEvent(ev.ID, "정행사"); err != nil {
		t.Fatal(err)
	}
	in := protocol.AutoTripCancelInput{RequestID: today.ID, Reason: "행사 취소"}
	if _, err := e.tt.CancelStaleAutoTrip(in, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripCancelConflict) {
		t.Fatalf("오늘 건은 미실시 확인 없이 취소하면 안 됩니다: %v", err)
	}
	in.ConfirmSameDayNotHeld = true
	res, err := e.tt.CancelStaleAutoTrip(in, "admin", "일과계")
	if err != nil || !res.Cancellation.SameDay || res.Cancellation.AutoTripReviewReason != protocol.AutoTripReviewSourceRemoved {
		t.Fatalf("오늘 건 확인 취소 실패: %v %+v", err, res)
	}

	// 지난 날짜(11-16) 건
	ev2 := e.tripEvent("evt-dg2", "2026-11-16")
	past := e.approve(e.trips("evt-dg2")[0].ID)
	ev2.EventDate, ev2.EndDate = "2026-11-30", "2026-11-30"
	e.update(ev2)
	if v, _ := e.view("2026-11-23", past.ID); v.ExecutionState != protocol.AutoTripExecPast {
		t.Fatalf("지난 날짜 건은 PAST로 표시해야 합니다: %+v", v)
	}
	pin := protocol.AutoTripCancelInput{RequestID: past.ID, Reason: "출장 날짜 변경, 11-16은 원 교사 수업", ConfirmSameDayNotHeld: true}
	if _, err := e.tt.CancelStaleAutoTrip(pin, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripCancelConflict) {
		t.Fatalf("지난 건은 정정 확인(confirmPastNotHeld) 없이 409여야 합니다: %v", err)
	}
	pin.ConfirmPastNotHeld = true
	res, err = e.tt.CancelStaleAutoTrip(pin, "admin", "일과계")
	if err != nil || !res.Cancellation.PastNotHeldConfirmed || len(res.Warnings) == 0 {
		t.Fatalf("지난 건 정정 실패: %v %+v", err, res)
	}
}

// TestAutoTripWithdrawNoResurrect(R1): 출장 교사가 철회한 대기 건은 제목 수정 재발행으로 같은 ID로 되살아나지 않고,
// 철회 기록이 남으며, 일과계 재발행은 사유와 함께 새 ID 대기 건을 한 번만 만들고, 대상이 아니게 된 발생분은 재발행을 거부하는지 검증합니다.
func TestAutoTripWithdrawNoResurrect(t *testing.T) {
	fixClock(t, "2026-11-10") // 발생분이 미래인 기본 재발행(지난 날짜 사후 등록 확인 불필요)
	e := newTripEnv(t)
	ev := e.tripEvent("evt-wd", "2026-11-16")
	list := e.trips("evt-wd")
	n := len(list)
	w := list[0]
	if _, err := e.tt.CancelRequest(w.ID, "t02", "출장교사", false); err != nil {
		t.Fatalf("철회 실패: %v", err)
	}
	ev.Title = "인솔 evt-wd(장소)"
	e.update(ev)
	after := e.trips("evt-wd")
	if len(after) != n-1 {
		t.Fatalf("철회한 발생분이 재발행으로 되살아났습니다: %d→%d", n, len(after))
	}
	for _, rq := range after {
		if rq.ID == w.ID || rq.AutoTripOrigin.CellID == w.AutoTripOrigin.CellID {
			t.Fatalf("철회한 발생분이 되살아났습니다: %+v", rq)
		}
	}
	ws, _ := e.tt.ListAutoTripWithdrawals()
	if len(ws) != 1 || ws[0].RequestID != w.ID || ws[0].WithdrawnByID != "t02" || ws[0].ByAdmin || ws[0].Origin.SourceID != "evt-wd" {
		t.Fatalf("철회 기록이 남아야 합니다: %+v", ws)
	}

	if _, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: w.ID}, "admin", "일과계"); err == nil {
		t.Fatalf("사유 없는 재발행은 거부해야 합니다")
	}
	re, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: w.ID, Reason: "출장 확정, 대강 필요"}, "admin", "일과계")
	if err != nil || re.ID == w.ID || re.Status != protocol.StatusStaging || re.AutoTripOrigin == nil || re.AutoTripOrigin.CellID != w.AutoTripOrigin.CellID || len(re.PartnerAgreements) != 0 {
		t.Fatalf("재발행은 새 ID 대기 건(동의 새로 받음)이어야 합니다: %v %+v", err, re)
	}
	if _, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: w.ID, Reason: "다시"}, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripReissueConflict) {
		t.Fatalf("이미 재발행한 기록은 409여야 합니다: %v", err)
	}
	if got := e.trips("evt-wd"); len(got) != n {
		t.Fatalf("재발행 뒤 건수는 원래대로여야 합니다: %d", len(got))
	}

	// 일과계가 철회한 뒤 날짜가 바뀌면 그 발생분은 더는 대상이 아니라 재발행 409, 새 날짜 건은 철회와 무관하게 생성
	re2 := e.trips("evt-wd")[1]
	if _, err := e.tt.CancelRequest(re2.ID, "admin", "일과계", true); err != nil {
		t.Fatal(err)
	}
	ev.EventDate, ev.EndDate = "2026-11-23", "2026-11-23"
	e.update(ev)
	if got := byStatus(e.trips("evt-wd"), protocol.StatusStaging); len(got) != n {
		t.Fatalf("새 날짜의 모든 칸에 대기 건이 있어야 합니다: %d/%d", len(got), n)
	}
	if _, err := e.tt.ReissueAutoTrip(protocol.AutoTripReissueInput{RequestID: re2.ID, Reason: "다시"}, "admin", "일과계"); !errors.Is(err, timetable.ErrAutoTripReissueConflict) {
		t.Fatalf("대상이 아니게 된 발생분 재발행은 409여야 합니다: %v", err)
	}
}

// TestAutoTripLegacyDateSuffixSourceID(R2): 원천 행사 ID 자체가 -YYYY-MM-DD로 끝나는 예전 하루 행사 ID 기록이
// ID 없는 일괄 삭제 동기화에서 다른 원천('lg')으로 오인돼 원천 삭제 확인에 오르지 않고, 실제로 그 행사를 지우면 정확한 원천으로 확인 기록이 남는지 검증합니다.
func TestAutoTripLegacyDateSuffixSourceID(t *testing.T) {
	e := newTripEnv(t)
	e.tripEvent("lg-2026-11-16", "2026-11-16")
	old := e.trips("lg-2026-11-16")[0]
	if err := e.store.DeleteRecord("timetable_requests", old.ID); err != nil {
		t.Fatal(err)
	}
	old.ID = "evt-trip-lg-2026-11-16-t02-" + old.TargetCell.ID
	old.AutoTripOrigin = nil
	old.Status, old.ReviewedBy, old.CommittedAt = protocol.StatusApproved, "일과계", "2026-11-10 09:00:00"
	if err := e.store.SaveRecord("timetable_requests", old.ID, old); err != nil {
		t.Fatal(err)
	}
	e.bus.Publish(protocol.DomainEvent{Type: protocol.EventSchoolEventDeleted})
	if rv, ok := e.reviews()[old.ID]; ok {
		t.Fatalf("살아 있는 행사의 예전 승인 건이 다른 원천으로 오인돼 확인 목록에 올랐습니다: %+v", rv)
	}
	if left := e.trips("lg-2026-11-16", old.ID); len(byStatus(left, protocol.StatusStaging)) != len(left)-1 {
		t.Fatalf("예전 승인 칸에 대기 건이 중복되면 안 됩니다: %+v", left)
	}
	if err := e.cal.DeleteEvent("lg-2026-11-16", "정행사"); err != nil {
		t.Fatal(err)
	}
	rv, ok := e.reviews()[old.ID]
	if !ok || rv.Reason != protocol.AutoTripReviewSourceRemoved || rv.Origin.SourceID != "lg-2026-11-16" {
		t.Fatalf("행사 삭제 뒤에는 정확한 원천 ID로 확인 기록이 남아야 합니다: %+v", rv)
	}
}
