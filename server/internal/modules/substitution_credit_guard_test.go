package modules_test

import (
	"errors"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestSubstitutionCreditRaiseGuard는 미인정 대강을 인정으로 사후 변경할 때, 수동 보충완료 표시나
// 같은 학급·과목의 승인된 시수확보 보충이 있으면 조용히 바꾸지 않고 거부하며 기존 자료를 보존하는지 검증합니다.
// 또한 학교 설정 변경으로 일반 기준(DEFAULT) 판정이 소급 변동되면 알림 값만 내고 자료는 바꾸지 않는지 확인합니다.
func TestSubstitutionCreditRaiseGuard(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)

	kor := protocol.Teacher{ID: "t-gd-kor", Name: "정국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-gd-sci", Name: "한과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	cellA := protocol.TimetableCell{ID: "c-gd-a", DayOfWeek: 1, Period: 3, ClassName: "2-8", Grade: 2, Subject: "국어", TeacherID: kor.ID, Room: "2-8"}
	// cellB는 대강 날짜 2026-10-06(화)와 같은 요일 수업(원수업 요일 확인, substitution_source_guard.go)
	cellB := protocol.TimetableCell{ID: "c-gd-b", DayOfWeek: 2, Period: 4, ClassName: "2-7", Grade: 2, Subject: "국어", TeacherID: kor.ID, Room: "2-7"}
	for _, c := range []protocol.TimetableCell{cellA, cellB} {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	// 타교과(과학 교사) 대강을 일반 기준(학교 설정 기본: 타교과 미인정)으로 승인
	approveDiff := func(id, date string, cell protocol.TimetableCell) protocol.TimetableChangeRequest {
		t.Helper()
		rq, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
			ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: date,
			RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name,
			SourceCell: cell, Reason: "출장",
		})
		if err != nil {
			t.Fatalf("대강 신청 실패: %v", err)
		}
		ok, err := svc.CommitRequestWithOptions(rq.ID, "t02", "이수업", true, "", true, "구두 합의")
		if err != nil || ok.CreditDecision == nil || ok.CreditDecision.Credited {
			t.Fatalf("타교과 대강 미인정 승인 실패: %+v, err=%v", ok, err)
		}
		return *ok
	}
	toCredit := protocol.SubstitutionCreditInput{Mode: protocol.SubstitutionCreditCredit, Reason: "학습지 지도 확인"}
	assertUnchanged := func(id string) {
		t.Helper()
		rq, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if rq == nil || rq.SameSubjectSub != nil || len(rq.CreditHistory) != 1 || rq.CreditDecision.Mode != protocol.SubstitutionCreditDefault {
			t.Fatalf("거부된 변경이 저장되면 안 됩니다: %+v", rq)
		}
	}

	// 1. 수동 보충완료 표시가 있으면 인정 변경 거부, 표시와 원장 항목은 그대로
	a := approveDiff("req-gd-a", "2026-10-05", cellA)
	debtA := "debt-diffsub-" + a.ID
	if err := svc.SetMakeupDebtResolved(debtA, true); err != nil {
		t.Fatalf("보충완료 표시 실패: %v", err)
	}
	_, err := svc.ChangeSubstitutionCredit(a.ID, "t02", "이수업", toCredit)
	if !errors.Is(err, timetable.ErrSubstitutionCreditMakeupConflict) {
		t.Fatalf("보충완료 표시가 있으면 인정 변경은 거부되어야 합니다: %v", err)
	}
	assertUnchanged(a.ID)
	if rec, _ := database.LoadRecord[map[string]interface{}](store, "semester_debt_resolved", debtA); rec == nil {
		t.Fatal("거부 시 기존 보충완료 표시는 삭제되면 안 됩니다")
	}
	rep, _ := svc.CalculateSemesterLedger()
	if d := findDebt(rep, debtA); d == nil || d.Status != "RESOLVED" {
		t.Fatalf("원장 미보충 항목과 보충완료 상태가 유지되어야 합니다: %+v", d)
	}
	view, _ := svc.GetSubstitutionCredit(a.ID, "t02", true)
	if !view.CreditRaiseBlocked || !view.LinkedDebtResolved {
		t.Fatalf("조회 응답에 인정 변경 차단 상태가 표시되어야 합니다: %+v", view)
	}

	// 2. 같은 학급·과목의 승인된 시수확보 보충이 있으면 거부 (다른 과목·대기 중 보충은 후보 아님)
	b := approveDiff("req-gd-b", "2026-10-06", cellB)
	makeups := []protocol.TimetableChangeRequest{
		{ID: "req-gd-mk-other", RequestType: "MAKEUP_CLASS", Status: protocol.StatusApproved, TargetDate: "2026-10-20",
			TargetCell: protocol.TimetableCell{ClassName: "2-7", Subject: "수학"}},
		{ID: "req-gd-mk-staging", RequestType: "MAKEUP_CLASS", Status: protocol.StatusStaging, TargetDate: "2026-10-20",
			TargetCell: protocol.TimetableCell{ClassName: "2-7", Subject: "국어"}},
	}
	for _, m := range makeups {
		_ = store.SaveRecord("timetable_requests", m.ID, m)
	}
	if v, _ := svc.GetSubstitutionCredit(b.ID, "t02", true); v.CreditRaiseBlocked || len(v.RelatedMakeupIDs) != 0 {
		t.Fatalf("다른 과목·대기 중 보충은 후보가 아니어야 합니다: %+v", v)
	}
	related := protocol.TimetableChangeRequest{ID: "req-gd-mk-kor", RequestType: "MAKEUP_CLASS", Status: protocol.StatusApproved,
		TargetDate: "2026-10-21", TargetCell: protocol.TimetableCell{ClassName: "2-7", Subject: "국어"}, Reason: "국어 보충"}
	_ = store.SaveRecord("timetable_requests", related.ID, related)
	if _, err := svc.ChangeSubstitutionCredit(b.ID, "t02", "이수업", toCredit); !errors.Is(err, timetable.ErrSubstitutionCreditMakeupConflict) {
		t.Fatalf("관련 승인 보충이 있으면 인정 변경은 거부되어야 합니다: %v", err)
	}
	assertUnchanged(b.ID)
	if mk, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", related.ID); mk == nil || mk.Status != protocol.StatusApproved {
		t.Fatalf("관련 보충 신청은 그대로 유지되어야 합니다: %+v", mk)
	}
	if v, _ := svc.GetSubstitutionCredit(b.ID, "t02", true); !v.CreditRaiseBlocked || len(v.RelatedMakeupIDs) != 1 || v.RelatedMakeupIDs[0] != related.ID {
		t.Fatalf("조회 응답에 보충 후보가 표시되어야 합니다: %+v", v)
	}

	// 3. 인정→미인정 방향은 보충 후보가 있어도 막지 않는다(결손이 새로 생길 뿐 이중 집계 위험 없음)
	if _, err := svc.ChangeSubstitutionCredit(b.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "NO_CREDIT", Reason: "수업 미실시 확인"}); err != nil {
		t.Fatalf("미인정 유지 방향 변경은 허용되어야 합니다: %v", err)
	}

	// 4. 학교 설정 변경으로 DEFAULT 판정이 소급 변동되면 알림만, 저장 자료는 그대로
	c := approveDiff("req-gd-c", "2026-10-12", protocol.TimetableCell{ID: "c-gd-c", DayOfWeek: 1, Period: 5, ClassName: "2-6", Grade: 2, Subject: "국어", TeacherID: kor.ID})
	if err := store.SaveRecord("school_configs", "default", protocol.SchoolConfig{ID: "default", SchoolName: "테스트고", CrossSubjectSubCredit: true}); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}
	if v, _ := svc.GetSubstitutionCredit(c.ID, "t02", true); !v.DefaultDrifted || !v.Credited || v.DefaultCredited == v.Decision.DefaultCredited {
		t.Fatalf("학교 설정 변경에 따른 DEFAULT 판정 변동이 표시되어야 합니다: %+v", v)
	}
	rep, _ = svc.CalculateSemesterLedger()
	if rep.Summary["defaultDriftCount"] < 1 {
		t.Fatalf("원장 요약에 DEFAULT 판정 변동 건수가 집계되어야 합니다: %+v", rep.Summary)
	}
	assertUnchanged(c.ID)

	// 5. 미인정(NO_CREDIT)에서 일반 기준(현재 인정)으로 되돌리는 것도 인정 변경이므로 같은 안전장치를 거친다
	if _, err := svc.ChangeSubstitutionCredit(b.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "DEFAULT", Reason: "일반 기준 복귀"}); !errors.Is(err, timetable.ErrSubstitutionCreditMakeupConflict) {
		t.Fatalf("일반 기준 복귀로 인정이 되는 경우도 거부되어야 합니다: %v", err)
	}

	// 6. 위험 자료가 없으면 미인정→인정 변경은 정상 반영
	if _, err := svc.ChangeSubstitutionCredit(c.ID, "t02", "이수업", protocol.SubstitutionCreditInput{Mode: "NO_CREDIT", Reason: "확인 후 미인정"}); err != nil {
		t.Fatalf("미인정 변경 실패: %v", err)
	}
	if got, err := svc.ChangeSubstitutionCredit(c.ID, "t02", "이수업", toCredit); err != nil || got.SameSubjectSub == nil || !*got.SameSubjectSub {
		t.Fatalf("위험 자료가 없으면 인정 변경은 허용되어야 합니다: %+v, err=%v", got, err)
	}
}
