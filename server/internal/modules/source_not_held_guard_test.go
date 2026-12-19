package modules_test

import (
	"errors"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 원수업 미실시 원장 반영 안전장치 회귀 테스트(실제 MariaDB, ledger_source_not_held_guard.go·source_not_held_policy.go)
//   - 같은 날짜·학급·교시·과목의 미인정 대강·미보강 결강 결손과 이중 차감하지 않음
//   - 현재 학기 기간이 없고 다른 학기 기간만 있으면 소급 차감하지 않음(학기 밖·수동 확인)
//   - 원장 행이 없는 건은 미리보기 차감 건수·결손 보충완료 대상에서도 빠짐
//   - 확인값(impactKey)은 결손 보충완료 표시 변화를 반영
//   - 시간표 초기화 때 반영 방식 변경 이력도 방식 설정과 함께 비움

type snGuardEnv struct {
	store *database.Store
	svc   *timetable.Service
	cells []protocol.TimetableCell
}

var (
	snSci  = protocol.Teacher{ID: "t-sng-sci", Name: "가과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	snSci2 = protocol.Teacher{ID: "t-sng-sci2", Name: "나과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	snKor  = protocol.Teacher{ID: "t-sng-kor", Name: "다국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	snMth  = protocol.Teacher{ID: "t-sng-mth", Name: "라수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
)

// setupSNGuard는 월요일 1~3교시 G-1 과학(가과학) 칸과 학교 학기 설정을 저장합니다.
func setupSNGuard(t *testing.T, s1Start, s1End, s2Start, s2End string, semester int) snGuardEnv {
	t.Helper()
	store, bus := setupTestEnv(t)
	env := snGuardEnv{store: store, svc: timetable.NewService(store, bus)}
	for _, tc := range []protocol.Teacher{snSci, snSci2, snKor, snMth} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	for p := 1; p <= 3; p++ {
		c := protocol.TimetableCell{ID: "c-sng-" + string(rune('0'+p)), DayOfWeek: 1, Period: p, ClassName: "G-1", Grade: 9, Subject: "과학", TeacherID: snSci.ID}
		env.cells = append(env.cells, c)
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	snSaveSchool(t, store, s1Start, s1End, s2Start, s2End, semester)
	return env
}

func snSaveSchool(t *testing.T, store *database.Store, s1Start, s1End, s2Start, s2End string, semester int) {
	t.Helper()
	school := database.DefaultSchoolConfig()
	school.ID, school.Semester = "default", semester
	school.Semester1Start, school.Semester1End, school.Semester2Start, school.Semester2End = s1Start, s1End, s2Start, s2End
	if err := store.SaveRecord("school_configs", "default", school); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}
}

// snNotHeldMakeup은 원수업 미실시로 확인된(확인 기록 1건) 수업 대체 보강입니다. 결손 ID는 debt-srcnh-<id>-1입니다.
func snNotHeldMakeup(id, date string, src protocol.TimetableCell) protocol.TimetableChangeRequest {
	return protocol.TimetableChangeRequest{
		ID: id, RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: date, Scope: "DATE_ONLY",
		RequesterID: snMth.ID, RequesterName: snMth.Name, PartnerID: src.TeacherID, SourceCell: src, CommittedAt: "2026-01-01 09:00:00",
		TargetCell: protocol.TimetableCell{ClassName: src.ClassName, Grade: 9, Period: src.Period, Subject: "수학", TeacherID: snMth.ID},
		Reason:     "수학 시수 확보", Status: protocol.StatusNotHeld, SourceLessonResult: protocol.SourceLessonNotHeld,
		NotHeldHistory: []protocol.MakeupNotHeldCorrection{{Action: protocol.MakeupNotHeldActionMark, PrevStatus: protocol.StatusApproved,
			NewStatus: protocol.StatusNotHeld, Reason: "병가", DecidedAt: "2026-01-01 09:00:00"}},
		SourceLessonHistory: []protocol.SourceLessonConfirmation{{Action: protocol.SourceLessonNotHeld, NewResult: protocol.SourceLessonNotHeld,
			Reason: "자습", DecidedAt: "2026-01-01 10:00:00"}},
	}
}

// snSubstitution은 가과학의 일회성 대강(승인)입니다. partner가 비면 미보강 결강입니다.
func snSubstitution(id, date string, src protocol.TimetableCell, partner protocol.Teacher, credit *bool, targetSubject string) protocol.TimetableChangeRequest {
	return protocol.TimetableChangeRequest{
		ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: date, Status: protocol.StatusApproved,
		RequesterID: snSci.ID, RequesterName: snSci.Name, PartnerID: partner.ID, PartnerName: partner.Name,
		SourceCell: src, TargetCell: protocol.TimetableCell{Subject: targetSubject}, SameSubjectSub: credit,
		CommittedAt: "2026-01-01 08:00:00", Reason: "출장",
	}
}

func (e snGuardEnv) save(t *testing.T, reqs ...protocol.TimetableChangeRequest) {
	t.Helper()
	for _, rq := range reqs {
		if err := e.store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("요청 저장 실패: %v", err)
		}
	}
}

func (e snGuardEnv) change(t *testing.T, mode string) protocol.SourceNotHeldPolicyChangeResult {
	t.Helper()
	imp, err := e.svc.PreviewSourceNotHeldPolicy(mode)
	if err != nil {
		t.Fatalf("미리보기 실패: %v", err)
	}
	res, err := e.svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: mode, Reason: "학교 기준", ImpactKey: imp.ImpactKey}, "t02", "이수업")
	if err != nil {
		t.Fatalf("%s 변경 실패: %v", mode, err)
	}
	return res
}

