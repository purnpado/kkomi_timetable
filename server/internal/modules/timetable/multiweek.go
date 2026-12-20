package timetable

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// NormalizeMonday는 입력된 날짜(YYYY-MM-DD)가 속한 주의 월요일 날짜(YYYY-MM-DD)를 반환합니다.
func NormalizeMonday(dateStr string) string {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(dateStr))
	if err != nil {
		t = time.Now()
	}
	wd := int(t.Weekday()) // 0=일, 1=월 ... 6=토
	if wd == 0 {
		wd = 7
	}
	mon := t.AddDate(0, 0, -(wd - 1))
	return mon.Format("2006-01-02")
}

// DateForWeekday는 기준 월요일(weekStart)과 요일 번호(1=월~5=금)에 해당하는 YYYY-MM-DD를 반환합니다.
func DateForWeekday(weekStart string, day int) string {
	mon, err := time.Parse("2006-01-02", NormalizeMonday(weekStart))
	if err != nil {
		mon = time.Now()
	}
	if day < 1 {
		day = 1
	}
	return mon.AddDate(0, 0, day-1).Format("2006-01-02")
}

// AddWeeks는 기준 날짜에서 weeks주 전·후 날짜(YYYY-MM-DD)를 계산합니다.
func AddWeeks(dateStr string, weeks int) string {
	t, err := time.Parse("2006-01-02", NormalizeMonday(dateStr))
	if err != nil {
		t = time.Now()
	}
	return t.AddDate(0, 0, weeks*7).Format("2006-01-02")
}

// ListWeekCells는 특정 주차(월요일 weekStart 기준)의 실제 적용 시간표를 반환합니다.
// weekStart가 비어 있거나 "BASE"이면 기본 정규 시간표(ListCells)를 그대로 반환합니다.
func (s *Service) ListWeekCells(weekStart string) ([]protocol.TimetableCell, error) {
	if strings.TrimSpace(weekStart) == "" || strings.EqualFold(strings.TrimSpace(weekStart), "BASE") {
		return s.ListCells()
	}
	baseCells, err := s.ListCells()
	if err != nil {
		return nil, err
	}
	tMap, reqs, events, err := s.weekInputs() // 교사·행사 로딩 실패를 정상 반영으로 간주하지 않음
	if err != nil {
		return nil, err
	}
	frozen, err := s.loadFrozenHolds(reqs) // 판정 기록상 보류였던 지난 대강·교환은 계속 미반영(overlay_hold_history.go)
	if err != nil {
		return nil, err
	}
	mon := NormalizeMonday(weekStart)
	return buildWeeksWith([]string{mon}, baseCells, tMap, reqs, events, nil, frozen)[mon], nil
}

// buildEffectiveWeekCells는 monStr 주의 실제 적용 시간표입니다. 주차 교환으로 이어진 다른 주도 함께 만들어 교환 반영·보류를
// 어느 주에서 보든 같게 정하고(week_engine.go), frozen(판정 기록으로 확정된 보류, loadFrozenHolds·loadFrozenHoldsTx)은
// 현재 상태와 관계없이 반영하지 않습니다. 시간표 조회(ListWeekCells)와 같은 결과가 되도록 모든 후보·검사·승인 경로가 frozen을 넘깁니다.
func buildEffectiveWeekCells(
	monStr string,
	baseCells []protocol.TimetableCell,
	tMap map[string]protocol.Teacher,
	reqs []protocol.TimetableChangeRequest,
	events []protocol.SchoolEvent,
	frozen map[string]protocol.OverlayHold,
) []protocol.TimetableCell {
	mon := NormalizeMonday(monStr)
	return buildWeeksWith([]string{mon}, baseCells, tMap, reqs, events, nil, frozen)[mon]
}

