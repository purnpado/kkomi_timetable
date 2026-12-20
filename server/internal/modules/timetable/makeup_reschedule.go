package timetable

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 승인된 실시 전 보강의 일정 재편성(새 보강 신청이 기존 승인 보강 1건을 대체)
// (확정 기준·미확정 항목은 pkg/protocol/models_makeup_reschedule.go 머리말 참고)
//
//   - 신청은 기존 보강 신청 경로를 그대로 쓰고 reschedulesMakeupId로 기존 보강을 지정합니다(prepareRescheduleTx).
//   - 기존 보강은 새 신청이 승인되는 트랜잭션 안에서만 CANCELLED가 됩니다(applyRescheduleOnApproveTx).
//     새 신청의 승인 검사가 하나라도 실패하면 트랜잭션 전체가 롤백되어 기존 보강은 승인 상태로 남습니다.

var (
	// ErrMakeupRescheduleInvalid는 재편성 신청 형식이 맞지 않을 때 반환됩니다(400).
	ErrMakeupRescheduleInvalid = errors.New("보강 일정 재편성 신청이 올바르지 않습니다")
	// ErrMakeupRescheduleConflict는 기존 보강의 상태·날짜·중복 신청 때문에 재편성할 수 없을 때 반환됩니다(409).
	ErrMakeupRescheduleConflict = errors.New("보강 일정을 재편성할 수 없습니다")
	// ErrMakeupRescheduleForbidden은 일반 교사가 자신과 관련 없는 보강을 재편성하려 할 때 반환됩니다(403).
	ErrMakeupRescheduleForbidden = errors.New("권한 없음: 기존 보강의 신청자·보강 교사·내어준 교사만 재편성을 신청할 수 있습니다")
)

// isRescheduleRequest는 기존 승인 보강을 대체하는 재편성 신청인지 판별합니다.
func isRescheduleRequest(rq protocol.TimetableChangeRequest) bool {
	return isMakeupRequest(rq) && strings.TrimSpace(rq.ReschedulesMakeupID) != ""
}

// makeupInvolvedIDs는 보강의 신청자·보강 교사·내어준 교사(협력 교사 포함)입니다.
func makeupInvolvedIDs(mk protocol.TimetableChangeRequest) []string {
	ids := append([]string{mk.RequesterID, mk.PartnerID}, protocol.AllCellTeachers(mk.TargetCell)...)
	if IsMakeupReplaceRequest(mk) {
		ids = append(ids, protocol.AllCellTeachers(mk.SourceCell)...)
	}
	return compactIDs(ids...)
}

// sameMakeupSlot은 두 보강이 날짜·교시·보강 교사·방식까지 같은지(재편성할 내용이 없는지) 판별합니다.
func sameMakeupSlot(a, b protocol.TimetableChangeRequest) bool {
	return strings.TrimSpace(a.TargetDate) == strings.TrimSpace(b.TargetDate) && a.TargetCell.Period == b.TargetCell.Period &&
		strings.TrimSpace(a.MakeupMode) == strings.TrimSpace(b.MakeupMode) &&
		slices.Equal(sortedTeachers(a.TargetCell), sortedTeachers(b.TargetCell))
}

// loadRescheduleOriginalTx는 재편성 대상 기존 보강을 읽어 승인·실시 전인지 확인합니다.
func loadRescheduleOriginalTx(tx *database.TxStore, origID, today string) (*protocol.TimetableChangeRequest, error) {
	orig, err := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", origID)
	if err != nil || orig == nil || !isMakeupRequest(*orig) {
		return nil, fmt.Errorf("%w: 재편성할 기존 보강(%s)을 찾을 수 없습니다", ErrMakeupRescheduleInvalid, origID)
	}
	if orig.Status != protocol.StatusApproved {
		return nil, fmt.Errorf("%w: 기존 보강(%s)이 승인 상태가 아닙니다(현재: %s). 이미 취소·정정되었거나 승인 전입니다",
			ErrMakeupRescheduleConflict, origID, orig.Status)
	}
	if _, pErr := time.Parse("2006-01-02", strings.TrimSpace(orig.TargetDate)); pErr != nil {
		return nil, fmt.Errorf("%w: 기존 보강 날짜(%q)를 확인할 수 없습니다", ErrMakeupRescheduleConflict, orig.TargetDate)
	}
	if makeupExecuted(*orig, today) {
		return nil, fmt.Errorf("%w: 기존 보강 날짜(%s)가 지나 실시된 것으로 처리되었습니다. 실제로 실시하지 않았다면 미실시 정정을 쓰세요",
			ErrMakeupRescheduleConflict, orig.TargetDate)
	}
	return orig, nil
}

