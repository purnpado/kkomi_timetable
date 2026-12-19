package timetable

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// makeupReplaceCandidateMaxDays는 수업 대체형 보강 후보를 한 번에 찾는 최대 기간(일)입니다.
const makeupReplaceCandidateMaxDays = 62

// FindMakeupReplaceCandidates는 보강 교사(teacherID)의 공강 시간과 대상 학급(className)의 실제 원수업이 겹치는
// 수업 대체형 보강 후보를 날짜·교시순으로 돌려줍니다. 신청·승인과 같은 검증(replaceLessonConflict)을 씁니다.
//   - 기간은 fromDate~toDate(YYYY-MM-DD, 최대 62일)이며 평일만 봅니다. subject를 주면 그 과목 원수업은 제외합니다.
//   - 내어줄 과목의 여유 시수는 산정하지 않습니다(SurplusBasis=MANUAL, 추정값 없음).
func (s *Service) FindMakeupReplaceCandidates(teacherID, className, subject, fromDate, toDate string) ([]protocol.MakeupReplaceCandidate, error) {
	teacherID, className, subject = strings.TrimSpace(teacherID), strings.TrimSpace(className), strings.TrimSpace(subject)
	if teacherID == "" || className == "" {
		return nil, fmt.Errorf("보강 교사(teacherId)와 대상 학급(className)이 필요합니다")
	}
	from, err := time.Parse("2006-01-02", strings.TrimSpace(fromDate))
	if err != nil {
		return nil, fmt.Errorf("시작일(from) 형식이 올바르지 않습니다: %q", fromDate)
	}
	to, err := time.Parse("2006-01-02", strings.TrimSpace(toDate))
	if err != nil {
		return nil, fmt.Errorf("종료일(to) 형식이 올바르지 않습니다: %q", toDate)
	}
	if to.Before(from) || to.Sub(from) > time.Duration(makeupReplaceCandidateMaxDays)*24*time.Hour {
		return nil, fmt.Errorf("후보 조회 기간은 시작일부터 최대 %d일입니다", makeupReplaceCandidateMaxDays)
	}
	baseCells, err := s.ListCells()
	if err != nil {
		return nil, err
	}
	teachers, err := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	if err != nil {
		return nil, err
	}
	reqs, err := s.ListRequests()
	if err != nil {
		return nil, err
	}
	events, err := database.LoadCollection[protocol.SchoolEvent](s.store, "school_events")
	if err != nil {
		return nil, err
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	frozen, err := s.loadFrozenHolds(reqs) // 시간표 조회·승인 검증과 같은 판정 기록 기준(overlay_hold_history.go)
	if err != nil {
		return nil, err
	}
	pending := map[string][]string{}
	for _, rq := range reqs {
		if IsMakeupReplaceRequest(rq) && rq.Status == protocol.StatusStaging {
			key := fmt.Sprintf("%s|%s|%d", rq.TargetDate, rq.TargetCell.ClassName, rq.TargetCell.Period)
			pending[key] = append(pending[key], rq.ID)
		}
	}
	// 학기 설정과 편제가 완전하고 조회 기간이 한 학기 안에 있을 때만 예상 시수를 표시합니다(기준 주수는 그 학기 값).
	school, _ := s.GetSchoolConfig()
	ledgerConfig, _ := s.GetSemesterLedgerConfig()
	fromSem, _, _, fromOK := semesterWindow(school, fromDate)
	toSem, _, _, toOK := semesterWindow(school, toDate)
	projectionOK := fromOK && toOK && fromSem == toSem
	cache := projectionCache{}
	out := []protocol.MakeupReplaceCandidate{}
	weeks := map[string][]protocol.TimetableCell{}
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		wd := int(d.Weekday())
		if wd < 1 || wd > 5 {
			continue
		}
		date := d.Format("2006-01-02")
		mon := NormalizeMonday(date)
		week, ok := weeks[mon]
		if !ok {
			week = buildEffectiveWeekCells(mon, baseCells, tMap, reqs, events, frozen)
			weeks[mon] = week
		}
		periods := map[int]bool{}
		for _, c := range week {
			if c.LessonDate == date && c.ClassName == className {
				periods[c.Period] = true
			}
		}
		for p := range periods {
			probeSubject := subject
			if probeSubject == "" {
				probeSubject = "\x00" // 과목 미지정: 같은 과목 제외 판정을 하지 않음
			}
			probe := protocol.TimetableChangeRequest{
				RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: date,
				TargetCell: protocol.TimetableCell{ClassName: className, Period: p, Subject: probeSubject, TeacherID: teacherID},
			}
			orig, reason := replaceLessonConflict(probe, week)
			if reason != "" {
				continue
			}
			ids := pending[fmt.Sprintf("%s|%s|%d", date, className, p)]
			if ids == nil {
				ids = []string{}
			}
			candidate := protocol.MakeupReplaceCandidate{
				Date: date, DayOfWeek: wd, Period: p, ClassName: className, Lesson: orig,
				DonorTeacherIDs: protocol.AllCellTeachers(orig), SurplusBasis: protocol.MakeupSurplusBasisManual, PendingRequests: ids,
			}
			if projectionOK {
				if p := projectDonorSurplus(cache, school, ledgerConfig, date, className, orig.Grade, orig.Subject, baseCells, tMap, reqs, events, frozen); p.OK {
					value, target, surplus := p.Projected, p.Target, p.Projected-p.Target
					candidate.ProjectedHours, candidate.TargetHours, candidate.SurplusHours = &value, &target, &surplus
					candidate.SurplusBasis = protocol.MakeupSurplusBasisProjected
				}
			}
			out = append(out, candidate)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Date != out[j].Date {
			return out[i].Date < out[j].Date
		}
		return out[i].Period < out[j].Period
	})
	return out, nil
}

// annotateReplaceMakeups는 학기 원장에 수업 대체형 보강으로 내어준 원수업의 예정·실시 건수를 덧붙입니다.
// 내어준 과목·교사의 시수 차감 기준이 미확정이므로 BlockedHours·ActualHours 등 기존 계산은 바꾸지 않습니다.
// (보강 과목의 추가 시수는 기존 보강과 같이 ledger.go에서 AddedHours로 집계됩니다.)
func annotateReplaceMakeups(rows []protocol.SemesterLedgerRow, summary map[string]int, reqs []protocol.TimetableChangeRequest, include bool, today string) {
	summary["replaceMakeupDonatedPlannedCount"] = 0
	summary["replaceMakeupDonatedDoneCount"] = 0
	if !include {
		return
	}
	rowIdx := make(map[[2]string]int, len(rows))
	for i, r := range rows {
		rowIdx[[2]string{r.ClassName, r.Subject}] = i
	}
	for _, mk := range reqs {
		if !IsMakeupReplaceRequest(mk) || mk.Status != protocol.StatusApproved {
			continue
		}
		done := makeupExecuted(mk, today)
		key := "replaceMakeupDonatedPlannedCount"
		if done {
			key = "replaceMakeupDonatedDoneCount"
		}
		summary[key]++
		i, ok := rowIdx[[2]string{strings.TrimSpace(mk.SourceCell.ClassName), strings.TrimSpace(mk.SourceCell.Subject)}]
		if !ok {
			continue
		}
		if done {
			rows[i].DonatedDoneHours++
		} else {
			rows[i].DonatedPlannedHours++
		}
	}
}
