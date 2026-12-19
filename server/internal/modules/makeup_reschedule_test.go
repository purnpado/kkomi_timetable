package modules_test

import (
	"errors"
	"slices"
	"sync"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestMakeupReschedule는 승인된 실시 전 보강의 일정 재편성이
//  1. 신청 단계에서 기존 보강(승인·실시 전)·학급·과목·연결 대강·권한·1:1(대기 1건)을 검증하고 기존 보강을 그대로 두며,
//  2. 승인 단계 검사(내어주는 과목 여유 확인·동의·실제 날짜 충돌)가 실패하면 기존 보강 취소까지 롤백하고,
//  3. 성공하면 기존 보강을 CANCELLED(rescheduledToId·감사 이력)로, 새 보강을 승인으로 바꿔 주차 시간표·원장 연결에 반영하며,
//  4. 같은 칸의 교사만 바꾸는 재편성(기존 보강을 뺀 상태로 충돌 확인)과 대체된 보강 관련 교사 알림(사유 숨김)을 처리하는지 확인합니다.
func TestMakeupReschedule(t *testing.T) {
	today := fixWeekdayClock(t) // 평일 '오늘' 고정(당일 처리 경로 검증용)
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-rs-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-rs-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-rs-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-rs-eng", Name: "윤영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-rs-1", DayOfWeek: 1, Period: 1, ClassName: "7-1", Grade: 7, Subject: "수학", TeacherID: mth.ID},
		{ID: "c-rs-2", DayOfWeek: 1, Period: 2, ClassName: "7-1", Grade: 7, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-rs-3", DayOfWeek: 1, Period: 4, ClassName: "7-1", Grade: 7, Subject: "영어", TeacherID: eng.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	future, past := futureMonday(3), futureMonday(1) // 고정한 오늘(futureMonday(2)) 기준 다음 주·지난 주

	// 타교과 미인정 대강(7-1 수학 → 과학 교사) 결손에 연결된 빈 교시 보강 A
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-rs-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: future,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[0], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if ok, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "구두 합의"); err != nil || ok.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 승인 실패: %+v, err=%v", ok, err)
	}
	save := func(rq protocol.TimetableChangeRequest, status protocol.ApprovalStatus) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = status, "DATE_ONLY", "2026-01-01 09:00:00"
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("보강 저장 실패: %v", err)
		}
	}
	blank := func(id, date, cls string, period int, subj, tid string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", TargetDate: date, RequesterID: tid, RequesterName: "보강교사", Reason: "보강",
			TargetCell: protocol.TimetableCell{ClassName: cls, Grade: 7, Period: period, Subject: subj, TeacherID: tid},
		}
	}
	origA := blank("req-rs-a", future, "7-1", 6, "수학", mth.ID)
	origA.LinkedSubstitutionID = sub.ID
	save(origA, protocol.StatusApproved)
	save(protocol.TimetableChangeRequest{ // 수업 대체형 보강 C: 7-1 2교시 과학(도과학) → 수학(수수학)
		ID: "req-rs-c", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell: protocol.TimetableCell{ClassName: "7-1", Grade: 7, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수",
	}, protocol.StatusApproved)
	save(blank("req-rs-past", past, "7-2", 6, "국어", kor.ID), protocol.StatusApproved)
	save(blank("req-rs-staging", future, "7-2", 7, "국어", kor.ID), protocol.StatusStaging)

	var events []protocol.DomainEvent
	var evMu sync.Mutex
	bus.Subscribe(protocol.EventMakeupRescheduled, func(e protocol.DomainEvent) {
		evMu.Lock()
		events = append(events, e)
		evMu.Unlock()
	})
	load := func(id string) protocol.TimetableChangeRequest {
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
	resched := func(orig string, rq protocol.TimetableChangeRequest) protocol.TimetableChangeRequest {
		rq.ReschedulesMakeupID = orig
		return rq
	}

	// 1. 신청 검증: 형식·상태 오류는 저장하지 않음
	bad := []struct {
		name    string
		req     protocol.TimetableChangeRequest
		isAdmin bool
		want    error
	}{
		{"관련 없는 교사", resched("req-rs-a", blank("", future, "7-1", 7, "수학", eng.ID)), false, timetable.ErrMakeupRescheduleForbidden},
		{"다른 과목", resched("req-rs-a", blank("", future, "7-1", 7, "국어", mth.ID)), true, timetable.ErrMakeupRescheduleInvalid},
		{"바꿀 내용 없음", resched("req-rs-a", blank("", future, "7-1", 6, "수학", mth.ID)), true, timetable.ErrMakeupRescheduleInvalid},
		{"지난 기존 보강", resched("req-rs-past", blank("", future, "7-2", 6, "국어", kor.ID)), true, timetable.ErrMakeupRescheduleConflict},
		{"대기 중인 기존 보강", resched("req-rs-staging", blank("", future, "7-2", 8, "국어", kor.ID)), true, timetable.ErrMakeupRescheduleConflict},
		{"없는 기존 보강", resched("req-없음", blank("", future, "7-1", 7, "수학", mth.ID)), true, timetable.ErrMakeupRescheduleInvalid},
		{"지난 새 날짜", resched("req-rs-a", blank("", past, "7-1", 7, "수학", mth.ID)), true, timetable.ErrMakeupRescheduleInvalid},
		{"보강 아닌 신청", resched("req-rs-a", protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", TargetDate: future, SourceCell: base[0]}), true, timetable.ErrMakeupRescheduleInvalid},
	}
	linkBad := resched("req-rs-a", blank("", future, "7-1", 7, "수학", mth.ID))
	linkBad.LinkedSubstitutionID = "req-다른대강"
	bad = append(bad, struct {
		name    string
		req     protocol.TimetableChangeRequest
		isAdmin bool
		want    error
	}{"다른 연결 대강", linkBad, true, timetable.ErrMakeupRescheduleInvalid})
	for _, c := range bad {
		c.req.RequesterID, c.req.RequesterName = firstNonEmpty(c.req.RequesterID, mth.ID), "신청자"
		if _, err := svc.SubmitRequestAs(c.req, c.isAdmin); !errors.Is(err, c.want) {
			t.Fatalf("%s: %v 오류여야 합니다: %v", c.name, c.want, err)
		}
	}

	// 2. 정상 신청(일반 교사 = 기존 보강 교사): 연결 대강 상속, 기존 보강은 승인 그대로, 같은 기존 보강의 두 번째 신청은 409
	r1, err := svc.SubmitRequestAs(resched("req-rs-a", blank("", future, "7-1", 7, "수학", mth.ID)), false)
	if err != nil || r1.LinkedSubstitutionID != sub.ID || r1.RescheduleRecord == nil || r1.RescheduleRecord.OriginalID != "req-rs-a" ||
		r1.RescheduleRecord.OriginalTargetCell.Period != 6 || r1.Status != protocol.StatusStaging {
		t.Fatalf("재편성 신청 결과가 이상합니다: %+v, err=%v", r1, err)
	}
	if _, err := svc.SubmitRequestAs(resched("req-rs-a", blank("", future, "7-1", 8, "수학", mth.ID)), false); !errors.Is(err, timetable.ErrMakeupRescheduleConflict) {
		t.Fatalf("같은 기존 보강의 두 번째 재편성 신청은 409여야 합니다: %v", err)
	}
	if a := load("req-rs-a"); a.Status != protocol.StatusApproved || len(slot("7-1", 6)) != 1 || len(slot("7-1", 7)) != 0 {
		t.Fatalf("승인 전에는 기존 보강이 시간표에 그대로 있어야 합니다: %s, 6교시 %+v, 7교시 %+v", a.Status, slot("7-1", 6), slot("7-1", 7))
	}

	// 3. 수업 대체형 C를 7-1 4교시 영어(윤영어) 대체로 재편성: 내어주는 교사 동의 대상, 승인 실패 시 기존 보강 롤백
	r2, err := svc.SubmitRequestAs(resched("req-rs-c", protocol.TimetableChangeRequest{
		RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future, RequesterID: mth.ID, RequesterName: mth.Name,
		TargetCell: protocol.TimetableCell{ClassName: "7-1", Grade: 7, Period: 4, Subject: "수학", TeacherID: mth.ID}, Reason: "과학 실험 일정",
		PartnerAgreed: true,
	}), false)
	if err != nil || r2.PartnerID != eng.ID || r2.PartnerAgreed || r2.RescheduleRecord.OriginalSourceCell == nil {
		t.Fatalf("수업 대체형 재편성 신청이 이상합니다: %+v, err=%v", r2, err)
	}
	if _, err := svc.CommitRequestFull(r2.ID, "t02", "이수업", true, "", true, "구두 합의", nil, nil); !errors.Is(err, timetable.ErrMakeupSurplusConfirmRequired) {
		t.Fatalf("여유 확인 없는 승인은 거부되어야 합니다: %v", err)
	}
	if c := load("req-rs-c"); c.Status != protocol.StatusApproved || len(c.CancelHistory) != 0 || load(r2.ID).Status != protocol.StatusStaging {
		t.Fatalf("승인 실패 시 기존 보강 취소도 롤백되어야 합니다: %+v", c)
	}
	surplus := &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "영어 여유 2시간"}
	if _, err := svc.CommitRequestFull(r2.ID, "t02", "이수업", true, "", false, "", nil, surplus); err == nil {
		t.Fatalf("내어주는 교사 미동의 상태의 승인은 거부되어야 합니다")
	}
	if _, err := svc.AgreeRequest(r2.ID, eng.ID, eng.Name, true, "", false); err != nil {
		t.Fatalf("내어주는 교사 동의 실패: %v", err)
	}
	ok2, err := svc.CommitRequestFull(r2.ID, "t02", "이수업", true, "", false, "", nil, surplus)
	if err != nil || ok2.Status != protocol.StatusApproved || ok2.RescheduleRecord.ApprovedAt == "" {
		t.Fatalf("재편성 승인 실패: %+v, err=%v", ok2, err)
	}
	c := load("req-rs-c")
	if c.Status != protocol.StatusCancelled || len(c.CancelHistory) != 1 || c.CancelHistory[0].RescheduledToID != r2.ID || c.CancelHistory[0].DecidedBy != "이수업" {
		t.Fatalf("기존 보강은 재편성 기록과 함께 취소되어야 합니다: %+v", c)
	}
	if s2, s4 := slot("7-1", 2), slot("7-1", 4); len(s2) != 1 || s2[0].Subject != "과학" || len(s4) != 1 || s4[0].Subject != "수학" {
		t.Fatalf("원수업이 되살아나고 새 칸에 보강이 들어가야 합니다: 2교시 %+v, 4교시 %+v", s2, s4)
	}

	// 4. 승인 전에 새 칸이 다른 승인 보강과 겹치게 되면 409, 기존 보강 A는 승인 그대로
	save(blank("req-rs-block", future, "7-1", 7, "과학", sci.ID), protocol.StatusApproved)
	if _, err := svc.CommitRequestWithOptions(r1.ID, "t02", "이수업", true, "", false, ""); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("새 칸 충돌은 거부되어야 합니다: %v", err)
	}
	if a := load("req-rs-a"); a.Status != protocol.StatusApproved || len(a.CancelHistory) != 0 {
		t.Fatalf("충돌로 승인 실패 시 기존 보강은 그대로여야 합니다: %+v", a)
	}
	if err := store.DeleteRecord("timetable_requests", "req-rs-block"); err != nil {
		t.Fatalf("충돌 보강 정리 실패: %v", err)
	}
	ok1, err := svc.CommitRequestWithOptions(r1.ID, "t02", "이수업", true, "", false, "")
	if err != nil || ok1.Status != protocol.StatusApproved || load("req-rs-a").Status != protocol.StatusCancelled {
		t.Fatalf("빈 교시 보강 재편성 승인 실패: %+v, err=%v", ok1, err)
	}
	rep, err := svc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("원장 계산 실패: %v", err)
	}
	if d := findDebt(rep, "debt-diffsub-"+sub.ID); d == nil || !slices.Contains(d.LinkedMakeupIDs, r1.ID) {
		t.Fatalf("연결 대강 결손은 새 보강으로 보충되어야 합니다: %+v", d)
	}

	// 5. 같은 칸·다른 교사 재편성(일과계 대리, 교사 확인 표시 = 수업교환 즉시 반영과 같은 기준): 기존 보강을 뺀 상태로 충돌 확인
	r3req := resched(r1.ID, blank("", future, "7-1", 7, "수학", kor.ID))
	r3req.PartnerAgreed = true
	r3, err := svc.SubmitRequestAs(r3req, true)
	if err != nil {
		t.Fatalf("같은 칸 교사 변경 재편성 신청 실패: %v", err)
	}
	if ok3, err := svc.CommitRequestWithOptions(r3.ID, "t02", "이수업", true, "", false, ""); err != nil || ok3.Status != protocol.StatusApproved {
		t.Fatalf("같은 칸 교사 변경 재편성 승인 실패: %+v, err=%v", ok3, err)
	}
	if s7 := slot("7-1", 7); len(s7) != 1 || s7[0].TeacherID != kor.ID {
		t.Fatalf("같은 칸에 새 교사 보강만 있어야 합니다: %+v", s7)
	}

	// 6. 기존 보강이 오늘이면 실제 미실시 확인이 있어야 승인(없으면 409·롤백)
	save(blank("req-rs-today", today, "7-2", 6, "국어", kor.ID), protocol.StatusApproved)
	r4, err := svc.SubmitRequestAs(resched("req-rs-today", blank("", future, "7-2", 6, "국어", kor.ID)), false)
	if err != nil {
		t.Fatalf("당일 보강 재편성 신청 실패: %v", err)
	}
	if _, err := svc.CommitRequestReschedule(r4.ID, "t02", "이수업", true, "", false, "", nil, nil, nil); !errors.Is(err, timetable.ErrMakeupRescheduleConflict) ||
		!errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) {
		t.Fatalf("미실시 확인 없는 당일 재편성 승인은 409여야 합니다: %v", err)
	}
	if e := load("req-rs-today"); e.Status != protocol.StatusApproved {
		t.Fatalf("확인 누락 시 기존 당일 보강은 그대로여야 합니다: %s", e.Status)
	}
	confirm := &protocol.MakeupRescheduleApproveInput{ConfirmOriginalSameDayNotHeld: true}
	ok4, err := svc.CommitRequestReschedule(r4.ID, "t02", "이수업", true, "", false, "", nil, nil, confirm)
	if err != nil || !ok4.RescheduleRecord.OriginalSameDay || !ok4.RescheduleRecord.SameDayNotHeldConfirmed {
		t.Fatalf("미실시 확인한 당일 재편성 승인 실패: %+v, err=%v", ok4, err)
	}
	if e := load("req-rs-today"); e.Status != protocol.StatusCancelled || !e.CancelHistory[0].SameDay || !e.CancelHistory[0].SameDayNotHeldConfirmed {
		t.Fatalf("당일 기존 보강의 취소 기록이 이상합니다: %+v", e.CancelHistory)
	}

	// 7. 경합: 대기 중 기존 보강이 개별 취소되면 경고에 재편성 신청을 알리고, 그 재편성 승인은 409(대기 유지)
	save(blank("req-rs-d", future, "7-3", 5, "국어", kor.ID), protocol.StatusApproved)
	r5, err := svc.SubmitRequestAs(resched("req-rs-d", blank("", future, "7-3", 4, "국어", kor.ID)), true)
	if err != nil {
		t.Fatalf("재편성 신청 실패: %v", err)
	}
	cres, err := svc.CancelApprovedMakeup(protocol.MakeupCancelInput{RequestID: "req-rs-d", Reason: "학년 행사"}, "t02", "이수업")
	if err != nil || !slices.Contains(cres.PendingRelatedIDs, r5.ID) {
		t.Fatalf("개별 취소 결과에 대기 재편성 신청이 있어야 합니다: %+v, err=%v", cres, err)
	}
	if _, err := svc.CommitRequestWithOptions(r5.ID, "t02", "이수업", true, "", false, ""); !errors.Is(err, timetable.ErrMakeupRescheduleConflict) {
		t.Fatalf("취소된 기존 보강의 재편성 승인은 409여야 합니다: %v", err)
	}
	if load(r5.ID).Status != protocol.StatusStaging {
		t.Fatalf("승인 실패한 재편성 신청은 대기 상태로 남아야 합니다")
	}

	// 8. 동시 신청: 같은 기존 보강에 동시에 재편성을 신청하면 1건만 저장(1:1)
	save(blank("req-rs-f", future, "7-3", 7, "국어", kor.ID), protocol.StatusApproved)
	var wg sync.WaitGroup
	var okCount, conflictCount int
	var cMu sync.Mutex
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(period int) {
			defer wg.Done()
			_, err := svc.SubmitRequestAs(resched("req-rs-f", blank("", future, "7-3", period, "국어", kor.ID)), false)
			cMu.Lock()
			defer cMu.Unlock()
			switch {
			case err == nil:
				okCount++
			case errors.Is(err, timetable.ErrMakeupRescheduleConflict):
				conflictCount++
			default:
				t.Errorf("동시 재편성 신청의 예상하지 못한 오류: %v", err)
			}
		}(8 + i)
	}
	wg.Wait()
	if okCount != 1 || conflictCount != 3 {
		t.Fatalf("동시 재편성 신청은 1건만 저장되어야 합니다: 성공 %d, 충돌 %d", okCount, conflictCount)
	}

	// 9. 알림: 대체된 보강 관련 교사에게 보내며 취소 사유·처리자는 자료에서 숨김
	evMu.Lock()
	defer evMu.Unlock()
	if len(events) != 4 {
		t.Fatalf("재편성 알림 4건이어야 합니다: %d", len(events))
	}
	for _, e := range events {
		p, ok := e.Payload.(protocol.TimetableChangeRequest)
		if !ok || len(p.CancelHistory) == 0 || p.CancelHistory[len(p.CancelHistory)-1].Reason != "" || p.CancelHistory[len(p.CancelHistory)-1].DecidedBy != "" {
			t.Fatalf("알림 자료에서 취소 사유·처리자를 숨겨야 합니다: %+v", e.Payload)
		}
	}
	if !slices.Contains(events[0].TargetIDs, sci.ID) || !slices.Contains(events[0].TargetIDs, eng.ID) {
		t.Fatalf("수업 대체형 재편성 알림은 원래·새 내어주는 교사에게 가야 합니다: %v", events[0].TargetIDs)
	}
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