// prepareRescheduleTx는 재편성 신청을 검증하고 연결 대강·기존 보강 기록을 서버 기준으로 맞춥니다(신청 검증·저장 트랜잭션에서 호출, 반복 호출 안전).
func prepareRescheduleTx(tx *database.TxStore, req *protocol.TimetableChangeRequest, isAdmin bool) error {
	origID := strings.TrimSpace(req.ReschedulesMakeupID)
	req.ReschedulesMakeupID, req.RescheduleRecord = origID, nil
	if origID == "" {
		return nil
	}
	if !isMakeupRequest(*req) {
		return fmt.Errorf("%w: 보강(MAKEUP_CLASS) 신청만 기존 보강을 재편성할 수 있습니다", ErrMakeupRescheduleInvalid)
	}
	if origID == req.ID {
		return fmt.Errorf("%w: 자기 자신을 재편성할 수 없습니다", ErrMakeupRescheduleInvalid)
	}
	today := todayDate()
	orig, err := loadRescheduleOriginalTx(tx, origID, today)
	if err != nil {
		return err
	}
	if d := strings.TrimSpace(req.TargetDate); d < today {
		return fmt.Errorf("%w: 지난 날짜(%s)로 재편성할 수 없습니다", ErrMakeupRescheduleInvalid, d)
	}
	nc, ns := makeupClassAndSubject(*req)
	oc, osj := makeupClassAndSubject(*orig)
	if nc != oc || ns != osj {
		return fmt.Errorf("%w: 재편성은 같은 학급·과목의 보강만 옮길 수 있습니다(기존 %s·%s, 신청 %s·%s). 다른 보강은 새로 신청하세요",
			ErrMakeupRescheduleInvalid, oc, osj, nc, ns)
	}
	if sameMakeupSlot(*req, *orig) {
		return fmt.Errorf("%w: 기존 보강과 날짜·교시·보강 교사·방식이 모두 같아 바꿀 내용이 없습니다", ErrMakeupRescheduleInvalid)
	}
	link := strings.TrimSpace(orig.LinkedSubstitutionID)
	if l := strings.TrimSpace(req.LinkedSubstitutionID); l != "" && l != link {
		return fmt.Errorf("%w: 재편성 보강의 연결 대강(%s)은 기존 보강의 연결 대강(%q)과 같아야 합니다", ErrMakeupRescheduleInvalid, l, link)
	}
	req.LinkedSubstitutionID = link
	if !isAdmin {
		if !slices.Contains(makeupInvolvedIDs(*orig), strings.TrimSpace(req.RequesterID)) {
			return ErrMakeupRescheduleForbidden
		}
		// 일반 교사 재편성은 빈 교시 방식이어도 신청자가 보낸 동의 값을 믿지 않고 영향받는 교사 전원 미동의로 시작합니다
		// (수업교환과 같이 상대 동의 → 일과계 승인, 미동의는 사유 있는 예외 확정으로만 승인).
		req.PartnerAgreed, req.PartnerAgreements, req.PartnerAgreedAt, req.AgreementNote = false, nil, "", ""
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("재편성 신청 중복을 확인하지 못했습니다: %w", err)
	}
	for _, other := range reqs {
		if other.ID != req.ID && other.Status == protocol.StatusStaging && strings.TrimSpace(other.ReschedulesMakeupID) == origID {
			return fmt.Errorf("%w: 기존 보강(%s)에는 이미 승인 대기 중인 재편성 신청(%s)이 있습니다. 그 신청을 철회·반려한 뒤 다시 신청하세요",
				ErrMakeupRescheduleConflict, origID, other.ID)
		}
	}
	rec := &protocol.MakeupRescheduleRecord{
		OriginalID: orig.ID, OriginalDate: orig.TargetDate, OriginalMakeupMode: orig.MakeupMode, OriginalTargetCell: orig.TargetCell,
		OriginalPartnerID: orig.PartnerID, OriginalLinkedSubstitutionID: link,
	}
	if IsMakeupReplaceRequest(*orig) {
		src := orig.SourceCell
		rec.OriginalSourceCell = &src
	}
	req.RescheduleRecord = rec
	return nil
}

