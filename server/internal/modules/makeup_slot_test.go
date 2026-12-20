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

// futureMonday는 오늘부터 weeks주 뒤 주의 월요일 날짜입니다.
func futureMonday(weeks int) string {
	d := time.Now().AddDate(0, 0, 7*weeks)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	return d.Format("2006-01-02")
}

// weekdayOnOrBefore는 d 또는 그 이전의 가장 가까운 wd 요일 날짜입니다(일회성 대강은 원수업 요일과 같은 날짜여야 함).
func weekdayOnOrBefore(d time.Time, wd time.Weekday) string {
	for d.Weekday() != wd {
		d = d.AddDate(0, 0, -1)
	}
	return d.Format("2006-01-02")
}

func cellsAt(cells []protocol.TimetableCell, date, cls string, period int) []protocol.TimetableCell {
	var out []protocol.TimetableCell
	for _, c := range cells {
		if c.LessonDate == date && c.ClassName == cls && c.Period == period {
			out = append(out, c)
		}
	}
	return out
}

func countClass(cells []protocol.TimetableCell, cls string) int {
	n := 0
	for _, c := range cells {
		if c.ClassName == cls {
			n++
		}
	}
	return n
}

// TestMakeupNeverMutatesRegularTimetable은 보강(MAKEUP_CLASS)이 범위(Scope)·원수업·대강교사 값과 관계없이
// 정규 시간표를 영구 변경하지 않고, 기존 학급 수업과 같은 교시에 겹쳐 표시되지 않는지 검증합니다.
func TestMakeupNeverMutatesRegularTimetable(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-ms-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-ms-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := protocol.TimetableCell{ID: "c-ms-1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: kor.ID}
	if err := store.SaveRecord("timetable_cells", base.ID, base); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
	mon := futureMonday(2)
	submitApprove := func(rq protocol.TimetableChangeRequest) (*protocol.TimetableChangeRequest, error) {
		saved, err := svc.SubmitRequest(rq)
		if err != nil {
			return nil, err
		}
		return svc.CommitRequestWithOptions(saved.ID, "t02", "이수업", true, "", true, "테스트")
	}

	// 1. 영구 범위 + 원수업·대강교사 지정 보강: 예전에는 정규 셀의 교사·과목이 바뀌던 경로
	mk, err := submitApprove(protocol.TimetableChangeRequest{
		ID: "req-ms-perm", RequestType: "MAKEUP_CLASS", Scope: "PERMANENT", TargetDate: mon,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: mth.ID, PartnerName: mth.Name, SourceCell: base,
		TargetCell: protocol.TimetableCell{DayOfWeek: 1, Period: 2, ClassName: "9-1", Grade: 9, Subject: "수학", TeacherID: mth.ID},
		Reason:     "시수 확보",
	})
	if err != nil || mk.Status != protocol.StatusApproved || mk.Scope != "DATE_ONLY" {
		t.Fatalf("빈 교시 보강은 일회성으로 승인되어야 합니다: %+v, err=%v", mk, err)
	}
	if got, _ := database.LoadRecord[protocol.TimetableCell](store, "timetable_cells", base.ID); got == nil || got.TeacherID != kor.ID || got.Subject != "국어" {
		t.Fatalf("보강 승인으로 정규 시간표가 바뀌면 안 됩니다: %+v", got)
	}
	if cells, _ := svc.ListCells(); countClass(cells, "9-1") != 1 {
		t.Fatalf("정규 시간표에 셀이 추가되면 안 됩니다: %+v", cells)
	}
	week, _ := svc.ListWeekCells(mon)
	if p2 := cellsAt(week, mon, "9-1", 2); len(p2) != 1 || p2[0].Subject != "수학" || !strings.Contains(p2[0].ChangeNote, "시수확보 보충") {
		t.Fatalf("주차 시간표에는 보강이 1건 표시되어야 합니다: %+v", p2)
	}
	if next, _ := svc.ListWeekCells(futureMonday(3)); countClass(next, "9-1") != 1 {
		t.Fatalf("다른 주차에는 보강이 표시되면 안 됩니다: %+v", next)
	}
	// 검증 전에 영구 범위로 저장된 대기 보강도 승인 시 정규 시간표를 바꾸지 않아야 함
	staged := protocol.TimetableChangeRequest{
		ID: "req-ms-staged", RequestType: "MAKEUP_CLASS", Scope: "PERMANENT", Status: protocol.StatusStaging, TargetDate: mon,
		RequesterID: mth.ID, PartnerID: mth.ID, SourceCell: base,
		TargetCell: protocol.TimetableCell{Period: 4, ClassName: "9-1", Grade: 9, Subject: "수학", TeacherID: mth.ID},
	}
	if err := store.SaveRecord("timetable_requests", staged.ID, staged); err != nil {
		t.Fatalf("대기 보강 저장 실패: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions(staged.ID, "t02", "이수업", true, "", true, "테스트"); err != nil {
		t.Fatalf("기존 대기 보강 승인 실패: %v", err)
	}
	if got, _ := database.LoadRecord[protocol.TimetableCell](store, "timetable_cells", base.ID); got == nil || got.TeacherID != kor.ID || got.Subject != "국어" {
		t.Fatalf("영구 범위로 저장된 보강 승인도 정규 시간표를 바꾸면 안 됩니다: %+v", got)
	}

	// 2. 학급에 이미 수업이 있는 교시·보강 교사가 수업 중인 교시·요일 불일치·연쇄 이동은 신청 거부
	cases := map[string]protocol.TimetableChangeRequest{
		"학급 수업 겹침": {TargetDate: mon, TargetCell: protocol.TimetableCell{Period: 1, ClassName: "9-1", Subject: "수학", TeacherID: mth.ID}},
		"교사 수업 중":  {TargetDate: mon, TargetCell: protocol.TimetableCell{Period: 1, ClassName: "9-2", Subject: "국어", TeacherID: kor.ID}},
		"이미 보강 있음": {TargetDate: mon, TargetCell: protocol.TimetableCell{Period: 2, ClassName: "9-1", Subject: "국어", TeacherID: kor.ID}},
		"요일 불일치":   {TargetDate: mon, TargetCell: protocol.TimetableCell{DayOfWeek: 3, Period: 5, ClassName: "9-1", Subject: "수학", TeacherID: mth.ID}},
		"연쇄 이동":    {TargetDate: mon, ChainSteps: []protocol.ChainSwapStep{{CellID: base.ID, ToDay: 2, ToPeriod: 1}}, TargetCell: protocol.TimetableCell{Period: 5, ClassName: "9-1", Subject: "수학", TeacherID: mth.ID}},
	}
	for name, rq := range cases {
		rq.ID, rq.RequestType, rq.RequesterID, rq.Reason = "req-ms-bad", "MAKEUP_CLASS", mth.ID, name
		if _, err := svc.SubmitRequest(rq); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
			t.Fatalf("%s 보강은 거부되어야 합니다: %v", name, err)
		}
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-ms-bad"); rec != nil {
		t.Fatalf("거부된 보강이 저장되면 안 됩니다: %+v", rec)
	}

	// 3. 승인 시점 재확인: 신청 후 그 교시에 정규 수업이 생기면 승인 거부(대기 상태 유지)
	if _, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-ms-late", RequestType: "MAKEUP_CLASS", TargetDate: mon, RequesterID: mth.ID,
		TargetCell: protocol.TimetableCell{Period: 3, ClassName: "9-1", Subject: "수학", TeacherID: mth.ID},
	}); err != nil {
		t.Fatalf("빈 교시 보강 신청 실패: %v", err)
	}
	late := protocol.TimetableCell{ID: "c-ms-3", DayOfWeek: 1, Period: 3, ClassName: "9-1", Grade: 9, Subject: "과학", TeacherID: "t-ms-sci"}
	if err := store.SaveRecord("timetable_cells", late.ID, late); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions("req-ms-late", "t02", "이수업", true, "", true, "테스트"); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("승인 시점에 겹치는 보강은 거부되어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-ms-late"); rec == nil || rec.Status != protocol.StatusStaging {
		t.Fatalf("거부된 승인은 대기 상태를 유지해야 합니다: %+v", rec)
	}

	// 4. 이전에 저장된(검증 전) 겹치는 승인 보강: 중복 표시하지 않고 기존 수업에 보류 표시, 자료는 보존
	legacy := protocol.TimetableChangeRequest{
		ID: "req-ms-legacy", RequestType: "MAKEUP_CLASS", Status: protocol.StatusApproved, TargetDate: mon,
		TargetCell: protocol.TimetableCell{Period: 1, ClassName: "9-1", Subject: "수학", TeacherID: mth.ID},
	}
	if err := store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 보강 저장 실패: %v", err)
	}
	week, _ = svc.ListWeekCells(mon)
	p1 := cellsAt(week, mon, "9-1", 1)
	if len(p1) != 1 || p1[0].Subject != "국어" || !strings.Contains(p1[0].ChangeNote, "보강 표시 보류") || !strings.Contains(p1[0].ChangeNote, legacy.ID) {
		t.Fatalf("겹치는 기존 보강은 중복 표시 없이 보류 표시만 남아야 합니다: %+v", p1)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", legacy.ID); rec == nil || rec.Status != protocol.StatusApproved {
		t.Fatalf("기존 보강 자료는 삭제·변경하지 않아야 합니다: %+v", rec)
	}
}