func (e snGuardEnv) ledger(t *testing.T) (protocol.SemesterLedgerReport, protocol.SemesterLedgerRow) {
	t.Helper()
	rep, err := e.svc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("원장 계산 실패: %v", err)
	}
	row, _ := ledgerRow(rep, "G-1", "과학")
	return rep, row
}

func snSkips(t *testing.T, svc *timetable.Service, mode string) (protocol.SourceNotHeldPolicyImpact, map[string]string) {
	t.Helper()
	imp, err := svc.PreviewSourceNotHeldPolicy(mode)
	if err != nil {
		t.Fatalf("미리보기 실패: %v", err)
	}
	out := map[string]string{}
	for _, it := range imp.Items {
		out[it.RequestID] = it.SkipReason
	}
	return imp, out
}

// TestSourceNotHeldNoDoubleDeductWithSubstitutionDebt는 같은 칸의 미보강 결강·미인정 대강 결손과 원수업 미실시가 이중 차감되지 않는지 확인합니다.
func TestSourceNotHeldNoDoubleDeductWithSubstitutionDebt(t *testing.T) {
	d := pastMonday(2)
	env := setupSNGuard(t, pastMonday(10), time.Now().AddDate(0, 2, 0).Format("2006-01-02"), "", "", 1)
	c1, c2, c3 := env.cells[0], env.cells[1], env.cells[2]
	// 1교시: 미보강 결강(debt-req) 칸은 그대로 남아 보강 원수업과 같아짐
	// 2교시: 같은 과목 교사(나과학)의 미인정 대강(debt-diffsub) 칸, 보강 원수업은 대강 교사로 기록됨
	// 3교시: 결손 없는 칸(대조군, 정상 차감)
	src2 := c2
	src2.TeacherID = snSci2.ID
	env.save(t,
		snSubstitution("sub-sng-abs", d, c1, protocol.Teacher{}, nil, ""),
		snSubstitution("sub-sng-nocredit", d, c2, snSci2, protocol.BoolPtr(false), ""),
		snNotHeldMakeup("mk-sng-1", d, c1), snNotHeldMakeup("mk-sng-2", d, src2), snNotHeldMakeup("mk-sng-3", d, c3),
	)
	_, before := env.ledger(t)
	if before.BlockedHours != 2 {
		t.Fatalf("결강·미인정 대강이 2시간 결손이어야 합니다: %+v", before)
	}
	imp, skips := snSkips(t, env.svc, protocol.SourceNotHeldLedgerDeduct)
	if skips["mk-sng-1"] != protocol.SourceNotHeldSkipAlreadyDeficit || skips["mk-sng-2"] != protocol.SourceNotHeldSkipAlreadyDeficit ||
		skips["mk-sng-3"] != "" || imp.DeductibleCount != 1 || imp.ActualHoursDelta != -1 {
		t.Fatalf("기존 결손 칸은 차감 대상이 아니어야 합니다: %+v %+v", skips, imp)
	}
	env.change(t, protocol.SourceNotHeldLedgerDeductDebt)
	rep, row := env.ledger(t)
	if row.BlockedHours != 3 || row.SourceNotHeldDeductedHours != 1 || rep.Summary["makeupNotHeldSourceAlreadyDeficitCount"] != 2 ||
		len(rep.SourceNotHeldDeductedIDs) != 1 || rep.SourceNotHeldDeductedIDs[0] != "mk-sng-3" {
		t.Fatalf("같은 칸 결손과 이중 차감하면 안 됩니다: %+v %+v %v", row, rep.Summary, rep.SourceNotHeldDeductedIDs)
	}
	if err := env.svc.SetMakeupDebtResolved(protocol.SourceNotHeldDebtPrefix+"mk-sng-1-1", true); !errors.Is(err, timetable.ErrSourceNotHeldDebtInactive) {
		t.Fatalf("이중 차감 제외 건의 결손 보충완료는 409여야 합니다: %v", err)
	}
}

