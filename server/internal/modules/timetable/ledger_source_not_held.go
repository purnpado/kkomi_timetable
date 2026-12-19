package timetable

import (
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 원수업 미실시 확인의 학기 원장 반영(확정 범위·미확정 기준은 pkg/protocol/models_source_lesson_ledger.go 머리말 참고)
//
//   - 평가(evalSourceNotHeld)는 방식과 무관하게 '차감 방식이라면 차감할지'만 판정하고, 반영(applySourceNotHeldLedger)이
//     일과계가 고른 방식에 따라 행 BlockedHours·결손 항목·요약 건수를 바꿉니다. 미리보기·결손 보충완료 검증·확인 응답도
//     같은 평가를 써서 원장과 판정이 어긋나지 않게 합니다.

// sourceNotHeldInputs는 원수업 칸 확인에 필요한 저장 자료 묶음입니다(트랜잭션 안·밖 공통).
type sourceNotHeldInputs struct {
	cells  []protocol.TimetableCell
	tMap   map[string]protocol.Teacher
	reqs   []protocol.TimetableChangeRequest
	events []protocol.SchoolEvent
	frozen map[string]protocol.OverlayHold
	holds  map[string]protocol.OverlayHold // 반영 보류 판정(원장 2단계 결손 제외 판정용, 없으면 보류 없음으로 봄)
	school protocol.SchoolConfig
}

// sourceNotHeldCandidate는 현재 효력 있는 원수업 미실시 확인 1건의 평가 결과입니다.
type sourceNotHeldCandidate struct {
	rq         protocol.TimetableChangeRequest
	debtID     string
	deductible bool   // 차감 방식이면 실제로 차감되는지
	skip       string // 차감하지 않는 사유(deductible=false일 때)
}

// effectiveSourceNotHeldMode는 원장 계산에 쓸 반영 방식입니다(override가 있으면 미리보기용으로 그 값을 씀).
func effectiveSourceNotHeldMode(cfg protocol.SemesterLedgerConfig, override string) string {
	if override != "" {
		cfg.SourceNotHeldLedgerMode = override
	}
	mode, ok := protocol.NormalizeSourceNotHeldLedgerMode(cfg.SourceNotHeldLedgerMode)
	if !ok {
		return protocol.SourceNotHeldLedgerReference // 알 수 없는 저장 값은 기존 계산으로 둠
	}
	return mode
}

// sourceNotHeldDebtID는 원수업 미실시 결손 ID입니다. 현재 NOT_HELD 결과를 만든 확인 기록의 순번(1부터, 기록 없는 기존 자료는 0)을
// 넣어 확인 취소·변경 뒤 다시 미실시로 확인하면 새 결손이 되게 합니다(예전 보충완료 표시가 되살아나지 않음).
func sourceNotHeldDebtID(rq protocol.TimetableChangeRequest) string {
	seq := 0
	for i := len(rq.SourceLessonHistory) - 1; i >= 0; i-- {
		if rq.SourceLessonHistory[i].NewResult == protocol.SourceLessonNotHeld {
			seq = i + 1
			break
		}
	}
	return fmt.Sprintf("%s%s-%d", protocol.SourceNotHeldDebtPrefix, rq.ID, seq)
}

// activeTermWindow는 학교 설정의 현재 학기 기간을 돌려줍니다(기간이 없으면 ok=false, 판정은 sourceNotHeldTermSkip).
func activeTermWindow(school protocol.SchoolConfig) (string, string, bool) {
	start, end := school.Semester1Start, school.Semester1End
	if school.Semester == 2 {
		start, end = school.Semester2Start, school.Semester2End
	}
	if validProjectionDate(start) && validProjectionDate(end) && start <= end {
		return start, end, true
	}
	return "", "", false
}

// evalSourceNotHeld는 현재 효력 있는 원수업 미실시 확인을 날짜·학급·교시·ID 순으로 평가합니다.
func evalSourceNotHeld(in sourceNotHeldInputs, include bool) []sourceNotHeldCandidate {
	var list []protocol.TimetableChangeRequest
	heldKeys := map[string]bool{} // 같은 칸을 실시로 확인한 건(모순 판정용)
	for _, rq := range in.reqs {
		switch effectiveSourceLessonResult(rq) {
		case protocol.SourceLessonNotHeld:
			list = append(list, rq)
		case protocol.SourceLessonHeld:
			heldKeys[sourceSlotKey(rq)] = true
		}
	}
	sort.Slice(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.TargetDate != b.TargetDate {
			return a.TargetDate < b.TargetDate
		}
		if a.SourceCell.ClassName != b.SourceCell.ClassName {
			return a.SourceCell.ClassName < b.SourceCell.ClassName
		}
		if a.TargetCell.Period != b.TargetCell.Period {
			return a.TargetCell.Period < b.TargetCell.Period
		}
		return a.ID < b.ID
	})
	rowKeys := sourceNotHeldRowKeys(in.cells)
	deficitKeys := sourceNotHeldDeficitKeys(in)
	weeks := map[string][]protocol.TimetableCell{}
	used := map[string]bool{}
	out := make([]sourceNotHeldCandidate, 0, len(list))
	for _, rq := range list {
		c := sourceNotHeldCandidate{rq: rq, debtID: sourceNotHeldDebtID(rq)}
		cls, _ := makeupClassAndSubject(rq)
		key := sourceSlotKey(rq)
		termSkip := sourceNotHeldTermSkip(in.school, rq.TargetDate)
		switch {
		case !include:
			c.skip = protocol.SourceNotHeldSkipNotCurrent
		case termSkip != "":
			c.skip = termSkip
		case heldKeys[key]:
			c.skip = protocol.SourceNotHeldSkipConflict
		case used[key]:
			c.skip = protocol.SourceNotHeldSkipDuplicate
		case deficitKeys[sourceNotHeldDeficitKey(rq.TargetDate, cls, rq.TargetCell.Period, rq.SourceCell.Subject)]:
			c.skip = protocol.SourceNotHeldSkipAlreadyDeficit // 미인정 대강·미보강 결강 결손으로 이미 차감됨
		case !rowKeys[sourceNotHeldRowKey(rq.SourceCell.ClassName, rq.SourceCell.Subject)]:
			c.skip = protocol.SourceNotHeldSkipNoLedgerRow // 원장 행이 없어 차감할 곳이 없음(applySourceNotHeldLedger와 같은 기준)
		default:
			mon := NormalizeMonday(rq.TargetDate)
			week, ok := weeks[mon]
			if !ok {
				week = buildEffectiveWeekCells(mon, in.cells, in.tMap, in.reqs, in.events, in.frozen)
				weeks[mon] = week
			}
			idx := findEffectiveSlot(week, rq.TargetDate, cls, rq.TargetCell.Period)
			// 칸이 바뀌었거나(이후 대강·변경) 행사·휴업일로 막힌 칸은 다른 기준으로 이미 처리되므로 이중 차감하지 않음
			if idx < 0 || !sameLesson(week[idx], rq.SourceCell) || strings.TrimSpace(week[idx].BlockedBy) != "" {
				c.skip = protocol.SourceNotHeldSkipSlotMissing
			} else {
				c.deductible = true
				used[key] = true
			}
		}
		out = append(out, c)
	}
	return out
}

