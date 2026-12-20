package timetable

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 보강 미실시 정정의 보조 정책(makeup_not_held.go에서 사용)
//   - 공개 범위: 정정 사유·처리자는 일과계에게만 보입니다(대강 인정 변경 사유를 숨기는 기존 관례와 같음).
//   - 보류 보강의 되돌리기: 정정 당시 보류였고 복원해도 여전히 보류인 경우에만 보류 상태로 복원합니다.
//   - 연결 대강 경고: 처리 시점의 연결 대강 인정 상태(미인정 결손·인정 추가 시수·승인 아님)에 맞춰 안내합니다.

// redactNotHeldHistory는 일과계가 아닌 사용자에게 보낼 목록에서 미실시 정정 사유와 처리자를 숨깁니다(처리 사실·상태·시각은 유지).
func redactNotHeldHistory(reqs []protocol.TimetableChangeRequest, isAdmin bool) {
	if isAdmin {
		return
	}
	for i := range reqs {
		if len(reqs[i].NotHeldHistory) == 0 {
			continue
		}
		h := append([]protocol.MakeupNotHeldCorrection{}, reqs[i].NotHeldHistory...)
		for j := range h {
			h[j].Reason, h[j].DecidedBy, h[j].DecidedByID = "", "", ""
		}
		reqs[i].NotHeldHistory = h
	}
	redactSourceLessonHistory(reqs) // 원수업 실시 확인 사유·처리자(makeup_source_confirm.go)
}

// notHeldNotifyPayload는 관련 교사 알림에 실을 보강 자료입니다(미실시 정정·개별 취소 공통). 일반 교사도 받으므로 사유·처리자를 비웁니다.
func notHeldNotifyPayload(mk protocol.TimetableChangeRequest) protocol.TimetableChangeRequest {
	one := []protocol.TimetableChangeRequest{mk}
	redactMakeupLinkReasons(one, false)
	redactNotHeldHistory(one, false)
	redactCancelHistory(one, false) // 개별 취소 사유·처리자(makeup_cancel.go)
	one[0].CreditDecision, one[0].CreditHistory = nil, nil
	one[0].ForceApproveReason = ""
	return one[0]
}

// publishTargeted는 수신자가 없는 개별 알림이 전체 공지로 바뀌지 않도록 합니다.
func (s *Service) publishTargeted(evt protocol.DomainEvent) {
	if s.bus == nil || len(uniqueIDs(evt.TargetIDs)) == 0 {
		return
	}
	s.bus.Publish(evt)
}

// adminNoticeActorLabel은 처리자 대신 알림 최상위 actor에 넣는 역할 이름입니다.
const adminNoticeActorLabel = "일과계"

// hideNoticeActor는 일과계 정정·취소·재발행 알림의 최상위 처리자(actorId·actorName)를 역할 이름으로 바꿉니다.
// 이 알림은 일반 교사도 WebSocket·최근 알림으로 받으므로 처리자를 싣지 않습니다(처리자·사유 원본은 트랜잭션 감사 기록에 남음).
func hideNoticeActor(evt protocol.DomainEvent) protocol.DomainEvent {
	evt.ActorID, evt.ActorName = "", adminNoticeActorLabel
	return evt
}

// lastNotHeldMark는 가장 최근 미실시 정정(NOT_HELD) 기록을 돌려줍니다.
func lastNotHeldMark(mk protocol.TimetableChangeRequest) (protocol.MakeupNotHeldCorrection, bool) {
	for i := len(mk.NotHeldHistory) - 1; i >= 0; i-- {
		if mk.NotHeldHistory[i].Action == protocol.MakeupNotHeldActionMark {
			return mk.NotHeldHistory[i], true
		}
	}
	return protocol.MakeupNotHeldCorrection{}, false
}

