package timetable

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// 일회성 대강의 원수업·날짜 일치 검사와 반영 칸 고정
//
// 일회성(DATE_ONLY) 대강은 대상 날짜의 학급·교시 칸에 반영되고(week_engine.go findEffectiveSlotByReq),
// 동의 대상도 같은 칸의 실제 교사로 정합니다(request_participants.go). 신청 자료의 원수업(sourceCell)이 다른 요일 수업이거나
// 분반 칸의 다른 수업이면 기록(ID·과목·요일)과 실제로 바뀌는 수업·동의 대상이 어긋나 원장·동의 화면·나이스 자료가 틀어집니다.
//
// 그래서 신청 저장·승인 때(pinSubstitutionSource) 그 날짜 실제 적용 시간표에서 원수업을 찾아 확인하고,
// 찾은 실제 칸의 ID로 원수업 ID를 고정한 뒤 반영 칸 규칙을 EXACT_ID로 기록합니다. 이후 주차 반영·보류 이력·동의 대상은
// 그 ID의 칸만 봅니다(다른 수업이 그 칸에 들어오면 반영 보류: 원수업 없음).
//   - 원수업 ID가 그 칸의 수업(요일 대체 복제 칸 dayswap-날짜-원ID 포함)이면 통과합니다. 적힌 과목이 실제 과목과 다르면 거부합니다.
//   - ID가 실제 수업(그 주 또는 정규 시간표)인데 그 칸의 수업이 아니면 거부합니다.
//   - ID가 없거나 알 수 없으면(외부 자료, 시간표 재구성 전 ID): 그 칸에 수업이 1개이고 요일·과목이 맞을 때만 그 수업으로 고정하고,
//     분반 등으로 수업이 여럿이면 어느 수업인지 알 수 없어 거부합니다(첫 칸으로 오인해 다른 교사 수업·동의 대상이 섞이는 것 방지).
//   - 그 칸이 승인된 보강 칸이면(원수업이 보강으로 바뀐 경우 포함) 고정하지 않고 보강 안전장치
//     (checkMakeupOverwriteTx·checkOverlayHoldOnApproveTx)가 승인 때 판단합니다(보강이 없어진 뒤 승인하면 그때 다시 확인·고정).
//   - 그 날짜에 칸이 비었으면 기존 설계대로 받아 두고 반영 때 보류합니다(원수업 없음, substitution_overlay_guard.go).
//     단, 날짜 형식 오류, 적힌 요일과 날짜 요일 불일치, 알려진 수업 ID의 정규 요일·학급·교시·과목 불일치는 잘못된 기록이라 거부합니다.
// 규칙 값이 없는 기존 승인 기록은 다시 확인하지 않고 예전 칸 찾기로 반영해 과거·현재 반영 결과를 소급해 바꾸지 않습니다.
// 기존 대기 건은 승인 때 이 검사를 거쳐 EXACT_ID로 고정됩니다.

// SourceSlotRuleExactID는 원수업 ID 칸에만 반영하는 일회성 대강 반영 칸 규칙입니다(TimetableChangeRequest.SourceSlotRule).
const SourceSlotRuleExactID = "EXACT_ID"

// ErrSubstitutionSourceMismatch는 일회성 대강의 원수업이 대상 날짜 실제 시간표의 수업과 달라 신청·승인할 수 없을 때 반환됩니다(API 409).
var ErrSubstitutionSourceMismatch = errors.New("신청한 원수업이 대상 날짜 실제 시간표의 수업과 다릅니다")

// substitutionApplyDate는 일회성 대강이 반영되는 날짜입니다(week_engine.go apply와 같은 기준).
func substitutionApplyDate(req protocol.TimetableChangeRequest) string {
	if d := strings.TrimSpace(req.TargetDate); d != "" {
		return d
	}
	return strings.TrimSpace(req.SourceDate)
}

// sameEffectiveLesson은 대상 날짜 실제 칸 slot이 신청한 원수업 ref(ID 있음)와 같은 수업인지 판단합니다.
func sameEffectiveLesson(slot protocol.TimetableCell, refID, date string) bool {
	return slot.ID == refID || slot.ID == fmt.Sprintf("dayswap-%s-%s", date, refID)
}

// findKnownLesson은 id 수업을 정규 시간표에서 먼저, 없으면 그 주 실제 칸에서 찾습니다.
func findKnownLesson(id string, week, base []protocol.TimetableCell) (protocol.TimetableCell, bool) {
	if c, ok := findCellByID(base, id); ok {
		return c, true
	}
	return findCellByID(week, id)
}

func sourceMismatch(format string, args ...interface{}) error {
	return fmt.Errorf("%w: "+format+". 그 날짜 시간표에서 원수업을 다시 선택해 주세요", append([]interface{}{ErrSubstitutionSourceMismatch}, args...)...)
}