// sourceSlotKey는 원수업 칸 식별 키(날짜·학급·교시)입니다.
func sourceSlotKey(rq protocol.TimetableChangeRequest) string {
	cls, _ := makeupClassAndSubject(rq)
	return fmt.Sprintf("%s|%s|%d", rq.TargetDate, cls, rq.TargetCell.Period)
}

// applySourceNotHeldLedger는 평가 결과를 방식에 따라 원장 행·결손 항목에 반영하고, 차감한 요청 ID와 요약 건수를 돌려줍니다.
// rowFor는 원수업 학급·과목 행(없으면 nil), ensureBal은 교사 잔고(빈 ID면 nil)를 돌려줍니다.
func applySourceNotHeldLedger(mode string, cands []sourceNotHeldCandidate, rowFor func(cls, subj string) *protocol.SemesterLedgerRow,
	resolved map[string]bool, debts *[]protocol.MakeupDebtItem, ensureBal func(string) *protocol.TeacherMakeupBalance,
	tMap map[string]protocol.Teacher) ([]string, map[string]int) {
	stats := map[string]int{
		"makeupNotHeldSourceDeductedCount":        0,
		"makeupNotHeldSourceUndeductedCount":      0,
		"makeupNotHeldSourceOutsideSemesterCount": 0,
		"makeupNotHeldSourceSlotMissingCount":     0,
		"makeupNotHeldSourceDuplicateCount":       0,
		"makeupNotHeldSourceConflictCount":        0,
		"makeupNotHeldSourceTermUnknownCount":     0,
		"makeupNotHeldSourceNoRowCount":           0,
		"makeupNotHeldSourceAlreadyDeficitCount":  0,
		"makeupNotHeldSourceDebtCount":            0,
	}
	var ids []string
	for _, c := range cands {
		switch c.skip {
		case protocol.SourceNotHeldSkipOutsideTerm:
			stats["makeupNotHeldSourceOutsideSemesterCount"]++
		case protocol.SourceNotHeldSkipSlotMissing:
			stats["makeupNotHeldSourceSlotMissingCount"]++
		case protocol.SourceNotHeldSkipDuplicate:
			stats["makeupNotHeldSourceDuplicateCount"]++
		case protocol.SourceNotHeldSkipConflict:
			stats["makeupNotHeldSourceConflictCount"]++
		case protocol.SourceNotHeldSkipTermUnknown:
			stats["makeupNotHeldSourceTermUnknownCount"]++
		case protocol.SourceNotHeldSkipNoLedgerRow:
			stats["makeupNotHeldSourceNoRowCount"]++
		case protocol.SourceNotHeldSkipAlreadyDeficit:
			stats["makeupNotHeldSourceAlreadyDeficitCount"]++
		}
		cls, subj := strings.TrimSpace(c.rq.SourceCell.ClassName), strings.TrimSpace(c.rq.SourceCell.Subject)
		row := rowFor(cls, subj)
		if !protocol.SourceNotHeldModeDeducts(mode) || !c.deductible || row == nil {
			stats["makeupNotHeldSourceUndeductedCount"]++
			if row != nil {
				row.SourceNotHeldUndeductedHours++
			}
			continue
		}
		row.BlockedHours++
		row.SourceNotHeldDeductedHours++
		stats["makeupNotHeldSourceDeductedCount"]++
		ids = append(ids, c.rq.ID)
		if mode != protocol.SourceNotHeldLedgerDeductDebt {
			continue
		}
		stats["makeupNotHeldSourceDebtCount"]++
		status := "UNRESOLVED"
		if resolved[c.debtID] {
			status = "RESOLVED"
			row.AddedHours++ // 다른 결손 항목과 같이 보충완료 표시는 다시 채운 것으로 집계
		} else if b := ensureBal(c.rq.SourceCell.TeacherID); b != nil {
			b.PendingDebts++
		}
		*debts = append(*debts, protocol.MakeupDebtItem{
			ID: c.debtID, CellID: c.rq.SourceCell.ID, Date: c.rq.TargetDate, DayOfWeek: c.rq.SourceCell.DayOfWeek,
			Period: c.rq.TargetCell.Period, ClassName: cls, Subject: subj, TeacherID: c.rq.SourceCell.TeacherID,
			TeacherName: teacherName(c.rq.SourceCell.TeacherID, tMap),
			Reason:      fmt.Sprintf("[원수업 미실시] %s 보강 미실시·원수업 미실시 확인", c.rq.TargetCell.Subject),
			Status:      status,
		})
	}
	sort.Strings(ids)
	return ids, stats
}

