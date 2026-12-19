package timetable

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 승인된 보강(MAKEUP_CLASS)의 실제 적용 상태 확인과 보호
//
//   - 적용 상태: 승인된 보강이 실제 주차 시간표(행사·정규 시간표 수정·다른 일회성 변경 반영)에 그대로 들어가 있는지
//     보강 칸(ID·날짜·학급·교시·과목·교사·표시)으로 판정합니다. 들어가 있지 않으면 "보류"이며 자료(승인 상태)는 그대로 둡니다.
//   - 원장: 보류 보강은 보강 과목 추가 시수·예정·실시·내어준 원수업 건수·연결 대강 보충에 넣지 않고 보류 건수로만 표시합니다.
//   - 보호: 일회성 변경(일자 한정·주차교환·보강) 승인이 이미 적용 중인 보강을 덮어쓰거나(보강 칸이 바뀜),
//     이미 보강으로 바뀐 원수업을 옮기려 해 조용히 무시되면 승인을 거부합니다(409).
//     정규 시간표 영구 변경·행사 확정은 막지 않으며, 그 결과 보강이 적용되지 못하면 보류로 표시됩니다.

// makeupCellID는 보강이 주차 시간표에 들어갈 때 쓰는 칸 ID입니다(applyMakeupOverlay와 같은 규칙).
func makeupCellID(rq protocol.TimetableChangeRequest) string {
	if !IsMakeupReplaceRequest(rq) && strings.TrimSpace(rq.TargetCell.ID) != "" {
		return rq.TargetCell.ID
	}
	return fmt.Sprintf("makeup-%s", rq.ID)
}

// makeupAppliedIn은 승인된 보강 rq가 실제 적용 시간표(week)에 그대로 반영되어 있는지 판정합니다.
func makeupAppliedIn(week []protocol.TimetableCell, rq protocol.TimetableChangeRequest) bool {
	cls, subj := makeupClassAndSubject(rq)
	id, date, period := makeupCellID(rq), strings.TrimSpace(rq.TargetDate), rq.TargetCell.Period
	tag := "[시수확보 보충]"
	if IsMakeupReplaceRequest(rq) {
		tag = replaceMakeupNoteTag
	}
	want := sortedTeachers(rq.TargetCell)
	for _, c := range week {
		if c.ID != id || c.LessonDate != date || c.ClassName != cls || c.Period != period {
			continue
		}
		if c.BlockedBy == "" && strings.TrimSpace(c.Subject) == subj && slices.Equal(sortedTeachers(c), want) && strings.Contains(c.ChangeNote, tag) {
			return true
		}
	}
	return false
}

// eventBlocksSlot은 확정 행사가 그 날짜·학급·교시 수업을 막는지 확인하고 행사명을 돌려줍니다.
func eventBlocksSlot(events []protocol.SchoolEvent, date string, grade int, className string, period int) string {
	for _, ev := range events {
		if !protocol.EventBlocksClasses(ev) || !protocol.EventCoversDate(ev, date) || !matchesEventTarget(ev, grade, className) {
			continue
		}
		if ev.StartPeriod == 0 || (period >= ev.StartPeriod && period <= ev.EndPeriod) {
			return ev.Title
		}
	}
	return ""
}

// heldMakeupIDsWith는 승인됐지만 실제 주차 시간표에 적용되지 못한(보류) 보강 ID를 돌려줍니다.
// 판정 기록으로 확정된 대강·교환 보류(frozen, overlay_hold_history.go)를 같은 기준으로 반영합니다.
func heldMakeupIDsWith(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, reqs []protocol.TimetableChangeRequest,
	events []protocol.SchoolEvent, frozen map[string]protocol.OverlayHold) map[string]bool {
	held := map[string]bool{}
	var mons []string
	var makeups []protocol.TimetableChangeRequest
	seen := map[string]bool{}
	for _, rq := range reqs {
		if !isMakeupRequest(rq) || rq.Status != protocol.StatusApproved {
			continue
		}
		// 주차 시간표는 평일만 만들므로 주말·날짜 오류 보강은 적용 여부를 판정할 수 없어 기존 집계를 유지합니다
		mon, ok := weekdayMonday(rq.TargetDate)
		if !ok {
			continue
		}
		makeups = append(makeups, rq)
		if !seen[mon] {
			seen[mon] = true
			mons = append(mons, mon)
		}
	}
	if len(makeups) == 0 {
		return held
	}
	weeks := buildWeeksWith(mons, cells, tMap, reqs, events, nil, frozen) // 관련 주를 한 번에 만듦(week_engine.go)
	for _, rq := range makeups {
		if !makeupAppliedIn(weeks[NormalizeMonday(rq.TargetDate)], rq) {
			held[rq.ID] = true
		}
	}
	return held
}

