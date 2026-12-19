package modules_test

import (
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
	"kkomi-timetable/server/internal/modules/stats"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 반영 보류 판정 기록(overlay_hold_history.go) 회귀 테스트: 실제 MariaDB로
//   - 미래에 이미 보류였던 대강·주차 교환이 날짜가 지나도 실적으로 돌아가지 않고, 날짜가 지난 뒤 정규 시간표를 되돌려도 보류 유지
//   - 기록 없는 지난 날짜 보류는 집계 유지 + 기록 없음 확인 필요
//   - 한쪽 날짜만 지난 주차 교환은 남은 쪽 미반영과 맞게 집계(원장·통계)에서 빠지고 지난 쪽 확인 필요
//   - 보류 대강에 연결된 보강은 확정 시수(인정 연결 추가 시수)로 보이지 않고 확인 필요로 표시
//   - 행사·교사 로딩 실패는 정상 반영으로 보지 않고 오류

type ohhFixture struct {
	store         *database.Store
	bus           *eventbus.Bus
	svc           *timetable.Service
	kor, sci, mth protocol.Teacher
	cells         []protocol.TimetableCell
}

func newOHHFixture(t *testing.T) *ohhFixture {
	t.Helper()
	store, bus := setupTestEnv(t)
	f := &ohhFixture{store: store, bus: bus, svc: timetable.NewService(store, bus),
		kor: protocol.Teacher{ID: "t-ohh-kor", Name: "가국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject},
		sci: protocol.Teacher{ID: "t-ohh-sci", Name: "나과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject},
		mth: protocol.Teacher{ID: "t-ohh-mth", Name: "다수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}}
	t.Cleanup(f.svc.WaitOverlayHoldRefresh) // 저장소를 닫기 전에 이벤트 뒤 백그라운드 판정 기록 갱신을 마침(정리 순서는 역순)
	for _, tc := range []protocol.Teacher{f.kor, f.sci, f.mth} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	f.cells = []protocol.TimetableCell{
		{ID: "c-ohh-t1", DayOfWeek: 2, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: f.kor.ID},
		{ID: "c-ohh-w1", DayOfWeek: 3, Period: 1, ClassName: "9-2", Grade: 9, Subject: "국어", TeacherID: f.kor.ID},
		{ID: "c-ohh-w2", DayOfWeek: 3, Period: 2, ClassName: "9-2", Grade: 9, Subject: "수학", TeacherID: f.mth.ID},
		{ID: "c-ohh-r1", DayOfWeek: 4, Period: 1, ClassName: "9-3", Grade: 9, Subject: "국어", TeacherID: f.kor.ID},
		{ID: "c-ohh-r2", DayOfWeek: 4, Period: 2, ClassName: "9-3", Grade: 9, Subject: "수학", TeacherID: f.mth.ID},
	}
	for _, c := range f.cells {
		f.saveCell(t, c)
	}
	return f
}

func (f *ohhFixture) saveCell(t *testing.T, c protocol.TimetableCell) {
	t.Helper()
	if err := f.store.SaveRecord("timetable_cells", c.ID, c); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
}

func (f *ohhFixture) approve(t *testing.T, rq protocol.TimetableChangeRequest) {
	t.Helper()
	saved, err := f.svc.SubmitRequestAs(rq, true)
	if err != nil {
		t.Fatalf("신청(%s) 실패: %v", rq.ID, err)
	}
	if _, err := f.svc.CommitRequestWithCredit(saved.ID, "t02", "이수업", true, "", true, "구두 합의", nil); err != nil {
		t.Fatalf("승인(%s) 실패: %v", rq.ID, err)
	}
}

func (f *ohhFixture) sub(id, date string, cell protocol.TimetableCell) protocol.TimetableChangeRequest {
	return protocol.TimetableChangeRequest{ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: date, SourceDate: date,
		RequesterID: f.kor.ID, RequesterName: f.kor.Name, PartnerID: f.sci.ID, PartnerName: f.sci.Name, PartnerAgreed: true, Reason: "출장", SourceCell: cell}
}

func (f *ohhFixture) swap(id, srcDate, tgtDate string, src, tgt protocol.TimetableCell) protocol.TimetableChangeRequest {
	return protocol.TimetableChangeRequest{ID: id, RequestType: "CROSS_WEEK_SWAP", SourceDate: srcDate, TargetDate: tgtDate,
		RequesterID: f.kor.ID, RequesterName: f.kor.Name, PartnerID: f.mth.ID, PartnerName: f.mth.Name, PartnerAgreed: true, Reason: "주차교환",
		SourceCell: src, TargetCell: tgt}
}

func (f *ohhFixture) ledger(t *testing.T) protocol.SemesterLedgerReport {
	t.Helper()
	rep, err := f.svc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("원장 계산 실패: %v", err)
	}
	return rep
}

func ohhHold(rep protocol.SemesterLedgerReport, id string) (protocol.OverlayHold, bool) {
	for _, h := range rep.OverlayHolds {
		if h.RequestID == id {
			return h, true
		}
	}
	return protocol.OverlayHold{}, false
}

func ohhSlot(t *testing.T, svc *timetable.Service, date, cls string, period int) protocol.TimetableCell {
	t.Helper()
	week, err := svc.ListWeekCells(timetable.NormalizeMonday(date))
	if err != nil {
		t.Fatalf("주차 시간표 조회 실패: %v", err)
	}
	for _, c := range week {
		if c.LessonDate == date && c.ClassName == cls && c.Period == period {
			return c
		}
	}
	t.Fatalf("%s %s반 %d교시 칸이 없습니다", date, cls, period)
	return protocol.TimetableCell{}
}

func atDate(t *testing.T, date string) func() {
	t.Helper()
	d, err := time.Parse("2006-01-02", date)
	if err != nil {
		t.Fatalf("날짜 오류: %v", err)
	}
	restore := timetable.SetClockForTest(func() time.Time { return d.Add(10 * time.Hour) })
	t.Cleanup(restore)
	return restore
}

// TestOverlayHoldHistoryKeepsFutureHoldAfterDatePasses는 날짜 전 이미 보류였던 대강·주차 교환이
// 날짜가 지난 뒤에도 실적으로 돌아가지 않고, 이후 정규 시간표를 되돌려도 당시 보류를 유지하는지 검증합니다.
func TestOverlayHoldHistoryKeepsFutureHoldAfterDatePasses(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	tue, wed := timetable.DateForWeekday(mon, 2), timetable.DateForWeekday(mon, 3)
	wedNext := timetable.DateForWeekday(timetable.AddWeeks(mon, 1), 3)
	f.approve(t, f.sub("req-ohh-sub", tue, f.cells[0]))
	f.approve(t, f.swap("req-ohh-cw", wed, wedNext, f.cells[1], f.cells[2]))

	// 승인 뒤 동의하지 않은 교사 수업으로 바뀜 → 두 건 모두 보류(날짜 전 조회로 판정 기록)
	moved, swapped := f.cells[0], f.cells[2]
	moved.TeacherID, moved.Subject = f.mth.ID, "수학"
	swapped.TeacherID = f.sci.ID
	f.saveCell(t, moved)
	f.saveCell(t, swapped)
	if rep := f.ledger(t); rep.Summary["substitutionHeldCount"] != 1 || rep.Summary["crossWeekSwapHeldCount"] != 1 {
		t.Fatalf("날짜 전 보류 판정이 올바르지 않습니다: %+v", rep.Summary)
	}

	// 모든 날짜가 지난 뒤: 기록 기준 보류 유지(확인 필요로 바뀌어 실적에 들어가면 안 됨)
	atDate(t, timetable.DateForWeekday(timetable.AddWeeks(mon, 1), 5))
	rep := f.ledger(t)
	if rep.Summary["substitutionHeldCount"] != 1 || rep.Summary["crossWeekSwapHeldCount"] != 1 || rep.Summary["overlayHoldReviewCount"] != 0 ||
		rep.Summary["overlayHoldRecordedCount"] != 2 || strings.Join(rep.HeldSubstitutionIDs, ",") != "req-ohh-sub" {
		t.Fatalf("날짜가 지나도 기록된 보류는 유지되어야 합니다: %+v %v", rep.Summary, rep.HeldSubstitutionIDs)
	}
	if h, ok := ohhHold(rep, "req-ohh-sub"); !ok || !h.Recorded || h.PastReview || h.RecordedOn == "" || h.Code != protocol.OverlayHoldParticipantMismatch {
		t.Fatalf("기록 기준 보류 표시가 올바르지 않습니다: %+v", h)
	}

	// 날짜가 지난 뒤 정규 시간표를 되돌려도 당시 보류는 유지(시간표·원장·보류 목록 모두)
	f.saveCell(t, f.cells[0])
	f.saveCell(t, f.cells[2])
	rep = f.ledger(t)
	if rep.Summary["substitutionHeldCount"] != 1 || rep.Summary["crossWeekSwapHeldCount"] != 1 {
		t.Fatalf("지난 날짜 보류는 시간표를 되돌려도 실적으로 바뀌면 안 됩니다: %+v", rep.Summary)
	}
	if c := ohhSlot(t, f.svc, tue, "9-1", 1); c.TeacherID != f.kor.ID || !strings.Contains(c.ChangeNote, "보류 기록 유지") {
		t.Fatalf("기록된 보류 대강 칸은 바뀌면 안 됩니다: %+v", c)
	}
	if c := ohhSlot(t, f.svc, wedNext, "9-2", 2); c.TeacherID != f.mth.ID || !strings.Contains(c.ChangeNote, "주차교환 미반영") {
		t.Fatalf("기록된 보류 교환 칸은 바뀌면 안 됩니다: %+v", c)
	}
	idx, err := f.svc.RequestHoldIndex()
	if err != nil || idx.Held["req-ohh-sub"] == "" || idx.Held["req-ohh-cw"] == "" || len(idx.Review) != 0 {
		t.Fatalf("보류 목록은 기록 기준이어야 합니다: %+v err=%v", idx, err)
	}
}

// TestOverlayHoldHistoryLegacyAndPartialSwap은 기록 없는 지난 날짜 보류(집계 유지·기록 없음 표시),
// 한쪽 날짜만 지난 주차 교환(남은 쪽 미반영과 맞게 집계 제외·지난 쪽 확인), 지난 쪽이 보류로 기록된 교환의 남은 쪽 미반영을 검증합니다.
func TestOverlayHoldHistoryLegacyAndPartialSwap(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	wed, thu := timetable.DateForWeekday(mon, 3), timetable.DateForWeekday(mon, 4)
	wedNext, thuNext := timetable.DateForWeekday(timetable.AddWeeks(mon, 1), 3), timetable.DateForWeekday(timetable.AddWeeks(mon, 1), 4)
	// A: 승인 때 정상 반영(기록: 반영) → 이번 주 수요일이 지난 뒤 다음 주 칸이 바뀜
	f.approve(t, f.swap("req-ohh-half", wed, wedNext, f.cells[1], f.cells[2]))
	// B: 날짜 전 보류로 기록 → 이번 주 목요일이 지난 뒤 다음 주 칸을 되돌림
	f.approve(t, f.swap("req-ohh-frozen", thu, thuNext, f.cells[3], f.cells[4]))
	changedB := f.cells[4]
	changedB.TeacherID = f.sci.ID
	f.saveCell(t, changedB)
	if rep := f.ledger(t); rep.Summary["crossWeekSwapHeldCount"] != 1 {
		t.Fatalf("B는 날짜 전 보류여야 합니다: %+v", rep.Summary)
	}

	atDate(t, timetable.DateForWeekday(mon, 5)) // 이번 주 금요일: 한쪽(이번 주)만 지남
	changedA := f.cells[2]
	changedA.TeacherID = f.sci.ID
	f.saveCell(t, changedA)
	f.saveCell(t, f.cells[4])
	// C: 기록 없이 저장된 지난 날짜 대강(원수업 없는 칸) → 집계 유지 + 기록 없음 확인 필요
	legacy := f.sub("req-ohh-legacy", timetable.DateForWeekday(mon, 1), protocol.TimetableCell{ClassName: "9-1", Period: 5, DayOfWeek: 1, Subject: "국어", TeacherID: f.kor.ID})
	legacy.Status, legacy.CommittedAt, legacy.CreatedAt = protocol.StatusApproved, "2026-01-01 09:00:00", "2026-01-01 09:00:00"
	if err := f.store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 자료 저장 실패: %v", err)
	}

	rep := f.ledger(t)
	half, _ := ohhHold(rep, "req-ohh-half")
	frozen, _ := ohhHold(rep, "req-ohh-frozen")
	old, _ := ohhHold(rep, "req-ohh-legacy")
	if !half.PartialPast || half.PastReview || half.HistoryMissing || !frozen.Recorded || frozen.PastReview ||
		!old.PastReview || !old.HistoryMissing || old.Recorded {
		t.Fatalf("보류 구분이 올바르지 않습니다: half=%+v frozen=%+v legacy=%+v", half, frozen, old)
	}
	s := rep.Summary
	if s["crossWeekSwapHeldCount"] != 2 || s["overlayHoldPartialPastCount"] != 1 || s["overlayHoldReviewCount"] != 1 ||
		s["overlayHoldHistoryMissingCount"] != 1 || s["substitutionHeldCount"] != 0 {
		t.Fatalf("원장 보류 건수가 올바르지 않습니다: %+v", s)
	}
	// 남은 쪽(다음 주) 칸: A는 상대 칸 변경으로, B는 기록된 보류로 반영하지 않음
	if c := ohhSlot(t, f.svc, wedNext, "9-2", 2); c.TeacherID != f.sci.ID || !strings.Contains(c.ChangeNote, "주차교환 미반영") {
		t.Fatalf("A 남은 쪽은 반영하지 않아야 합니다: %+v", c)
	}
	if c := ohhSlot(t, f.svc, thuNext, "9-3", 2); c.TeacherID != f.mth.ID || c.Subject != "수학" || !strings.Contains(c.ChangeNote, "주차교환 미반영") {
		t.Fatalf("지난 쪽이 보류였던 B의 남은 쪽은 상대 칸을 되돌려도 반영하면 안 됩니다: %+v", c)
	}
	// 기간 통계도 같은 기준: A·B는 보류(실적 제외), 기록 없는 지난 대강은 실적 유지 + 확인 필요
	st := stats.NewService(f.store)
	st.HoldSource = f.svc.RequestHoldIndex
	pr, err := st.BuildPeriodReport("CUSTOM", 0, 0, timetable.AddWeeks(mon, -1), timetable.AddWeeks(mon, 2))
	if err != nil {
		t.Fatalf("기간 통계 실패: %v", err)
	}
	held := map[string]bool{}
	for _, rq := range pr.HeldChanges {
		held[rq.ID] = true
	}
	if !held["req-ohh-half"] || !held["req-ohh-frozen"] || held["req-ohh-legacy"] || strings.Join(pr.ReviewChangeIDs, ",") != "req-ohh-legacy" {
		t.Fatalf("통계 보류 구분이 원장과 달라서는 안 됩니다: held=%v review=%v", held, pr.ReviewChangeIDs)
	}
}

// TestHeldSubstitutionLinkedMakeupNeedsReview는 반영 보류 대강에 연결된 승인 보강이 인정 연결 추가 시수·결손 연결로
// 확정되지 않고 원장·보류 목록·나이스 도우미에서 확인 필요로 표시되는지 검증합니다.
func TestHeldSubstitutionLinkedMakeupNeedsReview(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	tue := timetable.DateForWeekday(mon, 2)
	f.saveCell(t, protocol.TimetableCell{ID: "c-ohh-m1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: f.kor.ID}) // 보강 행(9-1 국어) 유지
	f.approve(t, f.sub("req-ohh-lsub", tue, f.cells[0]))
	mk := protocol.TimetableChangeRequest{ID: "req-ohh-lmk", RequestType: "MAKEUP_CLASS", Scope: "DATE_ONLY", Status: protocol.StatusApproved,
		TargetDate: timetable.DateForWeekday(mon, 5), RequesterID: f.kor.ID, RequesterName: f.kor.Name, Reason: "결손 보강",
		TargetCell:           protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: 6, Subject: "국어", TeacherID: f.kor.ID},
		LinkedSubstitutionID: "req-ohh-lsub", CommittedAt: "2026-01-02 09:00:00", CreatedAt: "2026-01-02 09:00:00"}
	if err := f.store.SaveRecord("timetable_requests", mk.ID, mk); err != nil {
		t.Fatalf("보강 저장 실패: %v", err)
	}
	if rep := f.ledger(t); rep.Summary["heldSubstitutionLinkedMakeupCount"] != 0 || len(rep.HeldLinkedMakeupIDs) != 0 {
		t.Fatalf("대강이 반영되면 연결 보강 확인 필요가 없어야 합니다: %+v", rep.Summary)
	}
	moved := f.cells[0]
	moved.TeacherID, moved.Subject = f.mth.ID, "수학"
	f.saveCell(t, moved)

	rep := f.ledger(t)
	if rep.Summary["heldSubstitutionLinkedMakeupCount"] != 1 || strings.Join(rep.HeldLinkedMakeupIDs, ",") != mk.ID ||
		rep.Summary["linkedMakeupExtraPlannedCount"] != 0 || rep.Summary["linkedMakeupExtraDoneCount"] != 0 {
		t.Fatalf("보류 대강 연결 보강은 확인 필요로만 표시해야 합니다: %+v %v", rep.Summary, rep.HeldLinkedMakeupIDs)
	}
	found := false
	for _, r := range rep.Rows {
		if r.ClassName == "9-1" && r.Subject == "국어" {
			if found = r.HeldLinkedMakeupHours == 1 && r.ExtraMakeupPlannedHours == 0; !found {
				t.Fatalf("보강 행에 확인 필요 1건이 표시되어야 합니다: %+v", r)
			}
		}
	}
	if !found {
		t.Fatal("9-1 국어 원장 행이 없습니다")
	}
	idx, err := f.svc.RequestHoldIndex()
	if err != nil || idx.Review[mk.ID] == "" || idx.Held[mk.ID] != "" {
		t.Fatalf("연결 보강은 확인 필요 목록에 있어야 합니다: %+v err=%v", idx, err)
	}
	items, err := f.svc.NEISHelperList()
	if err != nil {
		t.Fatalf("나이스 도우미 실패: %v", err)
	}
	for _, it := range items {
		if it.ID == mk.ID && (it.LinkedSubstitutionHold == nil || it.LinkedSubstitutionHold.RequestID != "req-ohh-lsub") {
			t.Fatalf("나이스 도우미 보강 항목에 연결 대강 보류가 표시되어야 합니다: %+v", it)
		}
	}
}

// TestOverlayHoldLoadFailuresPropagate는 행사·교사 자료를 읽지 못하면 보류 판정을 정상 반영으로 간주하지 않고 오류로 돌려주는지 검증합니다.
func TestOverlayHoldLoadFailuresPropagate(t *testing.T) {
	for _, col := range []string{"school_events", "teachers"} {
		t.Run(col, func(t *testing.T) {
			f := newOHHFixture(t)
			mon := futureMonday(2)
			f.approve(t, f.sub("req-ohh-fail", timetable.DateForWeekday(mon, 2), f.cells[0]))
			if err := f.store.SaveRecord(col, "broken-record", "형식이 깨진 자료"); err != nil {
				t.Fatalf("깨진 자료 저장 실패: %v", err)
			}
			if _, err := f.svc.CalculateSemesterLedger(); err == nil {
				t.Fatal("원장은 로딩 실패 시 오류여야 합니다")
			}
			if _, err := f.svc.NEISHelperList(); err == nil {
				t.Fatal("나이스 도우미는 로딩 실패 시 오류여야 합니다")
			}
			if _, err := f.svc.RequestHoldIndex(); err == nil {
				t.Fatal("보류 목록은 로딩 실패 시 오류여야 합니다")
			}
			if _, err := f.svc.ListWeekCells(mon); err == nil {
				t.Fatal("주차 시간표는 로딩 실패 시 오류여야 합니다")
			}
			st := stats.NewService(f.store)
			st.HoldSource = f.svc.RequestHoldIndex
			if _, err := st.BuildPeriodReport("CUSTOM", 0, 0, timetable.AddWeeks(mon, -1), timetable.AddWeeks(mon, 2)); err == nil {
				t.Fatal("기간 통계는 보류 판정 실패 시 모두 실적으로 집계하지 말고 오류여야 합니다")
			}
		})
	}
}
