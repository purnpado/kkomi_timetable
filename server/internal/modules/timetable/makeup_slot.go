package timetable

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 보강(MAKEUP_CLASS)의 시간표·원장 안전 처리
//
//   - 보강은 해당 날짜에만 적용되는 일회성 변경이며 정규 시간표(timetable_cells)를 바꾸지 않습니다.
//   - 기획서의 "기존 학급 수업을 보강으로 바꾸는" 방식은 수업을 내어준 과목·교사의 시수 집계 기준이 미확정이므로
//     아직 지원하지 않고, 학급에 이미 수업이 있는 날짜·교시의 보강은 신청·승인을 거부합니다(빈 교시 보강만 허용).
//   - 보강 교사가 그 날짜·교시에 이미 수업 중이면 거부합니다(공강 확인).
//   - 시수 미인정 대강의 결손은 "연결 보강"과 "수동 보충완료 표시" 중 한 가지로만 보충한 것으로 봅니다.
//     한쪽이 있으면 다른 쪽을 거부하고, 기존 자료에 둘 다 있으면 원장은 실제 보강 1건만 집계합니다.

// ErrMakeupSlotConflict는 보강 날짜·교시에 학급의 기존 수업이 있거나 보강 교사가 이미 수업 중일 때 반환됩니다.
var ErrMakeupSlotConflict = errors.New("보강 날짜·교시가 기존 수업과 겹칩니다")

// ErrMakeupDebtResolveConflict는 연결 보강이 있는 미인정 대강의 결손을 수동으로 보충완료 표시하려 할 때 반환됩니다.
var ErrMakeupDebtResolveConflict = errors.New("연결된 보강이 있는 결손은 수동으로 보충완료 표시할 수 없습니다")

const substitutionDebtPrefix = "debt-diffsub-"

// normalizeMakeupSubmit은 보강 신청의 형식을 검증하고 일회성 변경으로 고정합니다.
func normalizeMakeupSubmit(req *protocol.TimetableChangeRequest) error {
	if !isMakeupRequest(*req) {
		return nil
	}
	if len(req.ChainSteps) > 0 {
		return fmt.Errorf("%w: 보강 신청에는 연쇄 이동을 지정할 수 없습니다", ErrMakeupSlotConflict)
	}
	tc := req.TargetCell
	if strings.TrimSpace(tc.ClassName) == "" || strings.TrimSpace(tc.Subject) == "" || tc.Period < 1 {
		return fmt.Errorf("%w: 보강 학급·과목·교시를 모두 지정해야 합니다", ErrMakeupSlotConflict)
	}
	parsed, err := time.Parse("2006-01-02", strings.TrimSpace(req.TargetDate))
	if err != nil {
		return fmt.Errorf("%w: 보강 날짜(%q) 형식이 올바르지 않습니다", ErrMakeupSlotConflict, req.TargetDate)
	}
	if tc.DayOfWeek != 0 && tc.DayOfWeek != int(parsed.Weekday()) {
		return fmt.Errorf("%w: 보강 요일(%d)이 날짜 %s의 요일과 다릅니다", ErrMakeupSlotConflict, tc.DayOfWeek, req.TargetDate)
	}
	req.Scope = "DATE_ONLY"
	return nil
}

// makeupSlotConflict는 실제 적용 시간표(cells)에서 보강 mk의 날짜·교시 충돌 사유를 돌려줍니다(없으면 빈 문자열).
func makeupSlotConflict(mk protocol.TimetableChangeRequest, cells []protocol.TimetableCell) string {
	cls, _ := makeupClassAndSubject(mk)
	date, period := strings.TrimSpace(mk.TargetDate), mk.TargetCell.Period
	teachers := protocol.AllCellTeachers(mk.TargetCell)
	for _, c := range cells {
		if c.LessonDate != date || c.Period != period {
			continue
		}
		if c.ClassName == cls {
			return fmt.Sprintf("%s %s반 %d교시에 이미 %s 수업이 있습니다. 기존 수업을 보강으로 바꾸는 방식은 내어준 과목의 시수 기준이 정해지지 않아 아직 지원하지 않습니다", date, cls, period, c.Subject)
		}
		for _, tid := range protocol.AllCellTeachers(c) {
			if tid != "" && slices.Contains(teachers, tid) {
				return fmt.Sprintf("보강 교사가 %s %d교시에 이미 %s반 %s 수업 중입니다", date, period, c.ClassName, c.Subject)
			}
		}
	}
	return ""
}