// TestMakeupManualResolveNoDoubleCount는 시수 미인정 대강의 결손을 연결 보강과 수동 보충완료 표시로
// 양방향 이중 보충하지 못하게 막고, 이미 둘 다 있는 기존 자료는 원장에서 1건만 집계하는지 검증합니다.
func TestMakeupManualResolveNoDoubleCount(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-md-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-md-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	kor2 := protocol.Teacher{ID: "t-md-kor2", Name: "보국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci, kor2} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	classes := []string{"8-1", "8-2", "8-3", "8-4"}
	for i, cls := range classes {
		c := protocol.TimetableCell{ID: "c-md-" + cls, DayOfWeek: 2, Period: i + 1, ClassName: cls, Grade: 8, Subject: "국어", TeacherID: kor.ID}
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	past := weekdayOnOrBefore(time.Now().AddDate(0, 0, -20), time.Tuesday) // 원수업(화요일)과 같은 요일
	future := futureMonday(2)
	approveDiff := func(id, cls string) string {
		t.Helper()
		cell, _ := database.LoadRecord[protocol.TimetableCell](store, "timetable_cells", "c-md-"+cls)
		rq, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
			ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: past,
			RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: *cell, Reason: "연수",
		})
		if err != nil {
			t.Fatalf("대강 신청 실패: %v", err)
		}
		ok, err := svc.CommitRequestWithOptions(rq.ID, "t02", "이수업", true, "", true, "구두 합의")
		if err != nil || ok.CreditDecision == nil || ok.CreditDecision.Credited {
			t.Fatalf("타교과 미인정 대강 승인 실패: %+v, err=%v", ok, err)
		}
		return ok.ID
	}
	makeup := func(id, cls, subID string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", TargetDate: future, RequesterID: kor2.ID, RequesterName: kor2.Name,
			TargetCell:           protocol.TimetableCell{ClassName: cls, Grade: 8, Subject: "국어", TeacherID: kor2.ID, Period: 6 + int(cls[2]-'0')},
			LinkedSubstitutionID: subID, Reason: "결손 보강",
		}
	}
	added := func(cls string) (int, protocol.SemesterLedgerReport) {
		rep, err := svc.CalculateSemesterLedger()
		if err != nil {
			t.Fatalf("원장 계산 실패: %v", err)
		}
		for _, r := range rep.Rows {
			if r.ClassName == cls && r.Subject == "국어" {
				return r.AddedHours, rep
			}
		}
		t.Fatalf("원장 행(%s 국어)이 없습니다", cls)
		return 0, rep
	}

	// 방향 A: 연결 보강(대기·승인)이 있으면 수동 보충완료 표시 거부, 해제는 허용
	subA := approveDiff("req-md-a", "8-1")
	if _, err := svc.SubmitRequest(makeup("req-md-mk-a", "8-1", subA)); err != nil {
		t.Fatalf("연결 보강 신청 실패: %v", err)
	}
	if err := svc.SetMakeupDebtResolved("debt-diffsub-"+subA, true); !errors.Is(err, timetable.ErrMakeupDebtResolveConflict) {
		t.Fatalf("대기 중 연결 보강이 있으면 보충완료 표시가 거부되어야 합니다: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions("req-md-mk-a", "t02", "이수업", true, "", true, "테스트"); err != nil {
		t.Fatalf("연결 보강 승인 실패: %v", err)
	}
	if err := svc.SetMakeupDebtResolved("debt-diffsub-"+subA, true); !errors.Is(err, timetable.ErrMakeupDebtResolveConflict) {
		t.Fatalf("승인된 연결 보강이 있으면 보충완료 표시가 거부되어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[map[string]any](store, "semester_debt_resolved", "debt-diffsub-"+subA); rec != nil {
		t.Fatalf("거부된 보충완료 표시가 저장되면 안 됩니다: %+v", rec)
	}
	if err := svc.SetMakeupDebtResolved("debt-diffsub-"+subA, false); err != nil {
		t.Fatalf("보충완료 해제는 항상 허용되어야 합니다: %v", err)
	}
	if n, _ := added("8-1"); n != 1 {
		t.Fatalf("연결 보강만 있으면 추가 시수 1이어야 합니다: %d", n)
	}

	// 방향 B: 수동 보충완료 표시가 있으면 보강 연결 신청 거부
	subB := approveDiff("req-md-b", "8-2")
	if err := svc.SetMakeupDebtResolved("debt-diffsub-"+subB, true); err != nil {
		t.Fatalf("연결 보강 없는 결손의 보충완료 표시 실패: %v", err)
	}
	if _, err := svc.SubmitRequest(makeup("req-md-mk-b", "8-2", subB)); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("수동 보충완료된 결손에 보강을 연결하면 거부되어야 합니다: %v", err)
	}
	if n, _ := added("8-2"); n != 1 {
		t.Fatalf("수동 보충완료만 있으면 추가 시수 1이어야 합니다: %d", n)
	}

	// 방향 B(승인 시점): 신청 후 보충완료 표시가 생긴 경우(경쟁·기존 자료) 승인 거부, 대기 상태 유지
	subC := approveDiff("req-md-c", "8-3")
	if _, err := svc.SubmitRequest(makeup("req-md-mk-c", "8-3", subC)); err != nil {
		t.Fatalf("연결 보강 신청 실패: %v", err)
	}
	if err := store.SaveRecord("semester_debt_resolved", "debt-diffsub-"+subC, map[string]any{"id": "debt-diffsub-" + subC, "resolved": true}); err != nil {
		t.Fatalf("보충완료 표시 저장 실패: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions("req-md-mk-c", "t02", "이수업", true, "", true, "테스트"); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("수동 보충완료된 결손의 연결 보강 승인은 거부되어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-md-mk-c"); rec == nil || rec.Status != protocol.StatusStaging {
		t.Fatalf("거부된 승인은 대기 상태를 유지해야 합니다: %+v", rec)
	}

	// 기존 자료에 둘 다 있으면 원장은 보강 1건만 집계하고 겹침 건수를 알림(자료는 보존)
	subD := approveDiff("req-md-d", "8-4")
	legacy := makeup("req-md-mk-d", "8-4", subD)
	legacy.Status = protocol.StatusApproved
	if err := store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 보강 저장 실패: %v", err)
	}
	if err := store.SaveRecord("semester_debt_resolved", "debt-diffsub-"+subD, map[string]any{"id": "debt-diffsub-" + subD, "resolved": true}); err != nil {
		t.Fatalf("보충완료 표시 저장 실패: %v", err)
	}
	n, rep := added("8-4")
	if n != 1 || rep.Summary["linkedMakeupResolvedOverlapCount"] != 1 {
		t.Fatalf("이중 보충 자료는 1건만 집계하고 겹침 1건을 알려야 합니다: added=%d summary=%+v", n, rep.Summary)
	}
	if d := findDebt(rep, "debt-diffsub-"+subD); d == nil || d.Status != "RESOLVED" || len(d.LinkedMakeupIDs) != 1 {
		t.Fatalf("결손 항목의 보충완료 표시와 연결 보강 표시는 보존되어야 합니다: %+v", d)
	}
}
