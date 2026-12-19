package modules_test

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestSourceNotHeldLedgerPolicy는 원수업 미실시 확인의 학기 원장 반영 방식을 실제 MariaDB로 확인합니다.
//   - 기본(REFERENCE): 기존 계산 유지, 차감하지 않은 건수만 표시. 일반 설정 저장으로는 방식 변경 불가(409)
//   - 미리보기 확인값·사유 필수, 미리보기 뒤 자료가 바뀌면 409, 동시 변경은 1건만 성공, 이력·감사 기록
//   - DEDUCT: 실제 시수·결손 반영 / DEDUCT_WITH_DEBT: 결손 항목·보충완료·교사 부채
//   - 학기 밖·행사로 막힌 칸(이중 차감)·같은 칸 중복은 차감 제외
//   - 확인 변경·취소 뒤 재확인은 새 결손(예전 보충완료가 되살아나지 않음), 없는 결손 보충완료 409, 되돌리기(RESTORE) 충돌 유지
func TestSourceNotHeldLedgerPolicy(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	mth := protocol.Teacher{ID: "t-snl-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-snl-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{mth, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-snl-1", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-snl-2", DayOfWeek: 1, Period: 5, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	dA, dC, dB := pastMonday(2), pastMonday(3), pastMonday(4)
	school := database.DefaultSchoolConfig()
	school.ID, school.Semester = "default", 1
	school.Semester1Start, school.Semester1End = dC, time.Now().AddDate(0, 2, 0).Format("2006-01-02") // dB는 학기 밖
	if err := store.SaveRecord("school_configs", "default", school); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}
	ev := protocol.SchoolEvent{ID: "ev-snl", Title: "체육대회", EventDate: dC, StartPeriod: 5, EndPeriod: 5,
		TargetClasses: []string{"8-1"}, LinkType: protocol.EventLinkClassBlock, Status: protocol.StatusApproved}
	if err := store.SaveRecord("school_events", ev.ID, ev); err != nil {
		t.Fatalf("행사 저장 실패: %v", err)
	}
	replace := func(id, date string, src protocol.TimetableCell) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: date, Scope: "DATE_ONLY",
			RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: src, CommittedAt: "2026-01-01 09:00:00",
			TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: src.Period, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수 확보",
		}
	}
	a := replace("req-snl-a", dA, base[0])
	a.Status = protocol.StatusApproved
	confirmedNotHeld := func(rq protocol.TimetableChangeRequest, withHistory bool) protocol.TimetableChangeRequest {
		rq.Status, rq.SourceLessonResult = protocol.StatusNotHeld, protocol.SourceLessonNotHeld
		rq.NotHeldHistory = []protocol.MakeupNotHeldCorrection{{Action: protocol.MakeupNotHeldActionMark, PrevStatus: protocol.StatusApproved, NewStatus: protocol.StatusNotHeld, Reason: "병가", DecidedAt: "2026-01-01 09:00:00"}}
		if withHistory {
			rq.SourceLessonHistory = []protocol.SourceLessonConfirmation{{Action: protocol.SourceLessonNotHeld, NewResult: protocol.SourceLessonNotHeld, Reason: "자습", DecidedAt: "2026-01-01 10:00:00"}}
		}
		return rq
	}
	for _, rq := range []protocol.TimetableChangeRequest{
		a,
		confirmedNotHeld(replace("req-snl-b", dB, base[1]), true),  // 학기 밖
		confirmedNotHeld(replace("req-snl-c", dC, base[1]), true),  // 행사로 막힌 칸(행사 결손으로 이미 차감)
		confirmedNotHeld(replace("req-snl-d", dA, base[0]), false), // A와 같은 칸, 확인 이력 없는 기존 자료
	} {
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("요청 저장 실패: %v", err)
		}
	}
	ledger := func() (protocol.SemesterLedgerReport, protocol.SemesterLedgerRow) {
		t.Helper()
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 계산 실패: %v", err)
		}
		r, _ := ledgerRow(rep, "8-1", "과학")
		return rep, r
	}
	srcDebts := func(rep protocol.SemesterLedgerReport) []protocol.MakeupDebtItem {
		var out []protocol.MakeupDebtItem
		for _, d := range rep.Debts {
			if strings.HasPrefix(d.ID, protocol.SourceNotHeldDebtPrefix) {
				out = append(out, d)
			}
		}
		return out
	}
	confirm := func(result, reason string) protocol.SourceLessonConfirmResult {
		t.Helper()
		res, err := svc.ConfirmMakeupSourceLesson(protocol.SourceLessonConfirmInput{RequestID: "req-snl-a", Result: result, Reason: reason}, "t02", "이수업")
		if err != nil {
			t.Fatalf("원수업 %s 확인 실패: %v", result, err)
		}
		return res
	}
	change := func(mode string) protocol.SourceNotHeldPolicyChangeResult {
		t.Helper()
		imp, err := svc.PreviewSourceNotHeldPolicy(mode)
		if err != nil {
			t.Fatalf("미리보기 실패: %v", err)
		}
		res, err := svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: mode, Reason: "학교 운영위 결정", ImpactKey: imp.ImpactKey}, "t02", "이수업")
		if err != nil {
			t.Fatalf("%s 변경 실패: %v", mode, err)
		}
		return res
	}

	// 1. 기본(REFERENCE): 원수업 미실시 확인을 해도 실제 시수·결손은 기존 그대로, 차감하지 않은 건수로 표시
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-snl-a", Reason: "보강 교사 병가"}, "t02", "이수업"); err != nil {
		t.Fatalf("미실시 정정 실패: %v", err)
	}
	repBefore, before := ledger()
	res := confirm("NOT_HELD", "자습으로 진행")
	if res.Confirmation.LedgerMode != protocol.SourceNotHeldLedgerReference || res.LedgerEffect.Deducted || res.LedgerEffect.SkipReason != protocol.SourceNotHeldSkipReferenceOnly {
		t.Fatalf("기본 방식은 차감하지 않아야 합니다: %+v %+v", res.Confirmation, res.LedgerEffect)
	}
	rep, row := ledger()
	if rep.SourceNotHeldLedgerMode != protocol.SourceNotHeldLedgerReference || row.ActualHours != before.ActualHours || row.DeficitHours != before.DeficitHours ||
		row.SourceNotHeldDeductedHours != 0 || row.SourceNotHeldUndeductedHours != 4 || rep.Summary["makeupNotHeldSourceUndeductedCount"] != 4 ||
		len(srcDebts(rep)) != 0 || rep.Summary["totalActualHours"] != repBefore.Summary["totalActualHours"] {
		t.Fatalf("REFERENCE는 기존 계산을 유지해야 합니다: before=%+v after=%+v %+v", before, row, rep.Summary)
	}
	if rep.Summary["makeupNotHeldSourceOutsideSemesterCount"] != 1 || rep.Summary["makeupNotHeldSourceSlotMissingCount"] != 1 || rep.Summary["makeupNotHeldSourceDuplicateCount"] != 1 {
		t.Fatalf("학기 밖·칸 없음·중복 건수가 표시되어야 합니다: %+v", rep.Summary)
	}

	// 2. 일반 원장 설정 저장으로는 방식 변경 불가(빈 값·같은 값은 유지)
	cfg, _ := svc.GetSemesterLedgerConfig()
	cfg.SourceNotHeldLedgerMode = protocol.SourceNotHeldLedgerDeduct
	if _, err := svc.SaveSemesterLedgerConfig(cfg); !errors.Is(err, timetable.ErrSourceNotHeldPolicyViaConfig) {
		t.Fatalf("일반 설정으로 방식 변경은 거부되어야 합니다: %v", err)
	}
	cfg.SourceNotHeldLedgerMode = ""
	if saved, err := svc.SaveSemesterLedgerConfig(cfg); err != nil || saved.SourceNotHeldLedgerMode != protocol.SourceNotHeldLedgerReference {
		t.Fatalf("빈 값 저장은 기존 방식을 유지해야 합니다: %+v %v", saved, err)
	}

	// 3. 미리보기와 변경 검증: 사유·확인값 필수, 미리보기 뒤 확인 변경 시 409
	imp, err := svc.PreviewSourceNotHeldPolicy(protocol.SourceNotHeldLedgerDeduct)
	if err != nil || len(imp.Items) != 4 || imp.DeductibleCount != 1 || imp.ActualHoursDelta != -1 || imp.DebtCountDelta != 0 || imp.ImpactKey == "" {
		t.Fatalf("DEDUCT 미리보기가 이상합니다: %+v %v", imp, err)
	}
	skips := map[string]string{}
	for _, it := range imp.Items {
		skips[it.RequestID] = it.SkipReason
	}
	if skips["req-snl-a"] != "" || skips["req-snl-b"] != protocol.SourceNotHeldSkipOutsideTerm || skips["req-snl-c"] != protocol.SourceNotHeldSkipSlotMissing || skips["req-snl-d"] != protocol.SourceNotHeldSkipDuplicate {
		t.Fatalf("차감 제외 사유가 이상합니다: %+v", skips)
	}
	if _, err := svc.PreviewSourceNotHeldPolicy("MAYBE"); err == nil {
		t.Fatal("알 수 없는 방식은 입력 오류여야 합니다")
	}
	if _, err := svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: "DEDUCT", ImpactKey: imp.ImpactKey}, "t02", "이수업"); err == nil || errors.Is(err, timetable.ErrSourceNotHeldPolicyStale) {
		t.Fatalf("사유 누락은 입력 오류여야 합니다: %v", err)
	}
	if _, err := svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: "DEDUCT", Reason: "x", ImpactKey: "stale"}, "t02", "이수업"); !errors.Is(err, timetable.ErrSourceNotHeldPolicyStale) {
		t.Fatalf("다른 확인값은 409여야 합니다: %v", err)
	}
	confirm("CLEAR", "착오")
	if _, err := svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: "DEDUCT", Reason: "x", ImpactKey: imp.ImpactKey}, "t02", "이수업"); !errors.Is(err, timetable.ErrSourceNotHeldPolicyStale) {
		t.Fatalf("미리보기 뒤 확인이 바뀌면 409여야 합니다: %v", err)
	}
	confirm("NOT_HELD", "다시 확인: 자습")

	// 4. 동시 변경: 같은 확인값으로 두 요청이 오면 1건만 성공
	imp, _ = svc.PreviewSourceNotHeldPolicy(protocol.SourceNotHeldLedgerDeduct)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, errs[i] = svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: "DEDUCT", Reason: "동시", ImpactKey: imp.ImpactKey}, "t02", "이수업")
		}(i)
	}
	wg.Wait()
	if (errs[0] == nil) == (errs[1] == nil) || (!errors.Is(errs[0], timetable.ErrSourceNotHeldPolicyStale) && !errors.Is(errs[1], timetable.ErrSourceNotHeldPolicyStale)) {
		t.Fatalf("동시 변경은 1건만 성공하고 나머지는 409여야 합니다: %v", errs)
	}

	// 5. DEDUCT: A만 차감(학기 밖·행사 칸·중복 제외), 결손 항목은 없음
	rep, row = ledger()
	if rep.SourceNotHeldLedgerMode != protocol.SourceNotHeldLedgerDeduct || row.ActualHours != before.ActualHours-1 || row.BlockedHours != before.BlockedHours+1 ||
		row.DeficitHours != before.DeficitHours+1 || row.SourceNotHeldDeductedHours != 1 || row.SourceNotHeldUndeductedHours != 3 ||
		len(rep.SourceNotHeldDeductedIDs) != 1 || rep.SourceNotHeldDeductedIDs[0] != "req-snl-a" || len(srcDebts(rep)) != 0 {
		t.Fatalf("DEDUCT 원장이 이상합니다: before=%+v after=%+v %+v", before, row, rep.SourceNotHeldDeductedIDs)
	}

	// 6. DEDUCT_WITH_DEBT: 결손 항목·교사 부채, 없는 결손 보충완료 409, 보충완료 표시 반영
	if r := change(protocol.SourceNotHeldLedgerDeductDebt); r.Change.PrevMode != protocol.SourceNotHeldLedgerDeduct || r.Change.DeductedCount != 1 || len(r.Change.AffectedIDs) != 4 {
		t.Fatalf("변경 기록이 이상합니다: %+v", r.Change)
	}
	rep, row = ledger()
	debts := srcDebts(rep)
	debtID := protocol.SourceNotHeldDebtPrefix + "req-snl-a-3" // 확인 이력: NOT_HELD, CLEAR, NOT_HELD
	if len(debts) != 1 || debts[0].ID != debtID || debts[0].Status != "UNRESOLVED" || debts[0].TeacherID != sci.ID || row.ActualHours != before.ActualHours-1 {
		t.Fatalf("결손 항목이 이상합니다: %+v %+v", debts, row)
	}
	pending := 0
	for _, b := range rep.TeacherBalances {
		if b.TeacherID == sci.ID {
			pending = b.PendingDebts
		}
	}
	if pending < 1 {
		t.Fatalf("원수업 교사 미보충 부채가 표시되어야 합니다: %+v", rep.TeacherBalances)
	}
	if err := svc.SetMakeupDebtResolved(protocol.SourceNotHeldDebtPrefix+"req-snl-a-1", true); !errors.Is(err, timetable.ErrSourceNotHeldDebtInactive) {
		t.Fatalf("지난 확인 순번의 결손 보충완료는 409여야 합니다: %v", err)
	}
	if err := svc.SetMakeupDebtResolved(protocol.SourceNotHeldDebtPrefix+"req-snl-d-0", true); !errors.Is(err, timetable.ErrSourceNotHeldDebtInactive) {
		t.Fatalf("차감 제외(중복) 건의 결손 보충완료는 409여야 합니다: %v", err)
	}
	if err := svc.SetMakeupDebtResolved(debtID, true); err != nil {
		t.Fatalf("현재 결손 보충완료 실패: %v", err)
	}
	rep, row = ledger()
	if d := srcDebts(rep); len(d) != 1 || d[0].Status != "RESOLVED" || row.ActualHours != before.ActualHours {
		t.Fatalf("보충완료 표시는 다시 채운 것으로 집계되어야 합니다: %+v %+v", d, row)
	}

	// 7. 실시로 변경하면 차감·결손이 빠지고, 다시 미실시로 확인하면 새 결손(예전 보충완료가 되살아나지 않음)
	res = confirm("HELD", "다시 보니 진행함")
	if res.LedgerEffect.Deducted || !hasWarning(res.Warnings, "보충완료로 표시했던") {
		t.Fatalf("실시 변경은 차감하지 않고 보충완료 결손 경고를 남겨야 합니다: %+v", res)
	}
	rep, row = ledger()
	// 같은 칸의 기존 미실시 확인(D)은 실시 확인(A)과 모순이라 차감하지 않음
	if len(srcDebts(rep)) != 0 || row.ActualHours != before.ActualHours || row.SourceNotHeldDeductedHours != 0 || rep.Summary["makeupNotHeldSourceConflictCount"] != 1 {
		t.Fatalf("실시 확인은 원장 시수를 바꾸지 않아야 합니다: %+v %+v", row, rep.Summary)
	}
	res = confirm("NOT_HELD", "최종 확인: 미실시")
	newDebt := protocol.SourceNotHeldDebtPrefix + "req-snl-a-5"
	if !res.LedgerEffect.Deducted || res.LedgerEffect.DebtID != newDebt || res.Confirmation.LedgerMode != protocol.SourceNotHeldLedgerDeductDebt {
		t.Fatalf("재확인은 새 결손으로 차감되어야 합니다: %+v", res.LedgerEffect)
	}
	rep, row = ledger()
	if d := srcDebts(rep); len(d) != 1 || d[0].ID != newDebt || d[0].Status != "UNRESOLVED" || row.ActualHours != before.ActualHours-1 {
		t.Fatalf("예전 보충완료 표시가 새 결손에 반영되면 안 됩니다: %+v %+v", d, row)
	}

	// 8. 확인 기록이 있으면 보강 미실시 되돌리기(RESTORE)는 여전히 409
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-snl-a", Action: "RESTORE", Reason: "착오"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
		t.Fatalf("원수업 확인이 있으면 되돌리기는 409여야 합니다: %v", err)
	}

	// 9. REFERENCE로 되돌리면 기존 계산으로 복귀, 이력 누적·감사 기록
	change(protocol.SourceNotHeldLedgerReference)
	rep, row = ledger()
	if row.ActualHours != before.ActualHours || len(srcDebts(rep)) != 0 || rep.SourceNotHeldLedgerMode != protocol.SourceNotHeldLedgerReference {
		t.Fatalf("REFERENCE 복귀 후 기존 계산이어야 합니다: %+v", row)
	}
	imp, _ = svc.PreviewSourceNotHeldPolicy("")
	if len(imp.History) != 3 || imp.History[0].NewMode != protocol.SourceNotHeldLedgerDeduct || imp.History[2].NewMode != protocol.SourceNotHeldLedgerReference || imp.History[2].Reason == "" {
		t.Fatalf("변경 이력이 누적되어야 합니다: %+v", imp.History)
	}
	logs, err := store.ListAuditLogs(300)
	if err != nil {
		t.Fatalf("감사 로그 조회 실패: %v", err)
	}
	n := 0
	for _, l := range logs {
		if l.Type == protocol.EventSourceNotHeldPolicyChanged {
			n++
		}
	}
	if n != 3 {
		t.Fatalf("반영 방식 변경 감사 로그 3건이 있어야 합니다: %d", n)
	}
}

func hasWarning(ws []string, sub string) bool {
	for _, w := range ws {
		if strings.Contains(w, sub) {
			return true
		}
	}
	return false
}
