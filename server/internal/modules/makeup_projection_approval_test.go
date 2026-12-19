package modules_test

import (
	"errors"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

func TestMakeupProjectedSurplusRecheckedOnApproval(t *testing.T) {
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
	request := func(id, d string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{ID: id, RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: d, RequesterID: "makeup", RequesterName: "보강교사", TargetCell: protocol.TimetableCell{ClassName: "9-77", Period: 1, Subject: "수학", TeacherID: "makeup"}}
	}
	a, err := svc.SubmitRequestAs(request("projection-a", date(0)), true)
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.SubmitRequestAs(request("projection-b", date(7)), true)
	if err != nil {
		t.Fatal(err)
	}
	input := &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "여유 확인"}
	commit := func(id string) error {
		_, e := svc.CommitRequestFull(id, "admin", "담당자", true, "", true, "구두 합의", nil, input)
		return e
	}
	if err := commit(a.ID); err != nil {
		t.Fatalf("첫 보강 승인 실패: %v", err)
	}
	if err := commit(b.ID); !errors.Is(err, timetable.ErrMakeupSurplusConfirmRequired) {
		t.Fatalf("같은 여유를 재사용하면 거부해야 합니다: %v", err)
	}
	cfg.CurriculumSubjects[0].GradeHours[9] = 2
	if err := store.SaveRecord("school_configs", "default", cfg); err != nil {
		t.Fatal(err)
	}
	if err := commit(b.ID); !errors.Is(err, timetable.ErrMakeupSurplusConfirmRequired) {
		t.Fatalf("변경된 기준을 재검증해야 합니다: %v", err)
	}
}
