package modules_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// fixWeekdayClock은 판정 기준 '오늘'을 미래의 평일(월요일) 오전 10시로 고정하고 그 날짜를 돌려줍니다.
// 실제 오늘이 주말이면 당일 보강의 시간표 정합성 검사가 건너뛰어지므로(주차 시간표는 평일만 있음),
// 시계를 주입해 당일 미실시 확인과 정합성 검사가 함께 실행되는 경로를 요일과 관계없이 검증합니다.
func fixWeekdayClock(t *testing.T) string {
	t.Helper()
	day := futureMonday(2)
	d, err := time.ParseInLocation("2006-01-02", day, time.Local)
	if err != nil || d.Weekday() != time.Monday {
		t.Fatalf("고정할 평일 날짜가 올바르지 않습니다: %s (%v)", day, err)
	}
	fixed := d.Add(10 * time.Hour)
	t.Cleanup(timetable.SetClockForTest(func() time.Time { return fixed }))
	return day
}

// TestLinkedMakeupSameDayWeekdayGuard는 평일 '오늘'의 승인 연결 보강을 대강 인정 변경·정책 변경으로 CANCEL할 때
//  1. 실제 미실시 확인이 없으면 ErrMakeupSameDayConfirmRequired로 거부(전체 롤백)하고,
//  2. 확인이 있어도 시간표 정합성 위반(되살아나는 원수업 교사의 이중 배정)이면 정합성 검사로 거부(전체 롤백)하며,
//  3. 당일 개별 취소도 확인값을 요구하고, 후속 변경을 정리한 뒤에는 확인과 함께 연동 취소가 성공해 당일 이력이 남는지 확인합니다.
func TestLinkedMakeupSameDayWeekdayGuard(t *testing.T) {
	today := fixWeekdayClock(t)
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-sdw-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-sdw-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-sdw-1", DayOfWeek: 1, Period: 1, ClassName: "8-1", Grade: 8, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-sdw-2", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-sdw-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: today,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[0], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if ok, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "구두 합의"); err != nil || ok.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 승인 실패: %+v, err=%v", ok, err)
	}
	save := func(rq protocol.TimetableChangeRequest, committedAt string) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = protocol.StatusApproved, "DATE_ONLY", committedAt
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("보강 저장 실패: %v", err)
		}
	}
	const mkID, depID = "req-sdw-replace", "req-sdw-dep"
	// 오늘(평일) 대강에 연결된 수업 대체형 보강: 8-1 2교시 과학(도과학) → 국어(문국어)
	save(protocol.TimetableChangeRequest{
		ID: mkID, RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: today,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell:           protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 2, Subject: "국어", TeacherID: kor.ID},
		LinkedSubstitutionID: sub.ID, Reason: "결손 보강",
	}, "2026-01-01 09:00:00")
	// 비게 된 도과학이 같은 시각에 맡은 다른 오늘 보강(나중에 승인) → 연결 보강을 취소하면 이중 배정
	save(protocol.TimetableChangeRequest{
		ID: depID, RequestType: "MAKEUP_CLASS", TargetDate: today, RequesterID: sci.ID, RequesterName: sci.Name, Reason: "과학 보강",
		TargetCell: protocol.TimetableCell{ClassName: "8-2", Grade: 8, Period: 2, Subject: "과학", TeacherID: sci.ID},
	}, "2026-01-02 09:00:00")

	load := func(id string) protocol.TimetableChangeRequest {
		t.Helper()
		rq, err := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if err != nil || rq == nil {
			t.Fatalf("요청(%s) 조회 실패: %v", id, err)
		}
		return *rq
	}
	assertRolledBack := func(label string) {
		t.Helper()
		if mk := load(mkID); mk.Status != protocol.StatusApproved || len(mk.MakeupLinkHistory) != 0 {
			t.Fatalf("%s: 거부 시 연결 보강은 그대로여야 합니다: %+v", label, mk)
		}
		if s := load(sub.ID); s.CreditDecision == nil || s.CreditDecision.Credited || len(s.CreditHistory) != 1 {
			t.Fatalf("%s: 거부 시 대강 인정 변경도 롤백되어야 합니다: %+v %+v", label, s.CreditDecision, s.CreditHistory)
		}
		if cfg, _ := svc.GetSchoolConfig(); cfg.CrossSubjectSubCredit {
			t.Fatalf("%s: 거부 시 학교 설정도 롤백되어야 합니다", label)
		}
	}
	// isGuardConflict는 당일 확인 누락이 아니라 시간표 정합성 검사(이중 배정)로 거부되었는지 판별합니다.
	isGuardConflict := func(err error) bool {
		return errors.Is(err, timetable.ErrMakeupCancelConflict) && !errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) &&
			strings.Contains(err.Error(), sci.Name) && strings.Contains(err.Error(), mkID)
	}
	creditIn := func(confirm ...string) protocol.SubstitutionCreditChangeInput {
		return protocol.SubstitutionCreditChangeInput{
			SubstitutionCreditInput:        protocol.SubstitutionCreditInput{Mode: "CREDIT", Reason: "학습지 자율학습 확인"},
			MakeupActions:                  map[string]string{mkID: protocol.MakeupLinkActionCancel},
			ConfirmSameDayNotHeldMakeupIDs: confirm,
		}
	}

	// 0. 조회 화면 자료: 평일 당일 보강으로 확인 필요 표시
	view, err := svc.GetSubstitutionCredit(sub.ID, "t02", true)
	if err != nil || len(view.LinkedMakeups) != 1 || !view.LinkedMakeups[0].SameDay || !view.LinkedMakeups[0].SameDayConfirmRequired {
		t.Fatalf("평일 당일 연결 보강은 당일·확인 필요로 표시되어야 합니다: %+v, err=%v", view, err)
	}

	// 1. 인정 변경: 확인 없이 CANCEL → 당일 확인 누락으로 거부
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", creditIn()); !errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) ||
		!errors.Is(err, timetable.ErrMakeupCancelConflict) {
		t.Fatalf("확인 없는 당일 연동 취소는 ErrMakeupSameDayConfirmRequired여야 합니다: %v", err)
	}
	assertRolledBack("인정 변경·확인 누락")
	// 2. 인정 변경: 확인했어도 정합성 위반 → 정합성 검사로 거부(평일이라 검사가 실제로 실행됨)
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", creditIn(mkID)); !isGuardConflict(err) {
		t.Fatalf("확인한 당일 연동 취소라도 이중 배정이면 정합성 검사로 거부되어야 합니다: %v", err)
	}
	assertRolledBack("인정 변경·정합성 위반")

	// 3. 정책 변경(APPLY): 같은 순서로 확인 누락 → 정합성 위반 거부, 설정까지 롤백
	imp, err := svc.PreviewCreditPolicyChange(true)
	if err != nil || imp.AffectedCount != 1 {
		t.Fatalf("정책 영향 미리보기 실패: %+v, err=%v", imp, err)
	}
	policyIn := protocol.SubstitutionCreditPolicyChangeInput{CrossSubjectSubCredit: true, DefaultAction: "APPLY", Reason: "내규 변경",
		ImpactToken: imp.ImpactToken, MakeupActions: map[string]string{mkID: protocol.MakeupLinkActionCancel}}
	if _, err := svc.ChangeCreditPolicy(policyIn, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) {
		t.Fatalf("정책 변경의 확인 없는 당일 연동 취소는 ErrMakeupSameDayConfirmRequired여야 합니다: %v", err)
	}
	assertRolledBack("정책 변경·확인 누락")
	policyIn.ConfirmSameDayNotHeldMakeupIDs = []string{mkID}
	if _, err := svc.ChangeCreditPolicy(policyIn, "t02", "이수업"); !isGuardConflict(err) {
		t.Fatalf("정책 변경도 확인 후 정합성 위반이면 정합성 검사로 거부되어야 합니다: %v", err)
	}
	assertRolledBack("정책 변경·정합성 위반")

	// 4. 후속 보강(오늘) 개별 취소: 확인 없으면 거부, 확인하면 성공(당일 이력)
	depIn := protocol.MakeupCancelInput{RequestID: depID, Reason: "과학 보강 불필요"}
	if _, err := svc.CancelApprovedMakeup(depIn, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) {
		t.Fatalf("당일 개별 취소는 확인값이 없으면 거부되어야 합니다: %v", err)
	}
	if dep := load(depID); dep.Status != protocol.StatusApproved {
		t.Fatalf("확인 누락 거부 시 후속 보강은 그대로여야 합니다: %+v", dep)
	}
	depIn.ConfirmSameDayNotHeld = true
	if _, err := svc.CancelApprovedMakeup(depIn, "t02", "이수업"); err != nil {
		t.Fatalf("확인한 당일 개별 취소 실패: %v", err)
	}
	if dep := load(depID); dep.Status != protocol.StatusCancelled || len(dep.CancelHistory) != 1 ||
		!dep.CancelHistory[0].SameDay || !dep.CancelHistory[0].SameDayNotHeldConfirmed {
		t.Fatalf("당일 개별 취소 이력에 당일·확인 기록이 남아야 합니다: %+v", dep)
	}

	// 5. 정합성 위반이 사라졌어도 확인 누락은 여전히 거부, 확인하면 연동 취소 성공
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", creditIn()); !errors.Is(err, timetable.ErrMakeupSameDayConfirmRequired) {
		t.Fatalf("정합성 문제가 없어도 당일 확인 누락은 거부되어야 합니다: %v", err)
	}
	assertRolledBack("정리 후·확인 누락")
	_, res, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", creditIn(mkID))
	if err != nil || len(res.CancelledMakeupIDs) != 1 || res.CancelledMakeupIDs[0] != mkID {
		t.Fatalf("확인한 평일 당일 연동 취소는 성공해야 합니다: %+v, err=%v", res, err)
	}
	mk := load(mkID)
	if mk.Status != protocol.StatusCancelled || len(mk.MakeupLinkHistory) != 1 {
		t.Fatalf("연동 취소가 기록되어야 합니다: %+v", mk)
	}
	if d := mk.MakeupLinkHistory[0]; d.Action != protocol.MakeupLinkActionCancel || !d.SameDay || !d.SameDayNotHeldConfirmed ||
		d.Origin != protocol.MakeupLinkOriginCreditChange {
		t.Fatalf("연동 취소 이력에 평일 당일 취소·실제 미실시 확인이 남아야 합니다: %+v", d)
	}
	if s := load(sub.ID); s.CreditDecision == nil || !s.CreditDecision.Credited {
		t.Fatalf("연동 취소와 함께 대강이 인정으로 바뀌어야 합니다: %+v", s.CreditDecision)
	}
}