// findEffectiveSlotByReq는 일회성 대강이 반영될 날짜·학급·교시 칸을 찾습니다.
// 신청 확인(request_participants.go·substitution_source_guard.go)·주차 반영(week_engine.go)·보류 이력(overlay_hold_history.go)이 같은 칸을 보도록 함께 씁니다.
//   - SourceSlotRule=EXACT_ID(새 신청·이번 기준으로 승인된 건): 그 칸의 수업 중 원수업 ID(요일 대체 복제 칸 포함)와 같은 수업만 고르고,
//     칸이 비었을 때만 그 날짜의 같은 ID 수업을 찾습니다. 맞는 수업이 없으면 -1(반영 보류: 원수업 없음)입니다.
//   - 규칙 값이 없는 기존 기록: 이미 승인·반영된 결과가 소급해 바뀌지 않도록 예전 방식(학급·교시 첫 칸, 칸이 없으면 같은 ID)을 그대로 씁니다.
func findEffectiveSlotByReq(cells []protocol.TimetableCell, dateStr string, rq protocol.TimetableChangeRequest) int {
	if rq.SourceSlotRule != SourceSlotRuleExactID {
		return findEffectiveSlotLegacy(cells, dateStr, rq)
	}
	refID := strings.TrimSpace(rq.SourceCell.ID)
	if refID == "" {
		return -1
	}
	slotHas := false
	for i := range cells {
		if cells[i].LessonDate != dateStr || cells[i].ClassName != rq.SourceCell.ClassName || cells[i].Period != rq.SourceCell.Period {
			continue
		}
		slotHas = true
		if sameEffectiveLesson(cells[i], refID, dateStr) {
			return i
		}
	}
	if !slotHas {
		for i := range cells {
			if cells[i].LessonDate == dateStr && sameEffectiveLesson(cells[i], refID, dateStr) {
				return i
			}
		}
	}
	return -1
}

// findEffectiveSlotLegacy는 반영 칸 규칙이 없는 기존 일회성 대강의 예전 칸 찾기입니다(학급·교시 첫 칸, 칸이 없으면 그 날짜의 같은 ID).
func findEffectiveSlotLegacy(cells []protocol.TimetableCell, dateStr string, rq protocol.TimetableChangeRequest) int {
	if idx := findEffectiveSlot(cells, dateStr, rq.SourceCell.ClassName, rq.SourceCell.Period); idx >= 0 {
		return idx
	}
	if rq.SourceCell.ID != "" {
		for i := range cells {
			if cells[i].ID == rq.SourceCell.ID && cells[i].LessonDate == dateStr {
				return i
			}
		}
	}
	return -1
}

func applyDateOnlyChainOverlay(out []protocol.TimetableCell, monStr, effDate string, rq protocol.TimetableChangeRequest) {
	findByID := func(id string) int {
		for i := range out {
			if out[i].ID == id {
				return i
			}
		}
		return -1
	}
	noteTag := fmt.Sprintf("[일회성 %s] %s", rq.RequestType, shortMD(effDate))
	if len(rq.ChainSteps) > 0 {
		for _, step := range rq.ChainSteps {
			if idx := findByID(step.CellID); idx >= 0 {
				out[idx].DayOfWeek = step.ToDay
				out[idx].Period = step.ToPeriod
				out[idx].LessonDate = DateForWeekday(monStr, step.ToDay)
				out[idx].ChangeNote = noteTag
			}
		}
		return
	}
	if rq.RequestType == "SWAP" && rq.SourceCell.ID != "" && rq.TargetCell.ID != "" {
		sIdx, tIdx := findByID(rq.SourceCell.ID), findByID(rq.TargetCell.ID)
		if sIdx >= 0 && tIdx >= 0 {
			out[sIdx].DayOfWeek, out[tIdx].DayOfWeek = out[tIdx].DayOfWeek, out[sIdx].DayOfWeek
			out[sIdx].Period, out[tIdx].Period = out[tIdx].Period, out[sIdx].Period
			out[sIdx].LessonDate = DateForWeekday(monStr, out[sIdx].DayOfWeek)
			out[tIdx].LessonDate = DateForWeekday(monStr, out[tIdx].DayOfWeek)
			out[sIdx].ChangeNote = noteTag
			out[tIdx].ChangeNote = noteTag
		}
		return
	}
	if rq.RequestType == "MOVE" && rq.SourceCell.ID != "" && rq.TargetCell.DayOfWeek > 0 && rq.TargetCell.Period > 0 {
		if sIdx := findByID(rq.SourceCell.ID); sIdx >= 0 {
			out[sIdx].DayOfWeek = rq.TargetCell.DayOfWeek
			out[sIdx].Period = rq.TargetCell.Period
			out[sIdx].LessonDate = DateForWeekday(monStr, out[sIdx].DayOfWeek)
			out[sIdx].ChangeNote = noteTag
		}
	}
}

