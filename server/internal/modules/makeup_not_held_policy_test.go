package modules_test

import (
	"errors"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestMakeupNotHeldPolicy는 보강 미실시 정정 검토 보완 사항을 실제 MariaDB로 확인합니다.
//   - 수업 대체 보강 미실시 후 원수업 칸은 '실시 확인 필요'(LessonUncertain)로 표시되고 요청 ID를 드러내지 않으며,
//     원장 원수업 행·요약에 확인 필요 건수가 표시됩니다.
//   - 일반 교사 목록·알림 본문·알림 자료에서 정정 사유·처리자가 빠집니다(일과계는 그대로).
//   - 연결 대강이 인정 상태로 바뀐 뒤의 정정·되돌리기는 결손이 아니라 연결 보강 추가 시수 기준으로 안내합니다.
//   - 정정 당시 보류였던 보강은 여전히 보류이면 보류 상태로 복원되고, 원장 집계에 들어가지 않습니다.
func TestMakeupNotHeldPolicy(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-np-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-np-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-np-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	art := protocol.Teacher{ID: "t-np-art", Name: "한미술", Subject: "미술", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, art} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-np-1", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-np-2", DayOfWeek: 1, Period: 3, ClassName: "8-2", Grade: 8, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-np-3", DayOfWeek: 1, Period: 4, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	past := pastMonday(2)
	approved := func(rq protocol.TimetableChangeRequest) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = protocol.StatusApproved, "DATE_ONLY", "2026-01-01 09:00:00"
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("승인 보강 저장 실패: %v", err)
		}
	}
	var events []protocol.DomainEvent
	bus.Subscribe(protocol.EventMakeupNotHeldCorrected, func(e protocol.DomainEvent) { events = append(events, e) })
	ledger := func() protocol.SemesterLedgerReport {
		t.Helper()
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 계산 실패: %v", err)
		}
		return rep
	}
	mark := func(id, action, reason string) protocol.MakeupNotHeldResult {
		t.Helper()
		res, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: id, Action: action, Reason: reason}, "t02", "이수업")
		if err != nil {
			t.Fatalf("%s %s 실패: %v", id, action, err)
		}
		return res
	}
	hasWarning := func(res protocol.MakeupNotHeldResult, part string) bool {
		for _, w := range res.Warnings {
			if strings.Contains(w, part) {
				return true
			}
		}
		return false
	}

	// 1. 수업 대체 보강 미실시: 원수업 칸은 실시 확인 필요, 요청 ID 비노출, 원장 확인 필요 건수
	approved(protocol.TimetableChangeRequest{
		ID: "req-np-replace", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: past,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[0],
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수 확보",
	})
	res := mark("req-np-replace", "", "비공개 사유-가")
	if !hasWarning(res, "실시 확인 필요") {
		t.Fatalf("수업 대체 보강 정정은 원수업 실시 확인 필요를 안내해야 합니다: %v", res.Warnings)
	}
	week, err := svc.ListWeekCells(past)
	if err != nil {
		t.Fatalf("주차 시간표 조회 실패: %v", err)
	}
	cs := cellsAt(week, past, "8-1", 2)
	if len(cs) != 1 || cs[0].Subject != "과학" || !cs[0].LessonUncertain || strings.Contains(cs[0].ChangeNote, "req-np-replace") ||
		!strings.Contains(cs[0].ChangeNote, "실시 확인 필요") {
		t.Fatalf("원수업 칸은 요청 ID 없이 실시 확인 필요로 표시되어야 합니다: %+v", cs)
	}
	if other := cellsAt(week, past, "8-1", 4); len(other) != 1 || other[0].LessonUncertain {
		t.Fatalf("다른 수업은 실시 확인 필요가 아니어야 합니다: %+v", other)
	}
	rep := ledger()
	if r, ok := ledgerRow(rep, "8-1", "과학"); !ok || r.NotHeldSourceUncertainHours != 1 || rep.Summary["makeupNotHeldSourceUncertainCount"] != 1 {
		t.Fatalf("원장 원수업 행·요약에 확인 필요 건수가 있어야 합니다: %+v summary=%+v", r, rep.Summary)
	}

	// 2. 공개 범위: 알림 본문·자료에 사유·처리자 없음, 일반 교사 목록은 숨김, 일과계는 유지
	if len(events) != 1 || strings.Contains(events[0].Message, "비공개 사유-가") {
		t.Fatalf("알림 본문에 사유가 없어야 합니다: %+v", events)
	}
	if p, ok := events[0].Payload.(protocol.TimetableChangeRequest); !ok || len(p.NotHeldHistory) != 1 || p.NotHeldHistory[0].Reason != "" ||
		p.NotHeldHistory[0].DecidedBy != "" || p.NotHeldHistory[0].DecidedByID != "" || p.NotHeldHistory[0].Action != protocol.MakeupNotHeldActionMark {
		t.Fatalf("알림 자료의 정정 사유·처리자는 비워야 합니다: %+v", events[0].Payload)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-np-replace"); rec.NotHeldHistory[0].Reason != "비공개 사유-가" {
		t.Fatalf("저장 기록의 사유는 보존되어야 합니다: %+v", rec.NotHeldHistory)
	}
	list := func(actor string, admin bool) protocol.TimetableChangeRequest {
		t.Helper()
		reqs, err := svc.ListRequests()
		if err != nil {
			t.Fatalf("목록 조회 실패: %v", err)
		}
		timetable.RedactSubstitutionCredit(reqs, actor, admin)
		for _, rq := range reqs {
			if rq.ID == "req-np-replace" {
				return rq
			}
		}
		t.Fatalf("목록에 정정 보강이 없습니다")
		return protocol.TimetableChangeRequest{}
	}
	if h := list(mth.ID, false).NotHeldHistory; len(h) != 1 || h[0].Reason != "" || h[0].DecidedBy != "" || h[0].DecidedAt == "" {
		t.Fatalf("일반 교사 목록은 사유·처리자를 숨기고 처리 사실은 유지해야 합니다: %+v", h)
	}
	if h := list("t02", true).NotHeldHistory; len(h) != 1 || h[0].Reason != "비공개 사유-가" || h[0].DecidedBy != "이수업" {
		t.Fatalf("일과계 목록은 사유·처리자를 보여야 합니다: %+v", h)
	}

	// 3. 연결 대강이 인정으로 바뀐 뒤(실시한 보강은 KEEP): 결손이 아닌 추가 시수 기준 안내
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-np-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: past,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: art.ID, PartnerName: art.Name, SourceCell: base[1], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "구두 합의"); err != nil {
		t.Fatalf("대강 승인 실패: %v", err)
	}
	approved(protocol.TimetableChangeRequest{
		ID: "req-np-linked", RequestType: "MAKEUP_CLASS", TargetDate: past, RequesterID: kor.ID, RequesterName: kor.Name,
		TargetCell:           protocol.TimetableCell{ClassName: "8-2", Grade: 8, Period: 6, Subject: "국어", TeacherID: kor.ID},
		LinkedSubstitutionID: sub.ID, Reason: "결손 보강",
	})
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", protocol.SubstitutionCreditChangeInput{
		SubstitutionCreditInput: protocol.SubstitutionCreditInput{Mode: protocol.SubstitutionCreditCredit, Reason: "교과 협의로 인정"},
	}); err != nil {
		t.Fatalf("대강 인정 변경 실패: %v", err)
	}
	if n := ledger().Summary["linkedMakeupExtraDoneCount"]; n != 1 {
		t.Fatalf("인정 변경 뒤 유지된 실시 보강은 추가 시수여야 합니다: %d", n)
	}
	res = mark("req-np-linked", "", "미실시 확인")
	if res.LinkedDebtID != "" || !hasWarning(res, "시수 인정 상태") || hasWarning(res, "미보충") {
		t.Fatalf("인정된 대강 연결 보강 정정은 결손이 아닌 추가 시수 기준으로 안내해야 합니다: %+v", res)
	}
	if n := ledger().Summary["linkedMakeupExtraDoneCount"]; n != 0 {
		t.Fatalf("정정한 보강은 추가 시수에서 빠져야 합니다: %d", n)
	}
	res = mark("req-np-linked", protocol.MakeupNotHeldActionRestore, "실시 확인")
	if res.Request.Status != protocol.StatusApproved || res.LinkedDebtID != "" || !hasWarning(res, "추가 시수") {
		t.Fatalf("인정된 대강 연결 보강 되돌리기 안내가 이상합니다: %+v", res)
	}
	if n := ledger().Summary["linkedMakeupExtraDoneCount"]; n != 1 {
		t.Fatalf("되돌린 보강은 추가 시수로 다시 집계되어야 합니다: %d", n)
	}

	// 4. 보류 보강: 정정은 WasHeld 기록, 여전히 보류면 보류 상태로 복원(원장 집계 제외), 보류가 아니던 건의 충돌은 409
	approved(protocol.TimetableChangeRequest{
		ID: "req-np-held", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: past,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[2],
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 4, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수 확보",
	})
	changed := base[2]
	changed.Subject, changed.TeacherID = "미술", art.ID // 원수업이 영구 변경되어 보강이 적용 보류됨
	if err := store.SaveRecord("timetable_cells", changed.ID, changed); err != nil {
		t.Fatalf("원수업 변경 실패: %v", err)
	}
	if rep := ledger(); rep.Summary["makeupHeldCount"] != 1 {
		t.Fatalf("원수업 변경 뒤 보강은 보류여야 합니다: %+v", rep.Summary)
	}
	res = mark("req-np-held", "", "보류 보강 미실시")
	if !res.Correction.WasHeld || !hasWarning(res, "보류") {
		t.Fatalf("보류 보강 정정은 WasHeld로 기록·안내해야 합니다: %+v", res)
	}
	if cs := cellsAt(mustWeek(t, svc, past), past, "8-1", 4); len(cs) != 1 || cs[0].LessonUncertain {
		t.Fatalf("원수업이 바뀐 칸은 실시 확인 필요 표시 대상이 아닙니다: %+v", cs)
	}
	res = mark("req-np-held", protocol.MakeupNotHeldActionRestore, "정정 착오")
	if res.Request.Status != protocol.StatusApproved || !res.Correction.WasHeld || !hasWarning(res, "보류 상태로 복원") {
		t.Fatalf("정정 당시 보류였던 보강은 보류 상태로 복원되어야 합니다: %+v", res)
	}
	if rep := ledger(); rep.Summary["makeupHeldCount"] != 1 || rep.Summary["makeupNotHeldCount"] != 1 {
		t.Fatalf("보류로 복원된 보강은 보류 집계여야 합니다: %+v", rep.Summary)
	}
	if last := events[len(events)-1]; !strings.Contains(last.Message, "보류") || strings.Contains(last.Message, "정정 착오") {
		t.Fatalf("보류 복원 알림은 보류를 알리고 사유는 숨겨야 합니다: %+v", last)
	}
	// 보류가 아니던 보강(req-np-replace)의 원수업을 바꾼 뒤 되돌리기는 409 대상
	moved := base[0]
	moved.Subject, moved.TeacherID = "미술", art.ID
	if err := store.SaveRecord("timetable_cells", moved.ID, moved); err != nil {
		t.Fatalf("원수업 변경 실패: %v", err)
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-np-replace", Action: "RESTORE", Reason: "x"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("정정 당시 보류가 아니던 보강은 충돌 시 되돌리기를 거부해야 합니다: %v", err)
	}
}

func mustWeek(t *testing.T, svc *timetable.Service, mon string) []protocol.TimetableCell {
	t.Helper()
	week, err := svc.ListWeekCells(mon)
	if err != nil {
		t.Fatalf("주차 시간표 조회 실패: %v", err)
	}
	return week
}
