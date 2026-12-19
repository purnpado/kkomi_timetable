package timetable

import (
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// curriculumTargetHours는 해당 학기의 편제 주당 시수와 학교의 기준 주수로 목표를 계산합니다.
// 편제에 과목이 없거나 중복되면 임의로 판단하지 않습니다.
func curriculumTargetHours(cfg protocol.SchoolConfig, semester, grade, weeks int, subject string) (int, bool) {
	if (semester != 1 && semester != 2) || grade < 1 || weeks < 1 || strings.TrimSpace(subject) == "" {
		return 0, false
	}
	subjects, ok := cfg.SemesterCurriculums[semester]
	if !ok {
		if cfg.Semester != semester {
			return 0, false
		}
		subjects = cfg.CurriculumSubjects
	}
	found, hours := false, 0
	for _, item := range subjects {
		if strings.TrimSpace(item.Subject) != strings.TrimSpace(subject) {
			continue
		}
		h, exists := item.GradeHours[grade]
		if found || !exists || h <= 0 {
			return 0, false
		}
		found, hours = true, h
	}
	if !found {
		return 0, false
	}
	return hours * weeks, true
}

// projectedClassHours는 확정 변경과 학사일정을 반영한 평일 시간표를 학기 범위에서 셉니다.
// 대강의 교과 시수 인정 판정이 필요한 경우에는 잘못된 여유를 추천하지 않도록 계산을 보류합니다.
func projectedClassHours(start, end, className string, cells []protocol.TimetableCell, teachers map[string]protocol.Teacher, requests []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, breakStart, breakEnd string) (map[string]int, bool) {
	from, err := time.Parse("2006-01-02", start)
	if err != nil {
		return nil, false
	}
	to, err := time.Parse("2006-01-02", end)
	if err != nil || to.Before(from) || to.Sub(from) > 240*24*time.Hour {
		return nil, false
	}
	if (breakStart == "") != (breakEnd == "") || (breakStart != "" && (breakStart > breakEnd || !validProjectionDate(breakStart) || !validProjectionDate(breakEnd))) {
		return nil, false
	}
	for _, req := range requests {
		if req.Status != protocol.StatusApproved {
			continue
		}
		if isSubstitutionType(req.RequestType) && (req.SourceCell.ClassName == className || req.TargetCell.ClassName == className) {
			return nil, false
		}
	}
	result := map[string]int{}
	weeks := map[string][]protocol.TimetableCell{}
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		if d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
			continue
		}
		date := d.Format("2006-01-02")
		if breakStart != "" && date >= breakStart && date <= breakEnd {
			continue
		}
		monday := NormalizeMonday(date)
		week, ok := weeks[monday]
		if !ok {
			week = buildEffectiveWeekCells(monday, cells, teachers, requests, events)
			weeks[monday] = week
		}
		for _, cell := range week {
			if cell.LessonDate == date && cell.ClassName == className && cell.BlockedBy == "" && strings.TrimSpace(cell.Subject) != "" {
				result[cell.Subject]++
			}
		}
	}
	return result, true
}

func validProjectionDate(date string) bool {
	_, err := time.Parse("2006-01-02", date)
	return err == nil
}
