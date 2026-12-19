package timetable

import (
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 승인된 수업 대체형 보강의 학기 말 여유 재확인(읽기 전용)
//
//   - 승인 뒤 학사일정(휴업일·행사)·정규 시간표·다른 변경이 확정되면 내어준 과목의 학기 말 예상 시수가
//     기준(편제 주당 시수 × 그 학기 기준 주수)보다 부족해지거나, 보강이 실제 시간표에 들어가지 못할(보류) 수 있습니다.
//   - 이 확인은 최신 확정 자료로 다시 계산해 상태만 알려 주며, 승인 상태·시간표·원장 계산은 바꾸지 않습니다.
//     조치(보강 취소·원수업 조정 등)는 일과계가 기존 화면에서 결정합니다.
//   - 판정: 보류 → HELD, 자동 계산 불가 → MANUAL, 예상(이 보강 포함) < 기준 → SHORTAGE, 그 밖 → OK.
//     승인 시 규칙(승인 전 예상 ≤ 기준이면 거부)과 같은 경계입니다.

// RecheckApprovedMakeupSurplus는 승인된 수업 대체형 보강 전체를 최신 자료로 다시 확인합니다.
func (s *Service) RecheckApprovedMakeupSurplus(today string) (protocol.MakeupSurplusRecheckReport, error) {
	report := protocol.MakeupSurplusRecheckReport{
		CheckedAt: time.Now().Format(time.RFC3339),
		Summary: map[string]int{"total": 0, protocol.MakeupRecheckOK: 0, protocol.MakeupRecheckShortage: 0,
			protocol.MakeupRecheckHeld: 0, protocol.MakeupRecheckManual: 0},
		Items: []protocol.MakeupSurplusRecheckItem{},
	}
	reqs, err := s.ListRequests()
	if err != nil {
		return report, err
	}
	var targets []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if IsMakeupReplaceRequest(rq) && rq.Status == protocol.StatusApproved {
			targets = append(targets, rq)
		}
	}
	if len(targets) == 0 {
		return report, nil
	}
	cells, err := s.ListCells()
	if err != nil {
		return report, err
	}
	teachers, err := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	if err != nil {
		return report, err
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	events, err := database.LoadCollection[protocol.SchoolEvent](s.store, "school_events")
	if err != nil {
		return report, err
	}
	school, _ := s.GetSchoolConfig()
	ledger, _ := s.GetSemesterLedgerConfig()
	frozen, err := s.loadFrozenHolds(reqs) // 원장·보류 목록과 같은 판정 기록 기준(overlay_hold_history.go)
	if err != nil {
		return report, err
	}
	held := heldMakeupIDsWith(cells, tMap, reqs, events, frozen)
	cache := projectionCache{}
	for _, rq := range targets {
		cls := strings.TrimSpace(rq.SourceCell.ClassName)
		if cls == "" {
			cls = strings.TrimSpace(rq.TargetCell.ClassName)
		}
		item := protocol.MakeupSurplusRecheckItem{
			RequestID: rq.ID, TargetDate: rq.TargetDate, Period: rq.TargetCell.Period, ClassName: cls,
			DonorSubject: strings.TrimSpace(rq.SourceCell.Subject), DonorTeachers: protocol.AllCellTeachers(rq.SourceCell),
			MakeupSubject: strings.TrimSpace(rq.TargetCell.Subject), MakeupTeachers: protocol.AllCellTeachers(rq.TargetCell),
			Past: makeupExecuted(rq, today), Reasons: []string{},
		}
		p := projectDonorSurplus(cache, school, ledger, rq.TargetDate, cls, rq.SourceCell.Grade, item.DonorSubject, cells, tMap, reqs, events, frozen)
		item.Semester, item.Weeks = p.Semester, p.Weeks
		if p.OK {
			projected, target, surplus := p.Projected, p.Target, p.Projected-p.Target
			item.ProjectedHours, item.TargetHours, item.SurplusHours = &projected, &target, &surplus
		} else if p.Reason != "" {
			item.Reasons = append(item.Reasons, p.Reason)
		}
		switch {
		case held[rq.ID]:
			item.Status = protocol.MakeupRecheckHeld
			item.Reasons = append([]string{"확정된 일정·시간표 변경과 겹쳐 실제 주차 시간표에 적용되지 못했습니다(보류, 원장 집계 제외)"}, item.Reasons...)
		case !p.OK:
			item.Status = protocol.MakeupRecheckManual
		case p.Projected < p.Target:
			item.Status = protocol.MakeupRecheckShortage
			item.Reasons = append(item.Reasons, "최신 확정 자료 기준으로 내어준 과목의 학기 말 예상 시수가 기준보다 부족합니다")
		default:
			item.Status = protocol.MakeupRecheckOK
		}
		report.Summary[item.Status]++
		report.Summary["total"]++
		report.Items = append(report.Items, item)
	}
	sort.Slice(report.Items, func(i, j int) bool {
		a, b := report.Items[i], report.Items[j]
		if a.TargetDate != b.TargetDate {
			return a.TargetDate < b.TargetDate
		}
		if a.Period != b.Period {
			return a.Period < b.Period
		}
		if a.ClassName != b.ClassName {
			return a.ClassName < b.ClassName
		}
		return a.RequestID < b.RequestID
	})
	return report, nil
}
