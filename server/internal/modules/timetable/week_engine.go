package timetable

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// 여러 주차 시간표를 한 번에 만드는 반영 엔진
//
// 주차 교환(CROSS_WEEK_SWAP)은 서로 다른 두 주의 칸을 함께 바꾸므로, 한 주만 따로 만들면 상대 주의 그 시점 상태를
// 알 수 없어(예: 상대 주를 다시 만들 때 그 안의 다른 교환을 확인 없이 반영) 같은 교환이 한쪽 주에서는 반영, 다른 쪽 주에서는
// 보류로 갈리는 문제가 생깁니다. 그래서 요청한 주와 주차 교환으로 이어진 모든 주(연결 요소)를 함께 만들고,
// 승인 요청을 확정 시각순으로 한 번씩만 적용합니다. 주차 교환은 두 칸의 그 시점 실제 상태를 함께 보고
// 양쪽 반영·양쪽 보류를 한 번에 정하므로, 어느 주를 조회해도 결과가 같습니다(overlay_hold.go).
// 성능: 요청 1건당 해당 주 칸 검색 1~2회라, 여러 주를 한 번에 만들 때(원장·보류 판정)도 요청 수 × 칸 수에 비례합니다.

// orderedByCommit은 요청을 확정 시각(없으면 등록 시각)·ID 순으로 정렬한 사본입니다.
func orderedByCommit(reqs []protocol.TimetableChangeRequest) []protocol.TimetableChangeRequest {
	ordered := make([]protocol.TimetableChangeRequest, len(reqs))
	copy(ordered, reqs)
	key := func(r protocol.TimetableChangeRequest) string {
		if r.CommittedAt != "" {
			return r.CommittedAt
		}
		return r.CreatedAt
	}
	sort.SliceStable(ordered, func(i, j int) bool {
		ki, kj := key(ordered[i]), key(ordered[j])
		if ki != kj {
			return ki < kj
		}
		return ordered[i].ID < ordered[j].ID
	})
	return ordered
}

// weekdayMonday는 평일 날짜의 주 월요일을 돌려줍니다. 주말·날짜 오류는 ok=false입니다(주차 시간표는 평일만 만듭니다).
func weekdayMonday(date string) (string, bool) {
	d, err := time.Parse("2006-01-02", strings.TrimSpace(date))
	if err != nil || d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
		return "", false
	}
	return NormalizeMonday(d.Format("2006-01-02")), true
}

// linkedSwapWeeks는 start 주들과 승인 주차 교환으로 (여러 단계로) 이어진 모든 주를 돌려줍니다.
func linkedSwapWeeks(start []string, ordered []protocol.TimetableChangeRequest) map[string]bool {
	adj := map[string][]string{}
	for _, rq := range ordered {
		if rq.Status != protocol.StatusApproved || rq.RequestType != "CROSS_WEEK_SWAP" {
			continue
		}
		a, okA := weekdayMonday(rq.SourceDate)
		b, okB := weekdayMonday(rq.TargetDate)
		if okA && okB && a != b {
			adj[a] = append(adj[a], b)
			adj[b] = append(adj[b], a)
		}
	}
	seen := map[string]bool{}
	queue := append([]string(nil), start...)
	for len(queue) > 0 {
		mon := queue[0]
		queue = queue[1:]
		if mon == "" || seen[mon] {
			continue
		}
		seen[mon] = true
		queue = append(queue, adj[mon]...)
	}
	return seen
}

// weekEngine은 여러 주의 주차 시간표 상태입니다. weeks의 키는 월요일 날짜입니다.
type weekEngine struct {
	base   []protocol.TimetableCell
	tMap   map[string]protocol.Teacher
	events []protocol.SchoolEvent
	weeks  map[string][]protocol.TimetableCell
	holds  map[string]protocol.OverlayHold // nil이면 보류 기록 안 함
	frozen map[string]protocol.OverlayHold // 판정 기록으로 보류가 확정된 요청(overlay_hold_history.go): 현재 상태와 관계없이 반영하지 않음
}

