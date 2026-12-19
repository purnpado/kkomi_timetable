package timetable

import (
	"kkomi-timetable/pkg/protocol"
	"testing"
)

func TestCurriculumTargetHours(t *testing.T) {
	cfg := protocol.SchoolConfig{Semester: 1, CurriculumSubjects: []protocol.CurriculumSubject{{Subject: "수학", GradeHours: map[int]int{1: 3}}}}
	if n, ok := curriculumTargetHours(cfg, 1, 1, 17, "수학"); !ok || n != 51 {
		t.Fatalf("기준 시수 = %d, 확인 = %v", n, ok)
	}
	if _, ok := curriculumTargetHours(cfg, 2, 1, 17, "수학"); ok {
		t.Fatal("다른 학기 편제를 추정하면 안 됩니다")
	}
	cfg.CurriculumSubjects = append(cfg.CurriculumSubjects, cfg.CurriculumSubjects[0])
	if _, ok := curriculumTargetHours(cfg, 1, 1, 17, "수학"); ok {
		t.Fatal("중복 과목을 임의로 고르면 안 됩니다")
	}
}
