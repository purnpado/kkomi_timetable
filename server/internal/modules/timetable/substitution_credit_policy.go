package timetable

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 학교 설정(타교과 대강 인정) 변경이 기존 대강에 소급되는 문제의 처리
//
// 일반 기준(DEFAULT)으로 승인된 대강은 저장된 인정 값 없이 원장 계산 때마다 현재 학교 설정을 적용하므로,
// 설정을 바꾸면 지난 대강의 인정 여부가 조용히 바뀝니다. 이를 막기 위해
//  1. 영향 미리보기(PreviewCreditPolicyChange)로 달라지는 건과 보충 연결 위험을 저장 없이 보여 주고,
//  2. 일과계가 건별로 보존(PRESERVE: 기존 결과를 건별 판정으로 고정) 또는 소급 적용(APPLY)을 골라
//     설정 변경과 함께 한 트랜잭션에 기록하며(ChangeCreditPolicy), 모든 건에 이전 판정을 이력으로 남깁니다.
//  3. 일반 학교 설정 저장(SaveSchoolConfig)은 영향 건이 있으면 설정 변경을 거부합니다(조용한 소급 금지).
// 어떤 선택도 이력이 남아 사후 변경(ChangeSubstitutionCredit)으로 되돌릴 수 있습니다.

// ErrCreditPolicyChoiceRequired는 일반 학교 설정 저장으로 타교과 인정 설정을 바꾸려 하나 영향 받는 기존 대강이 있을 때 반환됩니다.
var ErrCreditPolicyChoiceRequired = errors.New("기존 대강의 시수 인정 여부가 바뀌므로 영향 확인 후 처리 방식을 선택해야 합니다")

// ErrCreditPolicyImpactStale은 미리보기 이후 대상 자료가 바뀌어 확인값이 맞지 않을 때 반환됩니다.
var ErrCreditPolicyImpactStale = errors.New("영향 확인 이후 대강 자료나 학교 설정이 바뀌었습니다. 영향을 다시 확인해 주세요")

// creditPolicyData는 영향 계산에 필요한 자료 묶음입니다.
type creditPolicyData struct {
	cfg      protocol.SchoolConfig
	reqs     []protocol.TimetableChangeRequest
	tMap     map[string]protocol.Teacher
	resolved map[string]bool
}

func loadCreditPolicyDataTx(tx *database.TxStore) (creditPolicyData, error) {
	d := creditPolicyData{cfg: loadSchoolConfigTx(tx), resolved: map[string]bool{}}
	tMap, _, err := loadCreditContextTx(tx)
	if err != nil {
		return d, fmt.Errorf("교사 자료를 읽지 못했습니다: %w", err)
	}
	d.tMap = tMap
	if d.reqs, err = database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests"); err != nil {
		return d, fmt.Errorf("대강 신청 자료를 읽지 못했습니다: %w", err)
	}
	recs, err := database.LoadCollectionTx[resolvedDebtRecord](tx, "semester_debt_resolved")
	if err != nil {
		return d, fmt.Errorf("보충완료 표시를 읽지 못했습니다: %w", err)
	}
	for _, r := range recs {
		d.resolved[r.ID] = r.Resolved
	}
	return d, nil
}

