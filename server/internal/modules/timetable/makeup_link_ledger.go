package timetable

import (
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// annotateMakeupLinks는 학기 원장에 보강의 예정·실시 구분과 대강 연결 정보를 덧붙입니다.
// 기존 시수 계산(AddedHours·ActualHours 등)은 바꾸지 않고 내역만 표시합니다.
//   - makeupPlannedCount·makeupDoneCount: 승인된 보강 중 날짜 전(예정)·날짜 경과(실시) 건수
//   - linkedMakeupExtraPlannedCount·linkedMakeupExtraDoneCount: 인정으로 바뀐 대강에 연결되어 유지된 보강(추가 시수)의 예정·실시 건수
//     (행별로는 SemesterLedgerRow.ExtraMakeupPlannedHours·ExtraMakeupDoneHours)
//   - 아직 미인정인 대강의 원장 결손 항목에는 연결된 승인 보강 ID(LinkedMakeupIDs)를 참고로 표시
//   - linkedMakeupResolvedOverlapCount: 수동 보충완료 표시와 승인된 연결 보강이 함께 있는(기존 자료) 결손 수.
//     원장은 이 경우 보강 1건만 집계하며(ledger.go), 담당자가 확인할 수 있도록 건수만 알립니다.
//   - 연결된 대강이 반영 보류(집계 제외)면 위 연결 집계에서 빼고 heldLinkedMakeupHours로만 표시합니다(overlay_hold.go).
func annotateMakeupLinks(rows []protocol.SemesterLedgerRow, debts []protocol.MakeupDebtItem, summary map[string]int,
	reqs []protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher, cross, include bool, today string, holds map[string]protocol.OverlayHold) {
	for _, k := range []string{"makeupPlannedCount", "makeupDoneCount", "linkedMakeupExtraPlannedCount", "linkedMakeupExtraDoneCount", "linkedMakeupResolvedOverlapCount"} {
		summary[k] = 0
	}
	if !include {
		return
	}
	byID := make(map[string]protocol.TimetableChangeRequest, len(reqs))
	for _, rq := range reqs {
		byID[rq.ID] = rq
	}
	rowIdx := make(map[[2]string]int, len(rows))
	for i, r := range rows {
		rowIdx[[2]string{r.ClassName, r.Subject}] = i
	}
	debtIdx := make(map[string]int, len(debts))
	for i, d := range debts {
		debtIdx[d.ID] = i
	}
	for _, mk := range reqs {
		if !isMakeupRequest(mk) || mk.Status != protocol.StatusApproved {
			continue
		}
		done := makeupExecuted(mk, today)
		if done {
			summary["makeupDoneCount"]++
		} else {
			summary["makeupPlannedCount"]++
		}
		sub, ok := byID[strings.TrimSpace(mk.LinkedSubstitutionID)]
		if !ok || sub.Status != protocol.StatusApproved || !IsSubstitutionCreditTarget(sub) {
			continue
		}
		if h, held := holds[sub.ID]; held && overlayHoldExcluded(h) {
			continue // 반영 보류 대강에 연결된 보강은 추가 시수·결손 연결로 확정하지 않고 확인 필요로만 표시(annotateOverlayHolds)
		}
		if !effectiveSubstitutionCredit(sub, tMap, cross) {
			if i, ok := debtIdx[substitutionDebtID(sub)]; ok {
				debts[i].LinkedMakeupIDs = append(debts[i].LinkedMakeupIDs, mk.ID)
				if debts[i].Status == "RESOLVED" && len(debts[i].LinkedMakeupIDs) == 1 {
					summary["linkedMakeupResolvedOverlapCount"]++
				}
			}
			continue
		}
		cls, subj := makeupClassAndSubject(mk)
		i, ok := rowIdx[[2]string{cls, subj}]
		if !ok {
			continue
		}
		if done {
			rows[i].ExtraMakeupDoneHours++
			summary["linkedMakeupExtraDoneCount"]++
		} else {
			rows[i].ExtraMakeupPlannedHours++
			summary["linkedMakeupExtraPlannedCount"]++
		}
	}
}
