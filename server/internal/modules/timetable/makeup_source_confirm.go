package timetable

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 미실시 수업 대체 보강의 원수업 실시 확인(일과계 전용)
// (확정 범위·미확정 기준은 pkg/protocol/models_source_lesson.go 머리말 참고)
//
//   - 대상은 상태가 NOT_HELD인 수업 대체 보강뿐이며, 결과(SourceLessonResult)는 그 상태일 때만 효력이 있습니다.
//   - HELD·NOT_HELD·CLEAR 모두 사유가 필수이고 SourceLessonHistory와 감사 로그에 남으며 기존 기록은 지우지 않습니다.
//   - 주차 시간표 칸 표시(LessonUncertain/LessonNotHeld)와 그에 따른 출력·예상 계산이 달라지고, 원장 실제 시수·결손은
//     일과계가 고른 반영 방식(ledger_source_not_held.go, 기본 REFERENCE = 기존 계산 유지)을 따릅니다. 응답 LedgerEffect로 알립니다.

// ErrSourceLessonConflict는 보강 상태·현재 확인 결과 때문에 원수업 실시 확인을 처리할 수 없을 때 반환됩니다(409).
var ErrSourceLessonConflict = errors.New("원수업 실시 확인을 처리할 수 없습니다")

// effectiveSourceLessonResult는 원수업 실시 확인 결과가 현재 효력이 있으면 돌려줍니다(미실시 수업 대체 보강만, 그 밖에는 "").
// 이 기능 이전 자료는 값이 없어 기존처럼 '실시 확인 필요'로 남습니다.
func effectiveSourceLessonResult(rq protocol.TimetableChangeRequest) string {
	if !IsMakeupReplaceRequest(rq) || rq.Status != protocol.StatusNotHeld {
		return ""
	}
	switch rq.SourceLessonResult {
	case protocol.SourceLessonHeld, protocol.SourceLessonNotHeld:
		return rq.SourceLessonResult
	}
	return ""
}

// redactSourceLessonHistory는 일과계가 아닌 사용자에게 보낼 자료에서 원수업 확인 사유·처리자를 숨깁니다(결과·시각은 유지).
func redactSourceLessonHistory(reqs []protocol.TimetableChangeRequest) {
	for i := range reqs {
		if len(reqs[i].SourceLessonHistory) == 0 {
			continue
		}
		h := append([]protocol.SourceLessonConfirmation{}, reqs[i].SourceLessonHistory...)
		for j := range h {
			h[j].Reason, h[j].DecidedBy, h[j].DecidedByID = "", "", ""
		}
		reqs[i].SourceLessonHistory = h
	}
}

// sourceLessonSlotFound는 주차 시간표에 미실시 보강의 원수업 칸(같은 날짜·학급·교시·과목·교사)이 있는지 확인합니다.
func sourceLessonSlotFound(week []protocol.TimetableCell, rq protocol.TimetableChangeRequest) bool {
	cls, _ := makeupClassAndSubject(rq)
	idx := findEffectiveSlot(week, rq.TargetDate, cls, rq.TargetCell.Period)
	return idx >= 0 && sameLesson(week[idx], rq.SourceCell)
}