// ledgerRequests는 원장 계산용 요청 목록(보류 보강 제외)과 보류 보강 목록을 돌려줍니다.
func (s *Service) ledgerRequests(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, reqs []protocol.TimetableChangeRequest,
	events []protocol.SchoolEvent, frozen map[string]protocol.OverlayHold) ([]protocol.TimetableChangeRequest, []protocol.TimetableChangeRequest) {
	held := heldMakeupIDsWith(cells, tMap, reqs, events, frozen)
	if len(held) == 0 {
		return reqs, nil
	}
	kept := make([]protocol.TimetableChangeRequest, 0, len(reqs))
	var heldReqs []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if held[rq.ID] {
			heldReqs = append(heldReqs, rq)
			continue
		}
		kept = append(kept, rq)
	}
	return kept, heldReqs
}

// annotateHeldMakeups는 원장에 보류 보강 건수를 보강 과목 행과 요약(makeupHeldCount)에 표시합니다.
func annotateHeldMakeups(rows []protocol.SemesterLedgerRow, summary map[string]int, held []protocol.TimetableChangeRequest, include bool) []string {
	summary["makeupHeldCount"] = 0
	if !include {
		return nil
	}
	ids := make([]string, 0, len(held))
	for _, mk := range held {
		summary["makeupHeldCount"]++
		ids = append(ids, mk.ID)
		cls, subj := makeupClassAndSubject(mk)
		for i := range rows {
			if rows[i].ClassName == cls && rows[i].Subject == subj {
				rows[i].HeldMakeupHours++
				break
			}
		}
	}
	sort.Strings(ids)
	return ids
}

// isOneOffRequest는 정규 시간표를 바꾸지 않고 주차 시간표에만 겹쳐 반영되는 변경인지 판별합니다.
func isOneOffRequest(rq protocol.TimetableChangeRequest) bool {
	return rq.RequestType == "CROSS_WEEK_SWAP" || rq.Scope == "DATE_ONLY" || isMakeupRequest(rq)
}