// prepareRescheduleSubmit은 신청 검증 전에 재편성 대상을 확인합니다(저장 트랜잭션에서 다시 확인).
func (s *Service) prepareRescheduleSubmit(req *protocol.TimetableChangeRequest, isAdmin bool) error {
	req.RescheduleRecord = nil
	if strings.TrimSpace(req.ReschedulesMakeupID) == "" {
		req.ReschedulesMakeupID = ""
		return nil
	}
	return s.store.WithTx(func(tx *database.TxStore) error { return prepareRescheduleTx(tx, req, isAdmin) })
}

// applyRescheduleOnApproveTx는 재편성 신청 승인 트랜잭션 맨 앞에서 기존 보강을 다시 확인하고 CANCELLED로 바꿉니다.
// 이후 새 신청의 승인 검사가 실패하면 호출 트랜잭션 전체가 롤백되어 기존 보강은 승인 상태로 남습니다.
// 돌려주는 값은 취소한 기존 보강(알림용)이며, 재편성 신청이 아니면 nil입니다.
func applyRescheduleOnApproveTx(tx *database.TxStore, rq *protocol.TimetableChangeRequest, in *protocol.MakeupRescheduleApproveInput, reviewerID, reviewerName, now string) (*protocol.TimetableChangeRequest, error) {
	if strings.TrimSpace(rq.ReschedulesMakeupID) == "" {
		return nil, nil
	}
	if !isRescheduleRequest(*rq) {
		return nil, fmt.Errorf("%w: 보강 신청만 재편성으로 승인할 수 있습니다", ErrMakeupRescheduleInvalid)
	}
	today := todayDate()
	orig, err := loadRescheduleOriginalTx(tx, strings.TrimSpace(rq.ReschedulesMakeupID), today)
	if err != nil {
		return nil, err
	}
	if d := strings.TrimSpace(rq.TargetDate); d < today {
		return nil, fmt.Errorf("%w: 재편성 보강 날짜(%s)가 이미 지났습니다. 새 날짜로 다시 신청하세요", ErrMakeupRescheduleConflict, d)
	}
	if strings.TrimSpace(orig.LinkedSubstitutionID) != strings.TrimSpace(rq.LinkedSubstitutionID) {
		return nil, fmt.Errorf("%w: 신청 뒤 기존 보강의 연결 대강이 바뀌었습니다. 다시 신청하세요", ErrMakeupRescheduleConflict)
	}
	sameDay := strings.TrimSpace(orig.TargetDate) == today
	if sameDay && (in == nil || !in.ConfirmOriginalSameDayNotHeld) {
		return nil, fmt.Errorf("%w: %w (기존 보강 날짜 %s). 기존 보강을 실시하지 않은 것이 맞으면 confirmOriginalSameDayNotHeld를 확인해 다시 요청하세요",
			ErrMakeupRescheduleConflict, ErrMakeupSameDayConfirmRequired, orig.TargetDate)
	}
	held, err := makeupHeldAsTx(tx, *orig)
	if err != nil {
		return nil, err
	}
	if _, err := checkMakeupCancelSafeTx(tx, *orig, held); err != nil {
		return nil, fmt.Errorf("%w: 기존 보강(%s)을 대체할 수 없습니다 — %w", ErrMakeupRescheduleConflict, orig.ID, err)
	}
	reason := fmt.Sprintf("보강 일정 재편성: 새 보강(%s, %s %d교시)으로 대체", rq.ID, rq.TargetDate, rq.TargetCell.Period)
	cancel := protocol.MakeupCancellation{
		PrevStatus: orig.Status, NewStatus: protocol.StatusCancelled, WasHeld: held, SameDay: sameDay, SameDayNotHeldConfirmed: sameDay,
		LinkedSubstitutionID: strings.TrimSpace(orig.LinkedSubstitutionID), RescheduledToID: rq.ID,
		Reason: reason, DecidedByID: strings.TrimSpace(reviewerID), DecidedBy: reviewerName, DecidedAt: now,
	}
	orig.Status = protocol.StatusCancelled
	orig.CancelHistory = append(orig.CancelHistory, cancel)
	if err := tx.SaveRecord("timetable_requests", orig.ID, *orig); err != nil {
		return nil, err
	}
	if link := cancel.LinkedSubstitutionID; link != "" && lastMakeupKeptFor(*orig, link) {
		// 인정된 대강에 유지(KEEP)된 보강을 옮기면 새 보강이 그 결정을 이어받아, 다시 재편성해도 계속 승계됩니다.
		rq.MakeupLinkHistory = append(rq.MakeupLinkHistory, protocol.MakeupLinkDecision{
			Action: protocol.MakeupLinkActionKeep, SubstitutionID: link, Origin: protocol.MakeupLinkOriginReschedule,
			PrevStatus: rq.Status, InheritedFromID: orig.ID, Reason: fmt.Sprintf("보강 일정 재편성: 기존 보강(%s)의 유지 결정 승계", orig.ID),
			DecidedByID: strings.TrimSpace(reviewerID), DecidedBy: reviewerName, DecidedAt: now,
		})
	}
	if rq.RescheduleRecord == nil { // 이전 자료 호환: 신청 때 기록이 없으면 지금 모습으로 남김
		rq.RescheduleRecord = &protocol.MakeupRescheduleRecord{OriginalID: orig.ID, OriginalDate: orig.TargetDate, OriginalMakeupMode: orig.MakeupMode,
			OriginalTargetCell: orig.TargetCell, OriginalPartnerID: orig.PartnerID, OriginalLinkedSubstitutionID: cancel.LinkedSubstitutionID}
	}
	rq.RescheduleRecord.OriginalWasHeld, rq.RescheduleRecord.OriginalSameDay = held, sameDay
	rq.RescheduleRecord.SameDayNotHeldConfirmed, rq.RescheduleRecord.ApprovedAt = sameDay, now
	if err := tx.AppendAuditLog(protocol.DomainEvent{
		Type:       protocol.EventMakeupRescheduled,
		ActorID:    strings.TrimSpace(reviewerID),
		ActorName:  reviewerName,
		Title:      fmt.Sprintf("[보강 일정 재편성] %s %s반 %d교시 → %s %d교시", orig.TargetDate, orig.TargetCell.ClassName, orig.TargetCell.Period, rq.TargetDate, rq.TargetCell.Period),
		Message:    fmt.Sprintf("기존 보강(%s) %s → %s · 새 보강(%s) 승인 · 당일 미실시 확인: %t · 처리자: %s", orig.ID, cancel.PrevStatus, cancel.NewStatus, rq.ID, sameDay, reviewerName),
		OccurredAt: now,
	}); err != nil {
		return nil, fmt.Errorf("보강 재편성 감사 로그 기록 실패: %w", err)
	}
	return orig, nil
}

