package modules_test

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestMakeupCancelApproved는 승인된 실시 전 보강의 개별 취소가 사유·상태·날짜·화면 상태를 검증하고,
// 기록(CancelHistory·감사 로그)을 보존하며 연결 대강 결손·주차 시간표·원장 보류 집계에 일관되게 반영되는지,
// 후속 변경(되살아난 원수업 교사의 이중 배정)이 있으면 거부하는지, 알림 자료에서 사유를 숨기는지, 동시 취소가 한 번만 되는지 확인합니다.
func TestMakeupCancelApproved(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-mc-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-mc-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-mc-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-mc-eng", Name: "윤영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-mc-1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "수학", TeacherID: mth.ID},
		{ID: "c-mc-2", DayOfWeek: 1, Period: 2, ClassName: "9-1", Grade: 9, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-mc-3", DayOfWeek: 1, Period: 3, ClassName: "9-2", Grade: 9, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-mc-4", DayOfWeek: 1, Period: 4, ClassName: "9-3", Grade: 9, Subject: "영어", TeacherID: eng.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	future, past, today := futureMonday(2), pastMonday(2), time.Now().Format("2006-01-02")

	// 타교과 미인정 대강(9-2 국어 → 과학 교사)
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-mc-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: future,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[2], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if ok, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "구두 합의"); err != nil || ok.CreditDecision == nil || ok.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 승인 실패: %+v, err=%v", ok, err)
	}
	save := func(rq protocol.TimetableChangeRequest, status protocol.ApprovalStatus, committedAt string) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = status, "DATE_ONLY", committedAt
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("보강 저장 실패: %v", err)
		}
	}
	blank := func(id, date, cls string, period int, subj, tid string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", TargetDate: date, RequesterID: tid, RequesterName: "보강교사", Reason: "보강",
			TargetCell: protocol.TimetableCell{ClassName: cls, Grade: 9, Period: period, Subject: subj, TeacherID: tid},
		}
	}
	linked := blank("req-mc-blank", future, "9-2", 6, "국어", kor.ID)
	linked.LinkedSubstitutionID = sub.ID
	save(linked, protocol.StatusApproved, "2026-01-01 09:00:00")
	save(protocol.TimetableChangeRequest{
		ID: "req-mc-replace", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell: protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수 확보",
	}, protocol.StatusApproved, "2026-01-01 09:00:00")
	// 수업 대체로 비게 된 과학 교사가 그 시각에 맡은 다른 보강(나중에 승인)
	save(blank("req-mc-dep", future, "9-2", 2, "과학", sci.ID), protocol.StatusApproved, "2026-01-02 09:00:00")
	// 원수업이 신청 때와 달라 적용 보류된 수업 대체 보강
	save(protocol.TimetableChangeRequest{
		ID: "req-mc-held", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: eng.ID, PartnerName: eng.Name,
		SourceCell: protocol.TimetableCell{ID: "c-mc-4", ClassName: "9-3", Period: 4, Subject: "음악", TeacherID: eng.ID},
		TargetCell: protocol.TimetableCell{ClassName: "9-3", Grade: 9, Period: 4, Subject: "수학", TeacherID: mth.ID}, Reason: "보류 보강",
	}, protocol.StatusApproved, "2026-01-01 09:00:00")
	save(blank("req-mc-today", today, "9-3", 8, "영어", eng.ID), protocol.StatusApproved, "2026-01-01 09:00:00")
	save(blank("req-mc-past", past, "9-3", 8, "영어", eng.ID), protocol.StatusApproved, "2026-01-01 09:00:00")
	save(blank("req-mc-staging", future, "9-3", 7, "영어", eng.ID), protocol.StatusStaging, "")
	// 수업 대체 보강 칸에 걸린 승인 대기 신청(취소는 막지 않고 알림)
	save(protocol.TimetableChangeRequest{
		ID: "req-mc-pend", RequestType: "SUBSTITUTE", TargetDate: future, RequesterID: mth.ID, PartnerID: kor.ID,
		SourceCell: protocol.TimetableCell{ClassName: "9-1", Period: 2, Subject: "수학", TeacherID: mth.ID},
	}, protocol.StatusStaging, "")

	var events []protocol.DomainEvent
	var evMu sync.Mutex
	bus.Subscribe(protocol.EventMakeupCancelled, func(e protocol.DomainEvent) {
		evMu.Lock()
		events = append(events, e)
		evMu.Unlock()
	})
	cancel := func(id, reason string, expected protocol.ApprovalStatus) (protocol.MakeupCancelResult, error) {
		return svc.CancelApprovedMakeup(protocol.MakeupCancelInput{RequestID: id, Reason: reason, ExpectedStatus: expected}, "t02", "이수업")
	}
	status := func(id string) protocol.TimetableChangeRequest {
		t.Helper()
		rq, err := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if err != nil || rq == nil {
			t.Fatalf("요청(%s) 조회 실패: %v", id, err)
		}
		return *rq
	}
	slot := func(cls string, period int) []protocol.TimetableCell {
		t.Helper()
		week, err := svc.ListWeekCells(future)
		if err != nil {
			t.Fatalf("주차 시간표 조회 실패: %v", err)
		}
		return cellsAt(week, future, cls, period)
	}
	ledger := func() protocol.SemesterLedgerReport {
		t.Helper()
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 계산 실패: %v", err)
		}
		return rep
	}
	debtID := "debt-diffsub-" + sub.ID

	before := ledger()
	if d := findDebt(before, debtID); d == nil || len(d.LinkedMakeupIDs) != 1 || !slices.Contains(before.HeldMakeupIDs, "req-mc-held") {
		t.Fatalf("취소 전 원장 전제가 다릅니다: debt=%+v held=%v", d, before.HeldMakeupIDs)
	}
	if cs := slot("9-2", 6); len(cs) != 1 || cs[0].Subject != "국어" {
		t.Fatalf("취소 전 빈 교시 보강 칸이 있어야 합니다: %+v", cs)
	}

	// 1. 입력·상태 검증(저장 안 됨): 사유 필수(입력 오류), 없는 신청, 지난·대기·보강 아닌 신청·화면 상태 불일치는 409 대상
	if _, err := cancel("req-mc-blank", "  ", ""); err == nil || errors.Is(err, timetable.ErrMakeupCancelConflict) {
		t.Fatalf("사유 없는 취소는 입력 오류여야 합니다: %v", err)
	}
	if _, err := cancel("req-mc-blank", strings.Repeat("가", 501), ""); err == nil || errors.Is(err, timetable.ErrMakeupCancelConflict) {
		t.Fatalf("너무 긴 사유는 입력 오류여야 합니다: %v", err)
	}
	if _, err := cancel("req-없음", "취소", ""); err == nil || !strings.Contains(err.Error(), "찾을 수 없습니다") {
		t.Fatalf("없는 신청은 찾을 수 없음이어야 합니다: %v", err)
	}
	for _, id := range []string{"req-mc-past", "req-mc-staging", sub.ID} {
		if _, err := cancel(id, "취소", ""); !errors.Is(err, timetable.ErrMakeupCancelConflict) {
			t.Fatalf("%s 취소는 409 대상이어야 합니다: %v", id, err)
		}
	}
	if _, err := cancel("req-mc-blank", "취소", protocol.StatusStaging); !errors.Is(err, timetable.ErrMakeupCancelConflict) {
		t.Fatalf("화면 상태와 현재 상태가 다르면 409 대상이어야 합니다: %v", err)
	}
	if st := status("req-mc-blank"); st.Status != protocol.StatusApproved || len(st.CancelHistory) != 0 {
		t.Fatalf("거부된 취소는 저장되면 안 됩니다: %+v", st)
	}

	// 2. 연결 보강 취소: 기록 보존, 결손 다시 미보충, 시간표 칸 제거, 감사 로그, 같은 대강에 새 보강 연결 가능
	res, err := cancel("req-mc-blank", "학급 행사 일정 변경", protocol.StatusApproved)
	if err != nil {
		t.Fatalf("연결 보강 취소 실패: %v", err)
	}
	c := res.Cancellation
	if res.Request.Status != protocol.StatusCancelled || c.PrevStatus != protocol.StatusApproved || c.NewStatus != protocol.StatusCancelled ||
		c.Reason != "학급 행사 일정 변경" || c.DecidedByID != "t02" || c.LinkedSubstitutionID != sub.ID || c.WasHeld || c.SameDay || c.SameDayNotHeldConfirmed ||
		res.LinkedDebtID != debtID || !strings.Contains(strings.Join(res.Warnings, " "), debtID) {
		t.Fatalf("연결 보강 취소 결과가 이상합니다: %+v", res)
	}
	if st := status("req-mc-blank"); st.Status != protocol.StatusCancelled || len(st.CancelHistory) != 1 || st.LinkedSubstitutionID != sub.ID {
		t.Fatalf("취소 기록이 보존되어야 합니다: %+v", st)
	}
	if cs := slot("9-2", 6); len(cs) != 0 {
		t.Fatalf("취소한 보강 칸은 주차 시간표에서 빠져야 합니다: %+v", cs)
	}
	if d := findDebt(ledger(), debtID); d == nil || len(d.LinkedMakeupIDs) != 0 {
		t.Fatalf("연결 대강 결손은 다시 미보충이어야 합니다: %+v", d)
	}
	logs, _ := store.ListAuditLogs(50)
	found := false
	for _, l := range logs {
		found = found || (l.Type == protocol.EventMakeupCancelled && strings.Contains(l.Message, "req-mc-blank") && strings.Contains(l.Message, "학급 행사 일정 변경"))
	}
	if !found {
		t.Fatal("개별 취소는 감사 로그에 사유와 함께 남아야 합니다")
	}
	if _, err := cancel("req-mc-blank", "중복", ""); !errors.Is(err, timetable.ErrMakeupCancelConflict) {
		t.Fatalf("이미 취소한 보강의 재취소는 409 대상이어야 합니다: %v", err)
	}
	relink := blank("", future, "9-2", 7, "국어", kor.ID)
	relink.LinkedSubstitutionID = sub.ID
	if _, err := svc.SubmitRequest(relink); err != nil {
		t.Fatalf("취소 뒤에는 같은 대강에 새 보강을 연결할 수 있어야 합니다: %v", err)
	}

	// 3. 후속 변경: 되살아날 원수업 교사(과학)가 그 시각에 다른 보강을 맡고 있으면 거부(상태 유지)
	if _, err := cancel("req-mc-replace", "수학 진도 완료", ""); !errors.Is(err, timetable.ErrMakeupCancelConflict) || !strings.Contains(err.Error(), sci.Name) {
		t.Fatalf("원수업 교사 이중 배정이 생기는 취소는 409 대상이어야 합니다: %v", err)
	}
	if st := status("req-mc-replace"); st.Status != protocol.StatusApproved {
		t.Fatalf("거부된 취소는 상태를 바꾸면 안 됩니다: %+v", st)
	}
	if _, err := cancel("req-mc-dep", "과학 보강 불필요", ""); err != nil {
		t.Fatalf("후속 보강 취소 실패: %v", err)
	}
	evMu.Lock()
	events = nil
	evMu.Unlock()
	res, err = cancel("req-mc-replace", "수학 진도 완료", "")
	if err != nil {
		t.Fatalf("후속 변경 정리 뒤 수업 대체 보강 취소 실패: %v", err)
	}
	if !slices.Equal(res.PendingRelatedIDs, []string{"req-mc-pend"}) || len(res.Warnings) < 2 {
		t.Fatalf("같은 칸의 승인 대기 신청과 원수업 복원 안내가 있어야 합니다: %+v", res)
	}
	if cs := slot("9-1", 2); len(cs) != 1 || cs[0].Subject != "과학" || cs[0].TeacherID != sci.ID {
		t.Fatalf("수업 대체 보강을 취소하면 원수업이 되살아나야 합니다: %+v", cs)
	}
	evMu.Lock()
	if len(events) != 1 || !slices.Contains(events[0].TargetIDs, sci.ID) || !slices.Contains(events[0].TargetIDs, mth.ID) ||
		strings.Contains(events[0].Message, "수학 진도 완료") {
		t.Fatalf("내어준 교사·보강 교사에게 사유 없이 알려야 합니다: %+v", events)
	}
	if p, ok := events[0].Payload.(protocol.TimetableChangeRequest); !ok || len(p.CancelHistory) != 1 || p.CancelHistory[0].Reason != "" || p.CancelHistory[0].DecidedBy != "" {
		t.Fatalf("알림 자료에서 취소 사유·처리자를 숨겨야 합니다: %+v", events[0].Payload)
	}
	evMu.Unlock()

	// 4. 적용 보류 보강 취소: 보류 표시 외 칸 변화 없음 → 허용, 원장 보류 집계에서 빠짐
	res, err = cancel("req-mc-held", "원수업 변경으로 불필요", "")
	if err != nil || !res.Cancellation.WasHeld {
		t.Fatalf("보류 보강 취소 결과가 이상합니다: %+v, err=%v", res, err)
	}
	if rep := ledger(); slices.Contains(rep.HeldMakeupIDs, "req-mc-held") {
		t.Fatalf("취소한 보류 보강은 원장 보류 집계에서 빠져야 합니다: %v", rep.HeldMakeupIDs)
	}

	// 5. 당일 보강: 실제 미실시 확인값이 없으면 409 대상(저장 안 됨), 확인하면 실시 전으로 보아 허용·기록
	if _, err := cancel("req-mc-today", "보강 교사 병가", ""); !errors.Is(err, timetable.ErrMakeupCancelConflict) ||
		!errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) {
		t.Fatalf("미실시 확인 없는 당일 취소는 409 대상이어야 합니다: %v", err)
	}
	if st := status("req-mc-today"); st.Status != protocol.StatusApproved || len(st.CancelHistory) != 0 {
		t.Fatalf("확인 없는 당일 취소는 저장되면 안 됩니다: %+v", st)
	}
	res, err = svc.CancelApprovedMakeup(protocol.MakeupCancelInput{RequestID: "req-mc-today", Reason: "보강 교사 병가", ConfirmSameDayNotHeld: true}, "t02", "이수업")
	if err != nil || !res.Cancellation.SameDay || !res.Cancellation.SameDayNotHeldConfirmed || !strings.Contains(strings.Join(res.Warnings, " "), "오늘") {
		t.Fatalf("당일 보강 취소 결과가 이상합니다: %+v, err=%v", res, err)
	}

	// 5-1. 기존 자료 호환: 보강 칸을 옮긴 일회성 이동이 뒤에 승인돼 있으면 취소 시 다른 칸이 바뀌므로 거부
	save(blank("req-mc-legacy", future, "9-3", 5, "영어", eng.ID), protocol.StatusApproved, "2026-01-01 09:00:00")
	save(protocol.TimetableChangeRequest{
		ID: "req-mc-move", RequestType: "MOVE", SourceDate: future, TargetDate: future, RequesterID: eng.ID,
		SourceCell: protocol.TimetableCell{ID: "makeup-req-mc-legacy", ClassName: "9-3", Period: 5},
		TargetCell: protocol.TimetableCell{ClassName: "9-3", DayOfWeek: 1, Period: 3},
	}, protocol.StatusApproved, "2026-01-04 09:00:00")
	if _, err := cancel("req-mc-legacy", "일정 변경", ""); !errors.Is(err, timetable.ErrMakeupCancelConflict) || !strings.Contains(err.Error(), "다른 칸") {
		t.Fatalf("보강 칸을 바탕으로 한 후속 변경이 있으면 409 대상이어야 합니다: %v", err)
	}

	// 6. 동시 취소: 같은 보강을 동시에 취소하면 한 번만 성공하고 나머지는 409 대상
	save(blank("req-mc-race", future, "9-3", 6, "영어", eng.ID), protocol.StatusApproved, "2026-01-03 09:00:00")
	var wg sync.WaitGroup
	errs := make([]error, 4)
	for i := range errs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, errs[i] = cancel("req-mc-race", "동시 취소", protocol.StatusApproved)
		}(i)
	}
	wg.Wait()
	okN, conflictN := 0, 0
	for _, e := range errs {
		switch {
		case e == nil:
			okN++
		case errors.Is(e, timetable.ErrMakeupCancelConflict):
			conflictN++
		}
	}
	if okN != 1 || conflictN != len(errs)-1 || len(status("req-mc-race").CancelHistory) != 1 {
		t.Fatalf("동시 취소는 한 번만 성공해야 합니다: ok=%d conflict=%d errs=%v", okN, conflictN, errs)
	}
}
