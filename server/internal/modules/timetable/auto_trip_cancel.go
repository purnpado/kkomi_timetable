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

// 대상에서 빠진 승인 자동 출장 대강의 일과계 명시 취소·정정(POST /api/timetable/auto-trip-reviews/cancel)
//
// 원칙(자동 출장 대강 동기화 auto_trip_sync.go와 같음)
//   - 행사·공고의 날짜 변경·삭제만으로는 승인 건을 자동 취소·삭제하지 않습니다(확인 기록만 남김).
//   - 일과계가 사유를 남겨 명시적으로 취소할 때만 상태를 CANCELLED로 바꿉니다. 기록은 지우지 않고 cancelHistory·감사 로그에 남기며,
//     CANCELLED는 원장·주차 시간표·나이스 집계에서 빠집니다(승인 상태만 반영). 출장 교사·대강 참여 교사에게 알립니다(사유는 숨김).
//   - 지금 원천이 여전히 이 발생분을 대상으로 하면(되돌린 날짜 등) 취소하지 않습니다(409, 확인 대상 아님).
//   - 날짜: 오늘 뒤는 사유만, 오늘은 confirmSameDayNotHeld, 지난 날짜는 confirmPastNotHeld(그날 출장·대강이 실제로 없었다는 정정,
//     원장이 소급해 바뀜)가 없으면 409입니다.
//   - 후속 변경: 취소하면 대강 칸 밖의 주차 시간표가 달라지거나(이 대강을 바탕으로 반영된 다른 변경), 되살아나는 원수업 교사가
//     같은 시각 다른 일회성 수업과 겹치면 409입니다. 이 대강에 연결된 진행 중 보강(대기·승인)이 있으면 409입니다(먼저 그 보강 정리).
//     같은 칸에 걸린 승인 대기 신청은 막지 않고 ID·경고로 알립니다(보강 취소와 같은 공통 판정 pending_slot_requests.go:
//     원수업·대강·자동 생성 때 정규 칸 ID, 연쇄 교환 중간 단계 칸·단계 날짜, 날짜 없는 정규 변경 신청까지 넓게 봄).
//   - 출처 기록이 없는 예전 ID가 원천 둘로 해석되면(여러 날 행사 X와 하루 행사 'X-날짜'가 함께 있음) 어느 해석의 원천이라도
//     지금 이 발생분을 대상으로 하면 409입니다(해석이 틀려 지금 대상인 수업을 취소하지 않게).
//   - 동시성·중복: 모든 확인과 저장은 한 트랜잭션에서 하며, 이미 취소된 건·화면이 본 상태(expectedStatus)와 다른 건은 409입니다.
//   - 복원: 취소한 건을 다시 승인 상태로 되돌리는 기능은 없습니다. 원천이 다시 그 발생분을 대상으로 하면 새 ID 대기 건이 만들어집니다.

// ErrAutoTripCancelConflict는 상태·날짜·확인값·후속 변경 때문에 명시 취소를 할 수 없을 때 반환됩니다(409).
var ErrAutoTripCancelConflict = errors.New("자동 출장 대강을 취소할 수 없습니다")