// TestSourceNotHeldTermFallback은 현재 학기 기간이 없고 다른 학기 기간만 있을 때 소급 차감하지 않는지 확인합니다.
func TestSourceNotHeldTermFallback(t *testing.T) {
	inS1, afterS1 := pastMonday(5), pastMonday(1)
	s1End := time.Now().AddDate(0, 0, -7*3).Format("2006-01-02") // afterS1은 1학기 기간 뒤
	env := setupSNGuard(t, pastMonday(8), s1End, "", "", 2)      // 현재 2학기, 2학기 기간 미설정
	env.save(t, snNotHeldMakeup("mk-sng-in", inS1, env.cells[0]), snNotHeldMakeup("mk-sng-after", afterS1, env.cells[1]))
	imp, skips := snSkips(t, env.svc, protocol.SourceNotHeldLedgerDeduct)
	if skips["mk-sng-in"] != protocol.SourceNotHeldSkipOutsideTerm || skips["mk-sng-after"] != protocol.SourceNotHeldSkipTermUnknown || imp.DeductibleCount != 0 {
		t.Fatalf("1학기 날짜는 학기 밖, 나머지는 수동 확인이어야 합니다: %+v", skips)
	}
	env.change(t, protocol.SourceNotHeldLedgerDeduct)
	rep, row := env.ledger(t)
	if row.SourceNotHeldDeductedHours != 0 || row.BlockedHours != 0 || rep.Summary["makeupNotHeldSourceTermUnknownCount"] != 1 ||
		rep.Summary["makeupNotHeldSourceOutsideSemesterCount"] != 1 {
		t.Fatalf("학기 판정이 안 되면 차감하지 않아야 합니다: %+v %+v", row, rep.Summary)
	}
	// 두 학기 기간이 모두 없으면 기존처럼 날짜로 거르지 않음(동작 보존)
	snSaveSchool(t, env.store, "", "", "", "", 2)
	if _, row = env.ledger(t); row.SourceNotHeldDeductedHours != 2 {
		t.Fatalf("학기 기간이 모두 없으면 기존처럼 차감해야 합니다: %+v", row)
	}
}

// TestSourceNotHeldNoLedgerRow는 원장 행이 없는 건이 미리보기 차감 건수·결손 보충완료 대상에서 빠지는지 확인합니다.
func TestSourceNotHeldNoLedgerRow(t *testing.T) {
	d := pastMonday(2)
	env := setupSNGuard(t, pastMonday(10), time.Now().AddDate(0, 2, 0).Format("2006-01-02"), "", "", 1)
	// 인정 대강(자습)으로 바뀐 칸을 원수업으로 한 보강: G-1 '자습' 원장 행은 없음
	src := env.cells[0]
	src.Subject, src.TeacherID = "자습", snKor.ID
	env.save(t, snSubstitution("sub-sng-study", d, env.cells[0], snKor, protocol.BoolPtr(true), "자습"), snNotHeldMakeup("mk-sng-row", d, src))
	env.change(t, protocol.SourceNotHeldLedgerDeductDebt)
	imp, skips := snSkips(t, env.svc, protocol.SourceNotHeldLedgerDeduct)
	if skips["mk-sng-row"] != protocol.SourceNotHeldSkipNoLedgerRow || imp.DeductibleCount != 0 {
		t.Fatalf("원장 행 없는 건은 차감 대상이 아니어야 합니다: %+v %+v", skips, imp)
	}
	rep, _ := env.ledger(t)
	if len(rep.SourceNotHeldDeductedIDs) != 0 || rep.Summary["makeupNotHeldSourceNoRowCount"] != 1 {
		t.Fatalf("원장 행 없음 건수가 표시되어야 합니다: %+v", rep.Summary)
	}
	if err := env.svc.SetMakeupDebtResolved(protocol.SourceNotHeldDebtPrefix+"mk-sng-row-1", true); !errors.Is(err, timetable.ErrSourceNotHeldDebtInactive) {
		t.Fatalf("원장 행 없는 결손 보충완료는 409여야 합니다: %v", err)
	}
}