// sourceLessonSlotFoundTx는 트랜잭션 안에서 현재 저장 자료 기준 주차 시간표를 만들어 원수업 칸이 있는지 확인합니다.
func sourceLessonSlotFoundTx(tx *database.TxStore, rq protocol.TimetableChangeRequest) (bool, error) {
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return false, fmt.Errorf("원수업 칸을 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return false, fmt.Errorf("원수업 칸을 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return false, fmt.Errorf("원수업 칸을 확인하지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return false, fmt.Errorf("원수업 칸을 확인하지 못했습니다: %w", err)
	}
	frozen, err := loadFrozenHoldsTx(tx, reqs)
	if err != nil {
		return false, fmt.Errorf("원수업 칸을 확인하지 못했습니다: %w", err)
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	week := buildEffectiveWeekCells(NormalizeMonday(rq.TargetDate), cells, tMap, reqs, events, frozen)
	return sourceLessonSlotFound(week, rq), nil
}

// ConfirmMakeupSourceLesson은 미실시로 정정된 수업 대체 보강의 원수업 실제 진행 여부를 기록·변경·취소합니다.
func (s *Service) ConfirmMakeupSourceLesson(in protocol.SourceLessonConfirmInput, actorID, actorName string) (protocol.SourceLessonConfirmResult, error) {
	res := protocol.SourceLessonConfirmResult{Warnings: []string{}}
	id := strings.TrimSpace(in.RequestID)
	if id == "" {
		return res, errors.New("확인할 보강 신청 ID(requestId)가 필요합니다")
	}
	action := strings.ToUpper(strings.TrimSpace(in.Result))
	if action != protocol.SourceLessonHeld && action != protocol.SourceLessonNotHeld && action != protocol.SourceLessonActionClear {
		return res, fmt.Errorf("확인 결과(result)는 HELD, NOT_HELD, CLEAR 중 하나여야 합니다 (입력: %q)", in.Result)
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return res, errors.New("원수업 실시 확인 사유(reason)를 입력해야 합니다")
	}
	if utf8.RuneCountInString(reason) > maxNotHeldReasonLen {
		return res, fmt.Errorf("사유는 %d자 이하로 입력해 주세요", maxNotHeldReasonLen)
	}
	now := currentTime().Format("2006-01-02 15:04:05")
	var saved protocol.TimetableChangeRequest
	prevDebtResolved := false
	err := s.store.WithTx(func(tx *database.TxStore) error {
		mk, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", id)
		if lErr != nil || mk == nil {
			return fmt.Errorf("보강 신청(%s)을 찾을 수 없습니다", id)
		}
		if !IsMakeupReplaceRequest(*mk) {
			return fmt.Errorf("%w: 수업 대체형 보강(REPLACE_LESSON)만 원수업 실시 여부를 확인할 수 있습니다", ErrSourceLessonConflict)
		}
		if mk.Status != protocol.StatusNotHeld {
			return fmt.Errorf("%w: 미실시로 정정된 보강의 원수업만 확인할 수 있습니다 (현재 상태: %s)", ErrSourceLessonConflict, mk.Status)
		}
		prev := effectiveSourceLessonResult(*mk)
		next := action
		if action == protocol.SourceLessonActionClear {
			if prev == "" {
				return fmt.Errorf("%w: 취소할 원수업 확인 기록이 없습니다(이미 '실시 확인 필요' 상태)", ErrSourceLessonConflict)
			}
			next = ""
		} else if prev == action {
			return fmt.Errorf("%w: 이미 같은 결과(%s)로 확인되어 있습니다", ErrSourceLessonConflict, action)
		}
		found, fErr := sourceLessonSlotFoundTx(tx, *mk)
		if fErr != nil {
			return fErr
		}
		conf := protocol.SourceLessonConfirmation{
			Action: action, PrevResult: prev, NewResult: next, SlotFound: found,
			Reason: reason, DecidedByID: strings.TrimSpace(actorID), DecidedBy: actorName, DecidedAt: now,
		}
		if last, ok := lastNotHeldMark(*mk); ok {
			conf.NotHeldMarkedAt = last.DecidedAt
		}
		ledgerCfg, cErr := loadLedgerConfigTx(tx)
		if cErr != nil {
			return cErr
		}
		conf.LedgerMode = effectiveSourceNotHeldMode(ledgerCfg, "")
		if prev == protocol.SourceLessonNotHeld && conf.LedgerMode == protocol.SourceNotHeldLedgerDeductDebt {
			resolved, rErr := debtResolvedTx(tx, sourceNotHeldDebtID(*mk))
			if rErr != nil {
				return rErr
			}
			prevDebtResolved = resolved
		}
		mk.SourceLessonResult = next
		mk.SourceLessonHistory = append(mk.SourceLessonHistory, conf)
		if sErr := tx.SaveRecord("timetable_requests", mk.ID, *mk); sErr != nil {
			return sErr
		}
		if aErr := tx.AppendAuditLog(protocol.DomainEvent{
			Type:       protocol.EventMakeupSourceConfirmed,
			ActorID:    strings.TrimSpace(actorID),
			ActorName:  actorName,
			Title:      fmt.Sprintf("[원수업 %s] %s %s반 %d교시", sourceLessonLabel(action), mk.TargetDate, mk.SourceCell.ClassName, mk.TargetCell.Period),
			Message:    fmt.Sprintf("보강(%s) 원수업 %s → %s · 처리자: %s · 사유: %s", mk.ID, sourceLessonState(prev), sourceLessonState(next), actorName, reason),
			OccurredAt: now,
		}); aErr != nil {
			return fmt.Errorf("원수업 실시 확인 감사 로그 기록 실패: %w", aErr)
		}
		// 저장 뒤 같은 트랜잭션 자료로 원장 반영 결과를 평가(원장 계산과 같은 기준, ledger_source_not_held.go)
		inputs, iErr := loadSourceNotHeldInputsTx(tx, nil)
		if iErr != nil {
			return iErr
		}
		res.LedgerEffect = sourceNotHeldEffectOf(conf.LedgerMode, evalSourceNotHeld(inputs, ledgerCfg.IncludeCurrent), mk.ID)
		saved, res.Confirmation = *mk, conf
		return nil
	})
	if err != nil {
		return res, err
	}
	if !res.Confirmation.SlotFound {
		res.Warnings = append(res.Warnings, "현재 주차 시간표에서 이 원수업 칸을 찾지 못했습니다(이후 시간표 변경 등). 확인 기록은 저장했지만 시간표 칸 표시와 출력 합계는 바뀌지 않으며, 원장 건수에만 반영됩니다")
	}
	switch res.Confirmation.NewResult {
	case protocol.SourceLessonNotHeld:
		res.Warnings = append(res.Warnings, "원수업 미실시로 기록했습니다. 시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 실시 수업으로 세지 않습니다")
		res.Warnings = append(res.Warnings, sourceNotHeldEffectWarning(res.LedgerEffect))
	case protocol.SourceLessonHeld:
		res.Warnings = append(res.Warnings, "원수업 실시로 기록했습니다. 시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 정상 수업으로 셉니다")
	default:
		res.Warnings = append(res.Warnings, "원수업 확인을 취소해 다시 '실시 확인 필요'로 표시합니다")
	}
	if prevDebtResolved {
		res.Warnings = append(res.Warnings, "보충완료로 표시했던 원수업 미실시 결손이 원장에서 빠집니다(표시 기록은 남지만 다시 미실시로 확인하면 새 결손으로 잡힙니다)")
	}
	res.Request = saved
	s.publishSourceLessonConfirmed(saved, res.Confirmation, actorID, actorName)
	return res, nil
}

// sourceLessonLabel은 처리 방식의 짧은 이름입니다.
func sourceLessonLabel(action string) string {
	switch action {
	case protocol.SourceLessonHeld:
		return "실시 확인"
	case protocol.SourceLessonNotHeld:
		return "미실시 확인"
	}
	return "확인 취소"
}

// sourceLessonState는 확인 결과의 표시 이름입니다("" = 확인 필요).
func sourceLessonState(result string) string {
	switch result {
	case protocol.SourceLessonHeld:
		return "실시"
	case protocol.SourceLessonNotHeld:
		return "미실시"
	}
	return "확인 필요"
}

// publishSourceLessonConfirmed는 원수업 확인 결과를 관련 교사(신청자·보강 교사·내어준 교사 등)에게 알립니다. 사유·처리자는 싣지 않습니다.
func (s *Service) publishSourceLessonConfirmed(mk protocol.TimetableChangeRequest, conf protocol.SourceLessonConfirmation, actorID, actorName string) {
	if s.bus == nil {
		return
	}
	title := fmt.Sprintf("[원수업 %s] %s반 %d교시", sourceLessonLabel(conf.Action), mk.SourceCell.ClassName, mk.TargetCell.Period)
	msg := fmt.Sprintf("%s %s 보강 미실시 건의 원수업(%s)이 '%s'(으)로 기록되었습니다.", mk.TargetDate, mk.TargetCell.Subject, mk.SourceCell.Subject, sourceLessonState(conf.NewResult))
	if conf.Action == protocol.SourceLessonActionClear {
		msg = fmt.Sprintf("%s %s 보강 미실시 건의 원수업(%s) 확인이 취소되어 다시 실시 확인이 필요합니다.", mk.TargetDate, mk.TargetCell.Subject, mk.SourceCell.Subject)
	}
	ids := uniqueIDs(append(makeupNotifyIDs(mk), protocol.AllCellTeachers(mk.SourceCell)...))
	s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
		Type: protocol.EventMakeupSourceConfirmed, Title: title, Message: msg, TargetIDs: ids,
		ActorID: strings.TrimSpace(actorID), ActorName: actorName, Payload: notHeldNotifyPayload(mk),
	}))
}