func replaceSlotTeacher(slot *protocol.TimetableCell, oldTeacherID, newTeacherID string) {
	if slot == nil || newTeacherID == "" {
		return
	}
	replacedCo := false
	if slot.CoTeacherID != "" && oldTeacherID != "" && slot.CoTeacherID == oldTeacherID && slot.TeacherID != oldTeacherID {
		slot.CoTeacherID = newTeacherID
		replacedCo = true
	}
	for i, tid := range slot.CoTeacherIDs {
		if oldTeacherID != "" && tid == oldTeacherID && slot.TeacherID != oldTeacherID {
			slot.CoTeacherIDs[i] = newTeacherID
			replacedCo = true
		}
	}
	if !replacedCo {
		slot.TeacherID = newTeacherID
		if slot.CoTeacherID == newTeacherID {
			slot.CoTeacherID = ""
		}
		var filtered []string
		for _, tid := range slot.CoTeacherIDs {
			if tid != "" && tid != newTeacherID {
				filtered = append(filtered, tid)
			}
		}
		slot.CoTeacherIDs = filtered
	}
}

func findEffectiveSlot(cells []protocol.TimetableCell, dateStr, className string, period int) int {
	for i := range cells {
		if cells[i].LessonDate == dateStr && cells[i].ClassName == className && cells[i].Period == period {
			return i
		}
	}
	return -1
}

func applySwapOverlay(slot *protocol.TimetableCell, incoming protocol.TimetableCell, tMap map[string]protocol.Teacher, note string) {
	slot.Subject = incoming.Subject
	slot.SubjectCode = incoming.SubjectCode
	slot.TeacherID = incoming.TeacherID
	slot.CoTeacherID = incoming.CoTeacherID
	slot.CoTeacherIDs = append([]string(nil), incoming.CoTeacherIDs...)
	if incoming.Room != "" {
		slot.Room = incoming.Room
	}
	_ = tMap
	slot.ChangeNote = note
}

func shortMD(dateStr string) string {
	if len(dateStr) >= 10 {
		return dateStr[5:]
	}
	return dateStr
}

// FindCrossWeekSwapCandidates는 이번 주(sourceDate)에 변경할 수 없는 수업을
// 다음 주·다다음 주 등 지정 주차(targetWeekStart)의 동일 학급 수업과 맞교환할 수 있는 후보를 탐색합니다.
func (s *Service) FindCrossWeekSwapCandidates(sourceCellID, sourceDate, targetWeekStart string) ([]protocol.CrossWeekCandidate, error) {
	if strings.TrimSpace(sourceDate) == "" {
		sourceDate = time.Now().Format("2006-01-02")
	}
	srcMon := NormalizeMonday(sourceDate)
	if strings.TrimSpace(targetWeekStart) == "" {
		targetWeekStart = AddWeeks(srcMon, 1)
	}
	tgtMon := NormalizeMonday(targetWeekStart)

	baseCells, err := s.ListCells()
	if err != nil {
		return nil, err
	}
	tMap, reqs, events, err := s.weekInputs()
	if err != nil {
		return nil, err
	}
	frozen, err := s.loadFrozenHolds(reqs) // 시간표 조회와 같은 판정 기록 기준(overlay_hold_history.go)
	if err != nil {
		return nil, err
	}
	constraints, _ := s.ListConstraints()

	srcWeekCells := buildEffectiveWeekCells(srcMon, baseCells, tMap, reqs, events, frozen)
	tgtWeekCells := buildEffectiveWeekCells(tgtMon, baseCells, tMap, reqs, events, frozen)

	var src *protocol.TimetableCell
	for i := range srcWeekCells {
		if srcWeekCells[i].ID == sourceCellID {
			src = &srcWeekCells[i]
			break
		}
	}
	if src == nil {
		return nil, errors.New("원본 수업 셀을 찾을 수 없습니다")
	}
	if src.IsLocked {
		return nil, errors.New("이동금지(고정) 설정된 수업은 주차 교환할 수 없습니다")
	}
	if src.ElectiveGroup != "" {
		return nil, errors.New("고교학점제 선택과목 동시 블록은 개별 주차 교환이 불가합니다")
	}
	if strings.TrimSpace(sourceDate) != "" && src.LessonDate != sourceDate {
		return nil, errors.New("선택한 날짜에 해당 원본 수업이 없습니다")
	}

	return findCrossWeekForCell(*src, srcWeekCells, tgtWeekCells, tMap, events, constraints, srcMon == tgtMon), nil
}