// TestSourceNotHeldImpactKeyAndReset은 확인값이 보충완료 표시 변화를 반영하는지, 시간표 초기화가 변경 이력을 함께 비우는지 확인합니다.
func TestSourceNotHeldImpactKeyAndReset(t *testing.T) {
	d := pastMonday(2)
	env := setupSNGuard(t, pastMonday(10), time.Now().AddDate(0, 2, 0).Format("2006-01-02"), "", "", 1)
	env.save(t, snNotHeldMakeup("mk-sng-key", d, env.cells[0]))
	env.change(t, protocol.SourceNotHeldLedgerDeductDebt)
	imp, err := env.svc.PreviewSourceNotHeldPolicy(protocol.SourceNotHeldLedgerDeduct)
	if err != nil {
		t.Fatalf("미리보기 실패: %v", err)
	}
	if err := env.svc.SetMakeupDebtResolved(protocol.SourceNotHeldDebtPrefix+"mk-sng-key-1", true); err != nil {
		t.Fatalf("보충완료 표시 실패: %v", err)
	}
	if _, err := env.svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: "DEDUCT", Reason: "x", ImpactKey: imp.ImpactKey}, "t02", "이수업"); !errors.Is(err, timetable.ErrSourceNotHeldPolicyStale) {
		t.Fatalf("미리보기 뒤 보충완료 표시가 바뀌면 409여야 합니다: %v", err)
	}
	imp2, _ := env.svc.PreviewSourceNotHeldPolicy(protocol.SourceNotHeldLedgerDeduct)
	if imp2.ImpactKey == imp.ImpactKey || len(imp2.Items) != 1 || !imp2.Items[0].DebtResolved {
		t.Fatalf("확인값이 보충완료 변화를 반영해야 합니다: %+v", imp2)
	}
	res, err := env.svc.ChangeSourceNotHeldPolicy(protocol.SourceNotHeldPolicyChangeInput{Mode: "DEDUCT", Reason: "x", ImpactKey: imp2.ImpactKey}, "t02", "이수업")
	if err != nil || !hasWarning(res.Warnings, "보충완료로 표시된") {
		t.Fatalf("새 확인값으로는 변경되고 보충완료 경고가 있어야 합니다: %+v %v", res, err)
	}

	// 시간표 초기화: 방식 설정(semester_ledger_config)과 함께 변경 이력도 비움(감사 로그는 보존)
	if _, err := env.store.ResetSystem(database.ResetModeTimetableOnly); err != nil {
		t.Fatalf("시간표 초기화 실패: %v", err)
	}
	type idRow struct {
		ID string `json:"id"`
	}
	if left, err := database.LoadCollection[idRow](env.store, "semester_ledger_source_policy"); err != nil || len(left) != 0 {
		t.Fatalf("변경 이력이 비워져야 합니다: %+v %v", left, err)
	}
	after, err := env.svc.PreviewSourceNotHeldPolicy("")
	if err != nil || after.CurrentMode != protocol.SourceNotHeldLedgerReference || len(after.History) != 0 {
		t.Fatalf("초기화 뒤 방식·이력이 일치해야 합니다: %+v %v", after, err)
	}
	logs, _ := env.store.ListAuditLogs(300)
	n := 0
	for _, l := range logs {
		if l.Type == protocol.EventSourceNotHeldPolicyChanged {
			n++
		}
	}
	if n != 2 {
		t.Fatalf("감사 로그는 초기화 뒤에도 남아야 합니다: %d", n)
	}
}
