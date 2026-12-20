package timetable

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 승인된 보강의 사후 미실시 정정(일과계 전용)
// (확정 기준·미확정 항목은 pkg/protocol/models_makeup_not_held.go 머리말 참고)
//
//   - 정정: 날짜가 지난(당일 제외) 승인 보강만 NOT_HELD로 바꿉니다. 승인 상태가 아니므로 원장·시간표·통계·나이스 도우미·
//     충돌 보호의 승인 보강 집계에서 자동으로 빠지고, 원장에는 미실시 건수로만 표시합니다.
//   - 되돌리기: NOT_HELD를 승인 상태로 복원하되 승인 때와 같은 시간표 충돌·대강 연결·다른 보강 보호 검증을 다시 거칩니다.
//   - 모든 처리는 사유가 필수이며 NotHeldHistory와 감사 로그에 남고, 요청 자료는 지우지 않습니다.

// ErrMakeupNotHeldConflict는 보강 상태·날짜 때문에 미실시 정정·되돌리기를 할 수 없을 때 반환됩니다(409).
var ErrMakeupNotHeldConflict = errors.New("보강 미실시 정정을 처리할 수 없습니다")

// maxNotHeldReasonLen은 정정 사유의 최대 글자 수입니다.
const maxNotHeldReasonLen = 500

// notHeldMakeupNoteTag는 주차 시간표에서 미실시로 정정된 수업 대체 보강의 원수업 칸에 붙는 표시입니다.
const notHeldMakeupNoteTag = "[보강 미실시]"

