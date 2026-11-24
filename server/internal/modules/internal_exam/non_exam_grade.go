package internal_exam

import (
	"fmt"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// regularClassBusyWindow는 정규수업 유지 학년의 수업으로 인해 교사가 감독에 참여할 수 없는 시각 구간입니다.
type regularClassBusyWindow struct {
	Period int
	Range  TimeRange
	Reason string
}

// resolveSpecSessionMode는 개별 스펙 또는 학년별 설정(GradeModes)에서 최종 운영 모드("EXAM"|"SELF_STUDY"|"REGULAR_CLASS")를 결정합니다.
func resolveSpecSessionMode(cfg protocol.ExamConfig, spec ExamPeriodSpec) string {
	m := strings.ToUpper(strings.TrimSpace(spec.SessionMode))
	if m == "SELF_STUDY" || m == "REGULAR_CLASS" || m == "EXAM" {
		return m
	}
	if cfg.GradeModes != nil {
		if gm := strings.ToUpper(strings.TrimSpace(cfg.GradeModes[spec.Grade])); gm == "SELF_STUDY" || gm == "REGULAR_CLASS" || gm == "EXAM" {
			return gm
		}
	}
	return "EXAM"
}

// collectRegularClassGrades는 정규수업 유지("REGULAR_CLASS")로 지정된 학년 집합을 수집합니다.
func collectRegularClassGrades(cfg protocol.ExamConfig, specs []ExamPeriodSpec) map[int]bool {
	out := make(map[int]bool)
	for g, mode := range cfg.GradeModes {
		if strings.EqualFold(strings.TrimSpace(mode), "REGULAR_CLASS") {
			out[g] = true
		}
	}
	for _, sp := range specs {
		if strings.EqualFold(strings.TrimSpace(sp.SessionMode), "REGULAR_CLASS") {
			out[sp.Grade] = true
		}
	}
	return out
}

// buildRegularClassBusyMap은 정규수업 유지 학년의 당일 요일 정규 시간표(timetable_cells)와 일과시간(bell_schedule)을 조회해
// 해당 시간대에 수업 중인 교사들을 시험감독에서 자동 배제할 수 있는 시각 구간 맵(date -> teacherID -> []window)을 생성합니다.
func buildRegularClassBusyMap(
	store *database.Store,
	cfg protocol.ExamConfig,
	specs []ExamPeriodSpec,
) (map[string]map[string][]regularClassBusyWindow, int) {
	result := make(map[string]map[string][]regularClassBusyWindow)
	if store == nil {
		return result, 0
	}
	regGrades := collectRegularClassGrades(cfg, specs)
	if len(regGrades) == 0 {
		return result, 0
	}

	cells, _ := database.LoadCollection[protocol.TimetableCell](store, "timetable_cells")
	if len(cells) == 0 {
		return result, 0
	}
	bells, _ := database.LoadCollection[protocol.BellPeriod](store, "bell_schedule")
	bellByPeriod := make(map[int]TimeRange)
	for _, b := range bells {
		if !b.IsBreak && b.Period > 0 {
			bellByPeriod[b.Period] = ResolveTimeRange(b.StartTime, b.EndTime, 0)
		}
	}

	dates := collectExamDates(cfg, specs)
	excludedCount := 0
	for _, d := range dates {
		parsed, err := time.Parse("2006-01-02", d)
		if err != nil {
			continue
		}
		wd := int(parsed.Weekday())
		if wd < 1 || wd > 5 {
			continue
		}
		for _, c := range cells {
			if c.DayOfWeek != wd || !regGrades[c.Grade] {
				continue
			}
			tr := bellByPeriod[c.Period]
			reason := fmt.Sprintf("%d학년 정규수업 유지(%s %s %d교시)", c.Grade, c.ClassName, c.Subject, c.Period)
			tIDs := []string{c.TeacherID}
			tIDs = append(tIDs, c.CoTeacherIDs...)
			for _, tid := range tIDs {
				tid = strings.TrimSpace(tid)
				if tid == "" {
					continue
				}
				if result[d] == nil {
					result[d] = make(map[string][]regularClassBusyWindow)
				}
				result[d][tid] = append(result[d][tid], regularClassBusyWindow{
					Period: c.Period,
					Range:  tr,
					Reason: reason,
				})
				excludedCount++
			}
		}
	}
	return result, excludedCount
}

// isBusyByRegularClass는 특정 일자·교시·시각 구간에 교사가 정규수업 유지 학년 수업 중인지 판정합니다.
func isBusyByRegularClass(
	busyMap map[string]map[string][]regularClassBusyWindow,
	examDate, teacherID string,
	period int,
	tr TimeRange,
	bufferMin int,
) (bool, string) {
	if len(busyMap) == 0 {
		return false, ""
	}
	windows := busyMap[strings.TrimSpace(examDate)][teacherID]
	for _, w := range windows {
		if AreTimeSlotsConflicting("", w.Period, w.Range, "", period, tr, bufferMin) {
			return true, w.Reason
		}
	}
	return false, ""
}

// teacherMatchesSubjectAll은 주담당 과목(Subject)뿐 아니라 겸임과목(SubSubjects)까지 포함해 시험과목 일치 여부를 판정합니다.
func teacherMatchesSubjectAll(roomLabel, specSubject string, t protocol.Teacher) bool {
	if roomOrSpecMatchesTeacherSubject(roomLabel, specSubject, t.Subject) {
		return true
	}
	for _, sub := range t.SubSubjects {
		if roomOrSpecMatchesTeacherSubject(roomLabel, specSubject, sub) {
			return true
		}
	}
	return false
}
