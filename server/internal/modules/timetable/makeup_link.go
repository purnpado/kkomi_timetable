package timetable

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 보강(MAKEUP_CLASS)과 시수 미인정 대강의 연결, 대강 인정 변경 시 연결 보강의 유지·취소 처리
// (확정 기준은 pkg/protocol/models_makeup_link.go 머리말 참고)

// ErrMakeupLinkInvalid는 보강 신청·승인 시 연결한 대강이 연결 조건에 맞지 않을 때 반환됩니다.
var ErrMakeupLinkInvalid = errors.New("보강에 연결한 대강이 연결 조건에 맞지 않습니다")

// ErrMakeupDecisionRequired는 미인정 대강을 인정으로 바꾸는데 실시 전 연결 보강의 유지·취소가 정해지지 않았을 때 반환됩니다.
var ErrMakeupDecisionRequired = errors.New("인정으로 바꾸는 대강에 실시 전 연결 보강이 있어 유지 또는 취소를 정해야 합니다")

// todayDate는 보강 실시 여부 판정 기준일(서버 현지 날짜)입니다.
func todayDate() string { return currentTime().Format("2006-01-02") }

func isMakeupRequest(rq protocol.TimetableChangeRequest) bool {
	return rq.RequestType == "MAKEUP_CLASS"
}

// isActiveMakeup은 대기 중이거나 승인된(취소·반려되지 않은) 보강인지 판별합니다.
func isActiveMakeup(rq protocol.TimetableChangeRequest) bool {
	return isMakeupRequest(rq) && (rq.Status == protocol.StatusStaging || rq.Status == protocol.StatusApproved)
}

// makeupExecuted는 승인된 보강의 날짜가 지났는지(자동 실시 처리 대상인지) 판별합니다. 당일은 실시 전으로 봅니다.
func makeupExecuted(rq protocol.TimetableChangeRequest, today string) bool {
	d := strings.TrimSpace(rq.TargetDate)
	return rq.Status == protocol.StatusApproved && d != "" && d < today
}

