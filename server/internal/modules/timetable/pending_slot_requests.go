package timetable

import (
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// 승인 대기(STAGING) 신청 중 특정 날짜의 한 칸(학급·교시)이나 칸 ID에 걸린 것을 찾는 공통 판정입니다.
// 보강 취소(pendingRequestsOnMakeupSlot)와 자동 출장 대강 명시 취소(checkAutoTripCancelSafeTx)가 같은 기준으로 경고합니다.
// 경고용이므로 놓치지 않는 쪽(넓게)으로 판정합니다.
//   - 날짜: 신청의 sourceDate·targetDate, 연쇄 단계의 fromDate·toDate 중 하나가 그 날짜이면 관련 있음.
//     날짜가 하나도 없는 정규(영구) 변경 신청은 그 날짜에도 적용되므로 관련 있음(칸은 요일로 비교).
//   - 칸: sourceCell·targetCell이 같은 학급·교시이거나 칸 ID가 같음, 연쇄 단계의 cellId가 같거나
//     단계의 출발·도착(학급·교시·날짜 또는 요일)이 그 칸과 같음.

// pendingSlot은 경고 대상 칸입니다.
type pendingSlot struct {
	excludeID string   // 자기 자신(검사 대상 요청) ID
	date      string   // YYYY-MM-DD
	className string   // 학급
	period    int      // 교시
	cellIDs   []string // 이 칸을 가리키는 칸 ID들(빈 값은 무시)
}

// pendingRequestsTouchingSlot은 slot에 걸린 승인 대기 신청 ID를 정렬해 돌려줍니다(없으면 빈 슬라이스).
func pendingRequestsTouchingSlot(slot pendingSlot, reqs []protocol.TimetableChangeRequest) []string {
	ids := make([]string, 0, len(slot.cellIDs))
	for _, id := range slot.cellIDs {
		if id = strings.TrimSpace(id); id != "" && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	weekday := -1
	if d, err := time.Parse("2006-01-02", slot.date); err == nil {
		weekday = int(d.Weekday())
	}
	out := []string{}
	for _, rq := range reqs {
		if rq.ID == slot.excludeID || rq.Status != protocol.StatusStaging {
			continue
		}
		permanent := pendingRequestUndated(rq)
		if !permanent && !pendingRequestOnDate(rq, slot.date) {
			continue
		}
		if pendingRequestTouches(rq, slot, ids, weekday, permanent) {
			out = append(out, rq.ID)
		}
	}
	slices.Sort(out)
	return out
}

// pendingRequestUndated는 날짜가 하나도 없는 정규(영구) 변경 신청인지 봅니다.
func pendingRequestUndated(rq protocol.TimetableChangeRequest) bool {
	if strings.TrimSpace(rq.Scope) == "DATE_ONLY" || strings.TrimSpace(rq.SourceDate) != "" || strings.TrimSpace(rq.TargetDate) != "" {
		return false
	}
	for _, st := range rq.ChainSteps {
		if strings.TrimSpace(st.FromDate) != "" || strings.TrimSpace(st.ToDate) != "" {
			return false
		}
	}
	return true
}

func pendingRequestOnDate(rq protocol.TimetableChangeRequest, date string) bool {
	if strings.TrimSpace(rq.SourceDate) == date || strings.TrimSpace(rq.TargetDate) == date {
		return true
	}
	for _, st := range rq.ChainSteps {
		if strings.TrimSpace(st.FromDate) == date || strings.TrimSpace(st.ToDate) == date {
			return true
		}
	}
	return false
}

func pendingRequestTouches(rq protocol.TimetableChangeRequest, slot pendingSlot, ids []string, weekday int, permanent bool) bool {
	for _, c := range []protocol.TimetableCell{rq.SourceCell, rq.TargetCell} {
		if c.ID != "" && slices.Contains(ids, c.ID) {
			return true
		}
		if c.ClassName == slot.className && c.Period == slot.period && (!permanent || c.DayOfWeek == 0 || c.DayOfWeek == weekday) {
			return true
		}
	}
	// 단계에 날짜가 없으면 신청 날짜(원 날짜·대상 날짜) 중 그 요일과 같은 쪽으로 봅니다. 알 수 없으면 요일만 비교합니다.
	stepOn := func(stDate string, stDay int) bool {
		if d := strings.TrimSpace(stDate); d != "" {
			return d == slot.date
		}
		return stDay == weekday
	}
	for _, st := range rq.ChainSteps {
		if id := strings.TrimSpace(st.CellID); id != "" && slices.Contains(ids, id) {
			return true
		}
		if st.ClassName != slot.className {
			continue
		}
		if (st.FromPeriod == slot.period && stepOn(st.FromDate, st.FromDay)) || (st.ToPeriod == slot.period && stepOn(st.ToDate, st.ToDay)) {
			return true
		}
	}
	return false
}
