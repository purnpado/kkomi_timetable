package event_calendar

import (
	"fmt"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ClearEventsOptions는 주중·월중 행사 일괄 초기화 범위를 지정합니다.
type ClearEventsOptions struct {
	Scope        string // "all", "department", "month"
	Month        string // "YYYY-MM" (Scope=="month")
	Department   string // 부서명 (Scope=="department", 예: "창의적체험활동")
	IncludeTrips bool   // true면 교사 출장/연수(TEACHER_TRIP)도 함께 삭제
}

// ClearEvents는 행사 관리자 요청에 따라 지정된 범위의 주중·월중 행사를 일괄 초기화합니다.
func (s *Service) ClearEvents(opts ClearEventsOptions, actorName string) (deletedCount int, remainingCount int, err error) {
	scope := strings.ToLower(strings.TrimSpace(opts.Scope))
	if scope == "" {
		scope = "all"
	}
	month := strings.TrimSpace(opts.Month)
	dept := strings.TrimSpace(opts.Department)
	if scope == "month" && len(month) < 7 {
		return 0, 0, fmt.Errorf("초기화할 월(YYYY-MM)을 지정해 주세요")
	}
	if scope == "department" && dept == "" {
		return 0, 0, fmt.Errorf("초기화할 부서명을 지정해 주세요")
	}

	events, err := s.ListEvents()
	if err != nil {
		return 0, 0, err
	}

	var toDelete []protocol.SchoolEvent
	for _, ev := range events {
		if !opts.IncludeTrips && ev.LinkType == protocol.EventLinkTeacherTrip {
			continue
		}
		switch scope {
		case "all":
			toDelete = append(toDelete, ev)
		case "department":
			if strings.TrimSpace(ev.Department) == dept {
				toDelete = append(toDelete, ev)
			}
		case "month":
			if strings.HasPrefix(strings.TrimSpace(ev.EventDate), month) {
				toDelete = append(toDelete, ev)
			}
		default:
			return 0, 0, fmt.Errorf("지원하지 않는 초기화 범위입니다: %s", scope)
		}
	}

	if len(toDelete) == 0 {
		return 0, len(events), nil
	}

	if err := s.store.WithTx(func(tx *database.TxStore) error {
		if len(toDelete) == len(events) {
			return tx.ClearCollections("school_events")
		}
		ids := make([]string, len(toDelete))
		for i, ev := range toDelete {
			ids[i] = ev.ID
		}
		return tx.DeleteRecords("school_events", ids)
	}); err != nil {
		return 0, len(events), err
	}

	deletedCount = len(toDelete)
	remainingCount = len(events) - deletedCount
	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventSchoolEventDeleted,
			Title:     "🗑 주중·월중 행사 일괄 초기화",
			Message:   fmt.Sprintf("총 %d건의 학사 행사가 초기화되었습니다 (잔여 %d건).", deletedCount, remainingCount),
			ActorName: actorName,
		})
	}
	return deletedCount, remainingCount, nil
}