// checkMakeupOverwriteTx는 일회성 변경 rq를 승인하면 이미 적용 중인 다른 보강이 덮이거나,
// 보강으로 바뀐 원수업을 옮기는 변경이 조용히 무시되는지 확인해 그런 경우 거부합니다.
func checkMakeupOverwriteTx(tx *database.TxStore, rq protocol.TimetableChangeRequest) error {
	if !isOneOffRequest(rq) {
		return nil
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("승인된 보강과의 충돌을 확인하지 못했습니다: %w", err)
	}
	weeks := map[string]bool{}
	for _, d := range []string{rq.SourceDate, rq.TargetDate} {
		if d = strings.TrimSpace(d); d != "" {
			weeks[NormalizeMonday(d)] = true
		}
	}
	others := make([]protocol.TimetableChangeRequest, 0, len(reqs))
	var guarded []protocol.TimetableChangeRequest
	for _, o := range reqs {
		if o.ID == rq.ID {
			continue
		}
		others = append(others, o)
		if isMakeupRequest(o) && o.Status == protocol.StatusApproved && weeks[NormalizeMonday(o.TargetDate)] {
			guarded = append(guarded, o)
		}
	}
	if len(guarded) == 0 {
		return nil
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return fmt.Errorf("승인된 보강과의 충돌을 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return fmt.Errorf("승인된 보강과의 충돌을 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return fmt.Errorf("승인된 보강과의 충돌을 확인하지 못했습니다: %w", err)
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	frozen, err := loadFrozenHoldsTx(tx, reqs) // 시간표 조회와 같은 판정 기록 기준(overlay_hold_history.go)
	if err != nil {
		return fmt.Errorf("승인된 보강과의 충돌을 확인하지 못했습니다: %w", err)
	}
	probe := rq
	probe.Status = protocol.StatusApproved
	withProbe := append(append([]protocol.TimetableChangeRequest(nil), others...), probe)
	for mon := range weeks {
		before := buildEffectiveWeekCells(mon, cells, tMap, others, events, frozen)
		after := buildEffectiveWeekCells(mon, cells, tMap, withProbe, events, frozen)
		for _, mk := range guarded {
			if NormalizeMonday(mk.TargetDate) != mon || !makeupAppliedIn(before, mk) {
				continue
			}
			if !makeupAppliedIn(after, mk) {
				return fmt.Errorf("%w: 이 변경을 반영하면 승인된 보강(%s, %s %s반 %d교시 %s)이 덮어써집니다. 보강을 먼저 조정한 뒤 다시 신청하세요",
					ErrMakeupSlotConflict, mk.ID, mk.TargetDate, mk.TargetCell.ClassName, mk.TargetCell.Period, mk.TargetCell.Subject)
			}
			if reason := replacedSourceMoved(before, mk, rq); reason != "" {
				return fmt.Errorf("%w: %s", ErrMakeupSlotConflict, reason)
			}
		}
	}
	return nil
}

// replacedSourceMoved는 일자 한정 이동·교환 rq가 수업 대체 보강 mk로 이미 바뀐 원수업 칸을 옮기려 하는지 확인합니다.
// (원수업 칸은 그 주차 시간표에서 보강 칸으로 바뀌어 있어 이동·교환이 조용히 무시됩니다)
func replacedSourceMoved(week []protocol.TimetableCell, mk, rq protocol.TimetableChangeRequest) string {
	if !IsMakeupReplaceRequest(mk) || rq.Scope != "DATE_ONLY" || isMakeupRequest(rq) || isSubstitutionType(rq.RequestType) {
		return ""
	}
	srcID := strings.TrimSpace(mk.SourceCell.ID)
	if srcID == "" {
		return ""
	}
	for _, c := range week {
		if c.ID == srcID {
			return "" // 그 주차에 원수업 칸이 남아 있으면(다른 요일 등) 무시되지 않음
		}
	}
	ids := []string{rq.SourceCell.ID, rq.TargetCell.ID}
	for _, st := range rq.ChainSteps {
		ids = append(ids, st.CellID)
	}
	if slices.Contains(ids, srcID) {
		return fmt.Sprintf("%s %s반 %d교시 %s 수업은 승인된 수업 대체 보강(%s)으로 이미 바뀌어 옮기거나 교환할 수 없습니다. 보강을 먼저 조정한 뒤 다시 신청하세요",
			mk.TargetDate, mk.SourceCell.ClassName, mk.SourceCell.Period, mk.SourceCell.Subject, mk.ID)
	}
	return ""
}

// teacherNameOf는 교사 ID의 이름을 돌려줍니다(없으면 ID).
func (s *Service) teacherNameOf(id string) string {
	id = strings.TrimSpace(id)
	if id == "" {
		return ""
	}
	if t, err := database.LoadRecord[protocol.Teacher](s.store, "teachers", id); err == nil && t != nil && t.Name != "" {
		return t.Name
	}
	return id
}

// approvalNotice는 승인 알림의 제목·본문을 만듭니다. 보강은 신청자·상대 교사가 아니라 실제 역할(보강 교사·내어준 교사)로 표시합니다.
func approvalNotice(rq protocol.TimetableChangeRequest, makeupTeacherName string) (string, string) {
	switch {
	case IsMakeupReplaceRequest(rq):
		return fmt.Sprintf("[%s반 %d교시] 수업 대체 보강 확정 반영", rq.TargetCell.ClassName, rq.TargetCell.Period),
			fmt.Sprintf("%s 원수업 %s(내어준 교사 %s) → 보강 %s(보강 교사 %s)으로 바뀝니다. (신청: %s)",
				rq.TargetDate, rq.SourceCell.Subject, rq.PartnerName, rq.TargetCell.Subject, makeupTeacherName, rq.RequesterName)
	case isMakeupRequest(rq):
		return fmt.Sprintf("[%s반 %d교시] 보강 확정 반영", rq.TargetCell.ClassName, rq.TargetCell.Period),
			fmt.Sprintf("%s 빈 교시에 보강 %s(보강 교사 %s)이 추가됩니다. (신청: %s)", rq.TargetDate, rq.TargetCell.Subject, makeupTeacherName, rq.RequesterName)
	}
	return fmt.Sprintf("[%s반 %d교시] 시간표 변경 확정 반영", rq.SourceCell.ClassName, rq.SourceCell.Period),
		fmt.Sprintf("%s(%s) → %s(%s) 변경이 반영되었습니다.", rq.SourceCell.Subject, rq.RequesterName, rq.TargetCell.Subject, rq.PartnerName)
}
