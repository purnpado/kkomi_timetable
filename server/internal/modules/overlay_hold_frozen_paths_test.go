package modules_test

import (
	"slices"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 판정 기록으로 확정된 보류(frozen)가 시간표 조회뿐 아니라 결근 대책·주차 교환 후보·신청 참여 교사 확인·승인 검증·원장에
// 같은 기준으로 반영되는지 실제 MariaDB로 검증합니다(부분 경과·여러 주·서버 재시작·이벤트 백그라운드 갱신 포함).
//
// 공통 상황: 이번 주(M) 수요일 9-2 1교시 국어(가국어) ↔ 다음 주(M+1) 수요일 9-2 2교시 수학(다수학) 주차 교환 S를 승인한 뒤
// 상대 칸 교사가 바뀌어 S가 양쪽 보류로 기록되고, 이번 주 수요일이 지난 뒤(한쪽만 경과) 칸을 되돌립니다.
// 현재 상태로만 계산하면 S가 반영되어 다음 주 2교시가 국어(가국어)가 되지만, 기록 기준으로는 수학(다수학) 그대로여야 합니다.

type frozenSwapCase struct {
	f                     *ohhFixture
	mon, wed, wedN, wed2N string
}

func newFrozenSwapCase(t *testing.T, publishInsteadOfQuery bool) *frozenSwapCase {
	t.Helper()
	f := newOHHFixture(t)
	c := &frozenSwapCase{f: f, mon: futureMonday(2)}
	c.wed = timetable.DateForWeekday(c.mon, 3)
	c.wedN = timetable.DateForWeekday(timetable.AddWeeks(c.mon, 1), 3)
	c.wed2N = timetable.DateForWeekday(timetable.AddWeeks(c.mon, 2), 3)
	f.approve(t, f.swap("req-fz-s", c.wed, c.wedN, f.cells[1], f.cells[2]))
	f.svc.WaitOverlayHoldRefresh()

	changed := f.cells[2]
	changed.TeacherID = f.sci.ID
	f.saveCell(t, changed)
	if publishInsteadOfQuery {
		// 조회 없이 이벤트(백그라운드 갱신)만으로 날짜 전 판정이 기록되어야 함
		f.bus.Publish(protocol.DomainEvent{Type: protocol.EventTimetableCellsUpdated, Title: "시험용 정규 시간표 변경"})
		f.svc.WaitOverlayHoldRefresh()
	} else if rep := f.ledger(t); rep.Summary["crossWeekSwapHeldCount"] != 1 {
		t.Fatalf("날짜 전 S는 보류여야 합니다: %+v", rep.Summary)
	}

	atDate(t, timetable.DateForWeekday(c.mon, 5)) // 이번 주 금요일: S의 이번 주 쪽만 지남
	f.saveCell(t, f.cells[2])                    // 상대 칸을 되돌림 → 현재 상태로는 S 반영 가능
	return c
}

// assertFrozen은 S가 기록 기준 보류로 유지되고 다음 주 칸이 바뀌지 않았는지 확인합니다.
func (c *frozenSwapCase) assertFrozen(t *testing.T, svc *timetable.Service, label string) {
	t.Helper()
	rep, err := svc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("[%s] 원장 계산 실패: %v", label, err)
	}
	if h, ok := ohhHold(rep, "req-fz-s"); !ok || !h.Recorded || h.PastReview || h.PartialPast {
		t.Fatalf("[%s] S는 기록 기준 보류여야 합니다: %+v (있음=%v)", label, h, ok)
	}
	if cell := ohhSlot(t, svc, c.wedN, "9-2", 2); cell.TeacherID != c.f.mth.ID || cell.Subject != "수학" {
		t.Fatalf("[%s] 다음 주 2교시는 기록된 보류로 바뀌면 안 됩니다: %+v", label, cell)
	}
}

func absenceSlots(t *testing.T, svc *timetable.Service, teacherID, date string) map[int]string {
	t.Helper()
	plans, err := svc.PlanTeacherAbsence(protocol.AbsencePlanRequest{TeacherID: teacherID, StartDate: date, EndDate: date, Reason: "병가"})
	if err != nil {
		t.Fatalf("결근 대책 계산 실패: %v", err)
	}
	out := map[int]string{}
	for _, p := range plans {
		if p.Cell.ClassName == "9-2" {
			out[p.Cell.Period] = p.Cell.Subject
		}
	}
	return out
}