// buildWeeksWith는 mons 주와 주차 교환으로 이어진 주를 모두 만들어 돌려줍니다. 반영 보류 건은 holds(nil 허용)에 기록합니다.
// frozen(판정 기록으로 확정된 보류, overlay_hold_history.go) 요청은 칸을 바꾸지 않고 미반영 표시와 보류 기록만 남깁니다
// (날짜가 지난 뒤 정규 시간표를 고쳐도 당시 보류 유지). 운영 코드의 모든 주차 계산(조회·후보·검사·승인·결근 대책·보강 예상)은
// 같은 frozen을 넘겨야 화면과 검증이 갈리지 않습니다. frozen 없는 계산은 테스트 전용입니다(week_engine_helpers_test.go).
func buildWeeksWith(mons []string, base []protocol.TimetableCell, tMap map[string]protocol.Teacher,
	reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, holds, frozen map[string]protocol.OverlayHold) map[string][]protocol.TimetableCell {
	ordered := orderedByCommit(reqs)
	e := weekEngine{base: base, tMap: tMap, events: events, weeks: map[string][]protocol.TimetableCell{}, holds: holds, frozen: frozen}
	for mon := range linkedSwapWeeks(mons, ordered) {
		e.weeks[mon] = initWeekCells(mon, base, events)
	}
	for _, rq := range ordered {
		if rq.Status == protocol.StatusApproved {
			e.apply(rq)
		}
	}
	for mon, out := range e.weeks {
		markNotHeldMakeupsInWeek(out, ordered, mon, DateForWeekday(mon, 5)) // 사후 미실시로 정정된 수업 대체 보강 표시(makeup_not_held.go)
	}
	return e.weeks
}

// weekFor는 date가 만든 주의 평일이면 그 주 월요일을 돌려줍니다.
func (e *weekEngine) weekFor(date string) (string, bool) {
	mon, ok := weekdayMonday(date)
	if !ok {
		return "", false
	}
	_, built := e.weeks[mon]
	return mon, built
}

// apply는 승인 요청 1건을 해당 주(들)에 반영합니다(확정 시각순 호출).
func (e *weekEngine) apply(rq protocol.TimetableChangeRequest) {
	if h, ok := e.frozen[rq.ID]; ok && len(overlayHoldDates(rq)) > 0 {
		e.applyFrozenHold(rq, h) // 판정 기록상 보류였던 대강·주차 교환(overlay_hold_history.go)
		return
	}
	switch rq.RequestType {
	case "CROSS_WEEK_SWAP":
		e.applyCrossWeekSwap(rq) // 두 칸이 신청 때 수업·동의 대상과 맞을 때만 양쪽을 함께 반영(overlay_hold.go)
	case "ABSENCE_SUBSTITUTE", "SUBSTITUTE", "EXTERNAL_TRIP", "EVENT_TRIP":
		if rq.Scope != "DATE_ONLY" {
			return
		}
		applyDate := rq.TargetDate
		if applyDate == "" {
			applyDate = rq.SourceDate
		}
		mon, ok := e.weekFor(applyDate)
		if !ok {
			return
		}
		out := e.weeks[mon]
		idx := findEffectiveSlotByReq(out, applyDate, rq)
		code := protocol.OverlayHoldNoSourceLesson
		if idx >= 0 { // 원수업이 없거나 행사로 막혔거나 동의하지 않은 교사의 수업이면 반영하지 않음(substitution_overlay_guard.go)
			code = applySubstitutionOverlay(&out[idx], rq, fmt.Sprintf("[일일보강] %s(%s)", rq.PartnerName, shortMD(applyDate)))
		}
		recordSubstitutionHold(e.holds, rq, applyDate, out, idx, code)
	case "MAKEUP_CLASS":
		if mon, ok := e.weekFor(rq.TargetDate); ok {
			e.weeks[mon] = applyMakeupOverlay(e.weeks[mon], rq, e.tMap, e.events) // 빈 교시 추가 또는 원수업 대체(makeup_replace.go)
		}
	case "MOVE", "SWAP", "TRIANGLE", "QUAD", "BLOCK_MOVE":
		if rq.Scope != "DATE_ONLY" {
			return
		}
		effDate := rq.SourceDate
		if effDate == "" {
			effDate = rq.TargetDate
		}
		if effDate == "" {
			return
		}
		if out, ok := e.weeks[NormalizeMonday(effDate)]; ok {
			applyDateOnlyChainOverlay(out, NormalizeMonday(effDate), effDate, rq)
		}
	}
}

