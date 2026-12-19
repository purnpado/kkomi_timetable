package timetable

import (
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 승인 보강 개별 취소의 후속 변경 정합성 검증(makeup_cancel.go에서 사용)
//
// 중첩 변경의 취소 우선순위는 미결이므로, 이 보강을 빼도 다른 승인 변경의 결과가 그대로일 때만 취소를 허용합니다.
//   1. 보강 칸(날짜·학급·교시) 밖의 주차 시간표가 달라지면 거부합니다(보강 칸을 바탕으로 반영된 다른 변경).
//   2. 적용 보류 보강은 보강 칸이 보류 표시 외에는 달라지지 않아야 합니다(다른 변경이 그 칸에 겹쳐 있으면 거부).
//   3. 적용 중인 수업 대체형 보강은 되살아나는 원수업의 교사가 같은 날짜·교시에 정규 시간표에 없던 다른 수업
//      (그 사이 승인된 보강·일일 변경 등)을 맡고 있으면 거부합니다(이중 배정 방지).
// 같은 칸에 걸린 승인 대기 신청은 막지 않고 ID만 돌려줍니다(승인 때 다시 검증됨).

// checkMakeupCancelSafeTx는 mk를 취소해도 되는지 검증하고, 같은 칸에 걸린 승인 대기 신청 ID를 돌려줍니다.
func checkMakeupCancelSafeTx(tx *database.TxStore, mk protocol.TimetableChangeRequest, held bool) ([]string, error) {
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return nil, fmt.Errorf("보강 취소 영향을 확인하지 못했습니다: %w", err)
	}
	pending := pendingRequestsOnMakeupSlot(mk, reqs)
	if d, pErr := time.Parse("2006-01-02", strings.TrimSpace(mk.TargetDate)); pErr != nil || d.Weekday() == time.Saturday || d.Weekday() == time.Sunday {
		return pending, nil // 주차 시간표는 평일만 만들므로 주말 보강은 시간표 영향이 없습니다
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return nil, fmt.Errorf("보강 취소 영향을 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return nil, fmt.Errorf("보강 취소 영향을 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return nil, fmt.Errorf("보강 취소 영향을 확인하지 못했습니다: %w", err)
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	without := make([]protocol.TimetableChangeRequest, 0, len(reqs))
	for _, rq := range reqs {
		if rq.ID == mk.ID {
			rq.Status = protocol.StatusCancelled
		}
		without = append(without, rq)
	}
	frozen, err := loadFrozenHoldsTx(tx, reqs) // 시간표 조회와 같은 판정 기록 기준(overlay_hold_history.go)
	if err != nil {
		return nil, err
	}
	mon := NormalizeMonday(mk.TargetDate)
	withWeek := buildEffectiveWeekCells(mon, cells, tMap, reqs, events, frozen)
	woWeek := buildEffectiveWeekCells(mon, cells, tMap, without, events, frozen)
	cls, _ := makeupClassAndSubject(mk)
	date, period := strings.TrimSpace(mk.TargetDate), mk.TargetCell.Period
	inSlot := func(c protocol.TimetableCell) bool {
		return c.LessonDate == date && c.ClassName == cls && c.Period == period
	}

	if !slices.Equal(canonicalCells(withWeek, inSlot, false), canonicalCells(woWeek, inSlot, false)) {
		return nil, fmt.Errorf("%w: 이 보강을 바탕으로 반영된 다른 승인 변경이 있어 취소하면 %s 주 시간표의 다른 칸이 함께 바뀝니다. 그 변경을 먼저 조정한 뒤 취소하세요",
			ErrMakeupCancelConflict, mon)
	}
	if held || !makeupAppliedIn(withWeek, mk) {
		if !heldSlotUnchanged(withWeek, woWeek, inSlot, makeupCellID(mk)) {
			return nil, fmt.Errorf("%w: 적용 보류 중인 보강 칸(%s %s반 %d교시)에 다른 변경이 겹쳐 있어 취소 결과를 확정할 수 없습니다. 그 변경을 먼저 확인하세요",
				ErrMakeupCancelConflict, date, cls, period)
		}
		return pending, nil
	}
	baseWeek := buildEffectiveWeekCells(mon, cells, tMap, nil, events, nil)
	if msg := restoredTeacherClash(woWeek, baseWeek, inSlot, tMap); msg != "" {
		return nil, fmt.Errorf("%w: %s", ErrMakeupCancelConflict, msg)
	}
	return pending, nil
}

// guardLinkedMakeupCancelTx는 대강 인정 변경·정책 변경의 연결 보강 CANCEL에 개별 취소와 같은 정합성 검사를 적용합니다.
// 승인 보강만 검사합니다(승인 대기 보강은 주차 시간표에 반영되지 않음). 같은 트랜잭션에서 앞서 취소한 보강은 반영된 상태로 봅니다.
func guardLinkedMakeupCancelTx(tx *database.TxStore, mk protocol.TimetableChangeRequest) error {
	if mk.Status != protocol.StatusApproved {
		return nil
	}
	held, err := makeupHeldAsTx(tx, mk)
	if err != nil {
		return err
	}
	if _, err := checkMakeupCancelSafeTx(tx, mk, held); err != nil {
		return fmt.Errorf("연결 보강(%s, %s) 취소 불가 — %w", mk.ID, mk.TargetDate, err)
	}
	return nil
}

// canonicalCells는 칸을 비교할 수 있도록 JSON 문자열로 바꿔 정렬합니다. inSlot 칸은 slotOnly에 따라 고르거나 뺍니다.
func canonicalCells(week []protocol.TimetableCell, inSlot func(protocol.TimetableCell) bool, slotOnly bool) []string {
	out := []string{}
	for _, c := range week {
		if inSlot(c) != slotOnly {
			continue
		}
		raw, _ := json.Marshal(c)
		out = append(out, string(raw))
	}
	sort.Strings(out)
	return out
}

// heldSlotUnchanged는 보류 보강 칸이 보류 표시(행사로 막힌 빈 교시 보강 칸·'[보강 표시 보류]' 덧붙임) 외에는 취소 전후가 같은지 확인합니다.
func heldSlotUnchanged(withWeek, woWeek []protocol.TimetableCell, inSlot func(protocol.TimetableCell) bool, mkCellID string) bool {
	var w, wo []protocol.TimetableCell
	for _, c := range withWeek {
		if inSlot(c) && !(c.ID == mkCellID && c.BlockedBy != "") {
			w = append(w, c)
		}
	}
	for _, c := range woWeek {
		if inSlot(c) {
			wo = append(wo, c)
		}
	}
	if len(w) != len(wo) {
		return false
	}
	byID := func(cs []protocol.TimetableCell) {
		sort.Slice(cs, func(i, j int) bool { return cs[i].ID < cs[j].ID })
	}
	byID(w)
	byID(wo)
	for i := range w {
		if !strings.HasPrefix(w[i].ChangeNote, wo[i].ChangeNote) {
			return false
		}
		a, b := w[i], wo[i]
		a.ChangeNote, b.ChangeNote = "", ""
		ra, _ := json.Marshal(a)
		rb, _ := json.Marshal(b)
		if string(ra) != string(rb) {
			return false
		}
	}
	return true
}

// restoredTeacherClash는 취소로 되살아나는 칸의 교사가 같은 날짜·교시에 정규 시간표(baseWeek)에 없던 다른 학급 수업을 맡고 있으면 사유를 돌려줍니다.
func restoredTeacherClash(woWeek, baseWeek []protocol.TimetableCell, inSlot func(protocol.TimetableCell) bool, tMap map[string]protocol.Teacher) string {
	inBase := func(tid, date, cls string, period int) bool {
		for _, b := range baseWeek {
			if b.LessonDate == date && b.Period == period && b.ClassName == cls && slices.Contains(protocol.AllCellTeachers(b), tid) {
				return true
			}
		}
		return false
	}
	for _, r := range woWeek {
		if !inSlot(r) || r.BlockedBy != "" {
			continue
		}
		for _, tid := range protocol.AllCellTeachers(r) {
			if tid == "" {
				continue
			}
			for _, o := range woWeek {
				if inSlot(o) || o.BlockedBy != "" || o.LessonDate != r.LessonDate || o.Period != r.Period || !slices.Contains(protocol.AllCellTeachers(o), tid) {
					continue
				}
				if inBase(tid, o.LessonDate, o.ClassName, o.Period) {
					continue // 정규 시간표에서도 함께 맡는 수업(합반·선택 묶음 등)은 새 겹침이 아닙니다
				}
				return fmt.Sprintf("취소하면 되살아나는 원수업(%s %s반 %d교시 %s)의 교사 %s이(가) 같은 시각에 %s반 %s 수업(%s)을 맡고 있습니다. 그 변경을 먼저 조정한 뒤 취소하세요",
					r.LessonDate, r.ClassName, r.Period, r.Subject, teacherName(tid, tMap), o.ClassName, o.Subject, strings.TrimSpace(o.ChangeNote))
			}
		}
	}
	return ""
}

// pendingRequestsOnMakeupSlot은 보강 날짜에 같은 학급·교시나 보강 칸·원수업 칸을 가리키는 승인 대기 신청 ID를 돌려줍니다.
func pendingRequestsOnMakeupSlot(mk protocol.TimetableChangeRequest, reqs []protocol.TimetableChangeRequest) []string {
	cls, _ := makeupClassAndSubject(mk)
	date, period := strings.TrimSpace(mk.TargetDate), mk.TargetCell.Period
	ids := []string{makeupCellID(mk)}
	if src := strings.TrimSpace(mk.SourceCell.ID); src != "" && IsMakeupReplaceRequest(mk) {
		ids = append(ids, src)
	}
	out := []string{}
	for _, rq := range reqs {
		if rq.ID == mk.ID || rq.Status != protocol.StatusStaging {
			continue
		}
		if strings.TrimSpace(rq.SourceDate) != date && strings.TrimSpace(rq.TargetDate) != date {
			continue
		}
		touch := false
		for _, c := range []protocol.TimetableCell{rq.SourceCell, rq.TargetCell} {
			if (c.ClassName == cls && c.Period == period) || (c.ID != "" && slices.Contains(ids, c.ID)) {
				touch = true
			}
		}
		for _, st := range rq.ChainSteps {
			if slices.Contains(ids, st.CellID) {
				touch = true
			}
		}
		if touch {
			out = append(out, rq.ID)
		}
	}
	sort.Strings(out)
	return out
}