// TestFrozenSwapConsistentAcrossPaths는 한쪽만 지난 주차 교환의 기록 보류가 결근 대책·교환 후보·대강 신청 참여 교사·승인·원장에서
// 시간표 조회와 같게 보이고, 서버를 다시 시작해도(새 서비스 인스턴스) 그대로인지 검증합니다.
func TestFrozenSwapConsistentAcrossPaths(t *testing.T) {
	c := newFrozenSwapCase(t, false)
	f := c.f
	c.assertFrozen(t, f.svc, "부분 경과")

	// 결근 대책: 다음 주 수요일 9-2 2교시는 다수학 수업(가국어 수업 아님)
	if got := absenceSlots(t, f.svc, f.mth.ID, c.wedN); got[2] != "수학" {
		t.Fatalf("다수학 결근 대책에 다음 주 2교시 수학이 있어야 합니다: %v", got)
	}
	if got := absenceSlots(t, f.svc, f.kor.ID, c.wedN); got[2] != "" || got[1] != "국어" {
		t.Fatalf("가국어 결근 대책에는 다음 주 1교시만 있어야 합니다(2교시는 기록 보류로 미반영): %v", got)
	}

	// 주차 교환 후보: 원수업은 실제(기록 기준) 수업인 다수학 수학
	cands, err := f.svc.FindCrossWeekSwapCandidates(f.cells[2].ID, c.wedN, timetable.AddWeeks(c.mon, 2))
	if err != nil || len(cands) == 0 {
		t.Fatalf("교환 후보 조회 실패: %v (%d건)", err, len(cands))
	}
	for _, cw := range cands {
		if st := cw.ChainSteps[1]; st.TeacherID != f.mth.ID || st.Subject != "수학" {
			t.Fatalf("교환 후보의 원수업이 기록 보류를 무시했습니다: %+v", st)
		}
	}

	// 대강 신청·승인: 서버가 다시 찾은 원수업 교사는 다수학이어야 하고, 승인 뒤 보류 없이 반영
	sub := protocol.TimetableChangeRequest{ID: "req-fz-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: c.wedN, SourceDate: c.wedN,
		RequesterID: f.kor.ID, RequesterName: f.kor.Name, PartnerID: f.sci.ID, PartnerName: f.sci.Name, PartnerAgreed: true, Reason: "출장",
		SourceCell: f.cells[2]} // 가국어가 일과계 등록으로 신청: 실제 원수업이 다수학 수업이면 다수학이 원수업 참여 교사
	f.approve(t, sub)
	saved := findRequest(t, f.svc, "req-fz-sub")
	if !slices.Contains(saved.VerifiedParticipantIDs, f.mth.ID) || saved.SourceCell.TeacherID != f.mth.ID {
		t.Fatalf("원수업 교사 확인이 기록 보류를 무시했습니다: %v %+v", saved.VerifiedParticipantIDs, saved.SourceCell)
	}
	rep := f.ledger(t)
	if _, held := ohhHold(rep, "req-fz-sub"); held || rep.Summary["crossWeekSwapHeldCount"] != 1 || rep.Summary["substitutionHeldCount"] != 0 {
		t.Fatalf("대강은 보류 없이 반영되고 S만 보류여야 합니다: %+v", rep.Summary)
	}
	if cell := ohhSlot(t, f.svc, c.wedN, "9-2", 2); cell.TeacherID != f.sci.ID {
		t.Fatalf("대강이 다음 주 2교시에 반영되어야 합니다: %+v", cell)
	}

	// 서버 재시작: 같은 DB로 새 서비스를 만들어도 기록 기준이 유지
	restarted := timetable.NewService(f.store, eventbus.New())
	if cell := ohhSlot(t, restarted, c.wedN, "9-2", 2); cell.TeacherID != f.sci.ID {
		t.Fatalf("재시작 뒤 대강 반영이 달라졌습니다: %+v", cell)
	}
	rep2, err := restarted.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("재시작 뒤 원장 실패: %v", err)
	}
	if h, ok := ohhHold(rep2, "req-fz-s"); !ok || !h.Recorded || rep2.Summary["crossWeekSwapHeldCount"] != 1 {
		t.Fatalf("재시작 뒤에도 S 기록 보류가 유지되어야 합니다: %+v %+v", h, rep2.Summary)
	}
	if got := absenceSlots(t, restarted, f.kor.ID, c.wedN); got[2] != "" {
		t.Fatalf("재시작 뒤 결근 대책이 기록 보류를 무시했습니다: %v", got)
	}
}

