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

// TestMakeupReplaceGuards는 수업 대체형 보강 검토에서 발견된 위험을 재현·회귀 검증합니다.
//   - 승인된 보강을 다른 일회성 변경(일일 대강·주차교환·일회성 맞교환)이 덮거나 무시하면 승인을 거부(기존 자료 보존)
//   - 승인 뒤 행사로 실제 보강 적용이 보류되면 원장에서 보강 실시·추가 시수·내어준 건수로 집계하지 않고 보류로 표시
//   - 승인 알림은 내어준 교사·보강 교사 역할을 바르게 표시
func TestMakeupReplaceGuards(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	var mu sync.Mutex
	var approvedMsgs []protocol.DomainEvent
	bus.Subscribe(protocol.EventTimetableApproved, func(e protocol.DomainEvent) {
		mu.Lock()
		approvedMsgs = append(approvedMsgs, e)
		mu.Unlock()
	})
	kor := protocol.Teacher{ID: "t-mg-kor", Name: "가국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-mg-mth", Name: "나수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-mg-sci", Name: "다과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-mg-eng", Name: "라영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-mg-1", DayOfWeek: 1, Period: 1, ClassName: "8-1", Grade: 8, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-mg-2", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-mg-3", DayOfWeek: 1, Period: 3, ClassName: "8-1", Grade: 8, Subject: "영어", TeacherID: eng.ID},
		{ID: "c-mg-4", DayOfWeek: 1, Period: 4, ClassName: "8-1", Grade: 8, Subject: "수학", TeacherID: mth.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	mon := futureMonday(2)
	surplus := &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "과학 여유 확인"}

	// 0. 일과계 대리 신청 → 예외 승인: 2교시 과학(다과학) → 수학(나수학)
	mk, err := svc.SubmitRequestAs(protocol.TimetableChangeRequest{
		ID: "req-mg-mk", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: mon,
		RequesterID: "t02", RequesterName: "이수업", Reason: "수학 시수 확보",
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Period: 2, Subject: "수학", TeacherID: mth.ID},
	}, true)
	if err != nil {
		t.Fatalf("보강 신청 실패: %v", err)
	}
	if _, err := svc.CommitRequestFull(mk.ID, "t02", "이수업", true, "", true, "구두 합의", nil, surplus); err != nil {
		t.Fatalf("보강 승인 실패: %v", err)
	}

	// 1. 승인 알림: 내어준 교사(다과학)와 보강 교사(나수학)의 역할이 바르게 표시되어야 함
	mu.Lock()
	var msg string
	for _, e := range approvedMsgs {
		if rq, ok := e.Payload.(protocol.TimetableChangeRequest); ok && rq.ID == mk.ID {
			msg = e.Title + " " + e.Message
		}
	}
	mu.Unlock()
	if !strings.Contains(msg, "내어준 교사 "+sci.Name) || !strings.Contains(msg, "보강 교사 "+mth.Name) || strings.Contains(msg, "수학(다과학)") {
		t.Fatalf("승인 알림에 내어준 교사·보강 교사 역할이 표시되어야 합니다: %q", msg)
	}

	// 2. 다른 일회성 변경이 승인된 보강을 덮거나 무시하면 승인 거부(대기 유지)
	conflicting := map[string]protocol.TimetableChangeRequest{
		// 원수업 교사가 이미 내어준 수업의 일일 대강을 신청 → 보강 수업을 덮어씀
		"일일 대강": {ID: "req-mg-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: mon, SourceDate: mon,
			RequesterID: sci.ID, RequesterName: sci.Name, PartnerID: kor.ID, PartnerName: kor.Name, PartnerAgreed: true, Reason: "출장",
			SourceCell: protocol.TimetableCell{ID: "c-mg-2", ClassName: "8-1", Period: 2, DayOfWeek: 1, Subject: "과학", TeacherID: sci.ID}},
		// 보강 자리를 다른 주 수업과 맞바꿈 → 보강 수업을 덮어씀
		"주차교환": {ID: "req-mg-cw", RequestType: "CROSS_WEEK_SWAP", SourceDate: mon, TargetDate: futureMonday(3),
			RequesterID: eng.ID, RequesterName: eng.Name, PartnerAgreed: true, Reason: "주차교환",
			SourceCell: protocol.TimetableCell{ID: "c-mg-2", ClassName: "8-1", Period: 2, DayOfWeek: 1, Subject: "과학", TeacherID: sci.ID},
			TargetCell: protocol.TimetableCell{ID: "c-mg-3", ClassName: "8-1", Period: 3, DayOfWeek: 1, Subject: "영어", TeacherID: eng.ID}},
		// 이미 보강으로 바뀐 원수업(c-mg-2)을 일회성 맞교환 → 교환이 조용히 무시됨
		"일회성 맞교환": {ID: "req-mg-swap", RequestType: "SWAP", Scope: "DATE_ONLY", SourceDate: mon, TargetDate: mon,
			RequesterID: sci.ID, RequesterName: sci.Name, PartnerID: eng.ID, PartnerName: eng.Name, PartnerAgreed: true, Reason: "교환",
			SourceCell: protocol.TimetableCell{ID: "c-mg-2", ClassName: "8-1", Period: 2, DayOfWeek: 1, Subject: "과학", TeacherID: sci.ID},
			TargetCell: protocol.TimetableCell{ID: "c-mg-3", ClassName: "8-1", Period: 3, DayOfWeek: 1, Subject: "영어", TeacherID: eng.ID}},
	}
	for name, rq := range conflicting {
		saved, err := svc.SubmitRequestAs(rq, true)
		if err != nil {
			t.Fatalf("%s 신청 실패: %v", name, err)
		}
		if _, err := svc.CommitRequestFull(saved.ID, "t02", "이수업", true, "", true, "확인", nil, nil); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
			t.Fatalf("%s: 승인된 보강을 덮거나 무시하는 일회성 변경은 거부되어야 합니다: %v", name, err)
		}
		if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", saved.ID); rec == nil || rec.Status != protocol.StatusStaging {
			t.Fatalf("%s: 거부된 승인은 대기 상태로 보존되어야 합니다: %+v", name, rec)
		}
	}
	// 보강과 무관한 일회성 대강(3교시)은 그대로 승인(회귀 확인)
	other, err := svc.SubmitRequestAs(protocol.TimetableChangeRequest{ID: "req-mg-sub3", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: mon, SourceDate: mon,
		RequesterID: eng.ID, RequesterName: eng.Name, PartnerID: kor.ID, PartnerName: kor.Name, PartnerAgreed: true, Reason: "연수",
		SourceCell: protocol.TimetableCell{ID: "c-mg-3", ClassName: "8-1", Period: 3, DayOfWeek: 1, Subject: "영어", TeacherID: eng.ID}}, true)
	if err != nil {
		t.Fatalf("무관한 대강 신청 실패: %v", err)
	}
	if _, err := svc.CommitRequestFull(other.ID, "t02", "이수업", true, "", false, "", nil, nil); err != nil {
		t.Fatalf("보강과 무관한 일회성 대강은 승인되어야 합니다: %v", err)
	}
	week, _ := svc.ListWeekCells(mon)
	if p2 := cellsAt(week, mon, "8-1", 2); len(p2) != 1 || p2[0].Subject != "수학" || p2[0].TeacherID != mth.ID {
		t.Fatalf("승인된 보강은 그대로 유지되어야 합니다: %+v", p2)
	}

	// 3. 적용 중일 때 원장: 보강 과목 추가 1, 내어준 원수업 예정 1, 보류 0
	applied, _ := svc.CalculateSemesterLedger()
	mthApplied, _ := ledgerRow(applied, "8-1", "수학")
	sciApplied, _ := ledgerRow(applied, "8-1", "과학")
	if sciApplied.DonatedPlannedHours != 1 || mthApplied.HeldMakeupHours != 0 || applied.Summary["makeupHeldCount"] != 0 {
		t.Fatalf("적용 중 보강의 원장 표시가 잘못되었습니다: mth=%+v sci=%+v", mthApplied, sciApplied)
	}

	// 4. 승인 뒤 행사가 확정되어 실제 보강 적용이 보류되면 원장에 실시·추가 시수로 집계하지 않음(자료 보존)
	ev := protocol.SchoolEvent{ID: "ev-mg", Title: "현장체험", EventDate: mon, StartPeriod: 1, EndPeriod: 7,
		TargetClasses: []string{"8-1"}, LinkType: protocol.EventLinkClassBlock, Status: protocol.StatusApproved}
	if err := store.SaveRecord("school_events", ev.ID, ev); err != nil {
		t.Fatalf("행사 저장 실패: %v", err)
	}
	held, _ := svc.CalculateSemesterLedger()
	mthHeld, _ := ledgerRow(held, "8-1", "수학")
	sciHeld, _ := ledgerRow(held, "8-1", "과학")
	if mthHeld.AddedHours != mthApplied.AddedHours-1 || mthHeld.HeldMakeupHours != 1 || sciHeld.DonatedPlannedHours != 0 || sciHeld.DonatedDoneHours != 0 {
		t.Fatalf("보류된 보강은 추가 시수·내어준 건수에서 빠지고 보류로 표시되어야 합니다: before=%+v after=%+v sci=%+v", mthApplied, mthHeld, sciHeld)
	}
	if len(held.HeldMakeupIDs) != 1 || held.HeldMakeupIDs[0] != mk.ID || held.Summary["makeupHeldCount"] != 1 || held.Summary["replaceMakeupDonatedPlannedCount"] != 0 || held.Summary["makeupPlannedCount"] != applied.Summary["makeupPlannedCount"]-1 {
		t.Fatalf("원장 요약에서 보류 보강은 예정·실시가 아닌 보류로 집계되어야 합니다: %+v", held.Summary)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", mk.ID); rec == nil || rec.Status != protocol.StatusApproved {
		t.Fatalf("보류된 보강 자료도 승인 상태로 보존되어야 합니다: %+v", rec)
	}
}