// initWeekCells는 정규 시간표에 요일 대체(DAY_SWAP)와 확정 행사·휴업일 차단을 반영한 주차 시작 상태입니다.
func initWeekCells(monStr string, baseCells []protocol.TimetableCell, events []protocol.SchoolEvent) []protocol.TimetableCell {
	friStr := DateForWeekday(monStr, 5)
	out := make([]protocol.TimetableCell, len(baseCells))
	for i, c := range baseCells {
		c.LessonDate = DateForWeekday(monStr, c.DayOfWeek)
		out[i] = c
	}

	// 0. 확정된 요일째 시간표 대체(DAY_SWAP: 예 수요일에 월요일 시간표 운영) 선반영
	wdNames := []string{"", "월", "화", "수", "목", "금"}
	for _, ev := range events {
		if ev.Status != protocol.StatusApproved || ev.LinkType != protocol.EventLinkDaySwap ||
			ev.SubstituteWeekday < 1 || ev.SubstituteWeekday > 5 || !protocol.EventOverlapsRange(ev, monStr, friStr) {
			continue
		}
		for _, dateStr := range protocol.EventDates(ev) {
			if dateStr < monStr || dateStr > friStr {
				continue
			}
			parsed, err := time.Parse("2006-01-02", dateStr)
			if err != nil {
				continue
			}
			origWD := int(parsed.Weekday())
			if origWD < 1 || origWD > 5 || origWD == ev.SubstituteWeekday {
				continue
			}
			kept := make([]protocol.TimetableCell, 0, len(out))
			for _, c := range out {
				if c.DayOfWeek == origWD && matchesEventTarget(ev, c.Grade, c.ClassName) {
					continue
				}
				kept = append(kept, c)
			}
			for _, bc := range baseCells {
				if bc.DayOfWeek != ev.SubstituteWeekday || !matchesEventTarget(ev, bc.Grade, bc.ClassName) {
					continue
				}
				cloned := bc
				cloned.ID = fmt.Sprintf("dayswap-%s-%s", dateStr, bc.ID)
				cloned.DayOfWeek = origWD
				cloned.LessonDate = dateStr
				cloned.ChangeNote = fmt.Sprintf("[요일대체·%s요일 시간표] %s", wdNames[ev.SubstituteWeekday], ev.Title)
				kept = append(kept, cloned)
			}
			out = kept
		}
	}

	// 1. 해당 주차 확정 행사(CLASS_BLOCK) 및 공휴일/휴업일(HOLIDAY) 반영
	for _, ev := range events {
		if !protocol.EventBlocksClasses(ev) || !protocol.EventOverlapsRange(ev, monStr, friStr) {
			continue
		}
		notePrefix := "[행사블록]"
		if ev.LinkType == protocol.EventLinkHoliday {
			notePrefix = "[휴업일]"
		}
		for _, dateStr := range protocol.EventDates(ev) {
			if dateStr < monStr || dateStr > friStr {
				continue
			}
			parsed, err := time.Parse("2006-01-02", dateStr)
			if err != nil {
				continue
			}
			wd := int(parsed.Weekday())
			if wd < 1 || wd > 5 {
				continue
			}
			for i := range out {
				if out[i].DayOfWeek != wd || !matchesEventTarget(ev, out[i].Grade, out[i].ClassName) {
					continue
				}
				if ev.StartPeriod == 0 || (out[i].Period >= ev.StartPeriod && out[i].Period <= ev.EndPeriod) {
					out[i].BlockedBy = ev.Title
					out[i].ChangeNote = fmt.Sprintf("%s %s", notePrefix, ev.Title)
				}
			}
		}
	}
	return out
}