// publishMakeupRescheduled는 재편성으로 대체된 기존 보강의 관련 교사에게 알립니다(새 보강의 승인 알림은 따로 보냄, 별도 동의 불필요).
func (s *Service) publishMakeupRescheduled(orig, next protocol.TimetableChangeRequest, actorName string) {
	if s.bus == nil {
		return
	}
	sameTime := strings.TrimSpace(orig.TargetDate) == strings.TrimSpace(next.TargetDate) && orig.TargetCell.Period == next.TargetCell.Period
	msg := fmt.Sprintf("%s %d교시 %s 보강이 %s %d교시로 재편성되었습니다.", orig.TargetDate, orig.TargetCell.Period, orig.TargetCell.Subject, next.TargetDate, next.TargetCell.Period)
	if sameTime {
		msg = fmt.Sprintf("%s %d교시 %s 보강의 담당 교사·방식이 바뀌었습니다(날짜·교시는 그대로).", orig.TargetDate, orig.TargetCell.Period, orig.TargetCell.Subject)
	}
	// 같은 칸을 새 보강이 다시 대체하면 원수업은 돌아오지 않으므로 복원 안내를 하지 않습니다.
	if IsMakeupReplaceRequest(orig) && !(sameTime && IsMakeupReplaceRequest(next)) {
		msg += fmt.Sprintf(" 기존 날짜의 원수업 %s(%s) 수업은 원래대로 진행됩니다.", orig.SourceCell.Subject, orig.PartnerName)
	}
	s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
		Type:      protocol.EventMakeupRescheduled,
		Title:     fmt.Sprintf("[보강 일정 변경] %s반 %d교시", orig.TargetCell.ClassName, orig.TargetCell.Period),
		Message:   msg,
		TargetIDs: uniqueIDs(append(makeupNotifyIDs(orig), makeupNotifyIDs(next)...)),
		ActorName: actorName,
		Payload:   notHeldNotifyPayload(orig), // 일반 교사도 받으므로 처리 사유·처리자 등 비공개 기록 제거
	}))
}

