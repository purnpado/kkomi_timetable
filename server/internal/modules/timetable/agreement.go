package timetable

import (
	"fmt"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// CollectParticipantTeacherIDs는 요청자 본인을 제외한 수업 교환·연쇄 교환 참여 교사 ID 목록을 중복 없이 반환합니다.
func CollectParticipantTeacherIDs(req protocol.TimetableChangeRequest) []string {
	reqID := strings.TrimSpace(req.RequesterID)
	seen := make(map[string]bool, 4)
	out := make([]string, 0, 4)
	add := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" || id == reqID || seen[id] {
			return
		}
		seen[id] = true
		out = append(out, id)
	}
	for _, st := range req.ChainSteps {
		add(st.TeacherID)
	}
	add(req.PartnerID)
	// 수업 대체형 보강: 보강 교사와 수업을 내어주는 원수업 교사(협력 교사 포함) 전원이 동의 대상
	if IsMakeupReplaceRequest(req) {
		for _, id := range append(protocol.AllCellTeachers(req.TargetCell), protocol.AllCellTeachers(req.SourceCell)...) {
			add(id)
		}
	}
	// 보강 일정 재편성: 새 보강 교사와 기존 보강 교사(협력 교사 포함)도 동의 대상(makeup_reschedule.go)
	for _, id := range rescheduleParticipantIDs(req) {
		add(id)
	}
	return out
}

// participantsAllAgreed는 승인 시 참여 교사 전원 동의 여부입니다.
// 보강 재편성은 참여 교사마다 개별 동의 기록이 있어야 합니다(전체 표시만 믿지 않음).
func participantsAllAgreed(req protocol.TimetableChangeRequest, participants []string) bool {
	if !req.PartnerAgreed {
		return false
	}
	if !isRescheduleRequest(req) {
		return true
	}
	for _, pid := range participants {
		if !req.PartnerAgreements[pid] {
			return false
		}
	}
	return true
}

// normalizeRequestAgreements는 요청 저장 전 참여 교사별 개별 동의 맵(PartnerAgreements)과 전체 동의 여부를 정규화합니다.
func normalizeRequestAgreements(req *protocol.TimetableChangeRequest) {
	participants := CollectParticipantTeacherIDs(*req)
	if len(participants) == 0 {
		req.PartnerAgreed = true
		if req.PartnerAgreedAt == "" {
			req.PartnerAgreedAt = req.CreatedAt
		}
		return
	}
	if req.PartnerAgreements == nil {
		req.PartnerAgreements = make(map[string]bool, len(participants))
	}
	// 기존 단일 PartnerAgreed=true 요청(일과계 즉시 반영·기존 클라이언트 호환)은 맵이 비어 있을 때 전원 동의로 초기화
	seedAllTrue := req.PartnerAgreed && len(req.PartnerAgreements) == 0
	allAgreed := true
	for _, pid := range participants {
		val, exists := req.PartnerAgreements[pid]
		if !exists {
			val = seedAllTrue
			req.PartnerAgreements[pid] = val
		}
		if !val {
			allAgreed = false
		}
	}
	req.PartnerAgreed = allAgreed
	if allAgreed {
		if req.PartnerAgreedAt == "" {
			req.PartnerAgreedAt = req.CreatedAt
		}
	} else {
		req.PartnerAgreedAt = ""
	}
}

