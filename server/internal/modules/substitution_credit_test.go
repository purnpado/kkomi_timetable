package modules_test

import (
	"errors"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

func findDebt(rep protocol.SemesterLedgerReport, id string) *protocol.MakeupDebtItem {
	for i := range rep.Debts {
		if rep.Debts[i].ID == id {
			return &rep.Debts[i]
		}
	}
	return nil
}

// TestSubstitutionCreditDecisionAndHistory는 대강 건별 시수 인정 판정(사유 필수 조건), 사후 변경 이력 보존,
// 학교 기본 정책보다 건별 판정 우선, 열람 권한(일과계·원수업 교사·대강 교사)을 검증합니다.
func TestSubstitutionCreditDecisionAndHistory(t *testing.T) {
	store, bus := setupTestEnv(t)
	ttSvc := timetable.NewService(store, bus)

	kor1 := protocol.Teacher{ID: "t-cr-kor1", Name: "김국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	kor2 := protocol.Teacher{ID: "t-cr-kor2", Name: "이국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	math1 := protocol.Teacher{ID: "t-cr-math1", Name: "박수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor1, kor2, math1} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	monKor := protocol.TimetableCell{ID: "c-cr-mon-1", DayOfWeek: 1, Period: 1, ClassName: "1-9", Grade: 1, Subject: "국어", TeacherID: kor1.ID, Room: "1-9"}
	if err := store.SaveRecord("timetable_cells", monKor.ID, monKor); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}

	// 신청 단계에서 보낸 판정 값은 무시된다
	yes := true
	diff, err := ttSvc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-cr-diff", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: "2026-10-12",
		RequesterID: "admin", RequesterName: "관리자", PartnerID: math1.ID, PartnerName: math1.Name,
		SourceCell: monKor, Reason: "출장", SameSubjectSub: &yes,
		CreditHistory: []protocol.SubstitutionCreditChange{{Stage: "APPROVAL", Credited: true}},
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if diff.SameSubjectSub != nil || diff.CreditHistory != nil || diff.CreditDecision != nil {
		t.Fatalf("신청 단계의 시수 인정 판정 값은 저장되면 안 됩니다: %+v", diff)
	}
	if _, err := ttSvc.AgreeRequest(diff.ID, math1.ID, math1.Name, true, "", false); err != nil {
		t.Fatalf("대강 교사 동의 실패: %v", err)
	}

	// 1. 타교과 대강을 일반 기준(미인정)과 다르게 인정하려면 사유 필수
	credit := &protocol.SubstitutionCreditInput{Mode: protocol.SubstitutionCreditCredit}
	if _, err := ttSvc.CommitRequestWithCredit(diff.ID, "t02", "이수업", true, "", false, "", credit); err == nil {
		t.Fatal("사유 없는 예외 인정 승인은 실패해야 합니다")
	}
	credit.Reason = "학습지 자율학습 지도"
	approved, err := ttSvc.CommitRequestWithCredit(diff.ID, "t02", "이수업", true, "", false, "", credit)
	if err != nil {
		t.Fatalf("사유 있는 예외 인정 승인 실패: %v", err)
	}
	if approved.SameSubjectSub == nil || !*approved.SameSubjectSub || approved.CreditDecision == nil ||
		!approved.CreditDecision.Overridden || approved.CreditDecision.DefaultCredited || approved.CreditDecision.DecidedByID != "t02" ||
		len(approved.CreditHistory) != 1 || approved.CreditHistory[0].Stage != protocol.SubstitutionCreditStageApproval {
		t.Fatalf("승인 시 건별 판정·근거·이력이 기록되지 않았습니다: %+v / %+v", approved.CreditDecision, approved.CreditHistory)
	}
	rep, _ := ttSvc.CalculateSemesterLedger()
	if findDebt(rep, "debt-diffsub-"+diff.ID) != nil {
		t.Fatalf("예외 인정한 대강에 미보충 항목이 생기면 안 됩니다")
	}
	if rep.Summary["creditOverrideCount"] < 1 {
		t.Fatalf("건별 예외 판정 건수가 집계되지 않았습니다: %+v", rep.Summary)
	}

	// 2. 사후 변경: 사유 필수, 같은 판정은 거부, 이전 판정·변경자·사유 보존
	if _, err := ttSvc.ChangeSubstitutionCredit(diff.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "DEFAULT"}); err == nil {
		t.Fatal("일반 기준으로 되돌릴 때도 사유가 필요합니다")
	}
	if _, err := ttSvc.ChangeSubstitutionCredit(diff.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "CREDIT", Reason: "중복"}); err == nil {
		t.Fatal("현재와 같은 판정으로의 변경은 거부되어야 합니다")
	}
	changed, err := ttSvc.ChangeSubstitutionCredit(diff.ID, "t01", "최고관리자", protocol.SubstitutionCreditInput{Mode: "default", Reason: "학습지 미제공 확인"})
	if err != nil {
		t.Fatalf("일반 기준 복귀 실패: %v", err)
	}
	if len(changed.CreditHistory) != 2 {
		t.Fatalf("변경 이력이 누적되지 않았습니다: %+v", changed.CreditHistory)
	}
	last := changed.CreditHistory[1]
	if last.Stage != protocol.SubstitutionCreditStageChange || last.PrevCredited == nil || !*last.PrevCredited || last.Credited ||
		last.PrevMode != "CREDIT" || last.Mode != "DEFAULT" || last.PrevReason != "학습지 자율학습 지도" ||
		last.ChangedByID != "t01" || last.Reason != "학습지 미제공 확인" || last.ChangedAt == "" || changed.SameSubjectSub != nil {
		t.Fatalf("사후 변경 이력 내용이 올바르지 않습니다: %+v", last)
	}
	rep, _ = ttSvc.CalculateSemesterLedger()
	if d := findDebt(rep, "debt-diffsub-"+diff.ID); d == nil || d.TeacherID != kor1.ID || !strings.Contains(d.Reason, "타교과 대강") {
		t.Fatalf("일반 기준 복귀 후 원수업 교사 미보충 항목이 필요합니다: %+v", d)
	}

	// 3. 열람 권한: 일과계·원수업 교사·대강 교사만
	for _, id := range []string{kor1.ID, math1.ID} {
		view, vErr := ttSvc.GetSubstitutionCredit(diff.ID, id, false)
		if vErr != nil || len(view.History) != 2 || view.Credited || view.LinkedDebtID != "debt-diffsub-"+diff.ID {
			t.Fatalf("관련 교사(%s)의 판정 조회 실패: %+v, err=%v", id, view, vErr)
		}
	}
	if _, err := ttSvc.GetSubstitutionCredit(diff.ID, kor2.ID, false); !errors.Is(err, timetable.ErrSubstitutionCreditForbidden) {
		t.Fatalf("무관한 교사는 조회할 수 없어야 합니다: %v", err)
	}
	list, _ := ttSvc.ListRequests()
	timetable.RedactSubstitutionCredit(list, kor2.ID, false)
	for _, rq := range list {
		if rq.ID == diff.ID && (rq.CreditHistory != nil || rq.CreditDecision != nil) {
			t.Fatalf("목록에서 무관한 교사에게 판정 이력이 노출되었습니다")
		}
	}

	// 4. 학교 설정이 타교과 인정이어도 건별 미인정 판정이 우선한다
	if err := store.SaveRecord("school_configs", "default", protocol.SchoolConfig{ID: "default", SchoolName: "테스트고", CrossSubjectSubCredit: true}); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}
	rep, _ = ttSvc.CalculateSemesterLedger()
	if findDebt(rep, "debt-diffsub-"+diff.ID) != nil {
		t.Fatalf("기본 정책(타교과 인정)을 따르는 건은 인정되어야 합니다")
	}
	if _, err := ttSvc.ChangeSubstitutionCredit(diff.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "NO_CREDIT", Reason: "수업 미실시"}); err != nil {
		t.Fatalf("건별 미인정 변경 실패: %v", err)
	}
	rep, _ = ttSvc.CalculateSemesterLedger()
	if d := findDebt(rep, "debt-diffsub-"+diff.ID); d == nil || !strings.Contains(d.Reason, "건별 판정: 수업 미실시") {
		t.Fatalf("건별 미인정이 학교 설정보다 우선해야 합니다: %+v", d)
	}

	// 5. 판정 입력 없이 승인한 동교과 대강은 기본 정책 판정을 이력으로 남긴다
	same, _ := ttSvc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-cr-same", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: "2026-10-19",
		RequesterID: kor1.ID, RequesterName: kor1.Name, PartnerID: kor2.ID, PartnerName: kor2.Name,
		SourceCell: monKor, Reason: "연수",
	})
	sameApproved, err := ttSvc.CommitRequestWithOptions(same.ID, "t02", "이수업", true, "", true, "구두 합의")
	if err != nil {
		t.Fatalf("동교과 대강 승인 실패: %v", err)
	}
	if sameApproved.SameSubjectSub != nil || len(sameApproved.CreditHistory) != 1 || sameApproved.CreditHistory[0].Mode != "DEFAULT" || !sameApproved.CreditHistory[0].Credited {
		t.Fatalf("기본 정책 판정 이력이 기록되지 않았습니다: %+v", sameApproved.CreditHistory)
	}

	// 6. 대강이 아닌 신청에는 판정을 지정할 수 없고, 승인 전 신청은 사후 변경할 수 없다
	swap, _ := ttSvc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-cr-swap", RequestType: "SWAP", Scope: "DATE_ONLY", TargetDate: "2026-10-19",
		RequesterID: kor1.ID, RequesterName: kor1.Name, SourceCell: monKor, Reason: "교환",
	})
	if _, err := ttSvc.CommitRequestWithCredit(swap.ID, "t02", "이수업", true, "", true, "합의", &protocol.SubstitutionCreditInput{Mode: "CREDIT", Reason: "x"}); err == nil {
		t.Fatal("교환 신청에 시수 인정 판정 지정은 실패해야 합니다")
	}
	if _, err := ttSvc.ChangeSubstitutionCredit(swap.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "CREDIT", Reason: "x"}); err == nil {
		t.Fatal("승인되지 않은 신청의 사후 변경은 실패해야 합니다")
	}
}
