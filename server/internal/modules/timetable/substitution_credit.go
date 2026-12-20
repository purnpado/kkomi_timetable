package timetable

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 대강 시수 인정 사유 메모 최대 길이(글자 수)
const maxSubstitutionCreditReasonRunes = 200

// ErrSubstitutionCreditForbidden은 판정·이력 조회 권한이 없을 때 반환됩니다.
var ErrSubstitutionCreditForbidden = errors.New("권한 없음: 대강 시수 인정 이력은 일과계 담당자, 원수업 교사, 대강 교사만 볼 수 있습니다")

// IsSubstitutionCreditTarget은 시수 인정 판정 대상(대강 교사가 지정된 대강류 신청)인지 판별합니다.
func IsSubstitutionCreditTarget(rq protocol.TimetableChangeRequest) bool {
	return isSubstitutionType(rq.RequestType) && strings.TrimSpace(rq.PartnerID) != ""
}

// substitutionOriginalTeacherID는 원수업 교사 ID를 반환합니다(대리 신청자가 아닌 원래 수업 교사).
func substitutionOriginalTeacherID(rq protocol.TimetableChangeRequest) string {
	if id := strings.TrimSpace(rq.SourceCell.TeacherID); id != "" {
		return id
	}
	return rq.RequesterID
}

// CanViewSubstitutionCredit은 일과계 담당자, 원수업 교사, 대강 교사에게만 판정·이력 열람을 허용합니다.
func CanViewSubstitutionCredit(rq protocol.TimetableChangeRequest, actorID string, isAdmin bool) bool {
	if isAdmin {
		return true
	}
	actorID = strings.TrimSpace(actorID)
	if actorID == "" {
		return false
	}
	return actorID == substitutionOriginalTeacherID(rq) || actorID == strings.TrimSpace(rq.PartnerID)
}

// RedactSubstitutionCredit은 열람 권한이 없는 사용자에게 보낼 목록에서 판정 근거와 이력을 숨깁니다.
func RedactSubstitutionCredit(reqs []protocol.TimetableChangeRequest, actorID string, isAdmin bool) {
	for i := range reqs {
		if !CanViewSubstitutionCredit(reqs[i], actorID, isAdmin) {
			reqs[i].CreditDecision = nil
			reqs[i].CreditHistory = nil
		}
	}
	redactMakeupLinkReasons(reqs, isAdmin)
	redactNotHeldHistory(reqs, isAdmin) // 보강 미실시 정정 사유·처리자(makeup_not_held_policy.go)
	redactCancelHistory(reqs, isAdmin)  // 보강 개별 취소 사유·처리자(makeup_cancel.go)
}

// substitutionCreditMode는 저장된 건별 판정 값을 판정 방식으로 변환합니다.
func substitutionCreditMode(rq protocol.TimetableChangeRequest) string {
	switch {
	case rq.SameSubjectSub == nil:
		return protocol.SubstitutionCreditDefault
	case *rq.SameSubjectSub:
		return protocol.SubstitutionCreditCredit
	default:
		return protocol.SubstitutionCreditNoCredit
	}
}

// defaultSubstitutionCredit은 학교 기본 정책 결과입니다: 동교과 대강은 인정, 타교과 대강은 학교 설정에 따릅니다.
func defaultSubstitutionCredit(rq protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher, crossSubjectCredit bool) bool {
	return crossSubjectCredit || autoSameSubjectSubstitution(rq, tMap)
}

// effectiveSubstitutionCredit은 건별 판정이 있으면 그것을, 없으면 학교 기본 정책을 적용한 실제 인정 여부입니다.
func effectiveSubstitutionCredit(rq protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher, crossSubjectCredit bool) bool {
	if rq.SameSubjectSub != nil {
		return *rq.SameSubjectSub
	}
	return defaultSubstitutionCredit(rq, tMap, crossSubjectCredit)
}

func normalizeSubstitutionCreditMode(mode string) (string, error) {
	switch m := strings.ToUpper(strings.TrimSpace(mode)); m {
	case protocol.SubstitutionCreditDefault, protocol.SubstitutionCreditCredit, protocol.SubstitutionCreditNoCredit:
		return m, nil
	default:
		return "", fmt.Errorf("시수 인정 방식(creditMode)은 DEFAULT, CREDIT, NO_CREDIT 중 하나여야 합니다 (입력: %q)", mode)
	}
}

