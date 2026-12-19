package timetable

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 승인된 일회성 대강·주차 교환의 시간표 반영 보류 판정과 원장·나이스 도우미 구분(protocol/models_overlay_hold.go)
//
//   - 일회성 대강: 원수업이 없거나, 행사·휴업일로 막혔거나, 동의하지 않은 교사의 수업이면 칸을 바꾸지 않습니다(substitution_overlay_guard.go).
//   - 주차 교환(CROSS_WEEK_SWAP): 승인 뒤 정규 시간표 변경 등으로 두 칸 중 한쪽의 실제 수업이 없어지거나, 동의하지 않은 교사의 수업이거나,
//     과목이 신청 때와 달라지면 양쪽 모두 반영하지 않습니다(한쪽만 바뀌어 수업이 사라지거나 겹치는 것 방지).
//     두 칸이 모두 맞으면 신청 자료 사본이 아니라 그 시점 실제 수업끼리 맞바꿉니다(승인 때 예외 확정된 교사 변경 반영).
//   - 보류 건의 요청 자료(상태·셀 값·동의 기록)는 바꾸지 않습니다. 원장은 결강·대강·결손·부채에서 빼고 보류 건수로만,
//     나이스 도우미는 overlayHold로 구분합니다. 보강 적용 보류(makeup_guard.go)와는 별개 목록입니다.

// crossWeekSwapHoldNote는 반영하지 않은 주차 교환 칸 표시입니다.
const crossWeekSwapHoldNote = "[주차교환 미반영·수업 변경 확인 필요]"

var crossWeekSwapHoldReasons = map[string]string{
	protocol.OverlayHoldNoSourceLesson:      "교환할 칸에 실제 수업이 없어 주차 교환을 양쪽 모두 반영하지 않았습니다",
	protocol.OverlayHoldParticipantMismatch: "교환할 칸의 실제 수업 교사가 이 신청의 동의 대상이 아니어서 주차 교환을 양쪽 모두 반영하지 않았습니다(재신청 필요)",
	protocol.OverlayHoldLessonChanged:       "교환할 칸의 실제 수업 과목이 신청 때와 달라 주차 교환을 양쪽 모두 반영하지 않았습니다(재신청 필요)",
	protocol.OverlayHoldSourceBlocked:       "교환할 칸이 확정 행사·휴업일로 막혀 주차 교환을 양쪽 모두 반영하지 않았습니다(한쪽 수업만 사라지는 것 방지)",
}

// swapSide는 주차 교환 한쪽 칸의 반영 직전 실제 상태입니다. known=false면 주말·날짜 오류라 확인할 수 없는 칸입니다.
type swapSide struct {
	date  string
	ref   protocol.TimetableCell
	mon   string
	idx   int
	slot  protocol.TimetableCell
	found bool
	known bool
}

// swapSide는 date 칸의 반영 직전 수업을 그 주 상태에서 찾습니다(상대 주도 함께 만들어져 있음, week_engine.go).
func (e *weekEngine) swapSide(date string, ref protocol.TimetableCell) swapSide {
	sd := swapSide{date: date, ref: ref, idx: -1}
	mon, ok := e.weekFor(date)
	if !ok {
		return sd // 주말·날짜 오류 칸은 확인할 수 없어 기존처럼 신청 자료로 반영
	}
	sd.mon, sd.known = mon, true
	if sd.idx = findEffectiveSlot(e.weeks[mon], date, ref.ClassName, ref.Period); sd.idx >= 0 {
		sd.slot, sd.found = e.weeks[mon][sd.idx], true
	}
	return sd
}

// swapSideHoldCode는 주차 교환 한쪽 칸이 신청 때 수업·동의 대상과 맞지 않거나 행사로 막혔으면 보류 사유 코드를 돌려줍니다.
func swapSideHoldCode(rq protocol.TimetableChangeRequest, sd swapSide) string {
	if !sd.known {
		return ""
	}
	if !sd.found {
		return protocol.OverlayHoldNoSourceLesson
	}
	if strings.TrimSpace(sd.slot.BlockedBy) != "" { // 막힌 칸과 맞바꾸면 한쪽 수업만 사라지고 다른 쪽은 늘어남
		return protocol.OverlayHoldSourceBlocked
	}
	allowed := append(CollectParticipantTeacherIDs(rq), strings.TrimSpace(rq.RequesterID))
	for _, id := range protocol.AllCellTeachers(sd.slot) {
		if id = strings.TrimSpace(id); id != "" && !slices.Contains(allowed, id) {
			return protocol.OverlayHoldParticipantMismatch
		}
	}
	want, got := strings.TrimSpace(sd.ref.Subject), strings.TrimSpace(sd.slot.Subject)
	if want != "" && got != "" && want != got {
		return protocol.OverlayHoldLessonChanged
	}
	return ""
}