func findCrossWeekForCell(
	src protocol.TimetableCell,
	srcWeekCells []protocol.TimetableCell,
	tgtWeekCells []protocol.TimetableCell,
	tMap map[string]protocol.Teacher,
	events []protocol.SchoolEvent,
	constraints []protocol.TeacherConstraint,
	sameWeek bool,
) []protocol.CrossWeekCandidate {
	var cands []protocol.CrossWeekCandidate
	for _, cand := range tgtWeekCells {
		if cand.ClassName != src.ClassName || cand.IsLocked || cand.ElectiveGroup != "" || cand.BlockedBy != "" {
			continue
		}
		if sameWeek && cand.DayOfWeek == src.DayOfWeek && cand.Period == src.Period {
			continue
		}
		// 다른 주차와 맞교환할 때 본인(주담당/코티칭)의 수업과는 교환할 수 없음
		if !sameWeek && hasTeacherOverlap(src, cand) {
			continue
		}

		srcIgnore := map[string]bool{src.ID: true}
		tgtIgnore := map[string]bool{cand.ID: true}
		if sameWeek {
			srcIgnore[cand.ID] = true
			tgtIgnore[src.ID] = true
		}

		// 각 해당 일자의 행사 블록만 충돌 검사 대상에 포함
		srcEvents := filterDateEvents(events, src.LessonDate)
		tgtEvents := filterDateEvents(events, cand.LessonDate)

		if reason1 := slotConflictReason(cand, src.DayOfWeek, src.Period, src.LessonDate, srcIgnore, srcWeekCells, tMap, srcEvents, constraints); reason1 != "" {
			continue
		}
		if reason2 := slotConflictReason(src, cand.DayOfWeek, cand.Period, cand.LessonDate, tgtIgnore, tgtWeekCells, tMap, tgtEvents, constraints); reason2 != "" {
			continue
		}

		srcT := teacherName(src.TeacherID, tMap)
		tgtT := teacherName(cand.TeacherID, tMap)
		step1 := buildChainStep(1, cand, cand.DayOfWeek, cand.Period, src.DayOfWeek, src.Period, tMap)
		step1.FromDate = cand.LessonDate
		step1.ToDate = src.LessonDate
		step1.Description = fmt.Sprintf("1단계(%s %s %d교시): %s(%s) 선생님이 '%s' 선행 수업",
			src.LessonDate, dayNames[src.DayOfWeek], src.Period, tgtT, cand.ClassName, cand.Subject)

		step2 := buildChainStep(2, src, src.DayOfWeek, src.Period, cand.DayOfWeek, cand.Period, tMap)
		step2.FromDate = src.LessonDate
		step2.ToDate = cand.LessonDate
		step2.Description = fmt.Sprintf("2단계(%s %s %d교시): %s(%s) 선생님이 '%s' 보충 수업",
			cand.LessonDate, dayNames[cand.DayOfWeek], cand.Period, srcT, src.ClassName, src.Subject)

		cands = append(cands, protocol.CrossWeekCandidate{
			TargetDate: cand.LessonDate,
			TargetCell: cand,
			ChainSteps: []protocol.ChainSwapStep{step1, step2},
			Reason: fmt.Sprintf("%s %s %d교시(%s·%s) ↔ %s %s %d교시(%s·%s)",
				shortMD(src.LessonDate), dayNames[src.DayOfWeek], src.Period, src.Subject, srcT,
				shortMD(cand.LessonDate), dayNames[cand.DayOfWeek], cand.Period, cand.Subject, tgtT),
		})
	}
	return cands
}

func hasTeacherOverlap(a, b protocol.TimetableCell) bool {
	aTeachers := protocol.AllCellTeachers(a)
	for _, bt := range protocol.AllCellTeachers(b) {
		if slices.Contains(aTeachers, bt) {
			return true
		}
	}
	return false
}

func filterDateEvents(events []protocol.SchoolEvent, dateStr string) []protocol.SchoolEvent {
	var out []protocol.SchoolEvent
	for _, ev := range events {
		if ev.EventDate == dateStr {
			out = append(out, ev)
		}
	}
	return out
}
