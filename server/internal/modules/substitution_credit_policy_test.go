package modules_test

import (
	"errors"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestSubstitutionCreditPolicyChange는 타교과 대강 인정 설정 변경이 지난 일반 기준(DEFAULT) 대강에 조용히 소급되지 않고,
// 영향 미리보기 → 일과계의 건별 보존·소급 적용 선택 → 이력 보존 순서로만 반영되는지 검증합니다.
func TestSubstitutionCreditPolicyChange(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)

	// 0. 영향 받는 대강이 없으면 일반 학교 설정 저장으로 바로 바꿀 수 있다
	cfg, _ := svc.GetSchoolConfig()
	cfg.CrossSubjectSubCredit = true
	if _, err := svc.SaveSchoolConfig(cfg); err != nil {
		t.Fatalf("영향 없는 설정 변경은 허용되어야 합니다: %v", err)
	}
	cfg.CrossSubjectSubCredit = false
	if _, err := svc.SaveSchoolConfig(cfg); err != nil {
		t.Fatalf("영향 없는 설정 복귀는 허용되어야 합니다: %v", err)
	}

	kor := protocol.Teacher{ID: "t-pl-kor", Name: "정국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-pl-sci", Name: "한과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		_ = store.SaveRecord("teachers", tc.ID, tc)
	}
	approve := func(id, date, cls string, period int, credit *protocol.SubstitutionCreditInput) {
		t.Helper()
		// 일회성 대강은 그 날짜의 실제 수업에만 반영되므로(원수업이 없으면 반영 보류) 원수업을 대강 날짜 요일에 둡니다
		day, _ := time.Parse("2006-01-02", date)
		cell := protocol.TimetableCell{ID: "c-" + id, DayOfWeek: int(day.Weekday()), Period: period, ClassName: cls, Grade: 2, Subject: "국어", TeacherID: kor.ID, Room: cls}
		_ = store.SaveRecord("timetable_cells", cell.ID, cell)
		rq, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
			ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: date,
			RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: cell, Reason: "출장",
		})
		if err != nil {
			t.Fatalf("대강 신청 실패: %v", err)
		}
		if _, err := svc.CommitRequestWithCredit(rq.ID, "t02", "이수업", true, "", true, "구두 합의", credit); err != nil {
			t.Fatalf("대강 승인 실패: %v", err)
		}
	}
	approve("req-pl-a", "2026-10-05", "2-1", 1, nil)                                                  // 일반 기준 미인정
	approve("req-pl-b", "2026-10-06", "2-2", 2, nil)                                                  // 일반 기준 미인정 + 수동 보충완료
	approve("req-pl-c", "2026-10-07", "2-3", 3, &protocol.SubstitutionCreditInput{Mode: "NO_CREDIT"}) // 건별 고정(영향 없음)
	if err := svc.SetMakeupDebtResolved("debt-diffsub-req-pl-b", true); err != nil {
		t.Fatalf("보충완료 표시 실패: %v", err)
	}
	// 이 기능 이전에 승인되어 판정 근거가 없는 기존 자료
	legacy := protocol.TimetableChangeRequest{ID: "req-pl-d", RequestType: "SUBSTITUTE", Status: protocol.StatusApproved, TargetDate: "2026-09-01",
		RequesterID: kor.ID, PartnerID: sci.ID, PartnerName: sci.Name,
		SourceCell: protocol.TimetableCell{ClassName: "2-4", Period: 4, Subject: "국어", TeacherID: kor.ID}}
	_ = store.SaveRecord("timetable_requests", legacy.ID, legacy)

	load := func(id string) protocol.TimetableChangeRequest {
		t.Helper()
		rq, err := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if err != nil || rq == nil {
			t.Fatalf("요청(%s) 조회 실패: %v", id, err)
		}
		return *rq
	}
	assertUntouched := func() {
		t.Helper()
		if c, _ := svc.GetSchoolConfig(); c.CrossSubjectSubCredit {
			t.Fatal("거부된 변경으로 학교 설정이 바뀌면 안 됩니다")
		}
		for _, id := range []string{"req-pl-a", "req-pl-b"} {
			if rq := load(id); rq.SameSubjectSub != nil || len(rq.CreditHistory) != 1 {
				t.Fatalf("거부된 변경으로 대강(%s)이 바뀌면 안 됩니다: %+v", id, rq)
			}
		}
		if rq := load("req-pl-d"); rq.CreditDecision != nil || len(rq.CreditHistory) != 0 {
			t.Fatalf("거부된 변경으로 기존 자료가 바뀌면 안 됩니다: %+v", rq)
		}
	}

	// 1. 일반 학교 설정 저장으로는 영향 있는 변경을 할 수 없다(조용한 소급 금지)
	cfg, _ = svc.GetSchoolConfig()
	cfg.CrossSubjectSubCredit = true
	if _, err := svc.SaveSchoolConfig(cfg); !errors.Is(err, timetable.ErrCreditPolicyChoiceRequired) {
		t.Fatalf("영향 있는 설정 변경은 거부되어야 합니다: %v", err)
	}
	assertUntouched()

	// 2. 영향 미리보기: 일반 기준 3건(기존 자료 포함)만 대상, 건별 고정 1건은 제외, 보충완료 건은 소급 적용 불가
	imp, err := svc.PreviewCreditPolicyChange(true)
	if err != nil {
		t.Fatalf("영향 미리보기 실패: %v", err)
	}
	if imp.AffectedCount != 3 || imp.ToCreditCount != 3 || imp.ApplyBlockedCount != 1 || imp.PinnedCount != 1 || imp.ImpactToken == "" {
		t.Fatalf("영향 요약이 올바르지 않습니다: %+v", imp)
	}
	items := map[string]protocol.SubstitutionCreditPolicyImpactItem{}
	for _, it := range imp.Items {
		items[it.RequestID] = it
	}
	if !items["req-pl-b"].ApplyBlocked || !items["req-pl-b"].LinkedDebtResolved || !items["req-pl-d"].Legacy || items["req-pl-a"].ApplyBlocked {
		t.Fatalf("영향 항목 표시가 올바르지 않습니다: %+v", imp.Items)
	}
	assertUntouched()

	base := protocol.SubstitutionCreditPolicyChangeInput{CrossSubjectSubCredit: true, DefaultAction: "APPLY", Reason: "학습지 자율학습 운영 방침", ImpactToken: imp.ImpactToken}

	// 3. 확인값 불일치·사유 누락·처리 미선택·차단 건 소급 적용은 모두 거부되고 아무것도 저장되지 않는다
	stale := base
	stale.ImpactToken = "stale"
	if _, err := svc.ChangeCreditPolicy(stale, "t02", "이수업"); !errors.Is(err, timetable.ErrCreditPolicyImpactStale) {
		t.Fatalf("확인값이 다르면 거부되어야 합니다: %v", err)
	}
	noReason := base
	noReason.Reason = ""
	if _, err := svc.ChangeCreditPolicy(noReason, "t02", "이수업"); err == nil {
		t.Fatal("영향 있는 변경에 사유가 없으면 거부되어야 합니다")
	}
	noAction := base
	noAction.DefaultAction = ""
	if _, err := svc.ChangeCreditPolicy(noAction, "t02", "이수업"); err == nil {
		t.Fatal("처리 방식을 고르지 않으면 거부되어야 합니다")
	}
	if _, err := svc.ChangeCreditPolicy(base, "t02", "이수업"); !errors.Is(err, timetable.ErrSubstitutionCreditMakeupConflict) {
		t.Fatalf("보충완료 건의 소급 인정은 거부되어야 합니다: %v", err)
	}
	wrongID := base
	wrongID.ItemActions = map[string]string{"req-pl-c": "APPLY"}
	if _, err := svc.ChangeCreditPolicy(wrongID, "t02", "이수업"); err == nil {
		t.Fatal("영향 대상이 아닌 건의 처리 지정은 거부되어야 합니다")
	}
	assertUntouched()

	// 4. 기본 소급 적용 + 보충완료 건만 보존 선택 → 설정·대강 판정·이력이 함께 기록된다
	ok := base
	ok.ItemActions = map[string]string{"req-pl-b": "PRESERVE"}
	res, err := svc.ChangeCreditPolicy(ok, "t02", "이수업")
	if err != nil || len(res.AppliedIDs) != 2 || len(res.PreservedIDs) != 1 || res.PreservedIDs[0] != "req-pl-b" {
		t.Fatalf("설정 변경 실패: %+v, err=%v", res, err)
	}
	if c, _ := svc.GetSchoolConfig(); !c.CrossSubjectSubCredit {
		t.Fatal("학교 설정이 변경되어야 합니다")
	}
	a := load("req-pl-a")
	last := a.CreditHistory[len(a.CreditHistory)-1]
	if a.SameSubjectSub != nil || a.CreditDecision.Origin != protocol.SubstitutionCreditOriginPolicyApply || !a.CreditDecision.Credited ||
		last.Stage != protocol.SubstitutionCreditStagePolicy || last.PrevCredited == nil || *last.PrevCredited || last.Reason != base.Reason {
		t.Fatalf("소급 적용 건의 판정·이력이 올바르지 않습니다: %+v", a)
	}
	b := load("req-pl-b")
	if b.SameSubjectSub == nil || *b.SameSubjectSub || b.CreditDecision.Origin != protocol.SubstitutionCreditOriginPolicyPreserve ||
		b.CreditDecision.Mode != protocol.SubstitutionCreditNoCredit || !b.CreditDecision.Overridden || len(b.CreditHistory) != 2 {
		t.Fatalf("보존 건은 기존 미인정으로 고정되어야 합니다: %+v", b)
	}
	if d := load("req-pl-d"); d.CreditDecision == nil || len(d.CreditHistory) != 1 || d.CreditHistory[0].PrevMode != protocol.SubstitutionCreditDefault {
		t.Fatalf("기존 자료에도 판정 근거와 이전 상태가 기록되어야 합니다: %+v", d)
	}
	rep, _ := svc.CalculateSemesterLedger()
	if rep.Summary["diffSubjectUncreditedCount"] != 2 || rep.Summary["defaultDriftCount"] != 0 {
		t.Fatalf("원장에 보존 1건·건별 미인정 1건만 미인정으로 남아야 합니다: %+v", rep.Summary)
	}
	if dbt := findDebt(rep, "debt-diffsub-req-pl-b"); dbt == nil || dbt.Status != "RESOLVED" {
		t.Fatalf("보존 건의 원장 항목과 보충완료 표시는 유지되어야 합니다: %+v", dbt)
	}
	if findDebt(rep, "debt-diffsub-req-pl-a") != nil {
		t.Fatal("소급 인정된 건은 원장 미보충 항목이 없어야 합니다")
	}

	// 5. 같은 값으로 다시 바꾸려 하면 거부, 다른 항목만 바꾸는 일반 저장은 허용
	if _, err := svc.ChangeCreditPolicy(ok, "t02", "이수업"); err == nil {
		t.Fatal("이미 같은 설정이면 거부되어야 합니다")
	}
	cfg, _ = svc.GetSchoolConfig()
	cfg.SchoolName = "정책고"
	if _, err := svc.SaveSchoolConfig(cfg); err != nil {
		t.Fatalf("인정 설정을 바꾸지 않는 저장은 허용되어야 합니다: %v", err)
	}

	// 6. 되돌릴 때도 보존 건(b)·건별 고정(c)은 영향이 없고 일반 기준 건(a, d)만 대상
	back, _ := svc.PreviewCreditPolicyChange(false)
	if back.AffectedCount != 2 || back.ToNoCreditCount != 2 || back.PinnedCount != 2 {
		t.Fatalf("되돌리기 영향이 올바르지 않습니다: %+v", back)
	}
}