// computeCreditPolicyImpact는 newCross로 바꿀 때 실제 인정 여부가 달라지는 승인된 일반 기준 대강을 찾습니다.
func computeCreditPolicyImpact(d creditPolicyData, newCross bool) protocol.SubstitutionCreditPolicyImpact {
	cur := d.cfg.CrossSubjectSubCredit
	out := protocol.SubstitutionCreditPolicyImpact{
		CurrentCrossSubjectSubCredit: cur,
		NewCrossSubjectSubCredit:     newCross,
		Items:                        []protocol.SubstitutionCreditPolicyImpactItem{},
	}
	today := todayDate()
	for _, rq := range d.reqs {
		if rq.Status != protocol.StatusApproved || !IsSubstitutionCreditTarget(rq) {
			continue
		}
		if rq.SameSubjectSub != nil {
			out.PinnedCount++
			continue
		}
		before := defaultSubstitutionCredit(rq, d.tMap, cur)
		after := defaultSubstitutionCredit(rq, d.tMap, newCross)
		if before == after {
			continue
		}
		item := protocol.SubstitutionCreditPolicyImpactItem{
			RequestID:         rq.ID,
			TargetDate:        rq.TargetDate,
			ClassName:         rq.SourceCell.ClassName,
			Period:            rq.SourceCell.Period,
			OriginalSubject:   rq.SourceCell.Subject,
			OriginalTeacherID: substitutionOriginalTeacherID(rq),
			SubstituteID:      rq.PartnerID,
			SubstituteName:    rq.PartnerName,
			CurrentCredited:   before,
			NewCredited:       after,
			Legacy:            rq.CreditDecision == nil,
			Drifted:           defaultCreditDrifted(rq, d.tMap, cur),
		}
		if !before {
			// 현재 미인정 → 소급 적용 시 인정: 연결 여부를 알 수 없는 보충 자료가 있으면 APPLY 금지(시수 이중 집계 방지),
			// 연결된 보강은 APPLY 선택 시 makeupActions로 유지·취소를 정한다
			item.LinkedMakeups, _ = linkedMakeupViews(rq.ID, d.reqs, today)
			item.LinkedDebtID = substitutionDebtID(rq)
			item.LinkedDebtResolved = d.resolved[item.LinkedDebtID]
			item.RelatedMakeupIDs = relatedMakeupRequestIDs(rq, d.reqs)
			item.ApplyBlocked = item.LinkedDebtResolved || len(item.RelatedMakeupIDs) > 0
			out.ToCreditCount++
		} else {
			out.ToNoCreditCount++
		}
		if item.ApplyBlocked {
			out.ApplyBlockedCount++
		}
		out.Items = append(out.Items, item)
	}
	sort.Slice(out.Items, func(i, j int) bool {
		if out.Items[i].TargetDate != out.Items[j].TargetDate {
			return out.Items[i].TargetDate < out.Items[j].TargetDate
		}
		return out.Items[i].RequestID < out.Items[j].RequestID
	})
	out.AffectedCount = len(out.Items)
	out.ImpactToken = creditPolicyImpactToken(out)
	return out
}

// creditPolicyImpactToken은 미리보기 결과를 좌우하는 상태의 확인값입니다(변경 요청 시 같은 상태인지 대조).
func creditPolicyImpactToken(imp protocol.SubstitutionCreditPolicyImpact) string {
	var b strings.Builder
	fmt.Fprintf(&b, "%t>%t|%d|", imp.CurrentCrossSubjectSubCredit, imp.NewCrossSubjectSubCredit, imp.PinnedCount)
	for _, it := range imp.Items {
		fmt.Fprintf(&b, "%s:%t:%t:%t;", it.RequestID, it.CurrentCredited, it.NewCredited, it.ApplyBlocked)
		for _, mk := range it.LinkedMakeups {
			fmt.Fprintf(&b, "m%s:%s:%t;", mk.RequestID, mk.Status, mk.Executed)
		}
	}
	sum := sha256.Sum256([]byte(b.String()))
	return hex.EncodeToString(sum[:12])
}

// PreviewCreditPolicyChange는 타교과 대강 인정 설정을 newCross로 바꿀 때의 영향을 저장 없이 계산합니다.
func (s *Service) PreviewCreditPolicyChange(newCross bool) (protocol.SubstitutionCreditPolicyImpact, error) {
	var imp protocol.SubstitutionCreditPolicyImpact
	err := s.store.WithTx(func(tx *database.TxStore) error {
		d, err := loadCreditPolicyDataTx(tx)
		if err != nil {
			return err
		}
		imp = computeCreditPolicyImpact(d, newCross)
		return nil
	})
	return imp, err
}

