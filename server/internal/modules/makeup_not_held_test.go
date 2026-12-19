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

// pastMonday는 오늘부터 weeks주 전 주의 월요일 날짜입니다.
func pastMonday(weeks int) string {
	d := time.Now().AddDate(0, 0, -7*weeks)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, -1)
	}
	return d.Format("2006-01-02")
}

// TestMakeupNotHeldCorrection은 승인된 보강의 사후 미실시 정정(NOT_HELD)과 되돌리기(RESTORE)가
// 사유·날짜·상태를 검증하고, 기록을 보존하면서 원장(추가 시수·내어준 건수·연결 대강 결손)·주차 시간표·나이스 도우미에
// 일관되게 반영되는지, 되돌리기 시 승인 때와 같은 충돌·연결 검증을 거치는지 확인합니다.
func TestMakeupNotHeldCorrection(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-nh-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-nh-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-nh-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-nh-eng", Name: "윤영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-nh-1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "수학", TeacherID: mth.ID},
		{ID: "c-nh-2", DayOfWeek: 1, Period: 2, ClassName: "9-1", Grade: 9, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-nh-3", DayOfWeek: 1, Period: 3, ClassName: "9-2", Grade: 9, Subject: "국어", TeacherID: kor.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	past, future := pastMonday(2), futureMonday(2)

	// 타교과 미인정 대강(9-2 국어 → 과학 교사)과 그 결손을 보충하는 빈 교시 보강(날짜 경과, 승인)
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-nh-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: past,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[2], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if ok, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "구두 합의"); err != nil || ok.CreditDecision == nil || ok.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 승인 실패: %+v, err=%v", ok, err)
	}
	approved := func(rq protocol.TimetableChangeRequest) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = protocol.StatusApproved, "DATE_ONLY", "2026-01-01 09:00:00"
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("승인 보강 저장 실패: %v", err)
		}
	}
	approved(protocol.TimetableChangeRequest{
		ID: "req-nh-empty", RequestType: "MAKEUP_CLASS", TargetDate: past, RequesterID: kor.ID, RequesterName: kor.Name,
		TargetCell:           protocol.TimetableCell{ClassName: "9-2", Grade: 9, Period: 6, Subject: "국어", TeacherID: kor.ID},
		LinkedSubstitutionID: sub.ID, Reason: "대강 결손 보강",
	})
	approved(protocol.TimetableChangeRequest{
		ID: "req-nh-replace", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: past,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell: protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수 확보",
	})
	approved(protocol.TimetableChangeRequest{
		ID: "req-nh-future", RequestType: "MAKEUP_CLASS", TargetDate: future, RequesterID: kor.ID, RequesterName: kor.Name,
		TargetCell: protocol.TimetableCell{ClassName: "9-2", Grade: 9, Period: 7, Subject: "국어", TeacherID: kor.ID}, Reason: "예정 보강",
	})
	ledger := func() protocol.SemesterLedgerReport {
		t.Helper()
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 계산 실패: %v", err)
		}
		return rep
	}
	row := func(rep protocol.SemesterLedgerReport, cls, subj string) protocol.SemesterLedgerRow {
		t.Helper()
		r, ok := ledgerRow(rep, cls, subj)
		if !ok {
			t.Fatalf("원장 행(%s %s)이 없습니다", cls, subj)
		}
		return r
	}
	slot := func(cls string, period int) []protocol.TimetableCell {
		t.Helper()
		week, err := svc.ListWeekCells(past)
		if err != nil {
			t.Fatalf("주차 시간표 조회 실패: %v", err)
		}
		return cellsAt(week, past, cls, period)
	}
	debtID := "debt-diffsub-" + sub.ID

	before := ledger()
	korBefore, mthBefore, sciBefore := row(before, "9-2", "국어"), row(before, "9-1", "수학"), row(before, "9-1", "과학")
	if d := findDebt(before, debtID); d == nil || len(d.LinkedMakeupIDs) != 1 || sciBefore.DonatedDoneHours != 1 || before.Summary["makeupDoneCount"] != 2 {
		t.Fatalf("정정 전 원장 전제가 다릅니다: debt=%+v sci=%+v summary=%+v", d, sciBefore, before.Summary)
	}
	if cs := slot("9-1", 2); len(cs) != 1 || cs[0].Subject != "수학" {
		t.Fatalf("정정 전 원수업 칸은 보강 과목이어야 합니다: %+v", cs)
	}

	// 1. 입력·상태 검증: 사유 필수(400 대상), 날짜 전·대기·없는 보강·보강 아닌 신청은 409 대상, 저장 안 됨
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Reason: "  "}, "t02", "이수업"); err == nil || errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
		t.Fatalf("사유 없는 정정은 입력 오류여야 합니다: %v", err)
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Action: "DELETE", Reason: "x"}, "t02", "이수업"); err == nil || errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
		t.Fatalf("알 수 없는 처리 방식은 입력 오류여야 합니다: %v", err)
	}
	for _, id := range []string{"req-nh-future", sub.ID} {
		if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: id, Reason: "미실시"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
			t.Fatalf("%s: 날짜 전 보강·보강 아닌 신청은 정정할 수 없어야 합니다: %v", id, err)
		}
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Action: "restore", Reason: "x"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
		t.Fatalf("승인 상태 보강은 되돌릴 수 없어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-nh-future"); rec.Status != protocol.StatusApproved || len(rec.NotHeldHistory) != 0 {
		t.Fatalf("거부된 정정은 저장되면 안 됩니다: %+v", rec)
	}

	// 2. 연결 보강 미실시 정정: 기록 보존, 추가 시수 빠짐, 대강 결손은 다시 미보충(연결 표시 없음)
	res, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Reason: "담임 병가로 미실시"}, "t02", "이수업")
	if err != nil {
		t.Fatalf("미실시 정정 실패: %v", err)
	}
	h := res.Request.NotHeldHistory
	if res.Request.Status != protocol.StatusNotHeld || len(h) != 1 || h[0].PrevStatus != protocol.StatusApproved || h[0].Reason != "담임 병가로 미실시" ||
		h[0].DecidedByID != "t02" || h[0].LinkedSubstitutionID != sub.ID || res.LinkedDebtID != debtID || len(res.Warnings) == 0 ||
		res.Request.TargetCell.Subject != "국어" || res.Request.LinkedSubstitutionID != sub.ID {
		t.Fatalf("정정 결과·이력이 이상합니다: %+v", res)
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Reason: "중복"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupNotHeldConflict) {
		t.Fatalf("이미 정정된 보강의 재정정은 409 대상이어야 합니다: %v", err)
	}
	after := ledger()
	korAfter := row(after, "9-2", "국어")
	if korAfter.AddedHours != korBefore.AddedHours-1 || korAfter.NotHeldMakeupHours != 1 || after.Summary["makeupNotHeldCount"] != 1 ||
		after.Summary["makeupDoneCount"] != 1 || len(after.NotHeldMakeupIDs) != 1 || after.NotHeldMakeupIDs[0] != "req-nh-empty" {
		t.Fatalf("정정 후 원장 반영이 이상합니다: row=%+v summary=%+v ids=%v", korAfter, after.Summary, after.NotHeldMakeupIDs)
	}
	if d := findDebt(after, debtID); d == nil || d.Status != "UNRESOLVED" || len(d.LinkedMakeupIDs) != 0 {
		t.Fatalf("연결 대강 결손은 다시 미보충이어야 합니다: %+v", d)
	}
	if cs := slot("9-2", 6); len(cs) != 0 {
		t.Fatalf("미실시 빈 교시 보강은 시간표에 칸이 없어야 합니다: %+v", cs)
	}

	// 3. 수업 대체 보강 미실시 정정: 보강 추가 시수·내어준 건수 빠짐, 원수업 칸에 미실시 표시, 나이스 도우미 제외
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-replace", Reason: "보강 교사 출장"}, "t02", "이수업"); err != nil {
		t.Fatalf("수업 대체 보강 정정 실패: %v", err)
	}
	after = ledger()
	if m, s := row(after, "9-1", "수학"), row(after, "9-1", "과학"); m.AddedHours != mthBefore.AddedHours-1 || m.NotHeldMakeupHours != 1 || s.DonatedDoneHours != 0 || s.AddedHours != sciBefore.AddedHours {
		t.Fatalf("수업 대체 보강 정정 후 원장이 이상합니다: 수학=%+v 과학=%+v", m, s)
	}
	if cs := slot("9-1", 2); len(cs) != 1 || cs[0].Subject != "과학" || !strings.Contains(cs[0].ChangeNote, "[보강 미실시]") {
		t.Fatalf("원수업 칸에 미실시 표시가 남아야 합니다: %+v", cs)
	}
	neis, _ := svc.NEISHelperList()
	for _, rq := range neis {
		if rq.ID == "req-nh-replace" || rq.ID == "req-nh-empty" {
			t.Fatalf("미실시 보강은 나이스 도우미에서 빠져야 합니다: %+v", rq)
		}
	}

	// 4. 되돌리기: 정정 뒤 생긴 수동 보충완료·같은 칸 보강과 겹치면 409 대상(상태 유지), 해소하면 복원·이력 누적
	if err := svc.SetMakeupDebtResolved(debtID, true); err != nil {
		t.Fatalf("미실시 정정 뒤 결손 수동 보충완료 표시는 허용되어야 합니다: %v", err)
	}
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Action: "RESTORE", Reason: "실시 확인"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("수동 보충완료된 결손의 연결 보강 되돌리기는 거부되어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-nh-empty"); rec.Status != protocol.StatusNotHeld || len(rec.NotHeldHistory) != 1 {
		t.Fatalf("거부된 되돌리기는 상태·이력을 바꾸면 안 됩니다: %+v", rec)
	}
	if err := svc.SetMakeupDebtResolved(debtID, false); err != nil {
		t.Fatalf("보충완료 해제 실패: %v", err)
	}
	restored, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-empty", Action: "restore", Reason: "실시 확인됨"}, "t02", "이수업")
	if err != nil {
		t.Fatalf("되돌리기 실패: %v", err)
	}
	if rh := restored.Request.NotHeldHistory; restored.Request.Status != protocol.StatusApproved || len(rh) != 2 || rh[1].Action != protocol.MakeupNotHeldActionRestore ||
		rh[1].PrevStatus != protocol.StatusNotHeld || rh[0].Reason != "담임 병가로 미실시" {
		t.Fatalf("되돌리기 결과·이력 누적이 이상합니다: %+v", restored.Request)
	}
	if r := row(ledger(), "9-2", "국어"); r.AddedHours != korBefore.AddedHours || r.NotHeldMakeupHours != 0 {
		t.Fatalf("되돌린 보강은 원장 추가 시수로 다시 집계되어야 합니다: %+v", r)
	}
	approved(protocol.TimetableChangeRequest{
		ID: "req-nh-other", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: past,
		RequesterID: eng.ID, RequesterName: eng.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell: protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: 2, Subject: "영어", TeacherID: eng.ID}, Reason: "정정 뒤 다른 보강",
	})
	if _, err := svc.CorrectMakeupNotHeld(protocol.MakeupNotHeldInput{RequestID: "req-nh-replace", Action: "RESTORE", Reason: "실시 확인"}, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("같은 칸에 다른 보강이 반영됐으면 되돌리기는 거부되어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-nh-replace"); rec.Status != protocol.StatusNotHeld {
		t.Fatalf("거부된 되돌리기는 상태를 바꾸면 안 됩니다: %+v", rec)
	}

	// 5. 신청 값으로 미실시 이력을 넣을 수 없음
	fake := protocol.TimetableChangeRequest{
		ID: "req-nh-fake", RequestType: "MAKEUP_CLASS", TargetDate: future, RequesterID: kor.ID, RequesterName: kor.Name,
		TargetCell:     protocol.TimetableCell{ClassName: "9-2", Grade: 9, Period: 8, Subject: "국어", TeacherID: kor.ID},
		NotHeldHistory: []protocol.MakeupNotHeldCorrection{{Action: protocol.MakeupNotHeldActionMark, Reason: "위조"}}, Reason: "보강",
	}
	if saved, err := svc.SubmitRequest(fake); err != nil || len(saved.NotHeldHistory) != 0 || saved.Status != protocol.StatusStaging {
		t.Fatalf("신청 값의 미실시 이력은 지워져야 합니다: %+v, err=%v", saved, err)
	}
}