// CorrectMakeupNotHeld는 승인 보강의 사후 미실시 정정(NOT_HELD) 또는 그 되돌리기(RESTORE)를 한 트랜잭션에 기록합니다.
func (s *Service) CorrectMakeupNotHeld(in protocol.MakeupNotHeldInput, actorID, actorName string) (protocol.MakeupNotHeldResult, error) {
	res := protocol.MakeupNotHeldResult{Warnings: []string{}}
	id := strings.TrimSpace(in.RequestID)
	if id == "" {
		return res, errors.New("정정할 보강 신청 ID(requestId)가 필요합니다")
	}
	action := strings.ToUpper(strings.TrimSpace(in.Action))
	if action == "" {
		action = protocol.MakeupNotHeldActionMark
	}
	if action != protocol.MakeupNotHeldActionMark && action != protocol.MakeupNotHeldActionRestore {
		return res, fmt.Errorf("처리 방식(action)은 NOT_HELD 또는 RESTORE여야 합니다 (입력: %q)", in.Action)
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return res, errors.New("미실시 정정·되돌리기 사유(reason)를 입력해야 합니다")
	}
	if utf8.RuneCountInString(reason) > maxNotHeldReasonLen {
		return res, fmt.Errorf("사유는 %d자 이하로 입력해 주세요", maxNotHeldReasonLen)
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	var saved protocol.TimetableChangeRequest
	err := s.store.WithTx(func(tx *database.TxStore) error {
		mk, lErr := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", id)
		if lErr != nil || mk == nil {
			return fmt.Errorf("보강 신청(%s)을 찾을 수 없습니다", id)
		}
		if !isMakeupRequest(*mk) {
			return fmt.Errorf("%w: 보강(MAKEUP_CLASS) 신청만 미실시로 정정할 수 있습니다 (유형: %s)", ErrMakeupNotHeldConflict, mk.RequestType)
		}
		corr := protocol.MakeupNotHeldCorrection{
			Action: action, PrevStatus: mk.Status, LinkedSubstitutionID: strings.TrimSpace(mk.LinkedSubstitutionID),
			Reason: reason, DecidedByID: strings.TrimSpace(actorID), DecidedBy: actorName, DecidedAt: now,
		}
		if action == protocol.MakeupNotHeldActionMark {
			if mk.Status != protocol.StatusApproved {
				return fmt.Errorf("%w: 승인된 보강만 미실시로 정정할 수 있습니다 (현재 상태: %s)", ErrMakeupNotHeldConflict, mk.Status)
			}
			if !makeupExecuted(*mk, todayDate()) {
				return fmt.Errorf("%w: 보강 날짜(%s)가 아직 지나지 않았습니다. 실시 전 보강은 날짜 전에 일정을 조정해야 하며, 미실시 정정은 날짜가 지난 뒤에만 할 수 있습니다",
					ErrMakeupNotHeldConflict, mk.TargetDate)
			}
			held, hErr := makeupHeldAsTx(tx, *mk)
			if hErr != nil {
				return hErr
			}
			corr.WasHeld, corr.NewStatus = held, protocol.StatusNotHeld
		} else {
			if mk.Status != protocol.StatusNotHeld {
				return fmt.Errorf("%w: 미실시로 정정된 보강만 되돌릴 수 있습니다 (현재 상태: %s)", ErrMakeupNotHeldConflict, mk.Status)
			}
			if r := effectiveSourceLessonResult(*mk); r != "" { // 원수업 확인 기록과 모순되지 않게(makeup_source_confirm.go)
				return fmt.Errorf("%w: 내어준 원수업의 실시 확인 기록(%s)이 있어 보강 미실시 정정을 되돌릴 수 없습니다. 먼저 원수업 확인을 취소(CLEAR)하세요",
					ErrMakeupNotHeldConflict, r)
			}
			probe := *mk
			probe.Status = protocol.StatusApproved
			// 정정 뒤 같은 칸·같은 대강에 다른 변경이 반영됐을 수 있으므로 승인 때와 같은 검증을 다시 거칩니다.
			// 정정 당시 보류였던 보강은 복원해도 여전히 보류일 때만 보류 상태로 복원합니다(makeup_not_held_policy.go)
			restoredHeld, cErr := checkRestoreSlotTx(tx, *mk, probe)
			if cErr != nil {
				return cErr
			}
			corr.WasHeld = restoredHeld
			if cErr := checkMakeupLinkTx(tx, probe, true); cErr != nil {
				return cErr
			}
			if cErr := checkMakeupOverwriteTx(tx, probe); cErr != nil {
				return cErr
			}
			corr.NewStatus = protocol.StatusApproved
		}
		mk.Status = corr.NewStatus
		mk.NotHeldHistory = append(mk.NotHeldHistory, corr)
		if sErr := tx.SaveRecord("timetable_requests", mk.ID, *mk); sErr != nil {
			return sErr
		}
		label := "미실시 정정"
		if action == protocol.MakeupNotHeldActionRestore {
			label = "미실시 정정 되돌리기"
		}
		if aErr := tx.AppendAuditLog(protocol.DomainEvent{
			Type:       protocol.EventMakeupNotHeldCorrected,
			ActorID:    strings.TrimSpace(actorID),
			ActorName:  actorName,
			Title:      fmt.Sprintf("[보강 %s] %s %s반 %d교시", label, mk.TargetDate, mk.TargetCell.ClassName, mk.TargetCell.Period),
			Message:    fmt.Sprintf("보강(%s) %s → %s · 처리자: %s · 사유: %s", mk.ID, corr.PrevStatus, corr.NewStatus, actorName, reason),
			OccurredAt: now,
		}); aErr != nil {
			return fmt.Errorf("보강 미실시 정정 감사 로그 기록 실패: %w", aErr)
		}
		if corr.LinkedSubstitutionID != "" {
			debtID, w, wErr := linkedSubstitutionWarningTx(tx, corr.LinkedSubstitutionID, action)
			if wErr != nil {
				return wErr
			}
			res.LinkedDebtID = debtID
			if w != "" {
				res.Warnings = append(res.Warnings, w)
			}
		}
		switch {
		case corr.WasHeld && action == protocol.MakeupNotHeldActionMark:
			res.Warnings = append(res.Warnings, "이 보강은 이미 실제 시간표 적용 보류 상태였습니다(원장 집계에서 빠져 있던 건입니다)")
		case corr.WasHeld:
			res.Warnings = append(res.Warnings, "정정 당시처럼 실제 시간표 적용 보류 상태로 복원했습니다. 원장 추가·실시 집계에는 들어가지 않으며, 원인(원수업 변경·행사 등)을 정리하면 적용됩니다")
		}
		if IsMakeupReplaceRequest(*mk) && action == protocol.MakeupNotHeldActionMark {
			res.Warnings = append(res.Warnings, "내어준 원수업이 실제로 진행됐는지 확정되지 않았습니다. 주차 시간표에 '실시 확인 필요'로 표시하고 나이스 일괄 자료·교사별 시수 합계·보강 여유 예상에서 실시 수업으로 세지 않으며, 원장 기존 계산(내어준 과목 미차감)은 유지합니다")
		}
		saved, res.Correction = *mk, corr
		return nil
	})
	if err != nil {
		return res, err
	}
	res.Request = saved
	s.publishMakeupNotHeld(saved, res.Correction, actorID, actorName)
	return res, nil
}

// publishMakeupNotHeld는 미실시 정정·되돌리기를 관련 교사(신청자·보강 교사·내어준 교사 등)에게 알립니다.
func (s *Service) publishMakeupNotHeld(mk protocol.TimetableChangeRequest, corr protocol.MakeupNotHeldCorrection, actorID, actorName string) {
	if s.bus == nil {
		return
	}
	title := fmt.Sprintf("[보강 미실시 정정] %s반 %d교시", mk.TargetCell.ClassName, mk.TargetCell.Period)
	// 일반 교사도 받는 알림이므로 사유는 본문·자료에 싣지 않습니다(사유는 일과계 목록·감사 기록에서 확인)
	msg := fmt.Sprintf("%s %s 보강이 실시되지 않은 것으로 정정되었습니다.", mk.TargetDate, mk.TargetCell.Subject)
	if IsMakeupReplaceRequest(mk) {
		msg += " 내어준 원수업의 실제 진행 여부는 확인이 필요합니다."
	}
	if corr.Action == protocol.MakeupNotHeldActionRestore {
		title = fmt.Sprintf("[보강 미실시 정정 취소] %s반 %d교시", mk.TargetCell.ClassName, mk.TargetCell.Period)
		msg = fmt.Sprintf("%s %s 보강의 미실시 정정이 취소되어 실시한 것으로 복원되었습니다.", mk.TargetDate, mk.TargetCell.Subject)
		if corr.WasHeld {
			msg = fmt.Sprintf("%s %s 보강의 미실시 정정이 취소되었으나 실제 시간표 적용 보류 상태로 복원되었습니다.", mk.TargetDate, mk.TargetCell.Subject)
		}
	}
	s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
		Type: protocol.EventMakeupNotHeldCorrected, Title: title, Message: msg, TargetIDs: makeupNotifyIDs(mk),
		ActorID: strings.TrimSpace(actorID), ActorName: actorName, Payload: notHeldNotifyPayload(mk),
	}))
}