// TestFrozenSwapMultiWeekChain은 기록 보류된 S의 남은 쪽 칸(다음 주)을 다시 다음다음 주와 맞바꾸는 주차 교환 T가
// 신청 참여 교사 확인·승인 검증·원장·세 주 시간표에서 같은 기준(S 미반영)으로 판정되고, 재시작 뒤에도 같은지 검증합니다.
func TestFrozenSwapMultiWeekChain(t *testing.T) {
	c := newFrozenSwapCase(t, false)
	f := c.f
	sciCell := protocol.TimetableCell{ID: "c-fz-x", DayOfWeek: 3, Period: 3, ClassName: "9-2", Grade: 9, Subject: "과학", TeacherID: f.sci.ID}
	f.saveCell(t, sciCell)
	tr := protocol.TimetableChangeRequest{ID: "req-fz-t", RequestType: "CROSS_WEEK_SWAP", SourceDate: c.wedN, TargetDate: c.wed2N,
		RequesterID: f.mth.ID, RequesterName: f.mth.Name, PartnerID: f.sci.ID, PartnerName: f.sci.Name, PartnerAgreed: true, Reason: "연쇄 주차교환",
		SourceCell: f.cells[2], TargetCell: sciCell}
	f.approve(t, tr)

	saved := findRequest(t, f.svc, "req-fz-t")
	if slices.Contains(saved.VerifiedParticipantIDs, f.kor.ID) || !slices.Contains(saved.VerifiedParticipantIDs, f.sci.ID) {
		t.Fatalf("T의 참여 교사는 기록 기준 실제 수업(다수학·나과학)이어야 합니다: %v", saved.VerifiedParticipantIDs)
	}
	for _, svc := range []*timetable.Service{f.svc, timetable.NewService(f.store, eventbus.New())} {
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 실패: %v", err)
		}
		if _, held := ohhHold(rep, "req-fz-t"); held || rep.Summary["crossWeekSwapHeldCount"] != 1 {
			t.Fatalf("T는 반영, S만 보류여야 합니다: %+v %+v", rep.OverlayHolds, rep.Summary)
		}
		if cell := ohhSlot(t, svc, c.wedN, "9-2", 2); cell.TeacherID != f.sci.ID || cell.Subject != "과학" {
			t.Fatalf("다음 주 2교시는 T로 과학이어야 합니다: %+v", cell)
		}
		if cell := ohhSlot(t, svc, c.wed2N, "9-2", 3); cell.TeacherID != f.mth.ID || cell.Subject != "수학" {
			t.Fatalf("다음다음 주 3교시는 T로 수학이어야 합니다: %+v", cell)
		}
		if cell := ohhSlot(t, svc, c.wed, "9-2", 1); cell.TeacherID != f.kor.ID || !strings.Contains(cell.ChangeNote, "주차교환 미반영") {
			t.Fatalf("지난 이번 주 1교시는 S 보류 표시로 그대로여야 합니다: %+v", cell)
		}
		idx, err := svc.RequestHoldIndex()
		if err != nil || idx.Held["req-fz-s"] == "" || idx.Held["req-fz-t"] != "" || idx.Review["req-fz-t"] != "" {
			t.Fatalf("보류 목록은 S만 보류여야 합니다: %+v err=%v", idx, err)
		}
	}
}

// TestOverlayHoldRefreshByEventAndNoDeadlock은 조회 없이 이벤트 백그라운드 갱신만으로 날짜 전 판정이 기록되고,
// 트랜잭션 안에서 이벤트가 발행돼도(저장소 잠금 보유 중) 갱신이 교착하지 않는지 검증합니다.
func TestOverlayHoldRefreshByEventAndNoDeadlock(t *testing.T) {
	c := newFrozenSwapCase(t, true)
	c.assertFrozen(t, c.f.svc, "이벤트 기록")

	done := make(chan error, 1)
	go func() {
		done <- c.f.store.WithTx(func(tx *database.TxStore) error {
			c.f.bus.Publish(protocol.DomainEvent{Type: protocol.EventTimetableApproved, Title: "트랜잭션 안 발행"})
			return nil
		})
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("트랜잭션 실패: %v", err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("트랜잭션 안에서 발행한 이벤트의 판정 기록 갱신이 교착했습니다")
	}
	c.f.svc.WaitOverlayHoldRefresh()
	c.assertFrozen(t, c.f.svc, "트랜잭션 안 발행 뒤")
}

func findRequest(t *testing.T, svc *timetable.Service, id string) protocol.TimetableChangeRequest {
	t.Helper()
	reqs, err := svc.ListRequests()
	if err != nil {
		t.Fatalf("요청 목록 실패: %v", err)
	}
	for _, rq := range reqs {
		if rq.ID == id {
			return rq
		}
	}
	t.Fatalf("요청 %s가 없습니다", id)
	return protocol.TimetableChangeRequest{}
}