// applySubstitutionCredit은 판정을 검증해 요청에 기록하고 이력 1건을 덧붙입니다.
// requireOverrideReason이 true이면 기본 정책과 다른 판정에 사유를 요구합니다(사후 변경은 항상 사유 필수).
func applySubstitutionCredit(
	rq *protocol.TimetableChangeRequest,
	input protocol.SubstitutionCreditInput,
	stage, actorID, actorName string,
	tMap map[string]protocol.Teacher,
	crossSubjectCredit, requireOverrideReason bool,
) error {
	if !IsSubstitutionCreditTarget(*rq) {
		return errors.New("대강 교사가 지정된 대강 신청만 시수 인정 여부를 정할 수 있습니다")
	}
	mode, err := normalizeSubstitutionCreditMode(input.Mode)
	if err != nil {
		return err
	}
	reason := strings.TrimSpace(input.Reason)
	if utf8.RuneCountInString(reason) > maxSubstitutionCreditReasonRunes {
		return fmt.Errorf("시수 인정 사유 메모는 %d자 이하로 입력해 주세요", maxSubstitutionCreditReasonRunes)
	}

	prevMode := substitutionCreditMode(*rq)
	prevCredited := effectiveSubstitutionCredit(*rq, tMap, crossSubjectCredit)
	prevReason := ""
	if rq.CreditDecision != nil {
		prevReason = rq.CreditDecision.Reason
	}

	defaultCredited := defaultSubstitutionCredit(*rq, tMap, crossSubjectCredit)
	credited := defaultCredited
	switch mode {
	case protocol.SubstitutionCreditCredit:
		credited = true
	case protocol.SubstitutionCreditNoCredit:
		credited = false
	}
	overridden := credited != defaultCredited

	if stage == protocol.SubstitutionCreditStageChange {
		if mode == prevMode && credited == prevCredited {
			return errors.New("시수 인정 여부가 현재 판정과 같아 변경할 내용이 없습니다")
		}
		if reason == "" {
			return errors.New("시수 인정 여부를 사후 변경할 때는 변경 사유 메모를 반드시 입력해야 합니다")
		}
	} else if overridden && requireOverrideReason && reason == "" {
		return errors.New("일반 기준과 다르게 시수 인정 여부를 정할 때는 사유 메모를 반드시 입력해야 합니다")
	}

	switch mode {
	case protocol.SubstitutionCreditDefault:
		rq.SameSubjectSub = nil
	default:
		v := credited
		rq.SameSubjectSub = &v
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	actorID = strings.TrimSpace(actorID)
	rq.CreditDecision = &protocol.SubstitutionCreditDecision{
		Mode:            mode,
		Credited:        credited,
		DefaultCredited: defaultCredited,
		Overridden:      overridden,
		Reason:          reason,
		DecidedByID:     actorID,
		DecidedBy:       actorName,
		DecidedAt:       now,
	}
	change := protocol.SubstitutionCreditChange{
		Stage:           stage,
		Mode:            mode,
		Credited:        credited,
		DefaultCredited: defaultCredited,
		Reason:          reason,
		ChangedByID:     actorID,
		ChangedBy:       actorName,
		ChangedAt:       now,
	}
	if stage == protocol.SubstitutionCreditStageChange {
		pc := prevCredited
		change.PrevMode, change.PrevCredited, change.PrevReason = prevMode, &pc, prevReason
	}
	rq.CreditHistory = append(rq.CreditHistory, change)
	return nil
}

// loadCreditContextTx는 판정에 필요한 교사 맵과 학교 타교과 인정 설정을 트랜잭션 안에서 읽습니다.
func loadCreditContextTx(tx *database.TxStore) (map[string]protocol.Teacher, bool, error) {
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return nil, false, err
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	return tMap, loadSchoolConfigTx(tx).CrossSubjectSubCredit, nil
}

// ChangeSubstitutionCredit은 승인된 대강의 시수 인정 여부를 일과계가 사후 변경하고 이전 판정·변경자·시각·사유를 보관합니다.
// 실시 전 연결 보강이 있는 미인정→인정 변경은 ChangeSubstitutionCreditWithMakeups로 유지·취소를 함께 정해야 합니다.
func (s *Service) ChangeSubstitutionCredit(requestID, actorID, actorName string, input protocol.SubstitutionCreditInput) (*protocol.TimetableChangeRequest, error) {
	rq, _, err := s.ChangeSubstitutionCreditWithMakeups(requestID, actorID, actorName, protocol.SubstitutionCreditChangeInput{SubstitutionCreditInput: input})
	return rq, err
}

// ChangeSubstitutionCreditWithMakeups는 시수 인정 사후 변경과, 미인정→인정일 때 연결 보강의 유지·취소를 한 트랜잭션에 기록합니다.
// 실시한 보강은 실시 기록을 유지(KEEP)하고, 취소된 보강은 CANCELLED로 보존한 뒤 관련 교사에게 알립니다.
func (s *Service) ChangeSubstitutionCreditWithMakeups(requestID, actorID, actorName string, in protocol.SubstitutionCreditChangeInput) (*protocol.TimetableChangeRequest, protocol.MakeupLinkResult, error) {
	var target *protocol.TimetableChangeRequest
	res := protocol.MakeupLinkResult{KeptMakeupIDs: []string{}, CancelledMakeupIDs: []string{}}
	var cancelled []protocol.TimetableChangeRequest
	err := s.store.WithTx(func(tx *database.TxStore) error {
		loaded, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", strings.TrimSpace(requestID))
		if lErr != nil || loaded == nil {
			return fmt.Errorf("요청(%s)을 찾을 수 없습니다", requestID)
		}
		if loaded.Status != protocol.StatusApproved {
			return fmt.Errorf("승인된 대강만 시수 인정 여부를 변경할 수 있습니다 (현재 상태: %s)", loaded.Status)
		}
		tMap, cross, cErr := loadCreditContextTx(tx)
		if cErr != nil {
			return cErr
		}
		wasCredited := effectiveSubstitutionCredit(*loaded, tMap, cross)
		if aErr := applySubstitutionCredit(loaded, in.SubstitutionCreditInput, protocol.SubstitutionCreditStageChange, actorID, actorName, tMap, cross, true); aErr != nil {
			return aErr
		}
		raised := !wasCredited && effectiveSubstitutionCredit(*loaded, tMap, cross)
		if !raised && (len(in.MakeupActions) > 0 || len(sameDayConfirmSet(in.ConfirmSameDayNotHeldMakeupIDs)) > 0) {
			return errors.New("연결 보강의 유지·취소(당일 미실시 확인 포함)는 미인정 대강을 인정으로 바꿀 때만 정할 수 있습니다")
		}
		last := loaded.CreditHistory[len(loaded.CreditHistory)-1]
		if raised {
			// 미인정→인정: 연결 여부를 알 수 없는 보충 자료가 있으면 거부(트랜잭션 롤백으로 아무것도 저장되지 않음)
			if gErr := checkCreditRaiseSafeTx(tx, *loaded); gErr != nil {
				return gErr
			}
			reqs, rErr := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
			if rErr != nil {
				return fmt.Errorf("연결 보강을 확인하지 못해 시수 인정 변경을 중단합니다: %w", rErr)
			}
			plans, pErr := planMakeupActions(loaded.ID, reqs, in.MakeupActions, sameDayConfirmSet(in.ConfirmSameDayNotHeldMakeupIDs), todayDate())
			if pErr != nil {
				return pErr
			}
			if cErr := checkSameDayConfirmTargets(in.ConfirmSameDayNotHeldMakeupIDs, plans); cErr != nil {
				return cErr
			}
			var aErr error
			if cancelled, aErr = applyMakeupPlansTx(tx, plans, loaded.ID, protocol.MakeupLinkOriginCreditChange, last.Reason, actorID, actorName, last.ChangedAt, &res); aErr != nil {
				return aErr
			}
		}
		if sErr := tx.SaveRecord("timetable_requests", loaded.ID, *loaded); sErr != nil {
			return sErr
		}
		if aErr := tx.AppendAuditLog(protocol.DomainEvent{
			Type:       protocol.EventSubstitutionCreditChanged,
			ActorID:    strings.TrimSpace(actorID),
			ActorName:  actorName,
			Title:      fmt.Sprintf("[대강 시수 인정 변경] %s %s반 %d교시", loaded.TargetDate, loaded.SourceCell.ClassName, loaded.SourceCell.Period),
			Message:    fmt.Sprintf("요청(%s) %s → %s · 변경자: %s · 사유: %s", loaded.ID, creditLabel(*last.PrevCredited), creditLabel(last.Credited), actorName, last.Reason),
			OccurredAt: last.ChangedAt,
		}); aErr != nil {
			return fmt.Errorf("시수 인정 변경 감사 로그 기록 실패: %w", aErr)
		}
		target = loaded
		return nil
	})
	if err != nil {
		return nil, res, err
	}
	if s.bus != nil {
		last := target.CreditHistory[len(target.CreditHistory)-1]
		s.publishTargeted(protocol.DomainEvent{
			Type:      protocol.EventSubstitutionCreditChanged,
			Title:     fmt.Sprintf("[%s반 %d교시] 대강 시수 인정 변경", target.SourceCell.ClassName, target.SourceCell.Period),
			Message:   fmt.Sprintf("%s 대강의 시수 인정이 %s(으)로 변경되었습니다. (사유: %s)", target.TargetDate, creditLabel(last.Credited), last.Reason),
			TargetIDs: compactIDs(substitutionOriginalTeacherID(*target), target.PartnerID),
			ActorID:   strings.TrimSpace(actorID),
			ActorName: actorName,
			Payload:   *target,
		})
	}
	s.publishMakeupCancellations(cancelled, actorID, actorName)
	return target, res, nil
}

// GetSubstitutionCredit은 대강 1건의 현재 판정, 학교 기본 정책 결과와 변경 이력을 조회합니다.
func (s *Service) GetSubstitutionCredit(requestID, actorID string, isAdmin bool) (protocol.SubstitutionCreditView, error) {
	rq, err := database.LoadRecord[protocol.TimetableChangeRequest](s.store, "timetable_requests", strings.TrimSpace(requestID))
	if err != nil || rq == nil {
		return protocol.SubstitutionCreditView{}, fmt.Errorf("요청(%s)을 찾을 수 없습니다", requestID)
	}
	if !IsSubstitutionCreditTarget(*rq) {
		return protocol.SubstitutionCreditView{}, errors.New("대강 교사가 지정된 대강 신청이 아닙니다")
	}
	if !CanViewSubstitutionCredit(*rq, actorID, isAdmin) {
		return protocol.SubstitutionCreditView{}, ErrSubstitutionCreditForbidden
	}
	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	cross := false
	if sc, scErr := database.LoadRecord[protocol.SchoolConfig](s.store, "school_configs", "default"); scErr == nil && sc != nil {
		cross = sc.CrossSubjectSubCredit
	}
	credited := effectiveSubstitutionCredit(*rq, tMap, cross)
	view := protocol.SubstitutionCreditView{
		DefaultDrifted:  defaultCreditDrifted(*rq, tMap, cross),
		RequestID:       rq.ID,
		Status:          rq.Status,
		TargetDate:      rq.TargetDate,
		ClassName:       rq.SourceCell.ClassName,
		Period:          rq.SourceCell.Period,
		OriginalSubject: rq.SourceCell.Subject,
		ActualSubject:   rq.TargetCell.Subject,
		OriginalTeacher: substitutionOriginalTeacherID(*rq),
		SubstituteID:    rq.PartnerID,
		SubstituteName:  rq.PartnerName,
		RequesterID:     rq.RequesterID,
		Mode:            substitutionCreditMode(*rq),
		Credited:        credited,
		DefaultCredited: defaultSubstitutionCredit(*rq, tMap, cross),
		Decision:        rq.CreditDecision,
		History:         append([]protocol.SubstitutionCreditChange{}, rq.CreditHistory...),
	}
	allReqs, allErr := database.LoadCollection[protocol.TimetableChangeRequest](s.store, "timetable_requests")
	view.LinkedMakeups = []protocol.SubstitutionLinkedMakeup{}
	if allErr == nil {
		var need bool
		view.LinkedMakeups, need = linkedMakeupViews(rq.ID, allReqs, todayDate())
		view.MakeupDecisionRequired = need && rq.Status == protocol.StatusApproved && !credited
	}
	if rq.Status == protocol.StatusApproved && !credited {
		view.LinkedDebtID = substitutionDebtID(*rq)
		if rec, rErr := database.LoadRecord[resolvedDebtRecord](s.store, "semester_debt_resolved", view.LinkedDebtID); rErr == nil && rec != nil {
			view.LinkedDebtResolved = rec.Resolved
		}
		// 인정으로 바꾸기 전에 확인할 연결 없는 보충 후보(같은 학급·과목의 승인된 시수확보 보충, 한계는 relatedMakeupRequestIDs 참고)
		if allErr == nil {
			view.RelatedMakeupIDs = relatedMakeupRequestIDs(*rq, allReqs)
		}
		view.CreditRaiseBlocked = view.LinkedDebtResolved || len(view.RelatedMakeupIDs) > 0
	}
	return view, nil
}

func creditLabel(credited bool) string {
	if credited {
		return "인정"
	}
	return "미인정"
}