// annotateNotHeldMakeupsLedger는 원장에 미실시로 정정된 보강 건수를 보강 과목 행과 요약(makeupNotHeldCount)에 표시합니다.
// 승인 상태가 아니므로 추가 시수·예정·실시·연결 보충에는 이미 들어가지 않습니다.
func annotateNotHeldMakeupsLedger(rows []protocol.SemesterLedgerRow, summary map[string]int, reqs []protocol.TimetableChangeRequest, include bool) []string {
	summary["makeupNotHeldCount"] = 0
	annotateNotHeldSourceUncertain(rows, summary, reqs, include)
	if !include {
		return nil
	}
	var ids []string
	for _, mk := range reqs {
		if !isMakeupRequest(mk) || mk.Status != protocol.StatusNotHeld {
			continue
		}
		summary["makeupNotHeldCount"]++
		ids = append(ids, mk.ID)
		cls, subj := makeupClassAndSubject(mk)
		for i := range rows {
			if rows[i].ClassName == cls && rows[i].Subject == subj {
				rows[i].NotHeldMakeupHours++
				break
			}
		}
	}
	sort.Strings(ids)
	return ids
}

// markNotHeldMakeupsInWeek는 미실시로 정정된 수업 대체 보강의 원수업 칸에 미실시 표시를 남깁니다.
// (빈 교시 보강은 칸을 추가하지 않습니다. 원수업의 실제 진행 여부는 미확정이라 칸 내용은 바꾸지 않고 LessonUncertain으로
// 표시해 시수 집계·나이스 자료에서 실시 수업으로 세지 않게 합니다)
func markNotHeldMakeupsInWeek(out []protocol.TimetableCell, reqs []protocol.TimetableChangeRequest, monStr, friStr string) {
	for _, rq := range reqs {
		if !IsMakeupReplaceRequest(rq) || rq.Status != protocol.StatusNotHeld || rq.TargetDate < monStr || rq.TargetDate > friStr {
			continue
		}
		cls, _ := makeupClassAndSubject(rq)
		idx := findEffectiveSlot(out, rq.TargetDate, cls, rq.TargetCell.Period)
		if idx < 0 || !sameLesson(out[idx], rq.SourceCell) {
			continue
		}
		// 학생·학급 화면에도 보이는 표시라 요청 ID·사유는 넣지 않습니다. 일과계의 원수업 실시 확인 결과가 있으면 그에 따릅니다
		state := "원수업 실시 확인 필요"
		switch effectiveSourceLessonResult(rq) {
		case protocol.SourceLessonHeld:
			state = "원수업 실시 확인"
		case protocol.SourceLessonNotHeld:
			state = "원수업 미실시 확인"
			out[idx].LessonNotHeld = true
		default:
			out[idx].LessonUncertain = true
		}
		out[idx].ChangeNote = strings.TrimSpace(out[idx].ChangeNote + fmt.Sprintf(" %s %s 보강 미실시 · %s", notHeldMakeupNoteTag, rq.TargetCell.Subject, state))
	}
}