// CancelStaleAutoTrip은 원천이 바뀌어 더는 대상이 아닌 승인 자동 출장 대강 1건을 일과계가 사유와 함께 취소·정정합니다.
func (s *Service) CancelStaleAutoTrip(in protocol.AutoTripCancelInput, actorID, actorName string) (protocol.AutoTripCancelResult, error) {
	res := protocol.AutoTripCancelResult{PendingRelatedIDs: []string{}, Warnings: []string{}}
	id, reason := strings.TrimSpace(in.RequestID), strings.TrimSpace(in.Reason)
	if id == "" {
		return res, errors.New("취소할 출장 대강 요청 ID(requestId)가 필요합니다")
	}
	if reason == "" {
		return res, errors.New("취소·정정 사유(reason)를 입력해야 합니다")
	}
	if utf8.RuneCountInString(reason) > maxNotHeldReasonLen {
		return res, fmt.Errorf("사유는 %d자 이하로 입력해 주세요", maxNotHeldReasonLen)
	}
	expected := protocol.ApprovalStatus(strings.ToUpper(strings.TrimSpace(string(in.ExpectedStatus))))
	now := time.Now().Format("2006-01-02 15:04:05")
	today := todayDate()
	err := s.store.WithTx(func(tx *database.TxStore) error {
		rq, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", id)
		if lErr != nil || rq == nil {
			return fmt.Errorf("출장 대강 요청(%s)을 찾을 수 없습니다", id)
		}
		if expected != "" && expected != rq.Status {
			return fmt.Errorf("%w: 다른 사용자가 먼저 처리해 상태가 바뀌었습니다 (화면: %s, 현재: %s). 목록을 새로 고친 뒤 다시 확인하세요",
				ErrAutoTripCancelConflict, expected, rq.Status)
		}
		if rq.Status != protocol.StatusApproved {
			return fmt.Errorf("%w: 승인된 출장 대강만 취소할 수 있습니다 (현재 상태: %s). 대기 건은 신청 취소(철회)를 쓰세요", ErrAutoTripCancelConflict, rq.Status)
		}
		ctx, cErr := loadAutoTripSyncCtxTx(tx)
		if cErr != nil {
			return cErr
		}
		origin, ok := ctx.resolve.origin(*rq, "")
		if !ok {
			return fmt.Errorf("%w: 행사·외부 감독 연동으로 자동 생성된 출장 대강이 아닙니다 (유형: %s)", ErrAutoTripCancelConflict, rq.RequestType)
		}
		plan, pErr := buildAutoTripPlanTx(tx, autoTripSource{kind: origin.Kind, id: origin.SourceID}, now)
		if pErr != nil {
			return pErr
		}
		if _, want := plan.items[autoTripKey(origin)]; want {
			return fmt.Errorf("%w: 원천(%s)이 지금도 이 발생분(%s)을 출장 대상으로 합니다. 확인 대상이 아니므로 이 기능으로 취소하지 않습니다",
				ErrAutoTripCancelConflict, origin.SourceID, origin.Date)
		}
		// 출처 기록이 없는 예전 ID는 원천 해석이 둘일 수 있습니다(여러 날 행사 X와 하루 행사 'X-날짜'가 함께 있는 경우).
		// 고른 해석이 틀려도 지금 대상인 수업을 취소하지 않도록, 다른 해석의 원천이 이 발생분을 대상으로 하면 409입니다.
		for _, alt := range autoTripOriginCandidates(*rq) {
			if alt.SourceID == origin.SourceID {
				continue
			}
			altPlan, aErr := buildAutoTripPlanTx(tx, autoTripSource{kind: alt.Kind, id: alt.SourceID}, now)
			if aErr != nil {
				return aErr
			}
			if _, want := altPlan.items[autoTripKey(alt)]; want {
				return fmt.Errorf("%w: 예전 ID라 원천을 하나로 정할 수 없고, 다른 원천(%s)이 지금도 이 발생분(%s)을 출장 대상으로 합니다. 행사 기록을 확인하세요",
					ErrAutoTripCancelConflict, alt.SourceID, alt.Date)
			}
		}
		reviewReason := protocol.AutoTripReviewNotTarget
		if !plan.sourceAlive {
			reviewReason = protocol.AutoTripReviewSourceRemoved
		}
		date := strings.TrimSpace(rq.SourceDate)
		if _, dErr := time.Parse("2006-01-02", date); dErr != nil {
			return fmt.Errorf("%w: 출장 대강 날짜(%q)를 확인할 수 없습니다", ErrAutoTripCancelConflict, rq.SourceDate)
		}
		sameDay, past := date == today, date < today
		if sameDay && !in.ConfirmSameDayNotHeld {
			return fmt.Errorf("%w: 오늘(%s) 출장 대강은 실제로 대강이 이뤄지지 않았음(원 교사 수업)을 확인해야 합니다. 맞으면 confirmSameDayNotHeld를 확인해 다시 요청하세요",
				ErrAutoTripCancelConflict, date)
		}
		if past && !in.ConfirmPastNotHeld {
			return fmt.Errorf("%w: 지난 날짜(%s) 출장 대강입니다. 그날 출장·대강이 실제로 없었다면 confirmPastNotHeld를 확인해 정정하세요(학기 원장이 소급해 바뀝니다)",
				ErrAutoTripCancelConflict, date)
		}
		reqs, rErr := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
		if rErr != nil {
			return rErr
		}
		var activeMk []string
		for _, mk := range linkedMakeupsOf(rq.ID, reqs) {
			if isActiveMakeup(mk) {
				activeMk = append(activeMk, mk.ID)
			}
		}
		if len(activeMk) > 0 {
			return fmt.Errorf("%w: 이 대강에 연결된 진행 중 보강 %s이(가) 있습니다. 그 보강을 먼저 취소·정리한 뒤 다시 시도하세요",
				ErrAutoTripCancelConflict, strings.Join(activeMk, ", "))
		}
		pending, gErr := checkAutoTripCancelSafeTx(tx, *rq, reqs)
		if gErr != nil {
			return gErr
		}
		res.PendingRelatedIDs = pending
		cancel := protocol.MakeupCancellation{
			PrevStatus: rq.Status, NewStatus: protocol.StatusCancelled, SameDay: sameDay, SameDayNotHeldConfirmed: sameDay,
			PastNotHeldConfirmed: past, AutoTripReviewReason: reviewReason,
			Reason: reason, DecidedByID: strings.TrimSpace(actorID), DecidedBy: actorName, DecidedAt: now,
		}
		rq.Status = protocol.StatusCancelled
		rq.CancelHistory = append(rq.CancelHistory, cancel)
		if sErr := tx.SaveRecord("timetable_requests", rq.ID, *rq); sErr != nil {
			return sErr
		}
		if dErr := tx.DeleteRecord(autoTripReviewCollection, rq.ID); dErr != nil {
			return dErr
		}
		if aErr := tx.AppendAuditLog(protocol.DomainEvent{
			Type: protocol.EventTimetableRejected, ActorID: cancel.DecidedByID, ActorName: actorName, OccurredAt: now,
			Title: fmt.Sprintf("[자동 출장 대강 취소] %s %s반 %d교시", date, rq.SourceCell.ClassName, rq.SourceCell.Period),
			Message: fmt.Sprintf("출장 대강(%s, 원천 %s/%s, 확인 사유 %s) %s → %s · 지난 날짜 정정: %v · 처리자: %s · 사유: %s",
				rq.ID, origin.Kind, origin.SourceID, reviewReason, cancel.PrevStatus, cancel.NewStatus, past, actorName, reason),
		}); aErr != nil {
			return fmt.Errorf("출장 대강 취소 감사 로그 기록 실패: %w", aErr)
		}
		res.Request, res.Cancellation = *rq, cancel
		res.Warnings = autoTripCancelWarnings(cancel, pending)
		return nil
	})
	if err != nil {
		return protocol.AutoTripCancelResult{}, err
	}
	s.publishAutoTripCancelled(res.Request, actorID, actorName)
	return res, nil
}