// applyCrossWeekSwap은 주차 교환 rq를 두 주에 함께 반영하거나, 한쪽이라도 맞지 않으면 양쪽 모두 보류합니다.
func (e *weekEngine) applyCrossWeekSwap(rq protocol.TimetableChangeRequest) {
	src := e.swapSide(rq.SourceDate, rq.SourceCell)
	tgt := e.swapSide(rq.TargetDate, rq.TargetCell)
	if !src.known && !tgt.known {
		return
	}
	for _, sd := range []swapSide{src, tgt} {
		code := swapSideHoldCode(rq, sd)
		if code == "" {
			continue
		}
		for _, own := range []swapSide{src, tgt} {
			if own.found {
				appendOverlayNote(&e.weeks[own.mon][own.idx], crossWeekSwapHoldNote)
			}
		}
		if e.holds != nil {
			h := protocol.OverlayHold{RequestID: rq.ID, RequestType: rq.RequestType, Kind: protocol.OverlayHoldKindCrossWeekSwap, Code: code,
				Reason: crossWeekSwapHoldReasons[code], Date: sd.date, ClassName: sd.ref.ClassName, Period: sd.ref.Period}
			if sd.found {
				h.ActualTeacherIDs = protocol.AllCellTeachers(sd.slot)
			}
			e.holds[rq.ID] = h
		}
		return
	}
	incomingToSrc, incomingToTgt := rq.TargetCell, rq.SourceCell
	if tgt.found {
		incomingToSrc = tgt.slot
	}
	if src.found {
		incomingToTgt = src.slot
	}
	if src.found {
		applySwapOverlay(&e.weeks[src.mon][src.idx], incomingToSrc, e.tMap, fmt.Sprintf("[주차교환↔%s] %s", shortMD(rq.TargetDate), incomingToSrc.Subject))
	}
	if tgt.found {
		applySwapOverlay(&e.weeks[tgt.mon][tgt.idx], incomingToTgt, e.tMap, fmt.Sprintf("[주차교환↔%s] %s", shortMD(rq.SourceDate), incomingToTgt.Subject))
	}
}

// overlayHoldDates는 반영 보류 판정이 필요한 승인 요청의 반영 날짜입니다(일회성 대강·주차 교환만).
func overlayHoldDates(rq protocol.TimetableChangeRequest) []string {
	if rq.Status != protocol.StatusApproved {
		return nil
	}
	switch {
	case rq.RequestType == "CROSS_WEEK_SWAP":
		return []string{rq.SourceDate, rq.TargetDate}
	case isSubstitutionType(rq.RequestType) && rq.Scope == "DATE_ONLY":
		if d := strings.TrimSpace(rq.TargetDate); d != "" {
			return []string{d}
		}
		return []string{rq.SourceDate}
	}
	return nil
}

// overlayHoldsWith는 보류 건을 계산합니다. 관련 주를 한 번에 만들어(week_engine.go) 주차 교환 판정이 주마다 갈리지 않게 하고,
// 판정 기록으로 확정된 보류(frozen)는 현재 상태와 관계없이 보류로 두며, 날짜가 지난 쪽이 있는 건은 기록에 따라 정리합니다
// (settlePastOverlayHolds, overlay_hold_history.go). 주말·날짜 오류 건은 주차 시간표(평일)로 판정할 수 없어 기존 집계를 유지합니다.
func overlayHoldsWith(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, reqs []protocol.TimetableChangeRequest,
	events []protocol.SchoolEvent, hist map[string]overlayHoldRecord, frozen map[string]protocol.OverlayHold, today string) map[string]protocol.OverlayHold {
	holds := map[string]protocol.OverlayHold{}
	var mons []string
	seen := map[string]bool{}
	for _, rq := range reqs {
		for _, date := range overlayHoldDates(rq) {
			if mon, ok := weekdayMonday(date); ok && !seen[mon] {
				seen[mon] = true
				mons = append(mons, mon)
			}
		}
	}
	if len(mons) > 0 {
		buildWeeksWith(mons, cells, tMap, reqs, events, holds, frozen)
	}
	settlePastOverlayHolds(holds, reqs, hist, today)
	return holds
}

// overlayHoldExcluded는 보류 건을 원장·통계 집계에서 뺄지 판단합니다(지난 날짜 확인 필요 건은 기존 집계 유지).
func overlayHoldExcluded(h protocol.OverlayHold) bool { return !h.PastReview }

