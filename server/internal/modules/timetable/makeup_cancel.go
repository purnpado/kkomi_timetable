package timetable

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 승인된 실시 전 보강의 개별 취소(일과계 전용)
// (확정 기준·미확정 항목은 pkg/protocol/models_makeup_cancel.go 머리말 참고)
//
//   - 승인이고 날짜가 오늘 이후(당일 포함)인 보강만 CANCELLED로 바꿉니다. 기록은 지우지 않고 CancelHistory·감사 로그에 남깁니다.
//   - 취소가 다른 승인 변경의 결과를 바꾸거나 되살린 원수업이 다른 수업과 겹치면 거부합니다(makeup_cancel_guard.go).
//   - 연결 대강의 결손·인정 상태에 맞춘 원장 영향과 같은 칸의 승인 대기 신청을 경고로 돌려줍니다.

// ErrMakeupCancelConflict는 보강 상태·날짜·후속 변경 때문에 개별 취소를 할 수 없을 때 반환됩니다(409).
var ErrMakeupCancelConflict = errors.New("보강을 취소할 수 없습니다")

// ErrMakeupSameDayConfirmRequired는 당일 보강 취소에 실제 미실시 확인값(confirmSameDayNotHeld)이 없을 때 함께 반환됩니다(409).
var ErrMakeupSameDayConfirmRequired = errors.New("당일 보강은 실제로 실시하지 않았음을 확인해야 취소할 수 있습니다")

// makeupLinkWarnActionCancel은 linkedSubstitutionWarningTx에 넘기는 '개별 취소' 안내 구분입니다.
const makeupLinkWarnActionCancel = "CANCEL"

