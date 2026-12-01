package event_calendar

import (
	"fmt"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// sanitizeCompensatoryDates는 주말 체험학습 등에 연동할 대체 재량휴업일 날짜 목록을 검증·정규화합니다.
func sanitizeCompensatoryDates(raw []string) ([]string, error) {
	clean := make([]string, 0, len(raw))
	seen := map[string]bool{}
	for _, rawD := range raw {
		d := strings.TrimSpace(rawD)
		if d == "" || seen[d] {
			continue
		}
		if _, err := time.Parse("2006-01-02", d); err != nil {
			return nil, fmt.Errorf("연동 재량휴업일(%s) 날짜 형식이 올바르지 않습니다", d)
		}
		seen[d] = true
		clean = append(clean, d)
	}
	return clean, nil
}

// buildCompensatoryHolidayEvents는 원본 행사에 연동된 대체 재량휴업일 행사 목록을 생성합니다.
func buildCompensatoryHolidayEvents(parent protocol.SchoolEvent) []protocol.SchoolEvent {
	out := make([]protocol.SchoolEvent, 0, len(parent.CompensatoryHolidayDates))
	for idx, hDate := range parent.CompensatoryHolidayDates {
		hEvt := protocol.SchoolEvent{
			ID:            fmt.Sprintf("%s-comp-%d", parent.ID, idx+1),
			Title:         fmt.Sprintf("[대체 재량휴업일] %s", parent.Title),
			Department:    parent.Department,
			ManagerID:     parent.ManagerID,
			ManagerName:   parent.ManagerName,
			EventDate:     hDate,
			EndDate:       hDate,
			TargetGrades:  parent.TargetGrades,
			TargetClasses: parent.TargetClasses,
			LinkType:      protocol.EventLinkHoliday,
			HolidayKind:   "DISCRETIONARY",
			ParentEventID: parent.ID,
			Description:   fmt.Sprintf("%s(%s) 연동 대체 재량휴업일", parent.Title, parent.EventDate),
			Status:        protocol.StatusStaging,
			ProposedBy:    parent.ProposedBy,
		}
		if len(hEvt.TargetGrades) == 0 && len(hEvt.TargetClasses) == 0 {
			hEvt.TargetGrades = []int{1, 2, 3}
		}
		out = append(out, hEvt)
	}
	return out
}
