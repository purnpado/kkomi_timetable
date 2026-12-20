package timetable

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// commitInput은 대기열 요청 1건의 승인·반려 입력입니다(CommitRequestReschedule·결근 대책 일괄 등록 absence_batch.go가 함께 씀).
type commitInput struct {
	requestID, reviewerID, reviewerName string
	approve                             bool
	rejectReason                        string
	forceApprove                        bool
	forceApproveReason                  string
	credit                              *protocol.SubstitutionCreditInput
	surplus                             *protocol.MakeupDonorSurplusInput
	resched                             *protocol.MakeupRescheduleApproveInput
}

// commitOutcome은 승인·반려 트랜잭션 결과이며, 커밋 뒤 알림(publishCommitOutcome)에 씁니다.
type commitOutcome struct {
	target, replaced *protocol.TimetableChangeRequest
	cellsChanged     bool
	approve          bool
	rejectReason     string
	reviewerName     string
}

// commitRequestTx는 호출 트랜잭션 안에서 요청 1건을 승인·반려합니다. 실패하면 호출자가 트랜잭션 전체를 롤백합니다.
func commitRequestTx(tx *database.TxStore, in commitInput) (commitOutcome, error) {
	requestID, reviewerID, reviewerName := in.requestID, in.reviewerID, in.reviewerName
	approve, rejectReason, forceApprove, forceApproveReason := in.approve, in.rejectReason, in.forceApprove, in.forceApproveReason
	credit, surplus, resched := in.credit, in.surplus, in.resched
	var target, replaced *protocol.TimetableChangeRequest
	cellsChanged := false
	err := func() error {
		loaded, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", requestID)
		if lErr != nil || loaded == nil {
			return fmt.Errorf("요청(%s)을 찾을 수 없습니다", requestID)
		}
		if loaded.Status != protocol.StatusStaging {
			return fmt.Errorf("이미 처리된 요청입니다 (현재 상태: %s)", loaded.Status)
		}
		loaded.ReviewedByID = strings.TrimSpace(reviewerID)
		loaded.ReviewedBy = reviewerName
		loaded.CommittedAt = time.Now().Format("2006-01-02 15:04:05")

		if !approve {
			loaded.Status = protocol.StatusRejected
			loaded.RejectReason = rejectReason
			if sErr := tx.SaveRecord("timetable_requests", loaded.ID, *loaded); sErr != nil {
				return sErr
			}
			target = loaded
			return nil
		}

		// 재편성 보강은 기존 보강을 먼저 확인·취소한 상태에서 아래 검사를 합니다(실패 시 전체 롤백, makeup_reschedule.go)
		var rErr error
		if replaced, rErr = applyRescheduleOnApproveTx(tx, loaded, resched, reviewerID, reviewerName, loaded.CommittedAt); rErr != nil {
			return rErr
		}
		// 보강은 승인 시점에 날짜·교시 충돌과 대강 연결 조건(미인정 대강·학급·과목·중복·수동 보충완료 없음)을 다시 확인
		if lErr := checkMakeupSlotTx(tx, *loaded); lErr != nil {
			return lErr
		}
		if lErr := checkMakeupLinkTx(tx, *loaded, true); lErr != nil {
			return lErr
		}
		// 일회성 대강 원수업을 먼저 실제 칸(EXACT_ID)으로 고정해 아래 보강 덮어쓰기·동의·보류 검사가 실제 반영 칸과 같은 칸을 보게 함
		// (기존 대기 건의 예전 첫 칸 찾기로 검사하면 분반 칸에서 다른 수업을 기준으로 판정됨)
		known, pErr := pinSourceOnApproveTx(tx, loaded)
		if pErr != nil {
			return pErr
		}
		if lErr := checkMakeupOverwriteTx(tx, *loaded); lErr != nil { // 승인된 보강을 덮거나 무시하는 일회성 변경 거부
			return lErr
		}
		if lErr := checkProjectedSurplusTx(tx, *loaded); lErr != nil {
			return lErr
		}
		if lErr := confirmDonorSurplus(loaded, surplus, reviewerID, reviewerName, loaded.CommittedAt); lErr != nil {
			return lErr
		}
		// 원수업 참여 교사 재확인 + 전원 동의 검증(미동의는 사유 있는 예외 확정만, request_participants.go)
		// 재확인으로 참여 교사가 늘면(예: 원수업이 승인 보강으로 바뀌어 보강 교사가 원수업 교사로 잡힘) 반영 결속 범위가 넓어져
		// 위 덮어쓰기 검사 때는 반영 보류였던 칸이 실제로 바뀔 수 있으므로, 최종 참여 교사 기준으로 보강 덮어쓰기를 다시 검사합니다
		// (일반·예외 확정·결근 대책 일괄 승인 모두 이 경로, 미동의 예외 확정으로 승인 보강 칸이 덮이는 것 방지).
		// 미동의로 거부될 때도 보강 충돌을 먼저 알려 예외 확정으로 유도하지 않습니다.
		beforeAgree := CollectParticipantTeacherIDs(*loaded)
		aErr := checkParticipantAgreementTx(tx, loaded, known, forceApprove, forceApproveReason)
		if !sameIDSet(beforeAgree, CollectParticipantTeacherIDs(*loaded)) {
			if lErr := checkMakeupOverwriteTx(tx, *loaded); lErr != nil {
				return lErr
			}
		}
		if aErr != nil {
			return aErr
		}
		// EXACT_ID 일회성 대강은 승인 검사를 거친 실제 원수업 교사(협력 포함)만 반영 허용 범위로 고정합니다
		// (기존 분반 대기 건의 무관한 옛 참여 교사가 나중에 그 수업을 맡아도 동의 없이 반영되지 않게, substitution_source_binding.go)
		if bErr := bindSubstitutionSourceTx(tx, loaded); bErr != nil {
			return bErr
		}
		// 승인 즉시 반영 보류가 될 일회성 대강·주차 교환 중 보강 칸·동의 대상 아님은 거부(overlay_hold.go)
		if hErr := checkOverlayHoldOnApproveTx(tx, *loaded); hErr != nil {
			return hErr
		}

		// 보강(MAKEUP_CLASS)은 범위(Scope) 값과 관계없이 정규 시간표를 영구 변경하지 않음(주차 시간표에만 표시)
		if loaded.RequestType != "CROSS_WEEK_SWAP" && loaded.Scope != "DATE_ONLY" && !isMakeupRequest(*loaded) {
			if locked, wf := isWorkflowLockedTx(tx); locked {
				return fmt.Errorf("정규 시간표가 '%s'에 의해 최종 확정(잠금)되어 영구 수정할 수 없습니다. 일회성(주차 한정) 변경을 이용해 주세요", wf.LockedBy)
			}
			cells, cErr := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
			if cErr != nil {
				return cErr
			}
			teachers, tErr := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
			if tErr != nil {
				return tErr
			}
			tMap := make(map[string]protocol.Teacher, len(teachers))
			for _, t := range teachers {
				tMap[t.ID] = t
			}
			constraints, _ := database.LoadCollectionTx[protocol.TeacherConstraint](tx, "teacher_constraints")
			cfg := loadSchoolConfigTx(tx)
			changed, uErr := validateAndApplyCellUpdateTx(tx, cells, tMap, constraints, cfg, *loaded, reviewerName)
			if uErr != nil {
				return uErr
			}
			cellsChanged = changed
		}

		if IsSubstitutionCreditTarget(*loaded) {
			tMapC, cross, cErr := loadCreditContextTx(tx)
			if cErr != nil {
				return cErr
			}
			// 입력이 없으면 기존 판정(대개 학교 기본 정책)을 승인 이력으로 남김
			input := protocol.SubstitutionCreditInput{Mode: substitutionCreditMode(*loaded)}
			if credit != nil {
				input = *credit
			}
			if aErr := applySubstitutionCredit(loaded, input, protocol.SubstitutionCreditStageApproval, reviewerID, reviewerName, tMapC, cross, credit != nil); aErr != nil {
				return aErr
			}
		} else if credit != nil && strings.TrimSpace(credit.Mode) != "" {
			return fmt.Errorf("대강 교사가 지정된 대강 신청만 시수 인정 여부를 정할 수 있습니다")
		}

		if loaded.PartnerID != "" && isSubstitutionType(loaded.RequestType) {
			if pt, pErr := database.LoadRecordTx[protocol.Teacher](tx, "teachers", loaded.PartnerID); pErr == nil && pt != nil {
				pt.SubstitutionCount++
				if sErr := tx.SaveRecord("teachers", pt.ID, *pt); sErr != nil {
					return sErr
				}
			}
		}

		loaded.Status = protocol.StatusApproved
		if sErr := tx.SaveRecord("timetable_requests", loaded.ID, *loaded); sErr != nil {
			return sErr
		}
		if loaded.ForceApproved {
			if aErr := tx.AppendAuditLog(protocol.DomainEvent{
				Type:       protocol.EventTimetableApproved,
				ActorID:    loaded.ReviewedByID,
				ActorName:  reviewerName,
				Title:      fmt.Sprintf("[예외 확정] %s 미동의 수업 변경 반영", requestSlotLabel(*loaded)),
				Message:    fmt.Sprintf("요청(%s) 미동의 예외 확정 · 처리자: %s · 사유: %s", loaded.ID, reviewerName, loaded.ForceApproveReason),
				OccurredAt: loaded.CommittedAt,
			}); aErr != nil {
				return fmt.Errorf("예외 확정 감사 로그 기록 실패: %w", aErr)
			}
		}
		target = loaded
		return nil
	}()
	return commitOutcome{target: target, replaced: replaced, cellsChanged: cellsChanged, approve: approve, rejectReason: rejectReason, reviewerName: reviewerName}, err
}