// RespondAgreement는 참여(상대) 교사가 수업 교환·연쇄 교환 요청에 대해 개별 [동의] 또는 [거절]을 처리합니다.
// decline=true인 경우 해당 요청을 즉시 반려(REJECTED) 상태로 전환하고 요청자 및 참여 교사에게 알립니다.
func (s *Service) RespondAgreement(requestID, actorID, actorName string, agreed, decline bool, note string, isAdmin bool) (*protocol.TimetableChangeRequest, error) {
	var updated *protocol.TimetableChangeRequest
	var participants []string

	err := s.store.WithTx(func(tx *database.TxStore) error {
		loaded, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", requestID)
		if lErr != nil || loaded == nil {
			return fmt.Errorf("요청(%s)을 찾을 수 없습니다", requestID)
		}
		if loaded.Status != protocol.StatusStaging {
			return fmt.Errorf("승인 대기 상태인 요청만 동의 또는 거절 처리를 할 수 있습니다")
		}

		participants = CollectParticipantTeacherIDs(*loaded)
		isParticipant := false
		for _, pid := range participants {
			if pid == actorID {
				isParticipant = true
				break
			}
		}
		if !isAdmin && len(participants) > 0 && !isParticipant {
			return fmt.Errorf("교환에 참여하는 상대 교사 또는 관리자만 동의/거절 처리를 할 수 있습니다")
		}
		if !isAdmin && len(participants) == 0 && loaded.PartnerID != "" && actorID != loaded.PartnerID {
			return fmt.Errorf("지정된 상대 교사(%s) 또는 관리자만 합의 동의 처리를 할 수 있습니다", loaded.PartnerName)
		}

		if loaded.PartnerAgreements == nil {
			loaded.PartnerAgreements = make(map[string]bool, len(participants))
		}
		for _, pid := range participants {
			if _, exists := loaded.PartnerAgreements[pid]; !exists {
				loaded.PartnerAgreements[pid] = loaded.PartnerAgreed
			}
		}

		now := time.Now().Format("2006-01-02 15:04:05")
		trimmedNote := strings.TrimSpace(note)

		if decline {
			if isParticipant {
				loaded.PartnerAgreements[actorID] = false
			} else if len(participants) > 0 {
				for _, pid := range participants {
					loaded.PartnerAgreements[pid] = false
				}
			}
			loaded.PartnerAgreed = false
			loaded.PartnerAgreedAt = ""
			loaded.Status = protocol.StatusRejected
			loaded.ReviewedBy = actorName
			loaded.CommittedAt = now
			if trimmedNote != "" {
				loaded.RejectReason = fmt.Sprintf("[상대 교사 거절 · %s] %s", actorName, trimmedNote)
			} else {
				loaded.RejectReason = fmt.Sprintf("[상대 교사 거절] %s 선생님이 수업 교환 요청을 거절했습니다", actorName)
			}
			loaded.AgreementNote = loaded.RejectReason
			if sErr := tx.SaveRecord("timetable_requests", loaded.ID, *loaded); sErr != nil {
				return sErr
			}
			updated = loaded
			return nil
		}

		if len(participants) > 0 {
			if isParticipant {
				loaded.PartnerAgreements[actorID] = agreed
			} else if isAdmin {
				for _, pid := range participants {
					loaded.PartnerAgreements[pid] = agreed
				}
			}
			allAgreed := true
			for _, pid := range participants {
				if !loaded.PartnerAgreements[pid] {
					allAgreed = false
					break
				}
			}
			loaded.PartnerAgreed = allAgreed
		} else {
			loaded.PartnerAgreed = agreed
		}

		loaded.AgreementNote = trimmedNote
		if loaded.PartnerAgreed {
			loaded.PartnerAgreedAt = now
			if loaded.AgreementNote == "" && actorName != "" {
				loaded.AgreementNote = fmt.Sprintf("%s 사전 합의 완료", actorName)
			}
		} else {
			loaded.PartnerAgreedAt = ""
			if agreed && loaded.AgreementNote == "" && actorName != "" {
				loaded.AgreementNote = fmt.Sprintf("%s 동의 완료 (타 참여 교사 대기 중)", actorName)
			}
		}
		if sErr := tx.SaveRecord("timetable_requests", loaded.ID, *loaded); sErr != nil {
			return sErr
		}
		updated = loaded
		return nil
	})
	if err != nil {
		return nil, err
	}

	if s.bus != nil && updated != nil {
		targets := append([]string{updated.RequesterID}, participants...)
		if decline {
			s.bus.Publish(protocol.DomainEvent{
				Type:      protocol.EventTimetableRejected,
				Title:     fmt.Sprintf("[%s] 수업 교환 요청 거절", actorName),
				Message:   updated.RejectReason,
				TargetIDs: compactIDs(targets...),
				ActorID:   actorID,
				ActorName: actorName,
				Payload:   *updated,
			})
		} else {
			statusMsg := "참여 교사 전원 동의 완료"
			if !updated.PartnerAgreed {
				if agreed {
					statusMsg = fmt.Sprintf("%s 동의 완료 (잔여 참여 교사 대기 중)", actorName)
				} else {
					statusMsg = fmt.Sprintf("%s 동의 보류", actorName)
				}
			}
			s.bus.Publish(protocol.DomainEvent{
				Type:      protocol.EventTimetableRequested,
				Title:     fmt.Sprintf("[%s] 수업 교환 동의 상태 변경", actorName),
				Message:   fmt.Sprintf("%s반 %d교시 (%s)", updated.SourceCell.ClassName, updated.SourceCell.Period, statusMsg),
				TargetIDs: compactIDs(targets...),
				ActorID:   actorID,
				ActorName: actorName,
				Payload:   *updated,
			})
		}
	}
	return updated, nil
}
