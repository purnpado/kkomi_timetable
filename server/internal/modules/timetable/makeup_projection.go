package timetable

import (
	"fmt"
	"kkomi-timetable/server/internal/database"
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
// frozen은 판정 기록으로 확정된 대강·교환 보류(overlay_hold_history.go)로, 시간표 조회와 같은 주차 시간표를 셉니다.
func projectedClassHours(start, end, className string, cells []protocol.TimetableCell, teachers map[string]protocol.Teacher, requests []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, breakStart, breakEnd string, frozen map[string]protocol.OverlayHold) (map[string]int, bool) {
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
	// 주간 오버레이는 행사당 앞 60일만 펼칩니다. 범위를 넘는 행사는 안전하게 수동 확인으로 전환합니다.
	for _, event := range events {
		if event.Status != protocol.StatusApproved || !protocol.EventOverlapsRange(event, start, end) {
			continue
		}
		if event.LinkType != protocol.EventLinkHoliday && event.LinkType != protocol.EventLinkClassBlock && event.LinkType != protocol.EventLinkDaySwap {
			continue
		}
		begin, e1 := time.Parse("2006-01-02", event.EventDate)
		finish, e2 := time.Parse("2006-01-02", protocol.EventEndDate(event))
		if e1 != nil || e2 != nil || finish.Sub(begin) >= 60*24*time.Hour {
			return nil, false
		}
	}
	for _, req := range requests {
		if req.Status != protocol.StatusApproved {
			continue
		}
		if isSubstitutionType(req.RequestType) && (req.SourceCell.ClassName == className || req.TargetCell.ClassName == className) {
			date := strings.TrimSpace(req.SourceDate)
			if date == "" {
				date = strings.TrimSpace(req.TargetDate)
			}
			if !validProjectionDate(date) || (date >= start && date <= end) {
				return nil, false
			}
		}
	}
	// 분반·중복 수업은 학급 단위 편제와 일대일로 연결할 수 없습니다.
	// 기본 시간표의 학년이 비어 있으면 학급명에서 보정해 행사 적용이 누락되지 않게 합니다.
	projectCells := append([]protocol.TimetableCell(nil), cells...)
	for i := range projectCells {
		if projectCells[i].Grade == 0 {
			projectCells[i].Grade = parseGrade(projectCells[i].ClassName, 0)
			if projectCells[i].ClassName == className && projectCells[i].Grade == 0 {
				return nil, false
			}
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
			week = buildEffectiveWeekCells(monday, projectCells, teachers, requests, events, frozen)
			weeks[monday] = week
		}
		slots := map[int]bool{}
		for _, cell := range week {
			if cell.LessonDate == date && cell.ClassName == className {
				if slots[cell.Period] || cell.ElectiveGroup != "" {
					return nil, false
				}
				slots[cell.Period] = true
				// 미실시로 정정된 수업 대체 보강의 원수업은 실제 진행 여부가 미확정이라 자동 계산하지 않습니다(수동 확인)
				if strings.Contains(cell.ChangeNote, "[보강 표시 보류]") || cell.LessonUncertain {
					return nil, false
				}
			}
			// 일과계가 미실시로 확인한 원수업(LessonNotHeld)은 실시하지 않은 수업이므로 세지 않습니다(makeup_source_confirm.go)
			if cell.LessonDate == date && cell.ClassName == className && !cell.LessonNotHeld && projectionCountsCell(cell, events) && strings.TrimSpace(cell.Subject) != "" {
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

// projectionCountsCell은 수업으로 인정되는 행사 블록은 시수에서 제외하지 않습니다.
func projectionCountsCell(cell protocol.TimetableCell, events []protocol.SchoolEvent) bool {
	if cell.BlockedBy == "" {
		return true
	}
	matched := false
	for _, ev := range events {
		if !protocol.EventBlocksClasses(ev) || !protocol.EventCoversDate(ev, cell.LessonDate) || !matchesEventTarget(ev, parseGrade(cell.ClassName, cell.Grade), cell.ClassName) {
			continue
		}
		if ev.StartPeriod != 0 && (cell.Period < ev.StartPeriod || cell.Period > ev.EndPeriod) {
			continue
		}
		matched = true
		if ev.LinkType == protocol.EventLinkHoliday || !ev.IsCountsAsClass() {
			return false
		}
	}
	return matched
}

// donorSurplusProjection은 학급·과목의 학기 말 예상 시수와 기준 시수(편제 주당 시수 × 그 학기 기준 주수)를 계산합니다.
// 날짜가 속한 학기를 학교 설정 기간으로 찾고, 계산할 수 없으면 사유와 함께 ok=false를 돌려줍니다.
type donorSurplusProjection struct {
	Semester, Weeks   int
	Projected, Target int
	Reason            string
	OK                bool
}

// projectionCache는 같은 학기·학급의 예상 시수 계산을 한 번만 하도록 보관합니다(학급 단위 결과라 과목과 무관).
type projectionCache map[string]projectionResult

type projectionResult struct {
	counts map[string]int
	ok     bool
}

func projectDonorSurplus(cache projectionCache, cfg protocol.SchoolConfig, ledger protocol.SemesterLedgerConfig, date, className string, grade int, subject string, cells []protocol.TimetableCell, teachers map[string]protocol.Teacher, requests []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, frozen map[string]protocol.OverlayHold) donorSurplusProjection {
	sem, start, end, ok := semesterWindow(cfg, date)
	if !ok {
		return donorSurplusProjection{Reason: "보강 날짜가 학교 설정의 학기 기간 밖이거나 학기 기간이 입력되지 않았습니다"}
	}
	out := donorSurplusProjection{Semester: sem, Weeks: ledger.WeeksForSemester(sem)}
	target, ok := curriculumTargetHours(cfg, sem, parseGrade(className, grade), out.Weeks, subject)
	if !ok {
		out.Reason = fmt.Sprintf("%d학기 편제에서 %s 과목의 주당 시수를 하나로 정할 수 없습니다", sem, subject)
		return out
	}
	key := start + "|" + end + "|" + className
	res, cached := cache[key]
	if !cached {
		res.counts, res.ok = projectedClassHours(start, end, className, cells, teachers, requests, events, cfg.WinterBreakStart, cfg.WinterBreakEnd, frozen)
		if cache != nil {
			cache[key] = res
		}
	}
	counts := res.counts
	if !res.ok {
		out.Target = target
		out.Reason = "대강·분반·보류 보강·장기 행사 등으로 학기 말 예상 시수를 자동 계산할 수 없습니다"
		return out
	}
	out.Projected, out.Target, out.OK = counts[strings.TrimSpace(subject)], target, true
	return out
}

// checkProjectedSurplusTx는 승인 시 확정된 최신 자료로 여유를 다시 계산합니다.
// 승인 전 예상 시수(이 보강 미포함)가 기준 이하이면 내어주고 나서 부족해지므로 거부합니다.
// 기준 자료가 부족하면 기존 일과계 수동 확인을 유지합니다.
func checkProjectedSurplusTx(tx *database.TxStore, req protocol.TimetableChangeRequest) error {
	if !IsMakeupReplaceRequest(req) {
		return nil
	}
	cfg := loadSchoolConfigTx(tx)
	if _, _, _, ok := semesterWindow(cfg, req.TargetDate); !ok {
		return nil
	}
	ledger, err := loadLedgerConfigTx(tx)
	if err != nil {
		return err
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return err
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return err
	}
	requests, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return err
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return err
	}
	byID := map[string]protocol.Teacher{}
	for _, t := range teachers {
		byID[t.ID] = t
	}
	frozen, err := loadFrozenHoldsTx(tx, requests) // 후보 조회와 같은 판정 기록 기준
	if err != nil {
		return err
	}
	p := projectDonorSurplus(nil, cfg, ledger, req.TargetDate, req.SourceCell.ClassName, req.SourceCell.Grade, req.SourceCell.Subject, cells, byID, requests, events, frozen)
	if p.OK && p.Projected <= p.Target {
		return fmt.Errorf("%w: %s 과목의 학기 말 예상 시수 %d시간이 기준 %d시간(%d학기 %d주) 이하여서 수업을 내어줄 여유가 없습니다", ErrMakeupSurplusConfirmRequired, req.SourceCell.Subject, p.Projected, p.Target, p.Semester, p.Weeks)
	}
	return nil
}