// resolveCreditPolicyActions는 영향 건마다 일과계가 고른 처리 방식을 정하고 입력을 검증합니다.
func resolveCreditPolicyActions(imp protocol.SubstitutionCreditPolicyImpact, in protocol.SubstitutionCreditPolicyChangeInput) (map[string]string, error) {
	norm := func(a string) (string, error) {
		switch v := strings.ToUpper(strings.TrimSpace(a)); v {
		case "":
			return "", nil
		case protocol.CreditPolicyActionPreserve, protocol.CreditPolicyActionApply:
			return v, nil
		default:
			return "", fmt.Errorf("처리 방식은 PRESERVE(기존 결과 보존) 또는 APPLY(소급 적용)여야 합니다 (입력: %q)", a)
		}
	}
	def, err := norm(in.DefaultAction)
	if err != nil {
		return nil, err
	}
	affected := make(map[string]bool, len(imp.Items))
	for _, it := range imp.Items {
		affected[it.RequestID] = true
	}
	for id := range in.ItemActions {
		if !affected[strings.TrimSpace(id)] {
			return nil, fmt.Errorf("요청(%s)은 이번 설정 변경의 영향 대상이 아닙니다", id)
		}
	}
	actions := make(map[string]string, len(imp.Items))
	var blocked []string
	for _, it := range imp.Items {
		act := def
		if v, ok := in.ItemActions[it.RequestID]; ok {
			if act, err = norm(v); err != nil {
				return nil, err
			}
			if act == "" {
				act = def
			}
		}
		if act == "" {
			return nil, fmt.Errorf("영향 받는 대강(%s)의 처리 방식(PRESERVE 또는 APPLY)을 선택해 주세요", it.RequestID)
		}
		if act == protocol.CreditPolicyActionApply && it.ApplyBlocked {
			blocked = append(blocked, it.RequestID)
		}
		actions[it.RequestID] = act
	}
	if len(blocked) > 0 {
		return nil, fmt.Errorf("%w: 대강 %s은(는) 이미 보충되었을 수 있어 소급 인정할 수 없습니다. 이 건은 기존 결과 보존(PRESERVE)을 선택해 주세요",
			ErrSubstitutionCreditMakeupConflict, strings.Join(blocked, ", "))
	}
	return actions, nil
}

// applyCreditPolicyChoice는 영향 건 1건에 선택한 처리를 기록하고 이력을 남깁니다.
func applyCreditPolicyChoice(rq *protocol.TimetableChangeRequest, it protocol.SubstitutionCreditPolicyImpactItem, action, reason, actorID, actorName, now string) {
	prevReason := ""
	if rq.CreditDecision != nil {
		prevReason = rq.CreditDecision.Reason
	}
	decision := protocol.SubstitutionCreditDecision{
		DefaultCredited: it.NewCredited,
		Reason:          reason,
		DecidedByID:     actorID,
		DecidedBy:       actorName,
		DecidedAt:       now,
	}
	if action == protocol.CreditPolicyActionPreserve {
		v := it.CurrentCredited
		rq.SameSubjectSub = &v
		decision.Mode = protocol.SubstitutionCreditNoCredit
		if v {
			decision.Mode = protocol.SubstitutionCreditCredit
		}
		decision.Credited, decision.Overridden = v, v != it.NewCredited
		decision.Origin = protocol.SubstitutionCreditOriginPolicyPreserve
	} else {
		rq.SameSubjectSub = nil
		decision.Mode = protocol.SubstitutionCreditDefault
		decision.Credited = it.NewCredited
		decision.Origin = protocol.SubstitutionCreditOriginPolicyApply
	}
	rq.CreditDecision = &decision
	pc := it.CurrentCredited
	rq.CreditHistory = append(rq.CreditHistory, protocol.SubstitutionCreditChange{
		Stage:           protocol.SubstitutionCreditStagePolicy,
		PrevMode:        protocol.SubstitutionCreditDefault,
		PrevCredited:    &pc,
		PrevReason:      prevReason,
		Mode:            decision.Mode,
		Credited:        decision.Credited,
		DefaultCredited: it.NewCredited,
		Reason:          reason,
		ChangedByID:     actorID,
		ChangedBy:       actorName,
		ChangedAt:       now,
	})
}

