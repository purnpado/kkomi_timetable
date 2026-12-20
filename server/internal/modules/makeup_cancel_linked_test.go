package modules_test

import (
	"errors"
	"strings"
	"sync"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestLinkedMakeupCancelGuard는 대강 인정 사후 변경·타교과 인정 정책 변경의 연결 보강 CANCEL이
// 개별 취소와 같은 시간표 정합성 검사를 트랜잭션 안에서 적용해, 위반 시 ErrMakeupCancelConflict로 거부하고
// 인정 변경·정책 변경·다른 보강 처리까지 모두 롤백하는지, 통과하면 취소 알림 자료에서 비공개 기록을 지우는지 확인합니다.
func TestLinkedMakeupCancelGuard(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-lmc-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-lmc-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-lmc-1", DayOfWeek: 1, Period: 1, ClassName: "8-1", Grade: 8, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-lmc-2", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	future := futureMonday(2)
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-lmc-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: future,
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
	// 대강에 연결된 수업 대체형 보강: 8-1 2교시 과학(도과학) → 국어(문국어)
	save(protocol.TimetableChangeRequest{
		ID: "req-lmc-replace", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell:           protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 2, Subject: "국어", TeacherID: kor.ID},
		LinkedSubstitutionID: sub.ID, Reason: "결손 보강",
	}, "2026-01-01 09:00:00")
	// 비게 된 도과학이 같은 시각에 맡은 다른 보강(나중에 승인) → 연결 보강을 취소하면 이중 배정
	save(protocol.TimetableChangeRequest{
		ID: "req-lmc-dep", RequestType: "MAKEUP_CLASS", TargetDate: future, RequesterID: sci.ID, RequesterName: sci.Name, Reason: "과학 보강",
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
		if mk := load("req-lmc-replace"); mk.Status != protocol.StatusApproved || len(mk.MakeupLinkHistory) != 0 {
			t.Fatalf("%s: 거부 시 연결 보강은 그대로여야 합니다: %+v", label, mk)
		}
		if s := load(sub.ID); s.CreditDecision == nil || s.CreditDecision.Credited || len(s.CreditHistory) != 1 { // 승인 단계 기록 1건만
			t.Fatalf("%s: 거부 시 대강 인정 변경도 롤백되어야 합니다: %+v %+v", label, s.CreditDecision, s.CreditHistory)
		}
		if cfg, _ := svc.GetSchoolConfig(); cfg.CrossSubjectSubCredit {
			t.Fatalf("%s: 거부 시 학교 설정도 롤백되어야 합니다", label)
		}
	}
	creditIn := protocol.SubstitutionCreditChangeInput{
		SubstitutionCreditInput: protocol.SubstitutionCreditInput{Mode: "CREDIT", Reason: "학습지 자율학습 확인(비공개 사유)"},
		MakeupActions:           map[string]string{"req-lmc-replace": protocol.MakeupLinkActionCancel},
	}

	// 1. 대강 인정 사후 변경 + CANCEL → 이중 배정으로 409 대상, 전체 롤백
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", creditIn); !errors.Is(err, timetable.ErrMakeupCancelConflict) ||
		!strings.Contains(err.Error(), sci.Name) || !strings.Contains(err.Error(), "req-lmc-replace") {
		t.Fatalf("정합성 위반 연동 취소는 ErrMakeupCancelConflict여야 합니다: %v", err)
	}
	assertRolledBack("인정 변경")

	// 2. 타교과 인정 정책 변경(APPLY) + CANCEL → 같은 검사로 409 대상, 설정까지 롤백
	imp, err := svc.PreviewCreditPolicyChange(true)
	if err != nil || imp.AffectedCount != 1 {
		t.Fatalf("정책 영향 미리보기 실패: %+v, err=%v", imp, err)
	}
	policyIn := protocol.SubstitutionCreditPolicyChangeInput{CrossSubjectSubCredit: true, DefaultAction: "APPLY", Reason: "내규 변경(비공개 사유)",
		ImpactToken: imp.ImpactToken, MakeupActions: map[string]string{"req-lmc-replace": protocol.MakeupLinkActionCancel}}
	if _, err := svc.ChangeCreditPolicy(policyIn, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupCancelConflict) {
		t.Fatalf("정책 변경의 정합성 위반 연동 취소도 ErrMakeupCancelConflict여야 합니다: %v", err)
	}
	assertRolledBack("정책 변경")

	// 3. 후속 보강을 정리하면 인정 변경의 연동 취소가 통과하고, 알림 자료에서 비공개 기록이 지워짐
	if _, err := svc.CancelApprovedMakeup(protocol.MakeupCancelInput{RequestID: "req-lmc-dep", Reason: "과학 보강 불필요"}, "t02", "이수업"); err != nil {
		t.Fatalf("후속 보강 개별 취소 실패: %v", err)
	}
	var events []protocol.DomainEvent
	var mu sync.Mutex
	bus.Subscribe(protocol.EventTimetableRejected, func(e protocol.DomainEvent) {
		mu.Lock()
		events = append(events, e)
		mu.Unlock()
	})
	_, res, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", creditIn)
	if err != nil || len(res.CancelledMakeupIDs) != 1 {
		t.Fatalf("정합성 위반이 없으면 연동 취소가 되어야 합니다: %+v, err=%v", res, err)
	}
	if mk := load("req-lmc-replace"); mk.Status != protocol.StatusCancelled || len(mk.MakeupLinkHistory) != 1 || mk.MakeupLinkHistory[0].Reason == "" || mk.MakeupLinkHistory[0].DecidedByID == "" {
		t.Fatalf("연동 취소 기록(사유 포함)은 저장소에 보존되어야 합니다: %+v", mk)
	}
	mu.Lock()
	defer mu.Unlock()
	var got *protocol.TimetableChangeRequest
	for _, e := range events {
		if p, ok := e.Payload.(protocol.TimetableChangeRequest); ok && p.ID == "req-lmc-replace" {
			if strings.Contains(e.Message, "비공개 사유") {
				t.Fatalf("알림 본문에 사유가 있으면 안 됩니다: %s", e.Message)
			}
			got = &p
		}
	}
	if got == nil || len(got.MakeupLinkHistory) != 1 || got.MakeupLinkHistory[0].Reason != "" || got.MakeupLinkHistory[0].DecidedBy != "" || got.MakeupLinkHistory[0].DecidedByID != "" || got.CreditDecision != nil || got.CreditHistory != nil {
		t.Fatalf("연동 취소 알림 자료에서 처리 사유·인정 판정을 지워야 합니다: %+v", got)
	}
}
