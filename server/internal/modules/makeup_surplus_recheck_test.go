package modules_test

import (
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestSemesterLedgerWeeksPerSemester는 학기별 기준 주수 저장·검증과 기존(공통 값만 있는) 설정 호환,
// 원장 목표 시수에 현재 학기 주수가 쓰이는지 실제 DB로 확인합니다.
func TestSemesterLedgerWeeksPerSemester(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	if err := store.SaveRecord("school_configs", "default", protocol.SchoolConfig{ID: "default", Semester: 2}); err != nil {
		t.Fatal(err)
	}
	// 기존 설정(학기별 값 없음)은 공통 주수를 그대로 적용
	if err := store.SaveRecord("semester_ledger_config", "default", protocol.SemesterLedgerConfig{ID: "default", TotalWeeks: 16, MinRatioPct: 90}); err != nil {
		t.Fatal(err)
	}
	cfg, _ := svc.GetSemesterLedgerConfig()
	if cfg.ActiveSemester != 2 || cfg.EffectiveWeeks != 16 || cfg.WeeksForSemester(1) != 16 {
		t.Fatalf("기존 공통 주수 호환 실패: %+v", cfg)
	}
	if _, err := svc.SaveSemesterLedgerConfig(protocol.SemesterLedgerConfig{TotalWeeks: 17, SemesterWeeks: map[int]int{3: 5}}); err == nil {
		t.Fatal("3학기 주수는 거부해야 합니다")
	}
	if _, err := svc.SaveSemesterLedgerConfig(protocol.SemesterLedgerConfig{TotalWeeks: 17, SemesterWeeks: map[int]int{1: 31}}); err == nil {
		t.Fatal("30주 초과는 거부해야 합니다")
	}
	saved, err := svc.SaveSemesterLedgerConfig(protocol.SemesterLedgerConfig{TotalWeeks: 17, SemesterWeeks: map[int]int{1: 0, 2: 3}, ActiveSemester: 1, EffectiveWeeks: 99})
	if err != nil {
		t.Fatal(err)
	}
	if saved.EffectiveWeeks != 3 || saved.WeeksForSemester(1) != 17 || len(saved.SemesterWeeks) != 1 {
		t.Fatalf("학기별 주수 저장 결과가 이상합니다: %+v", saved)
	}
	if err := store.SaveRecord("timetable_cells", "c1", protocol.TimetableCell{ID: "c1", ClassName: "9-1", Grade: 9, DayOfWeek: 1, Period: 1, Subject: "국어"}); err != nil {
		t.Fatal(err)
	}
	report, err := svc.CalculateSemesterLedger()
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range report.Rows {
		if row.ClassName == "9-1" && row.Subject == "국어" && row.TargetHours != 3 {
			t.Fatalf("원장 목표 시수는 현재(2학기) 주수 3주를 써야 합니다: %+v", row)
		}
	}
}

// TestMakeupSurplusRecheckAfterScheduleChange는 승인된 수업 대체 보강이 이후 확정된 휴업일로
// 학기 말 여유 부족(SHORTAGE), 행사 충돌로 보류(HELD)로 표시되며 승인 상태는 바뀌지 않는지 확인합니다.
func TestMakeupSurplusRecheckAfterScheduleChange(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	first, err := time.Parse("2006-01-02", futureMonday(2))
	if err != nil {
		t.Fatal(err)
	}
	date := func(n int) string { return first.AddDate(0, 0, n).Format("2006-01-02") }
	cfg := protocol.SchoolConfig{ID: "default", Semester: 1, Semester1Start: date(0), Semester1End: date(14), CurriculumSubjects: []protocol.CurriculumSubject{{Subject: "국어", GradeHours: map[int]int{9: 1}}}}
	for _, item := range []struct {
		collection, id string
		value          any
	}{
		{"school_configs", "default", cfg},
		{"semester_ledger_config", "default", protocol.SemesterLedgerConfig{ID: "default", TotalWeeks: 17, SemesterWeeks: map[int]int{1: 2}}},
		{"teachers", "donor", protocol.Teacher{ID: "donor", Name: "원교사"}},
		{"teachers", "makeup", protocol.Teacher{ID: "makeup", Name: "보강교사"}},
		{"timetable_cells", "lesson", protocol.TimetableCell{ID: "lesson", ClassName: "9-77", Grade: 9, DayOfWeek: 1, Period: 1, Subject: "국어", TeacherID: "donor"}},
	} {
		if err := store.SaveRecord(item.collection, item.id, item.value); err != nil {
			t.Fatal(err)
		}
	}
	if r, _ := svc.RecheckApprovedMakeupSurplus(date(0)); r.Summary["total"] != 0 || len(r.Items) != 0 {
		t.Fatalf("승인 보강이 없으면 빈 결과여야 합니다: %+v", r)
	}
	req, err := svc.SubmitRequestAs(protocol.TimetableChangeRequest{ID: "recheck-a", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: date(7), RequesterID: "makeup", RequesterName: "보강교사", TargetCell: protocol.TimetableCell{ClassName: "9-77", Period: 1, Subject: "수학", TeacherID: "makeup"}}, true)
	if err != nil {
		t.Fatal(err)
	}
	input := &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "여유 확인"}
	if _, err := svc.CommitRequestFull(req.ID, "admin", "담당자", true, "", true, "구두 합의", nil, input); err != nil {
		t.Fatalf("승인 실패: %v", err)
	}
	check := func(wantStatus string, wantProjected int) protocol.MakeupSurplusRecheckItem {
		t.Helper()
		r, err := svc.RecheckApprovedMakeupSurplus(date(0))
		if err != nil {
			t.Fatal(err)
		}
		if len(r.Items) != 1 || r.Summary[wantStatus] != 1 || r.Summary["total"] != 1 {
			t.Fatalf("재확인 결과가 이상합니다(기대 %s): %+v", wantStatus, r)
		}
		it := r.Items[0]
		if it.Status != wantStatus || it.Semester != 1 || it.Weeks != 2 || it.DonorSubject != "국어" || it.MakeupSubject != "수학" || it.Past {
			t.Fatalf("항목 값이 이상합니다: %+v", it)
		}
		if wantProjected >= 0 && (it.ProjectedHours == nil || *it.ProjectedHours != wantProjected || *it.TargetHours != 2 || *it.SurplusHours != wantProjected-2) {
			t.Fatalf("예상 시수 기대 %d: %+v", wantProjected, it)
		}
		return it
	}
	check(protocol.MakeupRecheckOK, 2) // 3회 중 1회를 내어줘 2시간 = 기준 2시간

	// 승인 뒤 학기 마지막 월요일이 휴업일로 확정 → 1시간 < 기준 2시간
	holiday := protocol.SchoolEvent{ID: "ev-holiday", Title: "재량휴업", EventDate: date(14), Status: protocol.StatusApproved, LinkType: protocol.EventLinkHoliday}
	if err := store.SaveRecord("school_events", holiday.ID, holiday); err != nil {
		t.Fatal(err)
	}
	if it := check(protocol.MakeupRecheckShortage, 1); len(it.Reasons) == 0 {
		t.Fatal("부족 사유가 있어야 합니다")
	}

	// 보강 날짜 1교시에 학급 행사 확정 → 실제 시간표에 들어가지 못해 보류
	block := protocol.SchoolEvent{ID: "ev-block", Title: "현장체험", EventDate: date(7), Status: protocol.StatusApproved, LinkType: protocol.EventLinkClassBlock, TargetClasses: []string{"9-77"}}
	if err := store.SaveRecord("school_events", block.ID, block); err != nil {
		t.Fatal(err)
	}
	check(protocol.MakeupRecheckHeld, -1)

	// 읽기 전용: 승인 상태는 그대로
	reqs, _ := svc.ListRequests()
	for _, rq := range reqs {
		if rq.ID == req.ID && rq.Status != protocol.StatusApproved {
			t.Fatalf("재확인이 승인 상태를 바꾸면 안 됩니다: %s", rq.Status)
		}
	}
}