// ChangeCreditPolicy는 영향 확인값을 대조한 뒤 타교과 대강 인정 설정과 영향 건별 처리(보존·소급 적용)를 한 트랜잭션에 기록합니다.
func (s *Service) ChangeCreditPolicy(in protocol.SubstitutionCreditPolicyChangeInput, actorID, actorName string) (protocol.SubstitutionCreditPolicyChangeResult, error) {
	res := protocol.SubstitutionCreditPolicyChangeResult{CrossSubjectSubCredit: in.CrossSubjectSubCredit, PreservedIDs: []string{}, AppliedIDs: []string{},
		KeptMakeupIDs: []string{}, CancelledMakeupIDs: []string{}}
	var cancelled []protocol.TimetableChangeRequest
	reason := strings.TrimSpace(in.Reason)
	if utf8.RuneCountInString(reason) > maxSubstitutionCreditReasonRunes {
		return res, fmt.Errorf("설정 변경 사유 메모는 %d자 이하로 입력해 주세요", maxSubstitutionCreditReasonRunes)
	}
	actorID = strings.TrimSpace(actorID)
	var savedCfg protocol.SchoolConfig
	var notify []string
	err := s.store.WithTx(func(tx *database.TxStore) error {
		d, err := loadCreditPolicyDataTx(tx)
		if err != nil {
			return err
		}
		if d.cfg.CrossSubjectSubCredit == in.CrossSubjectSubCredit {
			return errors.New("타교과 대강 시수 인정 설정이 이미 요청한 값과 같아 변경할 내용이 없습니다")
		}
		imp := computeCreditPolicyImpact(d, in.CrossSubjectSubCredit)
		if strings.TrimSpace(in.ImpactToken) != imp.ImpactToken {
			return ErrCreditPolicyImpactStale
		}
		if imp.AffectedCount > 0 && reason == "" {
			return errors.New("기존 대강의 인정 여부에 영향이 있는 설정 변경은 사유 메모를 반드시 입력해야 합니다")
		}
		actions, err := resolveCreditPolicyActions(imp, in)
		if err != nil {
			return err
		}
		makeupPlans, err := planPolicyMakeupActions(imp, actions, d.reqs, in.MakeupActions, sameDayConfirmSet(in.ConfirmSameDayNotHeldMakeupIDs), todayDate())
		if err != nil {
			return err
		}
		allPlans := make([][]plannedMakeupAction, 0, len(makeupPlans))
		for _, ps := range makeupPlans {
			allPlans = append(allPlans, ps)
		}
		if err := checkSameDayConfirmTargets(in.ConfirmSameDayNotHeldMakeupIDs, allPlans...); err != nil {
			return err
		}
		byID := make(map[string]int, len(d.reqs))
		for i := range d.reqs {
			byID[d.reqs[i].ID] = i
		}
		res.ChangedAt = time.Now().Format("2006-01-02 15:04:05")
		for _, it := range imp.Items {
			rq := &d.reqs[byID[it.RequestID]]
			act := actions[it.RequestID]
			applyCreditPolicyChoice(rq, it, act, reason, actorID, actorName, res.ChangedAt)
			if sErr := tx.SaveRecord("timetable_requests", rq.ID, *rq); sErr != nil {
				return sErr
			}
			if act == protocol.CreditPolicyActionPreserve {
				res.PreservedIDs = append(res.PreservedIDs, rq.ID)
			} else {
				res.AppliedIDs = append(res.AppliedIDs, rq.ID)
				notify = append(notify, compactIDs(it.OriginalTeacherID, it.SubstituteID)...)
				if plans := makeupPlans[rq.ID]; len(plans) > 0 {
					mr := protocol.MakeupLinkResult{}
					c, mErr := applyMakeupPlansTx(tx, plans, rq.ID, protocol.MakeupLinkOriginPolicyApply, reason, actorID, actorName, res.ChangedAt, &mr)
					if mErr != nil {
						return mErr
					}
					cancelled = append(cancelled, c...)
					res.KeptMakeupIDs = append(res.KeptMakeupIDs, mr.KeptMakeupIDs...)
					res.CancelledMakeupIDs = append(res.CancelledMakeupIDs, mr.CancelledMakeupIDs...)
				}
			}
		}
		d.cfg.CrossSubjectSubCredit = in.CrossSubjectSubCredit
		if sErr := tx.SaveRecord("school_configs", d.cfg.ID, d.cfg); sErr != nil {
			return sErr
		}
		savedCfg = d.cfg
		return tx.AppendAuditLog(protocol.DomainEvent{
			Type:      protocol.EventSchoolConfigUpdated,
			ActorID:   actorID,
			ActorName: actorName,
			Title:     fmt.Sprintf("[대강 시수 인정 기준 변경] 타교과 대강 %s", creditLabel(in.CrossSubjectSubCredit)),
			Message: fmt.Sprintf("영향 %d건 · 보존 %d건(%s) · 소급 적용 %d건(%s) · 변경자: %s · 사유: %s",
				imp.AffectedCount, len(res.PreservedIDs), strings.Join(res.PreservedIDs, ", "),
				len(res.AppliedIDs), strings.Join(res.AppliedIDs, ", "), actorName, reason),
			OccurredAt: res.ChangedAt,
		})
	})
	if err != nil {
		return res, err
	}
	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventSchoolConfigUpdated,
			Title:     "대강 시수 인정 기준 변경",
			Message:   fmt.Sprintf("타교과 대강 시수 %s으로 변경 · 기존 대강 보존 %d건, 소급 적용 %d건", creditLabel(in.CrossSubjectSubCredit), len(res.PreservedIDs), len(res.AppliedIDs)),
			ActorID:   actorID,
			ActorName: actorName,
			Payload:   savedCfg,
		})
		if len(res.AppliedIDs) > 0 {
			s.publishTargeted(protocol.DomainEvent{
				Type:      protocol.EventSubstitutionCreditChanged,
				Title:     "학교 기준 변경에 따른 대강 시수 인정 변경",
				Message:   fmt.Sprintf("학교 설정 변경으로 대강 %d건의 시수 인정 여부가 바뀌었습니다. (사유: %s)", len(res.AppliedIDs), reason),
				TargetIDs: uniqueStrings(notify),
				ActorID:   actorID,
				ActorName: actorName,
			})
		}
	}
	s.publishMakeupCancellations(cancelled, actorID, actorName)
	return res, nil
}

// guardCreditPolicyChangeTx는 일반 학교 설정 저장에서 타교과 인정 설정이 바뀔 때 영향 건이 있으면 저장을 거부합니다.
func guardCreditPolicyChangeTx(tx *database.TxStore, next protocol.SchoolConfig) error {
	d, err := loadCreditPolicyDataTx(tx)
	if err != nil {
		return fmt.Errorf("타교과 대강 인정 설정 변경의 영향을 확인하지 못해 저장을 중단합니다: %w", err)
	}
	if d.cfg.CrossSubjectSubCredit == next.CrossSubjectSubCredit {
		return nil
	}
	if imp := computeCreditPolicyImpact(d, next.CrossSubjectSubCredit); imp.AffectedCount > 0 {
		return fmt.Errorf("%w (영향 %d건: 미인정→인정 %d건, 인정→미인정 %d건). 학교 설정은 저장하지 않았습니다. 시수 인정 기준 변경에서 영향을 확인하고 보존·소급 적용을 선택해 주세요",
			ErrCreditPolicyChoiceRequired, imp.AffectedCount, imp.ToCreditCount, imp.ToNoCreditCount)
	}
	return nil
}

func uniqueStrings(in []string) []string {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, v := range in {
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	return out
}
