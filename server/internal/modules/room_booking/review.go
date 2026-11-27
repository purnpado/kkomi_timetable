package room_booking

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/auth"
)

// ReviewBooking은 특별실 담당교사 또는 관리자가 승인 대기 예약을 승인(확정)하거나 거절(슬롯 해제)합니다.
func (s *Service) ReviewBooking(id string, approve bool, note string, actor *protocol.Teacher) (protocol.RoomBooking, error) {
	loaded, err := database.LoadRecord[protocol.RoomBooking](s.store, bookingCollection, id)
	if err != nil || loaded == nil {
		return protocol.RoomBooking{}, errors.New("검토할 특별실 예약 내역을 찾을 수 없습니다")
	}
	isAssignedManager := actor != nil && loaded.ManagerID != "" && loaded.ManagerID == actor.ID
	isAdmin := actor != nil && auth.HasRole(actor, protocol.RoleMaster, protocol.RoleEventAdmin, protocol.RoleTimetableAdmin)
	if !isAssignedManager && !isAdmin {
		return *loaded, errors.New("해당 특별실 담당교사 또는 관리자만 승인/거절할 수 있습니다")
	}
	if approve {
		loaded.Status = "APPROVED"
	} else {
		loaded.Status = "REJECTED"
	}
	if actor != nil {
		loaded.ReviewedBy = actor.Name
	}
	loaded.ReviewedAt = time.Now().Format("2006-01-02 15:04:05")
	loaded.ReviewNote = strings.TrimSpace(note)
	if err := s.store.SaveRecord(bookingCollection, loaded.ID, *loaded); err != nil {
		return *loaded, err
	}
	if s.bus != nil {
		statusLabel := "승인 확정"
		if !approve {
			statusLabel = "거절됨"
		}
		reasonSuffix := ""
		if loaded.ReviewNote != "" {
			reasonSuffix = fmt.Sprintf(" (사유: %s)", loaded.ReviewNote)
		}
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventRoomBookingUpdated,
			Title:     fmt.Sprintf("특별실 예약 %s: %s", statusLabel, loaded.RoomName),
			Message:   fmt.Sprintf("%s %s · %s 예약이 %s 처리되었습니다.%s", loaded.BookingDate, PeriodLabel(loaded.Period), loaded.Title, statusLabel, reasonSuffix),
			Urgent:    true,
			TargetIDs: []string{loaded.TeacherID},
			ActorName: loaded.ReviewedBy,
			Payload:   *loaded,
		})
	}
	return *loaded, nil
}

// CancelBooking은 본인 예약 또는 관리자(최고관리자·행사담당·시간표담당) 권한으로 특별실 예약을 취소합니다.
func (s *Service) CancelBooking(id string, actor *protocol.Teacher) error {
	loaded, err := database.LoadRecord[protocol.RoomBooking](s.store, bookingCollection, id)
	if err != nil || loaded == nil {
		return errors.New("취소할 특별실 예약 내역을 찾을 수 없습니다")
	}
	isOwner := actor != nil && loaded.TeacherID == actor.ID
	isManager := actor != nil && auth.HasRole(actor, protocol.RoleMaster, protocol.RoleEventAdmin, protocol.RoleTimetableAdmin)
	if !isOwner && !isManager {
		return errors.New("본인이 등록한 예약만 취소할 수 있습니다 (담당 관리자 제외)")
	}
	if err := s.store.DeleteRecord(bookingCollection, id); err != nil {
		return err
	}
	if s.bus != nil {
		actorName := ""
		if actor != nil {
			actorName = actor.Name
		}
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventRoomBookingUpdated,
			Title:     fmt.Sprintf("특별실 예약 취소: %s", loaded.RoomName),
			Message:   fmt.Sprintf("%s %s · %s 예약이 취소되었습니다.", loaded.BookingDate, PeriodLabel(loaded.Period), loaded.Title),
			ActorName: actorName,
		})
	}
	return nil
}