// rescheduleParticipantIDs는 재편성 신청에서 동의가 필요한 보강 교사(새 보강·기존 보강, 협력 교사 포함)입니다.
// 새 내어주는 교사(수업 대체형)는 CollectParticipantTeacherIDs가 이미 포함하고, 기존 내어준 교사는 수업이 돌아오므로 알림만 받습니다.
func rescheduleParticipantIDs(req protocol.TimetableChangeRequest) []string {
	if !isRescheduleRequest(req) {
		return nil
	}
	ids := protocol.AllCellTeachers(req.TargetCell)
	if rec := req.RescheduleRecord; rec != nil {
		ids = append(ids, protocol.AllCellTeachers(rec.OriginalTargetCell)...)
	}
	return ids
}

// rescheduleInheritsKeep는 재편성 신청 mk가 대체하는 기존 보강이 대강 subID에 유지(KEEP)된 보강인지 판별합니다.
// 기존 보강은 승인 상태이거나(신청·승인 직전), 바로 이 신청으로 대체되어 취소된 상태여야 합니다.
func rescheduleInheritsKeep(mk protocol.TimetableChangeRequest, reqs []protocol.TimetableChangeRequest, subID string) bool {
	replaces := strings.TrimSpace(mk.ReschedulesMakeupID)
	if replaces == "" {
		return false
	}
	for _, o := range reqs {
		if o.ID != replaces || strings.TrimSpace(o.LinkedSubstitutionID) != subID || !lastMakeupKeptFor(o, subID) {
			continue
		}
		if o.Status == protocol.StatusApproved {
			return true
		}
		n := len(o.CancelHistory)
		return o.Status == protocol.StatusCancelled && n > 0 && o.CancelHistory[n-1].RescheduledToID == mk.ID
	}
	return false
}

// pendingReschedulesTx는 기존 보강 origID를 대체하려는 승인 대기 재편성 신청 ID입니다(개별 취소 경고용).
func pendingReschedulesTx(tx *database.TxStore, origID string) ([]string, error) {
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return nil, fmt.Errorf("대기 중인 재편성 신청을 확인하지 못했습니다: %w", err)
	}
	var ids []string
	for _, rq := range reqs {
		if rq.Status == protocol.StatusStaging && strings.TrimSpace(rq.ReschedulesMakeupID) == origID {
			ids = append(ids, rq.ID)
		}
	}
	return ids, nil
}

// uniqueIDs는 빈 값과 중복을 뺀 ID 목록입니다(순서 유지).
func uniqueIDs(ids []string) []string {
	var out []string
	for _, id := range compactIDs(ids...) {
		if !slices.Contains(out, id) {
			out = append(out, id)
		}
	}
	return out
}