// CancelApprovedMakeup은 승인된 실시 전 보강 1건을 사유와 함께 취소(CANCELLED)하고 관련 교사에게 알립니다.
func (s *Service) CancelApprovedMakeup(in protocol.MakeupCancelInput, actorID, actorName string) (protocol.MakeupCancelResult, error) {
	res := protocol.MakeupCancelResult{PendingRelatedIDs: []string{}, Warnings: []string{}}
	id := strings.TrimSpace(in.RequestID)
	if id == "" {
		return res, errors.New("취소할 보강 신청 ID(requestId)가 필요합니다")
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return res, errors.New("보강 취소 사유(reason)를 입력해야 합니다")
	}
	if utf8.RuneCountInString(reason) > maxNotHeldReasonLen {
		return res, fmt.Errorf("사유는 %d자 이하로 입력해 주세요", maxNotHeldReasonLen)
	}
	expected := protocol.ApprovalStatus(strings.ToUpper(strings.TrimSpace(string(in.ExpectedStatus))))
	now := time.Now().Format("2006-01-02 15:04:05")
	today := todayDate()
	var saved protocol.TimetableChangeRequest
	err := s.store.WithTx(func(tx *database.TxStore) error {
		mk, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", id)
		if lErr != nil || mk == nil {
			return fmt.Errorf("보강 신청(%s)을 찾을 수 없습니다", id)
		}
		if !isMakeupRequest(*mk) {
			return fmt.Errorf("%w: 보강(MAKEUP_CLASS) 신청만 이 기능으로 취소할 수 있습니다 (유형: %s)", ErrMakeupCancelConflict, mk.RequestType)
		}
		if expected != "" && expected != mk.Status {
			return fmt.Errorf("%w: 다른 사용자가 먼저 처리해 보강 상태가 바뀌었습니다 (화면: %s, 현재: %s). 목록을 새로 고친 뒤 다시 확인하세요",
				ErrMakeupCancelConflict, expected, mk.Status)
		}
		switch mk.Status {
		case protocol.StatusApproved:
		case protocol.StatusStaging:
			return fmt.Errorf("%w: 승인 대기 중인 보강은 신청 취소(철회) 기능으로 처리합니다", ErrMakeupCancelConflict)
		case protocol.StatusNotHeld:
			return fmt.Errorf("%w: 미실시로 정정된 보강입니다. 정정을 되돌리려면 미실시 정정 기능을 쓰세요", ErrMakeupCancelConflict)
		default:
			return fmt.Errorf("%w: 승인된 보강만 취소할 수 있습니다 (현재 상태: %s)", ErrMakeupCancelConflict, mk.Status)
		}
		date := strings.TrimSpace(mk.TargetDate)
		if _, pErr := time.Parse("2006-01-02", date); pErr != nil {
			return fmt.Errorf("%w: 보강 날짜(%q)를 확인할 수 없어 실시 여부를 판단할 수 없습니다", ErrMakeupCancelConflict, mk.TargetDate)
		}
		if makeupExecuted(*mk, today) {
			return fmt.Errorf("%w: 보강 날짜(%s)가 지나 실시된 것으로 처리되었습니다. 실제로 실시하지 않았다면 미실시 정정을 쓰세요",
				ErrMakeupCancelConflict, mk.TargetDate)
		}
		sameDay := date == today
		if sameDay && !in.ConfirmSameDayNotHeld {
			return fmt.Errorf("%w: %w (보강 날짜 %s). 실시하지 않은 것이 맞으면 confirmSameDayNotHeld를 확인해 다시 요청하세요",
				ErrMakeupCancelConflict, ErrMakeupSameDayConfirmRequired, mk.TargetDate)
		}
		held, hErr := makeupHeldAsTx(tx, *mk)
		if hErr != nil {
			return hErr
		}
		pending, gErr := checkMakeupCancelSafeTx(tx, *mk, held)
		if gErr != nil {
			return gErr
		}
		resched, rErr := pendingReschedulesTx(tx, mk.ID)
		if rErr != nil {
			return rErr
		}
		res.PendingRelatedIDs = pending
		if len(resched) > 0 {
			for _, id := range resched {
				if !slices.Contains(res.PendingRelatedIDs, id) {
					res.PendingRelatedIDs = append(res.PendingRelatedIDs, id)
				}
			}
			res.Warnings = append(res.Warnings, fmt.Sprintf("이 보강을 옮기려던 승인 대기 재편성 신청 %s은(는) 기존 보강이 취소되어 승인할 수 없습니다. 반려하거나 새 보강으로 다시 신청하게 하세요", strings.Join(resched, ", ")))
		}
		cancel := protocol.MakeupCancellation{
			PrevStatus: mk.Status, NewStatus: protocol.StatusCancelled, WasHeld: held, SameDay: sameDay, SameDayNotHeldConfirmed: sameDay,
			LinkedSubstitutionID: strings.TrimSpace(mk.LinkedSubstitutionID),
			Reason:               reason, DecidedByID: strings.TrimSpace(actorID), DecidedBy: actorName, DecidedAt: now,
		}
		mk.Status = protocol.StatusCancelled
		mk.CancelHistory = append(mk.CancelHistory, cancel)
		if sErr := tx.SaveRecord("timetable_requests", mk.ID, *mk); sErr != nil {
			return sErr
		}
		if aErr := tx.AppendAuditLog(protocol.DomainEvent{
			Type:       protocol.EventMakeupCancelled,
			ActorID:    strings.TrimSpace(actorID),
			ActorName:  actorName,
			Title:      fmt.Sprintf("[보강 개별 취소] %s %s반 %d교시", mk.TargetDate, mk.TargetCell.ClassName, mk.TargetCell.Period),
			Message:    fmt.Sprintf("보강(%s) %s → %s · 처리자: %s · 사유: %s", mk.ID, cancel.PrevStatus, cancel.NewStatus, actorName, reason),
			OccurredAt: now,
		}); aErr != nil {
			return fmt.Errorf("보강 취소 감사 로그 기록 실패: %w", aErr)
		}
		if cancel.LinkedSubstitutionID != "" {
			debtID, w, wErr := linkedSubstitutionWarningTx(tx, cancel.LinkedSubstitutionID, makeupLinkWarnActionCancel)
			if wErr != nil {
				return wErr
			}
			res.LinkedDebtID = debtID
			if w != "" {
				res.Warnings = append(res.Warnings, w)
			}
		}
		res.Warnings = append(res.Warnings, makeupCancelWarnings(*mk, cancel, pending)...)
		saved, res.Cancellation = *mk, cancel
		return nil
	})
	if err != nil {
		return res, err
	}
	res.Request = saved
	s.publishMakeupCancelled(saved, res.Cancellation, actorID, actorName)
	return res, nil
}