// linkedMakeupsOf는 대강 subID에 연결된 보강을 모두(취소·반려 포함) 날짜순으로 돌려줍니다.
func linkedMakeupsOf(subID string, reqs []protocol.TimetableChangeRequest) []protocol.TimetableChangeRequest {
	var out []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if isMakeupRequest(rq) && subID != "" && strings.TrimSpace(rq.LinkedSubstitutionID) == subID {
			out = append(out, rq)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].TargetDate != out[j].TargetDate {
			return out[i].TargetDate < out[j].TargetDate
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// linkedMakeupView는 연결 보강 1건의 조회 정보를 만듭니다.
func linkedMakeupView(mk protocol.TimetableChangeRequest, today string) protocol.SubstitutionLinkedMakeup {
	cls, subj := makeupClassAndSubject(mk)
	v := protocol.SubstitutionLinkedMakeup{
		RequestID: mk.ID, Status: mk.Status, TargetDate: mk.TargetDate, Period: mk.TargetCell.Period,
		ClassName: cls, Subject: subj, TeacherID: mk.TargetCell.TeacherID, RequesterID: mk.RequesterID,
		Executed: makeupExecuted(mk, today), AllowedActions: []string{}, SameDay: makeupSameDay(mk, today),
	}
	if v.TeacherID == "" {
		v.TeacherID = mk.PartnerID
	}
	switch {
	case !isActiveMakeup(mk):
	case v.Executed:
		v.AllowedActions = []string{protocol.MakeupLinkActionKeep}
	default:
		v.AllowedActions = []string{protocol.MakeupLinkActionKeep, protocol.MakeupLinkActionCancel}
		v.SameDayConfirmRequired = v.SameDay
	}
	if n := len(mk.MakeupLinkHistory); n > 0 {
		last := mk.MakeupLinkHistory[n-1]
		v.LastDecision = &last
	}
	return v
}

// linkedMakeupViews는 대강에 연결된 보강 조회 목록과 인정 변경 시 결정이 필요한지 여부를 돌려줍니다.
func linkedMakeupViews(subID string, reqs []protocol.TimetableChangeRequest, today string) ([]protocol.SubstitutionLinkedMakeup, bool) {
	views := []protocol.SubstitutionLinkedMakeup{}
	need := false
	for _, mk := range linkedMakeupsOf(subID, reqs) {
		v := linkedMakeupView(mk, today)
		need = need || (isActiveMakeup(mk) && !v.Executed)
		views = append(views, v)
	}
	return views, need
}

// lastMakeupKeptFor는 보강이 대강 subID의 인정 변경 때 유지(KEEP) 처리된 적이 있는지 판별합니다.
func lastMakeupKeptFor(mk protocol.TimetableChangeRequest, subID string) bool {
	for i := len(mk.MakeupLinkHistory) - 1; i >= 0; i-- {
		if d := mk.MakeupLinkHistory[i]; d.SubstitutionID == subID {
			return d.Action == protocol.MakeupLinkActionKeep
		}
	}
	return false
}

// checkMakeupLink는 보강 mk의 대강 연결을 검증합니다. approving이 true이면 승인 시점 검증입니다.
//   - 연결 대상은 대강 교사가 지정된 승인된 대강이고, 보강의 학급·과목이 대강 원수업과 같아야 합니다.
//   - 대강이 현재 시수 미인정이어야 합니다(승인 시점에는 인정 변경 때 유지된 보강이면 허용).
//   - 한 대강(1시간 결손)에는 대기·승인 중인 연결 보강을 1건만 둡니다(이중 보충 방지).
func checkMakeupLink(mk protocol.TimetableChangeRequest, reqs []protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher, cross, approving bool) error {
	subID := strings.TrimSpace(mk.LinkedSubstitutionID)
	if subID == "" {
		return nil
	}
	if !isMakeupRequest(mk) {
		return fmt.Errorf("%w: 보강(MAKEUP_CLASS) 신청만 대강을 연결할 수 있습니다", ErrMakeupLinkInvalid)
	}
	var sub *protocol.TimetableChangeRequest
	for i := range reqs {
		if reqs[i].ID == subID {
			sub = &reqs[i]
			break
		}
	}
	if sub == nil || !IsSubstitutionCreditTarget(*sub) || sub.Status != protocol.StatusApproved {
		return fmt.Errorf("%w: 연결한 대강(%s)이 없거나 승인된 대강이 아닙니다", ErrMakeupLinkInvalid, subID)
	}
	cls, subj := makeupClassAndSubject(mk)
	if cls != strings.TrimSpace(sub.SourceCell.ClassName) || subj != strings.TrimSpace(sub.SourceCell.Subject) {
		return fmt.Errorf("%w: 보강 학급·과목(%s·%s)이 대강 원수업(%s·%s)과 다릅니다", ErrMakeupLinkInvalid,
			cls, subj, sub.SourceCell.ClassName, sub.SourceCell.Subject)
	}
	replaces := strings.TrimSpace(mk.ReschedulesMakeupID) // 재편성 신청이 대체할 기존 보강(makeup_reschedule.go)
	keptOrig := rescheduleInheritsKeep(mk, reqs, subID)   // 인정 변경 때 유지된 보강을 옮기는 재편성은 유지 결정을 이어받음
	if effectiveSubstitutionCredit(*sub, tMap, cross) && !(approving && lastMakeupKeptFor(mk, subID)) && !keptOrig {
		return fmt.Errorf("%w: 연결한 대강(%s)은 이미 시수 인정되어 보충할 결손이 없습니다", ErrMakeupLinkInvalid, subID)
	}
	for _, other := range reqs {
		if other.ID == mk.ID || (replaces != "" && other.ID == replaces) || strings.TrimSpace(other.LinkedSubstitutionID) != subID || !isActiveMakeup(other) {
			continue
		}
		return fmt.Errorf("%w: 대강(%s)에는 이미 연결된 보강(%s)이 있습니다", ErrMakeupLinkInvalid, subID, other.ID)
	}
	return nil
}

// checkMakeupLinkTx는 트랜잭션 안에서 보강의 대강 연결을 검증합니다.
func checkMakeupLinkTx(tx *database.TxStore, mk protocol.TimetableChangeRequest, approving bool) error {
	if strings.TrimSpace(mk.LinkedSubstitutionID) == "" {
		return nil
	}
	tMap, cross, err := loadCreditContextTx(tx)
	if err != nil {
		return fmt.Errorf("대강 연결을 확인하지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("대강 연결을 확인하지 못했습니다: %w", err)
	}
	if err := checkMakeupLink(mk, reqs, tMap, cross, approving); err != nil {
		return err
	}
	// 수동 보충완료 표시된 결손에 보강을 더 연결하면 이중 집계되므로 거부(makeup_slot.go)
	return checkLinkedDebtNotResolvedTx(tx, strings.TrimSpace(mk.LinkedSubstitutionID))
}

// plannedMakeupAction은 연결 보강 1건에 적용할 처리입니다.
type plannedMakeupAction struct {
	makeup   protocol.TimetableChangeRequest
	action   string
	executed bool
	sameDay  bool // 승인·당일 보강의 CANCEL(실제 미실시 확인을 받은 경우에만 계획에 남음)
}

// planMakeupActions는 대강 sub를 인정으로 바꿀 때 실시 전·실시 후 연결 보강별 처리를 정하고 입력을 검증합니다.
// actions는 이 대강의 연결 보강 ID만 담아야 하며, 실시한 보강은 입력이 없어도 KEEP(실시 기록 유지)입니다.
// confirmed는 실제 미실시를 확인한 보강 ID이며, CANCEL을 고른 승인·당일 보강이 빠져 있으면 거부합니다(409).
func planMakeupActions(subID string, reqs []protocol.TimetableChangeRequest, actions map[string]string, confirmed map[string]bool, today string) ([]plannedMakeupAction, error) {
	linked := map[string]bool{}
	var plans []plannedMakeupAction
	var missing []string
	for _, mk := range linkedMakeupsOf(subID, reqs) {
		if !isActiveMakeup(mk) {
			continue
		}
		linked[mk.ID] = true
		executed := makeupExecuted(mk, today)
		act := strings.ToUpper(strings.TrimSpace(actions[mk.ID]))
		switch {
		case act == "" && executed:
			act = protocol.MakeupLinkActionKeep
		case act == "":
			missing = append(missing, mk.ID)
			continue
		case act != protocol.MakeupLinkActionKeep && act != protocol.MakeupLinkActionCancel:
			return nil, fmt.Errorf("보강 처리 방식은 KEEP(유지) 또는 CANCEL(취소)여야 합니다 (보강 %s, 입력: %q)", mk.ID, actions[mk.ID])
		case act == protocol.MakeupLinkActionCancel && executed:
			return nil, fmt.Errorf("보강(%s, %s)은 이미 실시되어 취소할 수 없습니다. 실제 실시 기록은 유지됩니다(KEEP)", mk.ID, mk.TargetDate)
		}
		sameDay := act == protocol.MakeupLinkActionCancel && makeupSameDay(mk, today)
		plans = append(plans, plannedMakeupAction{makeup: mk, action: act, executed: executed, sameDay: sameDay})
	}
	for id := range actions {
		if !linked[strings.TrimSpace(id)] {
			return nil, fmt.Errorf("보강(%s)은 대강(%s)에 연결된 처리 대상 보강이 아닙니다", id, subID)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		return nil, fmt.Errorf("%w: 대강(%s)의 실시 전 연결 보강 %s의 처리(KEEP 또는 CANCEL)를 선택해 주세요",
			ErrMakeupDecisionRequired, subID, strings.Join(missing, ", "))
	}
	if err := requireSameDayConfirmations(subID, plans, confirmed); err != nil {
		return nil, err
	}
	return plans, nil
}

// applyMakeupPlansTx는 정해진 연결 보강 처리를 기록합니다. 취소는 상태만 CANCELLED로 바꾸며 기록은 지우지 않습니다.
// 돌려주는 notify는 취소된 보강의 관련 교사(신청자·참여 교사·보강 수업 교사)입니다.
func applyMakeupPlansTx(tx *database.TxStore, plans []plannedMakeupAction, subID, origin, reason, actorID, actorName, now string, res *protocol.MakeupLinkResult) ([]protocol.TimetableChangeRequest, error) {
	var cancelled []protocol.TimetableChangeRequest
	for _, p := range plans {
		mk := p.makeup
		mk.MakeupLinkHistory = append(mk.MakeupLinkHistory, protocol.MakeupLinkDecision{
			Action: p.action, Executed: p.executed, SubstitutionID: subID, Origin: origin, PrevStatus: mk.Status,
			SameDay: p.sameDay, SameDayNotHeldConfirmed: p.sameDay,
			Reason: reason, DecidedByID: strings.TrimSpace(actorID), DecidedBy: actorName, DecidedAt: now,
		})
		if p.action == protocol.MakeupLinkActionCancel {
			// 개별 취소와 같은 시간표 정합성 검사(실패 시 호출 트랜잭션 전체 롤백, API 409)
			if err := guardLinkedMakeupCancelTx(tx, p.makeup); err != nil {
				return nil, err
			}
			mk.Status = protocol.StatusCancelled
		}
		if err := tx.SaveRecord("timetable_requests", mk.ID, mk); err != nil {
			return nil, err
		}
		label := "유지(추가 시수)"
		if p.action == protocol.MakeupLinkActionCancel {
			label = "취소"
			res.CancelledMakeupIDs = append(res.CancelledMakeupIDs, mk.ID)
			cancelled = append(cancelled, mk)
		} else {
			if p.executed {
				label = "유지(실시 기록·추가 시수)"
			}
			res.KeptMakeupIDs = append(res.KeptMakeupIDs, mk.ID)
		}
		if err := tx.AppendAuditLog(protocol.DomainEvent{
			Type:       protocol.EventSubstitutionCreditChanged,
			ActorID:    strings.TrimSpace(actorID),
			ActorName:  actorName,
			Title:      fmt.Sprintf("[연결 보강 %s] %s %s반 %d교시", label, mk.TargetDate, mk.TargetCell.ClassName, mk.TargetCell.Period),
			Message:    fmt.Sprintf("보강(%s) · 연결 대강(%s) 인정 변경 · 이전 상태: %s · 처리자: %s · 사유: %s", mk.ID, subID, p.makeup.Status, actorName, reason),
			OccurredAt: now,
		}); err != nil {
			return nil, fmt.Errorf("연결 보강 처리 감사 로그 기록 실패: %w", err)
		}
	}
	return cancelled, nil
}

// makeupNotifyIDs는 보강 취소 알림을 받을 관련 교사입니다(신청 취소 알림과 같은 범위 + 보강 수업 교사).
func makeupNotifyIDs(mk protocol.TimetableChangeRequest) []string {
	return uniqueIDs(append(append([]string{mk.RequesterID}, protocol.AllCellTeachers(mk.TargetCell)...), CollectParticipantTeacherIDs(mk)...)) // 협력 교사 포함
}

// publishMakeupCancellations는 연결 대강 인정 변경으로 취소된 보강을 관련 교사에게 알립니다(별도 동의 불필요).
func (s *Service) publishMakeupCancellations(cancelled []protocol.TimetableChangeRequest, actorID, actorName string) {
	if s.bus == nil {
		return
	}
	for _, mk := range cancelled {
		s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
			Type:      protocol.EventTimetableRejected,
			Title:     fmt.Sprintf("[보강 취소] %s반 %d교시", mk.TargetCell.ClassName, mk.TargetCell.Period),
			Message:   fmt.Sprintf("%s %s 보강이 연결된 대강의 시수 인정 변경에 따라 취소되었습니다.", mk.TargetDate, mk.TargetCell.Subject),
			TargetIDs: makeupNotifyIDs(mk),
			ActorID:   strings.TrimSpace(actorID),
			ActorName: actorName,
			Payload:   notHeldNotifyPayload(mk), // 처리 사유·처리자 등 비공개 기록 제거(일반 교사 수신)
		}))
	}
}

// redactMakeupLinkReasons는 일과계가 아닌 사용자에게 보낼 목록에서 보강 처리 사유(대강 인정 변경 사유와 같음)를 숨깁니다.
func redactMakeupLinkReasons(reqs []protocol.TimetableChangeRequest, isAdmin bool) {
	if isAdmin {
		return
	}
	for i := range reqs {
		if len(reqs[i].MakeupLinkHistory) == 0 {
			continue
		}
		h := append([]protocol.MakeupLinkDecision{}, reqs[i].MakeupLinkHistory...)
		for j := range h {
			h[j].Reason = ""
			h[j].DecidedBy = ""
			h[j].DecidedByID = ""
		}
		reqs[i].MakeupLinkHistory = h
	}
}