// publishCommitOutcome은 커밋된 승인·반려 결과를 알립니다(트랜잭션 커밋 뒤에만 호출).
func (s *Service) publishCommitOutcome(o commitOutcome) {
	target, replaced, cellsChanged := o.target, o.replaced, o.cellsChanged
	approve, rejectReason, reviewerName := o.approve, o.rejectReason, o.reviewerName
	if !approve {
		if s.bus != nil {
			targets := append([]string{target.RequesterID}, CollectParticipantTeacherIDs(*target)...)
			s.publishTargeted(protocol.DomainEvent{
				Type:      protocol.EventTimetableRejected,
				Title:     "수업 변경 신청 반려",
				Message:   fmt.Sprintf("%s 요청이 반려되었습니다. (사유: %s)", requestSlotLabel(*target), rejectReason),
				TargetIDs: compactIDs(targets...),
				ActorName: reviewerName,
				Payload:   notHeldNotifyPayload(*target),
			})
		}
		return
	}

	if s.bus != nil {
		targets := append([]string{target.RequesterID}, CollectParticipantTeacherIDs(*target)...)
		title, message := approvalNotice(*target, s.teacherNameOf(target.TargetCell.TeacherID))
		s.publishTargeted(protocol.DomainEvent{
			Type:      protocol.EventTimetableApproved,
			Title:     title,
			Message:   message,
			TargetIDs: compactIDs(targets...),
			ActorName: reviewerName,
			Payload:   notHeldNotifyPayload(*target),
		})
		if replaced != nil {
			s.publishMakeupRescheduled(*replaced, *target, reviewerName)
		}
		if cellsChanged {
			s.bus.Publish(protocol.DomainEvent{
				Type:      protocol.EventTimetableCellsUpdated,
				Title:     "정규 시간표 변경 반영",
				Message:   "승인된 시간표 변경이 정규 시간표에 반영되었습니다.",
				ActorName: reviewerName,
				Payload:   map[string]string{"requestId": target.ID},
			})
		}
	}
}

// sameIDSet은 두 교사 ID 목록이 순서와 관계없이 같은 집합인지 판단합니다.
func sameIDSet(a, b []string) bool {
	a, b = slices.Clone(uniqueIDs(a)), slices.Clone(uniqueIDs(b))
	slices.Sort(a)
	slices.Sort(b)
	return slices.Equal(a, b)
}