// makeupCancelWarnings는 취소 결과에 붙일 안내 문구입니다.
func makeupCancelWarnings(mk protocol.TimetableChangeRequest, c protocol.MakeupCancellation, pending []string) []string {
	var out []string
	if c.SameDay {
		out = append(out, "오늘 날짜 보강을 '실제 미실시' 확인과 함께 취소했습니다. 확인이 잘못되었다면 새 보강으로 다시 신청·승인해야 합니다")
	}
	if c.WasHeld {
		out = append(out, "이 보강은 이미 실제 시간표 적용 보류 상태였습니다(원장 추가·예정 집계에서 빠져 있던 건입니다)")
	} else if IsMakeupReplaceRequest(mk) {
		out = append(out, fmt.Sprintf("내어받았던 원수업(%s %s반 %d교시 %s, %s)이 주차 시간표에 원래대로 다시 들어갑니다. 내어준 교사에게 알렸습니다",
			mk.TargetDate, mk.SourceCell.ClassName, mk.SourceCell.Period, mk.SourceCell.Subject, mk.PartnerName))
	}
	if len(pending) > 0 {
		out = append(out, fmt.Sprintf("같은 칸에 걸린 승인 대기 신청 %s이(가) 있습니다. 보강을 전제로 한 신청이면 승인 전에 다시 확인하세요", strings.Join(pending, ", ")))
	}
	return out
}

// publishMakeupCancelled는 개별 취소를 관련 교사(신청자·보강 교사·내어준 교사 등)에게 알립니다(별도 동의 불필요).
func (s *Service) publishMakeupCancelled(mk protocol.TimetableChangeRequest, c protocol.MakeupCancellation, actorID, actorName string) {
	if s.bus == nil {
		return
	}
	// 일반 교사도 받는 알림이므로 사유는 본문·자료에 싣지 않습니다(사유는 일과계 목록·감사 기록에서 확인)
	msg := fmt.Sprintf("%s %s 보강이 일과계에서 취소되었습니다.", mk.TargetDate, mk.TargetCell.Subject)
	if IsMakeupReplaceRequest(mk) && !c.WasHeld {
		msg += fmt.Sprintf(" 원수업 %s(%s) 수업이 원래대로 진행됩니다.", mk.SourceCell.Subject, mk.PartnerName)
	}
	s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
		Type:      protocol.EventMakeupCancelled,
		Title:     fmt.Sprintf("[보강 취소] %s반 %d교시", mk.TargetCell.ClassName, mk.TargetCell.Period),
		Message:   msg,
		TargetIDs: makeupNotifyIDs(mk),
		ActorID:   strings.TrimSpace(actorID),
		ActorName: actorName,
		Payload:   notHeldNotifyPayload(mk),
	}))
}

// redactCancelHistory는 일과계가 아닌 사용자에게 보낼 목록에서 개별 취소 사유와 처리자를 숨깁니다(취소 사실·상태·시각은 유지).
func redactCancelHistory(reqs []protocol.TimetableChangeRequest, isAdmin bool) {
	if isAdmin {
		return
	}
	for i := range reqs {
		if len(reqs[i].CancelHistory) == 0 {
			continue
		}
		h := append([]protocol.MakeupCancellation{}, reqs[i].CancelHistory...)
		for j := range h {
			h[j].Reason, h[j].DecidedBy, h[j].DecidedByID = "", "", ""
		}
		reqs[i].CancelHistory = h
	}
}