// checkMakeupSlotTx는 트랜잭션 안에서 보강 날짜의 실제 적용 시간표를 만들어 충돌을 확인합니다(자료를 못 읽으면 거부).
func checkMakeupSlotTx(tx *database.TxStore, mk protocol.TimetableChangeRequest) error {
	if !isMakeupRequest(mk) {
		return nil
	}
	if err := normalizeMakeupSubmit(&mk); err != nil {
		return err
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return fmt.Errorf("보강 충돌을 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return fmt.Errorf("보강 충돌을 확인하지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("보강 충돌을 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return fmt.Errorf("보강 충돌을 확인하지 못했습니다: %w", err)
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	others := make([]protocol.TimetableChangeRequest, 0, len(reqs))
	for _, rq := range reqs {
		if rq.ID != mk.ID {
			others = append(others, rq)
		}
	}
	week := buildEffectiveWeekCells(NormalizeMonday(mk.TargetDate), cells, tMap, others, events)
	if reason := makeupSlotConflict(mk, week); reason != "" {
		return fmt.Errorf("%w: %s", ErrMakeupSlotConflict, reason)
	}
	return nil
}

// validateMakeupOnSubmit은 보강 신청 등록 전에 형식·날짜 충돌·대강 연결을 한 트랜잭션에서 검증합니다.
func (s *Service) validateMakeupOnSubmit(req *protocol.TimetableChangeRequest) error {
	if !isMakeupRequest(*req) {
		if strings.TrimSpace(req.LinkedSubstitutionID) != "" {
			return fmt.Errorf("%w: 보강(MAKEUP_CLASS) 신청만 대강을 연결할 수 있습니다", ErrMakeupLinkInvalid)
		}
		return nil
	}
	if err := normalizeMakeupSubmit(req); err != nil {
		return err
	}
	var err error
	if wErr := s.store.WithTx(func(tx *database.TxStore) error {
		if err = checkMakeupSlotTx(tx, *req); err == nil {
			err = checkMakeupLinkTx(tx, *req, false)
		}
		return nil
	}); wErr != nil {
		return wErr
	}
	return err
}

// checkLinkedDebtNotResolvedTx는 보강이 연결한 미인정 대강의 결손이 이미 수동 보충완료 표시되어 있으면 거부합니다.
func checkLinkedDebtNotResolvedTx(tx *database.TxStore, subID string) error {
	debtID := substitutionDebtPrefix + subID
	rec, err := database.LoadRecordTx[resolvedDebtRecord](tx, "semester_debt_resolved", debtID)
	switch {
	case err == nil && rec != nil && rec.Resolved:
		return fmt.Errorf("%w: 대강(%s)의 결손(%s)이 이미 수동으로 보충완료 표시되어 있어 보강을 연결하면 시수가 이중으로 잡힙니다(보충완료 표시를 먼저 해제하세요)",
			ErrMakeupLinkInvalid, subID, debtID)
	case err != nil && !errors.Is(err, sql.ErrNoRows):
		return fmt.Errorf("보충완료 표시를 확인하지 못해 보강 연결을 중단합니다: %w", err)
	}
	return nil
}

// checkDebtResolvableTx는 미인정 대강 결손의 수동 보충완료 표시 전에 대기·승인 중인 연결 보강이 있는지 확인합니다.
func checkDebtResolvableTx(tx *database.TxStore, debtID string) error {
	subID, ok := strings.CutPrefix(debtID, substitutionDebtPrefix)
	if !ok || subID == "" {
		return nil
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("연결 보강을 확인하지 못해 보충완료 표시를 중단합니다: %w", err)
	}
	var ids []string
	for _, mk := range linkedMakeupsOf(subID, reqs) {
		if isActiveMakeup(mk) {
			ids = append(ids, mk.ID)
		}
	}
	if len(ids) > 0 {
		return fmt.Errorf("%w: 대강(%s)에 대기·승인 중인 연결 보강(%s)이 있어 수동 표시하면 시수가 이중으로 잡힙니다",
			ErrMakeupDebtResolveConflict, subID, strings.Join(ids, ", "))
	}
	return nil
}

// SetMakeupDebtResolved는 행사·결강으로 발생한 미보충 수업 부채의 보충 완료 여부를 저장합니다.
// 미인정 대강 결손(debt-diffsub-*)에 대기·승인 중인 연결 보강이 있으면 보충완료 표시를 거부합니다(해제는 항상 허용).
func (s *Service) SetMakeupDebtResolved(debtID string, resolved bool) error {
	debtID = strings.TrimSpace(debtID)
	if debtID == "" {
		return fmt.Errorf("부채 항목 ID가 필요합니다")
	}
	return s.store.WithTx(func(tx *database.TxStore) error {
		if !resolved {
			return tx.DeleteRecord("semester_debt_resolved", debtID)
		}
		if err := checkDebtResolvableTx(tx, debtID); err != nil {
			return err
		}
		return tx.SaveRecord("semester_debt_resolved", debtID, resolvedDebtRecord{ID: debtID, Resolved: true})
	})
}

// approvedLinkedMakeupSubIDs는 승인된 연결 보강이 있는 대강 ID 집합입니다(원장 이중 집계 방지용).
func approvedLinkedMakeupSubIDs(reqs []protocol.TimetableChangeRequest) map[string]bool {
	out := map[string]bool{}
	for _, mk := range reqs {
		if id := strings.TrimSpace(mk.LinkedSubstitutionID); id != "" && isMakeupRequest(mk) && mk.Status == protocol.StatusApproved {
			out[id] = true
		}
	}
	return out
}