// loadOverlayHolds는 현재 저장된 자료와 판정 기록으로 반영 보류 건을 계산합니다(판정 기록 갱신 포함).
func (s *Service) loadOverlayHolds(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, reqs []protocol.TimetableChangeRequest,
	events []protocol.SchoolEvent) (map[string]protocol.OverlayHold, map[string]protocol.OverlayHold, error) {
	return s.evaluateOverlayHolds(cells, tMap, reqs, events, true)
}

// annotateOverlayHolds는 원장에 보류 대강 건수(원수업 행 HeldSubstitutionHours, 요약 substitutionHeldCount)와
// 보류 주차 교환 건수(crossWeekSwapHeldCount), 보류 대강에 연결된 승인 보강 건수(heldSubstitutionLinkedMakeupCount),
// 지난 날짜라 집계를 유지한 확인 필요 건수(overlayHoldReviewCount), 판정 기록 유지·기록 없음·한쪽만 지난 교환 건수를 표시합니다.
// 목록(overlayHolds)에는 모두 담고, 보류 대강에 연결된 보강 ID(세 번째 반환값)와 행별 HeldLinkedMakeupHours를 표시합니다.
func annotateOverlayHolds(rows []protocol.SemesterLedgerRow, summary map[string]int, reqs []protocol.TimetableChangeRequest,
	holds map[string]protocol.OverlayHold, include bool) ([]string, []protocol.OverlayHold, []string) {
	for _, k := range []string{"substitutionHeldCount", "crossWeekSwapHeldCount", "heldSubstitutionLinkedMakeupCount", "overlayHoldReviewCount",
		"overlayHoldRecordedCount", "overlayHoldHistoryMissingCount", "overlayHoldPartialPastCount"} {
		summary[k] = 0
	}
	if !include || len(holds) == 0 {
		return nil, nil, nil
	}
	byID := make(map[string]protocol.TimetableChangeRequest, len(reqs))
	for _, rq := range reqs {
		byID[rq.ID] = rq
	}
	var subIDs []string
	list := make([]protocol.OverlayHold, 0, len(holds))
	for id, h := range holds {
		list = append(list, h)
		if h.Recorded && overlayHoldExcluded(h) {
			summary["overlayHoldRecordedCount"]++ // 판정 기록으로 보류 유지(날짜 경과로 실적에 되돌리지 않음)
		}
		if h.HistoryMissing {
			summary["overlayHoldHistoryMissingCount"]++ // 당시 판정 기록이 없는 지난 날짜 건
		}
		if h.PartialPast {
			summary["overlayHoldPartialPastCount"]++ // 한쪽 날짜만 지난 주차 교환(지난 쪽 확인 필요)
		}
		if !overlayHoldExcluded(h) {
			summary["overlayHoldReviewCount"]++
			continue
		}
		if h.Kind != protocol.OverlayHoldKindSubstitution {
			summary["crossWeekSwapHeldCount"]++
			continue
		}
		summary["substitutionHeldCount"]++
		subIDs = append(subIDs, id)
		rq := byID[id]
		for i := range rows {
			if rows[i].ClassName == rq.SourceCell.ClassName && rows[i].Subject == rq.SourceCell.Subject {
				rows[i].HeldSubstitutionHours++
				break
			}
		}
	}
	var linkedIDs []string
	for _, mk := range heldLinkedMakeups(reqs, holds) { // 보류 대강에 연결된 승인 보강: 회복할 결손이 확정되지 않아 확인 필요
		summary["heldSubstitutionLinkedMakeupCount"]++
		linkedIDs = append(linkedIDs, mk.ID)
		cls, subj := makeupClassAndSubject(mk)
		for i := range rows {
			if rows[i].ClassName == cls && rows[i].Subject == subj {
				rows[i].HeldLinkedMakeupHours++
				break
			}
		}
	}
	sort.Strings(linkedIDs)
	sort.Strings(subIDs)
	sort.Slice(list, func(i, j int) bool {
		if list[i].Date != list[j].Date {
			return list[i].Date < list[j].Date
		}
		return list[i].RequestID < list[j].RequestID
	})
	return subIDs, list, linkedIDs
}

// heldLinkedMakeups는 반영 보류(집계 제외)된 대강에 연결된 승인 보강입니다.
func heldLinkedMakeups(reqs []protocol.TimetableChangeRequest, holds map[string]protocol.OverlayHold) []protocol.TimetableChangeRequest {
	var out []protocol.TimetableChangeRequest
	for _, mk := range reqs {
		h, ok := holds[strings.TrimSpace(mk.LinkedSubstitutionID)]
		if ok && overlayHoldExcluded(h) && isMakeupRequest(mk) && mk.Status == protocol.StatusApproved && h.Kind == protocol.OverlayHoldKindSubstitution {
			out = append(out, mk)
		}
	}
	return out
}
