package timetable

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 원수업 미실시 확인의 원장 반영 방식 변경(일과계 전용, 기준은 pkg/protocol/models_source_lesson_ledger.go)
//   - 미리보기(PreviewSourceNotHeldPolicy): 현재 효력 있는 미실시 확인 전체와 차감 가능 여부, 원장 실제 시수·결손 수 변화, impactKey
//   - 변경(ChangeSourceNotHeldPolicy): 사유 필수, impactKey가 지금 자료와 다르면 409(미리보기 뒤 확인 건·시간표가 바뀜)
//   - 이력은 별도 기록(semester_ledger_source_policy)과 감사 로그에 누적 보존합니다(일과계 전용 공개).

var (
	// ErrSourceNotHeldPolicyViaConfig는 일반 원장 설정 저장으로 반영 방식을 바꾸려 할 때 반환됩니다(409).
	ErrSourceNotHeldPolicyViaConfig = errors.New("원수업 미실시 반영 방식은 영향 미리보기 뒤 전용 변경(/api/timetable/ledger/source-not-held-policy)으로만 바꿀 수 있습니다")
	// ErrSourceNotHeldPolicyStale은 미리보기 뒤 영향 건이 바뀌었거나 같은 방식으로 바꾸려 할 때 반환됩니다(409).
	ErrSourceNotHeldPolicyStale = errors.New("원수업 미실시 반영 방식을 바꿀 수 없습니다")
	// ErrSourceNotHeldDebtInactive는 현재 원장에 없는 원수업 미실시 결손을 보충완료로 표시하려 할 때 반환됩니다(409).
	ErrSourceNotHeldDebtInactive = errors.New("현재 원장에 없는 원수업 미실시 결손은 보충완료로 표시할 수 없습니다")
)

const sourceNotHeldPolicyCollection = "semester_ledger_source_policy"

// sourceNotHeldPolicyRecord는 반영 방식 변경 이력 묶음입니다.
type sourceNotHeldPolicyRecord struct {
	ID      string                               `json:"id"`
	History []protocol.SourceNotHeldPolicyChange `json:"history"`
}

// sourceNotHeldImpactKey는 방식 쌍과 평가 결과로 확인값을 만듭니다(영향 건·차감 가능 여부·결손 보충완료 표시가 바뀌면 달라짐).
// 보충완료 표시는 결손 방식 전환 때 실제 시수(AddedHours)와 경고 문구를 바꾸므로 확인값에 넣습니다.
func sourceNotHeldImpactKey(cur, next string, cands []sourceNotHeldCandidate, resolved map[string]bool) string {
	lines := make([]string, 0, len(cands)+1)
	lines = append(lines, cur+">"+next)
	for _, c := range cands {
		lines = append(lines, fmt.Sprintf("%s|%s|%t|%s|%t", c.rq.ID, c.debtID, c.deductible, c.skip, resolved[c.debtID]))
	}
	sum := sha256.Sum256([]byte(strings.Join(lines, "\n")))
	return hex.EncodeToString(sum[:8])
}

func sourceNotHeldImpactItems(cands []sourceNotHeldCandidate, resolved map[string]bool) ([]protocol.SourceNotHeldImpactItem, int) {
	items := make([]protocol.SourceNotHeldImpactItem, 0, len(cands))
	deductible := 0
	for _, c := range cands {
		cls, _ := makeupClassAndSubject(c.rq)
		items = append(items, protocol.SourceNotHeldImpactItem{
			RequestID: c.rq.ID, Date: c.rq.TargetDate, ClassName: cls, Period: c.rq.TargetCell.Period,
			Subject: c.rq.SourceCell.Subject, SourceTeacherID: c.rq.SourceCell.TeacherID, DebtID: c.debtID,
			Deductible: c.deductible, SkipReason: c.skip, DebtResolved: resolved[c.debtID],
		})
		if c.deductible {
			deductible++
		}
	}
	return items, deductible
}