// makeupHeldAsTx는 probe(승인 상태로 가정한 보강)를 반영한 주차 시간표에서 그 보강이 적용되지 못하는(보류) 상태인지 판정합니다.
// 같은 ID의 저장 자료는 probe로 바꿔 계산합니다(주말은 판정 제외).
func makeupHeldAsTx(tx *database.TxStore, probe protocol.TimetableChangeRequest) (bool, error) {
	if d, err := time.Parse("2006-01-02", strings.TrimSpace(probe.TargetDate)); err != nil || d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
		return false, nil
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return false, fmt.Errorf("보강 적용 상태를 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return false, fmt.Errorf("보강 적용 상태를 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return false, fmt.Errorf("보강 적용 상태를 확인하지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return false, fmt.Errorf("보강 적용 상태를 확인하지 못했습니다: %w", err)
	}
	withProbe := make([]protocol.TimetableChangeRequest, 0, len(reqs)+1)
	for _, rq := range reqs {
		if rq.ID != probe.ID {
			withProbe = append(withProbe, rq)
		}
	}
	withProbe = append(withProbe, probe)
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	frozen, err := loadFrozenHoldsTx(tx, reqs) // 원장·시간표 조회와 같은 판정 기록 기준
	if err != nil {
		return false, fmt.Errorf("보강 적용 상태를 확인하지 못했습니다: %w", err)
	}
	week := buildEffectiveWeekCells(NormalizeMonday(probe.TargetDate), cells, tMap, withProbe, events, frozen)
	return !makeupAppliedIn(week, probe), nil
}

// checkRestoreSlotTx는 되돌리기의 시간표 충돌을 검증합니다. 충돌이 없으면 정상 복원(held=false)입니다.
// 충돌이 있어도 정정 당시 보류였고 복원해도 여전히 보류(어떤 칸도 바꾸지 않음)라면 보류 상태로 복원(held=true)하며,
// 그 밖의 충돌은 그대로 거부합니다(409).
func checkRestoreSlotTx(tx *database.TxStore, mk, probe protocol.TimetableChangeRequest) (bool, error) {
	slotErr := checkMakeupSlotTx(tx, probe)
	if slotErr == nil {
		return false, nil
	}
	last, ok := lastNotHeldMark(mk)
	if !errors.Is(slotErr, ErrMakeupSlotConflict) || !ok || !last.WasHeld {
		return false, slotErr
	}
	held, err := makeupHeldAsTx(tx, probe)
	if err != nil {
		return false, err
	}
	if !held {
		return false, slotErr
	}
	return true, nil
}

// linkedSubstitutionWarningTx는 연결 대강의 현재 인정 상태에 맞춰 원장 영향 안내와 (미인정일 때) 결손 ID를 돌려줍니다.
func linkedSubstitutionWarningTx(tx *database.TxStore, subID, action string) (string, string, error) {
	sub, err := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", subID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", "", fmt.Errorf("연결 대강을 확인하지 못했습니다: %w", err)
	}
	if err != nil || sub == nil || sub.Status != protocol.StatusApproved || !IsSubstitutionCreditTarget(*sub) {
		return "", fmt.Sprintf("연결된 대강(%s)이 현재 승인된 대강이 아니어서 원장 결손·연결 보강 추가 시수에는 영향이 없습니다", subID), nil
	}
	tMap, cross, err := loadCreditContextTx(tx)
	if err != nil {
		return "", "", fmt.Errorf("연결 대강의 시수 인정 상태를 확인하지 못했습니다: %w", err)
	}
	if effectiveSubstitutionCredit(*sub, tMap, cross) {
		if action == makeupLinkWarnActionCancel {
			return "", fmt.Sprintf("연결된 대강(%s)은 현재 시수 인정 상태라 보충할 결손이 없습니다. 이 보강은 원장의 연결 보강 추가 시수(예정)에서 빠집니다", subID), nil
		}
		if action == protocol.MakeupNotHeldActionMark {
			return "", fmt.Sprintf("연결된 대강(%s)은 현재 시수 인정 상태라 보충할 결손이 없습니다. 이 보강은 원장의 연결 보강 추가 시수(실시)에서 빠집니다", subID), nil
		}
		return "", fmt.Sprintf("연결된 대강(%s)은 현재 시수 인정 상태라 결손이 없으며, 이 보강은 다시 연결 보강 추가 시수(실시)로 집계됩니다", subID), nil
	}
	debtID := substitutionDebtPrefix + subID
	rec, rErr := database.LoadRecordTx[resolvedDebtRecord](tx, "semester_debt_resolved", debtID)
	if rErr != nil && !errors.Is(rErr, sql.ErrNoRows) {
		return "", "", fmt.Errorf("연결 결손의 보충완료 표시를 확인하지 못했습니다: %w", rErr)
	}
	manual := rErr == nil && rec != nil && rec.Resolved
	switch {
	case action == makeupLinkWarnActionCancel && manual:
		return debtID, fmt.Sprintf("연결된 미인정 대강 결손(%s)에 기존 수동 보충완료 표시가 있어 원장에서 보충된 것으로 집계됩니다. 실제로 보충되지 않는다면 표시를 해제하세요", debtID), nil
	case action == makeupLinkWarnActionCancel:
		return debtID, fmt.Sprintf("보강 취소로 연결된 미인정 대강 결손(%s)이 다시 미보충으로 집계됩니다. 필요하면 새 보강을 연결하세요", debtID), nil
	case action == protocol.MakeupNotHeldActionMark && manual:
		return debtID, fmt.Sprintf("연결된 미인정 대강 결손(%s)에 기존 수동 보충완료 표시가 있어 원장에서 보충된 것으로 집계됩니다. 실제로 보충되지 않았다면 표시를 해제하세요", debtID), nil
	case action == protocol.MakeupNotHeldActionMark:
		return debtID, fmt.Sprintf("연결된 미인정 대강 결손(%s)이 다시 미보충으로 집계됩니다. 필요하면 새 보강을 연결하세요", debtID), nil
	}
	return debtID, fmt.Sprintf("연결된 미인정 대강 결손(%s)은 다시 이 보강으로 보충된 것으로 집계됩니다", debtID), nil
}

