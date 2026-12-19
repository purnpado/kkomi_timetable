package modules_test

import (
	"errors"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestMakeupSourceLessonConfirm은 미실시 수업 대체 보강의 원수업 실시 확인을 실제 MariaDB로 확인합니다.
//   - 입력 검증(사유·결과)과 대상 제한(수업 대체·NOT_HELD만), 같은 결과·취소할 기록 없음은 409 오류
//   - 실시·미실시·취소에 따라 주차 시간표 칸, 원장 확인 건수가 바뀌고 원장 실제 시수(ActualHours)는 그대로
//   - 이력·감사 로그 보존, 일반 교사 목록·알림에서 사유·처리자 숨김, 원수업 교사 알림
//   - 확인 기록이 있으면 미실시 정정 되돌리기(RESTORE)는 409, 확인을 취소하면 되돌리기 가능
func TestMakeupSourceLessonConfirm(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	mth := protocol.Teacher{ID: "t-sl-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-sl-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{mth, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-sl-1", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-sl-2", DayOfWeek: 1, Period: 5, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	past := pastMonday(2)
	save := func(rq protocol.TimetableChangeRequest) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = protocol.StatusApproved, "DATE_ONLY", "2026-01-01 09:00:00"
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("승인 보강 저장 실패: %v", err)
		}
	}
	save(protocol.TimetableChangeRequest{
		ID: "req-sl-replace", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: past,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[0],
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수 확보",
	})
	save(protocol.TimetableChangeRequest{ // 빈 교시 보강(원수업 없음): 확인 대상 아님
		ID: "req-sl-empty", RequestType: "MAKEUP_CLASS", TargetDate: past, RequesterID: mth.ID, RequesterName: mth.Name,
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 7, Subject: "수학", TeacherID: mth.ID}, Reason: "보강",
	})
	var events []protocol.DomainEvent
	bus.Subscribe(protocol.EventMakeupSourceConfirmed, func(e protocol.DomainEvent) { events = append(events, e) })
	confirm := func(id, result, reason string) (protocol.SourceLessonConfirmResult, error) {
		return svc.ConfirmMakeupSourceLesson(protocol.SourceLessonConfirmInput{RequestID: id, Result: result, Reason: reason}, "t02", "이수업")
	}
	mustConfirm := func(id, result, reason string) protocol.SourceLessonConfirmResult {
		t.Helper()
		res, err := confirm(id, result, reason)
		if err != nil {
			t.Fatalf("%s %s 실패: %v", id, result, err)
		}
		return res
	}
	conflict := func(name string, err error) {
		t.Helper()
		if !errors.Is(err, timetable.ErrSourceLessonConflict) {
			t.Fatalf("%s: 409(ErrSourceLessonConflict)여야 합니다: %v", name, err)
		}
	}
	cell := func() protocol.TimetableCell {
		t.Helper()
		week, err := svc.ListWeekCells(past)
		if err != nil {
			t.Fatalf("주차 시간표 조회 실패: %v", err)
		}
		cs := cellsAt(week, past, "8-1", 2)
		if len(cs) != 1 {
			t.Fatalf("원수업 칸이 1개여야 합니다: %+v", cs)
		}
		if other := cellsAt(week, past, "8-1", 5); len(other) != 1 || other[0].LessonUncertain || other[0].LessonNotHeld {
			t.Fatalf("다른 수업은 영향이 없어야 합니다: %+v", other)
		}
		return cs[0]
	}
	ledger := func() (protocol.SemesterLedgerRow, map[string]int) {
		t.Helper()
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 계산 실패: %v", err)
		}
		r, _ := ledgerRow(rep, "8-1", "과학")
		return r, rep.Summary
	}

	// 1. 미실시 정정 전: 승인 보강은 확인 대상이 아님
	_, err := confirm("req-sl-replace", "HELD", "확인")
	conflict("승인 상태 보강", err)
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-sl-replace", Reason: "보강 교사 병가"}, "t02", "이수업"); err != nil {
		t.Fatalf("미실시 정정 실패: %v", err)
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-sl-empty", Reason: "미실시"}, "t02", "이수업"); err != nil {
		t.Fatalf("빈 교시 보강 미실시 정정 실패: %v", err)
	}
	rowBefore, sum := ledger()
	if rowBefore.NotHeldSourceUncertainHours != 1 || sum["makeupNotHeldSourceUncertainCount"] != 1 || sum["makeupNotHeldSourceHeldCount"] != 0 {
		t.Fatalf("확인 전에는 실시 확인 필요 1건이어야 합니다: %+v %+v", rowBefore, sum)
	}
	if c := cell(); !c.LessonUncertain || c.LessonNotHeld {
		t.Fatalf("확인 전 원수업은 실시 확인 필요여야 합니다: %+v", c)
	}
	items, err := svc.ListMakeupSourceLessonReviews(true)
	if err != nil || len(items) != 1 || items[0].RequestID != "req-sl-replace" || items[0].Result != "" || !items[0].SlotFound ||
		items[0].SourceTeacher != sci.Name || items[0].MakeupTeacher != mth.Name {
		t.Fatalf("확인 대상 목록이 이상합니다: %+v %v", items, err)
	}

	// 2. 입력 검증과 대상 제한
	if _, err := confirm("req-sl-replace", "HELD", " "); err == nil || errors.Is(err, timetable.ErrSourceLessonConflict) {
		t.Fatalf("사유 누락은 입력 오류여야 합니다: %v", err)
	}
	if _, err := confirm("req-sl-replace", "MAYBE", "x"); err == nil || errors.Is(err, timetable.ErrSourceLessonConflict) {
		t.Fatalf("잘못된 결과는 입력 오류여야 합니다: %v", err)
	}
	if _, err := confirm("req-없음", "HELD", "x"); err == nil || !strings.Contains(err.Error(), "찾을 수 없습니다") {
		t.Fatalf("없는 신청은 찾을 수 없음이어야 합니다: %v", err)
	}
	_, err = confirm("req-sl-empty", "HELD", "x")
	conflict("빈 교시 보강", err)
	_, err = confirm("req-sl-replace", "CLEAR", "x")
	conflict("취소할 기록 없음", err)

	// 3. 실시 확인: 정상 수업, 원장 확인 건수 이동, ActualHours 불변, 알림·이력
	res := mustConfirm("req-sl-replace", "held", "과학 교사가 그대로 수업함(비공개)")
	if res.Confirmation.PrevResult != "" || res.Confirmation.NewResult != protocol.SourceLessonHeld || !res.Confirmation.SlotFound ||
		res.Confirmation.NotHeldMarkedAt == "" || res.Request.SourceLessonResult != protocol.SourceLessonHeld {
		t.Fatalf("실시 확인 결과가 이상합니다: %+v", res)
	}
	if c := cell(); c.LessonUncertain || c.LessonNotHeld || !strings.Contains(c.ChangeNote, "원수업 실시 확인") {
		t.Fatalf("실시 확인 원수업은 정상 수업이어야 합니다: %+v", c)
	}
	row, sum := ledger()
	if row.NotHeldSourceUncertainHours != 0 || row.NotHeldSourceHeldHours != 1 || sum["makeupNotHeldSourceHeldCount"] != 1 ||
		sum["makeupNotHeldSourceUncertainCount"] != 0 || row.ActualHours != rowBefore.ActualHours || row.DeficitHours != rowBefore.DeficitHours {
		t.Fatalf("원장은 확인 건수만 바뀌어야 합니다: before=%+v after=%+v %+v", rowBefore, row, sum)
	}
	_, err = confirm("req-sl-replace", "HELD", "중복")
	conflict("같은 결과", err)
	if len(events) != 1 || strings.Contains(events[0].Message, "비공개") || !containsID(events[0].TargetIDs, sci.ID) || !containsID(events[0].TargetIDs, mth.ID) {
		t.Fatalf("알림은 사유 없이 원수업·보강 교사에게 가야 합니다: %+v", events)
	}
	if p, ok := events[0].Payload.(protocol.TimetableChangeRequest); !ok || len(p.SourceLessonHistory) != 1 || p.SourceLessonHistory[0].Reason != "" || p.SourceLessonHistory[0].DecidedBy != "" {
		t.Fatalf("알림 자료의 확인 사유·처리자는 비워야 합니다: %+v", events[0].Payload)
	}

	// 4. 확인 기록이 있으면 미실시 정정 되돌리기 거부
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-sl-replace", Action: "RESTORE", Reason: "착오"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
		t.Fatalf("원수업 확인 기록이 있으면 되돌리기는 409여야 합니다: %v", err)
	}

	// 5. 미실시로 변경: 미실시 확인 칸, 원장 건수
	mustConfirm("req-sl-replace", "NOT_HELD", "다시 확인해 보니 자습")
	if c := cell(); c.LessonUncertain || !c.LessonNotHeld || !strings.Contains(c.ChangeNote, "원수업 미실시 확인") {
		t.Fatalf("미실시 확인 원수업은 미실시 표시여야 합니다: %+v", c)
	}
	row, sum = ledger()
	if row.NotHeldSourceNotHeldHours != 1 || row.NotHeldSourceHeldHours != 0 || sum["makeupNotHeldSourceNotHeldCount"] != 1 || row.ActualHours != rowBefore.ActualHours {
		t.Fatalf("원장 미실시 확인 건수가 이상합니다: %+v %+v", row, sum)
	}
	if items, _ := svc.ListMakeupSourceLessonReviews(true); len(items) != 0 {
		t.Fatalf("확인한 건은 확인 전 목록에서 빠져야 합니다: %+v", items)
	}
	if items, _ := svc.ListMakeupSourceLessonReviews(false); len(items) != 1 || items[0].Result != protocol.SourceLessonNotHeld || items[0].LastDecidedAt == "" {
		t.Fatalf("전체 목록에는 결과와 함께 남아야 합니다: %+v", items)
	}

	// 6. 공개 범위: 일반 교사 목록은 사유·처리자 숨김, 일과계는 유지
	list := func(actor string, admin bool) protocol.TimetableChangeRequest {
		t.Helper()
		reqs, err := svc.ListRequests()
		if err != nil {
			t.Fatalf("목록 조회 실패: %v", err)
		}
		timetable.RedactSubstitutionCredit(reqs, actor, admin)
		for _, rq := range reqs {
			if rq.ID == "req-sl-replace" {
				return rq
			}
		}
		t.Fatal("목록에 보강이 없습니다")
		return protocol.TimetableChangeRequest{}
	}
	if rq := list(sci.ID, false); len(rq.SourceLessonHistory) != 2 || rq.SourceLessonHistory[1].Reason != "" || rq.SourceLessonHistory[1].DecidedBy != "" ||
		rq.SourceLessonHistory[1].DecidedAt == "" || rq.SourceLessonResult != protocol.SourceLessonNotHeld {
		t.Fatalf("일반 교사 목록은 결과·시각만 보여야 합니다: %+v", rq.SourceLessonHistory)
	}
	if h := list("t02", true).SourceLessonHistory; len(h) != 2 || h[1].Reason != "다시 확인해 보니 자습" || h[1].DecidedBy != "이수업" || h[1].PrevResult != protocol.SourceLessonHeld {
		t.Fatalf("일과계 목록은 사유·처리자·이전 결과를 보여야 합니다: %+v", h)
	}

	// 7. 확인 취소 → 다시 확인 필요, 이후 되돌리기 가능(결과는 효력 없음), 이력·감사 로그 보존
	mustConfirm("req-sl-replace", "CLEAR", "기록 착오")
	if c := cell(); !c.LessonUncertain || c.LessonNotHeld {
		t.Fatalf("확인 취소 뒤에는 실시 확인 필요여야 합니다: %+v", c)
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-sl-replace", Action: "RESTORE", Reason: "보강 실시 확인"}, "t02", "이수업"); err != nil {
		t.Fatalf("확인 취소 뒤 되돌리기는 가능해야 합니다: %v", err)
	}
	_, err = confirm("req-sl-replace", "HELD", "x")
	conflict("되돌린 보강", err)
	rec, err := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-sl-replace")
	if err != nil || len(rec.SourceLessonHistory) != 3 || rec.SourceLessonHistory[2].Action != protocol.SourceLessonActionClear ||
		rec.SourceLessonHistory[0].Reason != "과학 교사가 그대로 수업함(비공개)" || rec.SourceLessonResult != "" {
		t.Fatalf("이력은 누적 보존되어야 합니다: %+v %v", rec, err)
	}
	logs, err := store.ListAuditLogs(200)
	if err != nil {
		t.Fatalf("감사 로그 조회 실패: %v", err)
	}
	n := 0
	for _, l := range logs {
		if l.Type == protocol.EventMakeupSourceConfirmed && strings.Contains(l.Message, "req-sl-replace") {
			n++
		}
	}
	if n != 3 {
		t.Fatalf("원수업 확인 감사 로그 3건이 있어야 합니다: %d", n)
	}
}