// resolvedDebtMap은 보충완료 표시 기록을 결손 ID별 표시 여부로 바꿉니다(원장 계산과 같이 Resolved=true만).
func resolvedDebtMap(list []resolvedDebtRecord) map[string]bool {
	out := make(map[string]bool, len(list))
	for _, r := range list {
		if r.Resolved {
			out[r.ID] = true
		}
	}
	return out
}

func loadSourceNotHeldPolicyHistory(rec *sourceNotHeldPolicyRecord) []protocol.SourceNotHeldPolicyChange {
	if rec == nil || rec.History == nil {
		return []protocol.SourceNotHeldPolicyChange{}
	}
	return rec.History
}

// PreviewSourceNotHeldPolicy는 반영 방식을 next로 바꿀 때의 영향을 돌려줍니다(next가 비면 현재 방식 기준 현황만).
func (s *Service) PreviewSourceNotHeldPolicy(next string) (protocol.SourceNotHeldPolicyImpact, error) {
	cfg, _ := s.GetSemesterLedgerConfig()
	cur := effectiveSourceNotHeldMode(cfg, "")
	if strings.TrimSpace(next) == "" {
		next = cur
	}
	nm, ok := protocol.NormalizeSourceNotHeldLedgerMode(strings.ToUpper(strings.TrimSpace(next)))
	if !ok {
		return protocol.SourceNotHeldPolicyImpact{}, fmt.Errorf("반영 방식(mode)은 REFERENCE, DEDUCT, DEDUCT_WITH_DEBT 중 하나여야 합니다 (입력: %q)", next)
	}
	curRep, err := s.calculateSemesterLedger(cur)
	if err != nil {
		return protocol.SourceNotHeldPolicyImpact{}, err
	}
	nextRep, err := s.calculateSemesterLedger(nm)
	if err != nil {
		return protocol.SourceNotHeldPolicyImpact{}, err
	}
	cells, err := s.ListCells()
	if err != nil {
		return protocol.SourceNotHeldPolicyImpact{}, err
	}
	tMap, reqs, events, err := s.weekInputs()
	if err != nil {
		return protocol.SourceNotHeldPolicyImpact{}, err
	}
	holds, frozen, err := s.loadOverlayHolds(cells, tMap, reqs, events)
	if err != nil {
		return protocol.SourceNotHeldPolicyImpact{}, err
	}
	school, _ := s.GetSchoolConfig()
	cands := evalSourceNotHeld(sourceNotHeldInputs{cells: cells, tMap: tMap, reqs: reqs, events: events, frozen: frozen, holds: holds, school: school}, cfg.IncludeCurrent)
	resolvedList, rErr := database.LoadCollection[resolvedDebtRecord](s.store, "semester_debt_resolved")
	if rErr != nil {
		return protocol.SourceNotHeldPolicyImpact{}, fmt.Errorf("결손 보충완료 표시를 확인하지 못했습니다: %w", rErr)
	}
	resolved := resolvedDebtMap(resolvedList)
	items, deductible := sourceNotHeldImpactItems(cands, resolved)
	rec, _ := database.LoadRecord[sourceNotHeldPolicyRecord](s.store, sourceNotHeldPolicyCollection, "default")
	return protocol.SourceNotHeldPolicyImpact{
		CurrentMode: cur, NextMode: nm, Items: items, DeductibleCount: deductible,
		ActualHoursDelta: nextRep.Summary["totalActualHours"] - curRep.Summary["totalActualHours"],
		DebtCountDelta:   len(nextRep.Debts) - len(curRep.Debts),
		ImpactKey:        sourceNotHeldImpactKey(cur, nm, cands, resolved),
		History:          loadSourceNotHeldPolicyHistory(rec),
	}, nil
}