// pinSubstitutionSource는 일회성 대강 req의 원수업이 대상 날짜 실제 칸과 맞는지 확인하고, 맞으면 원수업 ID를 실제 칸으로 고정해
// 반영 칸 규칙을 EXACT_ID로 기록합니다. 일회성 대강이 아니면 아무것도 하지 않습니다.
func (r *lessonResolver) pinSubstitutionSource(req *protocol.TimetableChangeRequest) error {
	if !isSubstitutionType(req.RequestType) || req.Scope != "DATE_ONLY" {
		return nil
	}
	date := substitutionApplyDate(*req)
	parsed, err := time.Parse("2006-01-02", date)
	if err != nil {
		return sourceMismatch("대상 날짜(%q) 형식이 올바르지 않습니다", date)
	}
	wd := int(parsed.Weekday())
	ref := req.SourceCell
	refID := strings.TrimSpace(ref.ID)
	cells := r.cellsFor(true, date)
	var slot []int
	for i := range cells {
		if cells[i].LessonDate == date && cells[i].ClassName == ref.ClassName && cells[i].Period == ref.Period {
			slot = append(slot, i)
		}
	}
	known, isKnown := protocol.TimetableCell{}, false
	if refID != "" {
		known, isKnown = findKnownLesson(refID, cells, r.base)
	}
	pin := func(c protocol.TimetableCell, keepID bool) error {
		if !isMakeupSlot(c) && strings.TrimSpace(ref.Subject) != "" && ref.Subject != c.Subject {
			return sourceMismatch("신청한 원수업 과목(%s)과 %s %s반 %d교시 실제 수업 과목(%s)이 다릅니다", ref.Subject, date, c.ClassName, c.Period, c.Subject)
		}
		if !keepID {
			req.SourceCell.ID = c.ID
		}
		if !isMakeupSlot(c) { // 기록의 원수업 교사도 실제 칸 값으로(기존 대기 건의 첫 칸 교사 값 정정, 동의 대상은 resolve·승인 재확인이 정함)
			setCellTeachers(&req.SourceCell, c)
		}
		if req.SourceCell.DayOfWeek == 0 {
			req.SourceCell.DayOfWeek = wd
		}
		if strings.TrimSpace(req.SourceCell.Subject) == "" {
			req.SourceCell.Subject, req.SourceCell.SubjectCode = c.Subject, c.SubjectCode
		}
		req.SourceSlotRule = SourceSlotRuleExactID
		return nil
	}
	if refID != "" {
		for _, i := range slot {
			if sameEffectiveLesson(cells[i], refID, date) {
				return pin(cells[i], true)
			}
		}
	}
	// 승인된 보강 칸이면 고정하지 않고 기존 처리 그대로 둡니다. 보강 안전장치(checkMakeupOverwriteTx·checkOverlayHoldOnApproveTx)가
	// 승인 때 거부하며, 보강이 없어진 뒤 승인하면 그때 이 검사로 다시 확인·고정됩니다(보강 칸 ID로 고정하면 확정 순서에 따라 판정이 흔들림).
	for _, i := range slot {
		if isMakeupSlot(cells[i]) {
			return nil
		}
	}
	if len(slot) == 0 && refID != "" { // 그날 다른 교시로 옮겨진 같은 수업(반영 때와 같은 기준, findEffectiveSlotByReq)
		for i := range cells {
			if cells[i].LessonDate == date && sameEffectiveLesson(cells[i], refID, date) {
				return pin(cells[i], true)
			}
		}
	}
	// 여기부터는 그 날짜 실제 칸에서 원수업 ID를 찾지 못한 경우: 적힌 요일이 날짜와 다르면 잘못된 기록
	// (요일 대체·일회성 이동 수업은 위에서 실제 칸 ID로 확인되므로 정규 요일이 달라도 통과)
	if ref.DayOfWeek > 0 && ref.DayOfWeek != wd {
		return sourceMismatch("원수업 요일(%s)과 대상 날짜 %s(%s)가 다릅니다", weekdayLabel(ref.DayOfWeek), date, weekdayLabel(wd))
	}
	if len(slot) == 0 {
		if isKnown && (known.ClassName != ref.ClassName || known.Period != ref.Period || known.DayOfWeek != wd ||
			(strings.TrimSpace(ref.Subject) != "" && known.Subject != ref.Subject)) {
			return sourceMismatch("원수업 ID의 수업(%s %s반 %d교시 %s)이 신청한 날짜 %s(%s) %s반 %d교시 %s와 맞지 않습니다",
				weekdayLabel(known.DayOfWeek), known.ClassName, known.Period, known.Subject, date, weekdayLabel(wd), ref.ClassName, ref.Period, ref.Subject)
		}
		req.SourceSlotRule = SourceSlotRuleExactID // 칸이 비어 반영 때 보류(원수업 없음), 나중에 다른 수업이 들어와도 바꾸지 않음
		return nil
	}
	if isKnown {
		s := cells[slot[0]]
		return sourceMismatch("신청한 원수업(%s %s반 %d교시 %s)과 달리 %s %s반 %d교시 실제 수업은 %s입니다",
			weekdayLabel(ref.DayOfWeek), ref.ClassName, ref.Period, ref.Subject, date, s.ClassName, s.Period, slotSubjects(cells, slot))
	}
	if len(slot) > 1 {
		return sourceMismatch("%s %s반 %d교시에 수업이 %d개(%s) 있어 원수업을 정할 수 없습니다(원수업 ID 없음·확인 불가)",
			date, ref.ClassName, ref.Period, len(slot), slotSubjects(cells, slot))
	}
	return pin(cells[slot[0]], false)
}

func slotSubjects(cells []protocol.TimetableCell, slot []int) string {
	names := make([]string, 0, len(slot))
	for _, i := range slot {
		names = append(names, cells[i].Subject)
	}
	return strings.Join(names, "·")
}

func weekdayLabel(d int) string {
	names := []string{"일", "월", "화", "수", "목", "금", "토"}
	if d >= 0 && d < len(names) {
		return names[d] + "요일"
	}
	return "요일 미상"
}