// annotateNotHeldSourceUncertain은 미실시로 정정된 수업 대체 보강의 원수업(내어준 수업) 건수를 원수업 학급·과목 행과
// 요약(makeupNotHeldSourceUncertainCount)에 '실시 확인 필요'로 표시합니다. 기존 시수 계산은 바꾸지 않습니다.
// 일과계가 실제 진행 여부를 확인한 건은 실시·미실시 건수로 나눠 표시합니다(makeup_source_confirm.go).
func annotateNotHeldSourceUncertain(rows []protocol.SemesterLedgerRow, summary map[string]int, reqs []protocol.TimetableChangeRequest, include bool) {
	summary["makeupNotHeldSourceUncertainCount"] = 0
	summary["makeupNotHeldSourceHeldCount"] = 0
	summary["makeupNotHeldSourceNotHeldCount"] = 0
	if !include {
		return
	}
	for _, mk := range reqs {
		if !IsMakeupReplaceRequest(mk) || mk.Status != protocol.StatusNotHeld {
			continue
		}
		result := effectiveSourceLessonResult(mk)
		switch result {
		case protocol.SourceLessonHeld:
			summary["makeupNotHeldSourceHeldCount"]++
		case protocol.SourceLessonNotHeld:
			summary["makeupNotHeldSourceNotHeldCount"]++
		default:
			summary["makeupNotHeldSourceUncertainCount"]++
		}
		cls, subj := strings.TrimSpace(mk.SourceCell.ClassName), strings.TrimSpace(mk.SourceCell.Subject)
		for i := range rows {
			if rows[i].ClassName == cls && rows[i].Subject == subj {
				switch result {
				case protocol.SourceLessonHeld:
					rows[i].NotHeldSourceHeldHours++
				case protocol.SourceLessonNotHeld:
					rows[i].NotHeldSourceNotHeldHours++
				default:
					rows[i].NotHeldSourceUncertainHours++
				}
				break
			}
		}
	}
}