// ChangeSourceNotHeldPolicy는 미리보기 확인값과 사유를 받아 반영 방식을 바꾸고 이력·감사 기록을 남깁니다.
func (s *Service) ChangeSourceNotHeldPolicy(in protocol.SourceNotHeldPolicyChangeInput, actorID, actorName string) (protocol.SourceNotHeldPolicyChangeResult, error) {
	res := protocol.SourceNotHeldPolicyChangeResult{Warnings: []string{}}
	next, ok := protocol.NormalizeSourceNotHeldLedgerMode(strings.ToUpper(strings.TrimSpace(in.Mode)))
	if !ok || strings.TrimSpace(in.Mode) == "" {
		return res, fmt.Errorf("반영 방식(mode)은 REFERENCE, DEDUCT, DEDUCT_WITH_DEBT 중 하나여야 합니다 (입력: %q)", in.Mode)
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return res, errors.New("반영 방식 변경 사유(reason)를 입력해야 합니다")
	}
	if utf8.RuneCountInString(reason) > maxNotHeldReasonLen {
		return res, fmt.Errorf("사유는 %d자 이하로 입력해 주세요", maxNotHeldReasonLen)
	}
	if strings.TrimSpace(in.ImpactKey) == "" {
		return res, errors.New("영향 미리보기 확인값(impactKey)이 필요합니다")
	}
	now := currentTime().Format("2006-01-02 15:04:05")
	var resolvedDeducted int
	err := s.store.WithTx(func(tx *database.TxStore) error {
		cfg, err := loadLedgerConfigTx(tx)
		if err != nil {
			return err
		}
		cur := effectiveSourceNotHeldMode(cfg, "")
		if cur == next {
			return fmt.Errorf("%w: 이미 %s 방식입니다", ErrSourceNotHeldPolicyStale, next)
		}
		inputs, err := loadSourceNotHeldInputsTx(tx, nil)
		if err != nil {
			return err
		}
		cands := evalSourceNotHeld(inputs, cfg.IncludeCurrent)
		resolvedList, rErr := database.LoadCollectionTx[resolvedDebtRecord](tx, "semester_debt_resolved")
		if rErr != nil {
			return fmt.Errorf("결손 보충완료 표시를 확인하지 못했습니다: %w", rErr)
		}
		resolved := resolvedDebtMap(resolvedList)
		if sourceNotHeldImpactKey(cur, next, cands, resolved) != strings.TrimSpace(in.ImpactKey) {
			return fmt.Errorf("%w: 미리보기 뒤 원수업 확인·시간표·설정·결손 보충완료 표시가 바뀌었습니다. 영향을 다시 확인해 주세요", ErrSourceNotHeldPolicyStale)
		}
		change := protocol.SourceNotHeldPolicyChange{
			PrevMode: cur, NewMode: next, AffectedIDs: []string{}, Reason: reason,
			DecidedByID: strings.TrimSpace(actorID), DecidedBy: actorName, DecidedAt: now,
		}
		for _, c := range cands {
			change.AffectedIDs = append(change.AffectedIDs, c.rq.ID)
			if !c.deductible {
				continue
			}
			change.DeductedCount++
			if resolved[c.debtID] {
				resolvedDeducted++
			}
		}
		sort.Strings(change.AffectedIDs)
		cfg.SourceNotHeldLedgerMode = next
		cfg.ActiveSemester, cfg.EffectiveWeeks = 0, 0
		if err := tx.SaveRecord("semester_ledger_config", "default", cfg); err != nil {
			return err
		}
		hist, hErr := database.LoadRecordTx[sourceNotHeldPolicyRecord](tx, sourceNotHeldPolicyCollection, "default")
		if hErr != nil && !errors.Is(hErr, sql.ErrNoRows) {
			return fmt.Errorf("반영 방식 변경 이력을 불러오지 못했습니다: %w", hErr)
		}
		rec := sourceNotHeldPolicyRecord{ID: "default"}
		if hist != nil {
			rec = *hist
		}
		rec.History = append(rec.History, change)
		if err := tx.SaveRecord(sourceNotHeldPolicyCollection, "default", rec); err != nil {
			return err
		}
		if err := tx.AppendAuditLog(protocol.DomainEvent{
			Type: protocol.EventSourceNotHeldPolicyChanged, ActorID: change.DecidedByID, ActorName: actorName, OccurredAt: now,
			Title:   fmt.Sprintf("[원장 설정] 원수업 미실시 반영 %s → %s", cur, next),
			Message: fmt.Sprintf("영향 확인 %d건(차감 대상 %d건) · 처리자: %s · 사유: %s", len(change.AffectedIDs), change.DeductedCount, actorName, reason),
		}); err != nil {
			return fmt.Errorf("반영 방식 변경 감사 로그 기록 실패: %w", err)
		}
		res.Change = change
		res.Config = withActiveSemester(cfg, loadSchoolConfigTx(tx).Semester)
		return nil
	})
	if err != nil {
		return res, err
	}
	switch {
	case res.Change.NewMode == protocol.SourceNotHeldLedgerDeductDebt && resolvedDeducted > 0:
		res.Warnings = append(res.Warnings, fmt.Sprintf("예전에 보충완료로 표시한 원수업 미실시 결손 %d건이 다시 보충된 것으로 집계됩니다. 실제로 보충되지 않았다면 표시를 해제하세요", resolvedDeducted))
	case res.Change.PrevMode == protocol.SourceNotHeldLedgerDeductDebt && resolvedDeducted > 0:
		res.Warnings = append(res.Warnings, fmt.Sprintf("보충완료로 표시된 원수업 미실시 결손 %d건이 원장에서 빠집니다(표시 기록은 보존되어 다시 결손 방식으로 바꾸면 반영됩니다)", resolvedDeducted))
	}
	if res.Change.DeductedCount < len(res.Change.AffectedIDs) {
		res.Warnings = append(res.Warnings, "학기 기간 밖·학기 판정 불가(수동 확인)·원장 행 없음·미인정 대강·결강 결손과 같은 칸·현재 시간표에 원수업 칸이 없음·같은 칸 중복인 확인 건은 차감 방식에서도 원장 실제 시수를 바꾸지 않습니다")
	}
	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{Type: protocol.EventSourceNotHeldPolicyChanged, Title: "원장 설정 변경",
			Message: fmt.Sprintf("원수업 미실시 반영 방식이 %s(으)로 바뀌었습니다", res.Change.NewMode), ActorID: res.Change.DecidedByID, ActorName: actorName})
	}
	return res, nil
}

// checkSourceNotHeldDebtResolvableTx는 원수업 미실시 결손(debt-srcnh-*)이 현재 원장에 실제로 있는지 확인합니다.
// 확인 취소·실시로 변경·방식 변경 등으로 없어진 결손을 미리 보충완료로 표시해 두면 다시 미실시 확인할 때 조용히 반영될 수 있어 막습니다.
func checkSourceNotHeldDebtResolvableTx(tx *database.TxStore, debtID string) error {
	cfg, err := loadLedgerConfigTx(tx)
	if err != nil {
		return err
	}
	if effectiveSourceNotHeldMode(cfg, "") != protocol.SourceNotHeldLedgerDeductDebt {
		return fmt.Errorf("%w: 현재 반영 방식이 결손 생성(DEDUCT_WITH_DEBT)이 아닙니다", ErrSourceNotHeldDebtInactive)
	}
	inputs, err := loadSourceNotHeldInputsTx(tx, nil)
	if err != nil {
		return err
	}
	for _, c := range evalSourceNotHeld(inputs, cfg.IncludeCurrent) {
		if c.debtID == debtID && c.deductible {
			return nil
		}
	}
	return fmt.Errorf("%w (%s)", ErrSourceNotHeldDebtInactive, debtID)
}