// ListMakeupSourceLessonReviews는 원수업 실시 확인 대상(미실시 수업 대체 보강) 목록을 날짜순으로 돌려줍니다(일과계 전용).
// pendingOnly면 아직 확인하지 않은 건만 돌려줍니다.
func (s *Service) ListMakeupSourceLessonReviews(pendingOnly bool) ([]protocol.SourceLessonReviewItem, error) {
	reqs, err := s.ListRequests()
	if err != nil {
		return nil, err
	}
	weeks := map[string][]protocol.TimetableCell{}
	items := []protocol.SourceLessonReviewItem{}
	for _, rq := range reqs {
		if !IsMakeupReplaceRequest(rq) || rq.Status != protocol.StatusNotHeld {
			continue
		}
		result := effectiveSourceLessonResult(rq)
		if pendingOnly && result != "" {
			continue
		}
		mon := NormalizeMonday(rq.TargetDate)
		week, ok := weeks[mon]
		if !ok {
			if week, err = s.ListWeekCells(mon); err != nil {
				return nil, err
			}
			weeks[mon] = week
		}
		cls, mSubj := makeupClassAndSubject(rq)
		it := protocol.SourceLessonReviewItem{
			RequestID: rq.ID, Date: rq.TargetDate, ClassName: cls, Period: rq.TargetCell.Period,
			SourceSubject: rq.SourceCell.Subject, SourceTeacherID: rq.SourceCell.TeacherID, SourceTeacher: s.teacherNameOf(rq.SourceCell.TeacherID),
			MakeupSubject: mSubj, MakeupTeacherID: rq.TargetCell.TeacherID, MakeupTeacher: s.teacherNameOf(rq.TargetCell.TeacherID),
			Result: result, SlotFound: sourceLessonSlotFound(week, rq),
		}
		if n := len(rq.SourceLessonHistory); n > 0 {
			it.LastDecidedAt = rq.SourceLessonHistory[n-1].DecidedAt
		}
		items = append(items, it)
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].Date != items[j].Date {
			return items[i].Date < items[j].Date
		}
		if items[i].ClassName != items[j].ClassName {
			return items[i].ClassName < items[j].ClassName
		}
		return items[i].Period < items[j].Period
	})
	return items, nil
}