func autoTripCancelWarnings(c protocol.MakeupCancellation, pending []string) []string {
	out := []string{}
	if c.SameDay {
		out = append(out, "오늘 출장 대강을 '실제 미실시' 확인과 함께 취소했습니다. 확인이 잘못되었다면 새 대강으로 다시 신청·승인해야 합니다")
	}
	if c.PastNotHeldConfirmed {
		out = append(out, "지난 날짜 출장 대강을 정정했습니다. 학기 원장·나이스 도우미 집계가 소급해 바뀌므로 이미 입력한 나이스 자료를 확인하세요")
	}
	if len(pending) > 0 {
		out = append(out, fmt.Sprintf("같은 칸에 걸린 승인 대기 신청 %s이(가) 있습니다. 이 대강을 전제로 한 신청이면 승인 전에 다시 확인하세요", strings.Join(pending, ", ")))
	}
	return out
}

// checkAutoTripCancelSafeTx는 대강을 빼도 다른 승인 변경의 결과가 그대로인지 확인하고, 같은 칸에 걸린 승인 대기 신청 ID를 돌려줍니다.
func checkAutoTripCancelSafeTx(tx *database.TxStore, rq protocol.TimetableChangeRequest, reqs []protocol.TimetableChangeRequest) ([]string, error) {
	date, cls, period := strings.TrimSpace(rq.SourceDate), rq.SourceCell.ClassName, rq.SourceCell.Period
	// 같은 칸에 걸린 승인 대기 신청: 고정된 원수업 칸 ID·대강 칸 ID·자동 생성 때의 정규 칸 ID와 연쇄 단계 칸까지 봅니다(경고용).
	ids := []string{rq.SourceCell.ID, rq.TargetCell.ID}
	if rq.AutoTripOrigin != nil {
		ids = append(ids, rq.AutoTripOrigin.CellID)
	}
	pending := pendingRequestsTouchingSlot(pendingSlot{excludeID: rq.ID, date: date, className: cls, period: period, cellIDs: ids}, reqs)
	if d, _ := time.Parse("2006-01-02", date); d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
		return pending, nil
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return nil, err
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return nil, err
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return nil, err
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	without := make([]protocol.TimetableChangeRequest, 0, len(reqs))
	for _, o := range reqs {
		if o.ID == rq.ID {
			o.Status = protocol.StatusCancelled
		}
		without = append(without, o)
	}
	frozen, err := loadFrozenHoldsTx(tx, reqs)
	if err != nil {
		return nil, err
	}
	mon := NormalizeMonday(date)
	withWeek := buildEffectiveWeekCells(mon, cells, tMap, reqs, events, frozen)
	woWeek := buildEffectiveWeekCells(mon, cells, tMap, without, events, frozen)
	inSlot := func(c protocol.TimetableCell) bool {
		return c.LessonDate == date && c.ClassName == cls && c.Period == period
	}
	if !slices.Equal(canonicalCells(withWeek, inSlot, false), canonicalCells(woWeek, inSlot, false)) {
		return nil, fmt.Errorf("%w: 이 대강을 바탕으로 반영된 다른 승인 변경이 있어 취소하면 %s 주 시간표의 다른 칸이 함께 바뀝니다. 그 변경을 먼저 조정한 뒤 취소하세요",
			ErrAutoTripCancelConflict, mon)
	}
	if slices.Equal(canonicalCells(withWeek, inSlot, true), canonicalCells(woWeek, inSlot, true)) {
		return pending, nil // 칸이 그대로(적용 보류·미배정 등)면 되살아나는 수업 겹침도 없음
	}
	baseWeek := buildEffectiveWeekCells(mon, cells, tMap, nil, events, nil)
	if msg := restoredTeacherClash(woWeek, baseWeek, inSlot, tMap); msg != "" {
		return nil, fmt.Errorf("%w: %s", ErrAutoTripCancelConflict, msg)
	}
	return pending, nil
}

// publishAutoTripCancelled는 명시 취소를 출장 교사·대강 참여 교사에게 알립니다(사유·처리자는 알림 자료에서 지움).
func (s *Service) publishAutoTripCancelled(rq protocol.TimetableChangeRequest, actorID, actorName string) {
	if s.bus == nil {
		return
	}
	s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
		Type:      protocol.EventTimetableRejected,
		Title:     fmt.Sprintf("[출장 대강 취소] %s반 %d교시", rq.SourceCell.ClassName, rq.SourceCell.Period),
		Message:   fmt.Sprintf("%s %s 출장 대강이 행사·공고 변경으로 일과계에서 취소되었습니다. 원래 수업대로 진행합니다.", rq.SourceDate, requestSubjectLabel(rq)),
		TargetIDs: compactIDs(append([]string{rq.RequesterID}, CollectParticipantTeacherIDs(rq)...)...),
		ActorID:   strings.TrimSpace(actorID),
		ActorName: actorName,
		Payload:   notHeldNotifyPayload(rq),
	}))
}