// loadSourceNotHeldInputsTx는 트랜잭션 안에서 평가 자료를 읽습니다. override가 있으면 같은 ID의 요청을 그 값으로 바꿉니다.
func loadSourceNotHeldInputsTx(tx *database.TxStore, override *protocol.TimetableChangeRequest) (sourceNotHeldInputs, error) {
	var in sourceNotHeldInputs
	var err error
	wrap := func(e error) error {
		return fmt.Errorf("원수업 미실시 원장 반영을 확인하지 못했습니다: %w", e)
	}
	if in.cells, err = database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells"); err != nil {
		return in, wrap(err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return in, wrap(err)
	}
	if in.events, err = database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events"); err != nil {
		return in, wrap(err)
	}
	if in.reqs, err = database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests"); err != nil {
		return in, wrap(err)
	}
	if override != nil {
		for i := range in.reqs {
			if in.reqs[i].ID == override.ID {
				in.reqs[i] = *override
			}
		}
	}
	if in.frozen, err = loadFrozenHoldsTx(tx, in.reqs); err != nil {
		return in, wrap(err)
	}
	in.tMap = make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		in.tMap[t.ID] = t
	}
	in.school = loadSchoolConfigTx(tx)
	// 원장 2단계와 같은 반영 보류 판정(판정 기록은 읽기만 하고 쓰지 않음, 트랜잭션 안이므로 Tx 조회)
	hist, err := loadOverlayHoldHistoryTx(tx)
	if err != nil {
		return in, wrap(err)
	}
	today := todayDate()
	in.holds = overlayHoldsWith(in.cells, in.tMap, in.reqs, in.events, hist, in.frozen, today)
	return in, nil
}

// sourceNotHeldEffectOf는 요청 1건의 현재 원장 반영 결과를 평가 목록에서 찾습니다(미실시 확인이 아니면 Deducted=false).
func sourceNotHeldEffectOf(mode string, cands []sourceNotHeldCandidate, id string) protocol.SourceNotHeldLedgerEffect {
	eff := protocol.SourceNotHeldLedgerEffect{Mode: mode}
	for _, c := range cands {
		if c.rq.ID != id {
			continue
		}
		switch {
		case !c.deductible:
			eff.SkipReason = c.skip
		case !protocol.SourceNotHeldModeDeducts(mode):
			eff.SkipReason = protocol.SourceNotHeldSkipReferenceOnly
		default:
			eff.Deducted = true
			if mode == protocol.SourceNotHeldLedgerDeductDebt {
				eff.DebtID = c.debtID
			}
		}
	}
	return eff
}

// sourceNotHeldEffectWarning은 원수업 미실시 확인 응답에 붙일 원장 반영 안내입니다.
func sourceNotHeldEffectWarning(eff protocol.SourceNotHeldLedgerEffect) string {
	switch {
	case eff.Deducted && eff.DebtID != "":
		return fmt.Sprintf("원장 반영 방식(%s)에 따라 원수업 과목의 실제 시수에서 1시간을 빼고 보충 필요 결손(%s)으로 표시합니다", eff.Mode, eff.DebtID)
	case eff.Deducted:
		return fmt.Sprintf("원장 반영 방식(%s)에 따라 원수업 과목의 실제 시수에서 1시간을 뺍니다(결손 항목은 만들지 않음)", eff.Mode)
	case eff.SkipReason == protocol.SourceNotHeldSkipReferenceOnly:
		return "원장 반영 방식이 참고 표시(REFERENCE)라 원장 실제 시수·결손은 바꾸지 않고 미실시 확인 건수만 표시합니다(시간표·나이스 자료 합계와 다를 수 있음)"
	case eff.SkipReason == protocol.SourceNotHeldSkipOutsideTerm:
		return "현재 학기 기간 밖의 수업이라 원장 실제 시수는 바꾸지 않습니다"
	case eff.SkipReason == protocol.SourceNotHeldSkipSlotMissing:
		return "현재 시간표에서 같은 원수업 칸을 찾지 못했거나 행사로 이미 막힌 칸이라 원장에서 다시 빼지 않습니다(이중 차감 방지)"
	case eff.SkipReason == protocol.SourceNotHeldSkipConflict:
		return "같은 날짜·학급·교시를 실시로 확인한 다른 기록이 있어 원장에서 빼지 않습니다. 두 기록을 확인해 주세요"
	case eff.SkipReason == protocol.SourceNotHeldSkipDuplicate:
		return "같은 날짜·학급·교시를 다른 확인 건이 이미 차감해 원장에서 다시 빼지 않습니다"
	case eff.SkipReason == protocol.SourceNotHeldSkipTermUnknown:
		return "현재 학기 기간이 설정되지 않아(다른 학기 기간만 있음) 학기를 판정할 수 없어 원장에서 빼지 않습니다. 학교 설정의 학기 기간을 확인해 주세요(수동 확인)"
	case eff.SkipReason == protocol.SourceNotHeldSkipNoLedgerRow:
		return "원수업 학급·과목이 정규 시간표 원장 행에 없어 원장 실제 시수는 바꾸지 않습니다"
	case eff.SkipReason == protocol.SourceNotHeldSkipAlreadyDeficit:
		return "같은 날짜·학급·교시·과목이 미인정 대강·미보강 결강 결손으로 이미 원장에서 빠져 다시 빼지 않습니다(이중 차감 방지)"
	}
	return "원장이 현재 변동을 포함하지 않는 설정이라 원장 실제 시수는 바꾸지 않습니다"
}

// debtResolvedTx는 결손 ID에 보충완료 표시가 있는지 트랜잭션 안에서 확인합니다.
func debtResolvedTx(tx *database.TxStore, debtID string) (bool, error) {
	rec, err := database.LoadRecordTx[resolvedDebtRecord](tx, "semester_debt_resolved", debtID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("결손 보충완료 표시를 확인하지 못했습니다: %w", err)
	}
	return rec != nil && rec.Resolved, nil
}
