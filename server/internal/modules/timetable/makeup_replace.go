package timetable

import (
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// 수업 대체형 보강(MAKEUP_CLASS + makeupMode=REPLACE_LESSON)
// (확정 기준·필드 의미·미확정 항목은 pkg/protocol/models_makeup_replace.go 머리말 참고)
//
//   - 보강 교사의 공강 시간에 대상 학급의 실제 원수업 1건을 보강 과목으로 바꿉니다(그 날짜 한정, 정규 시간표 불변).
//   - 원수업은 신청·승인 때마다 실제 날짜 시간표(행사·요일대체·승인된 일회성 변경 반영)에서 다시 찾고,
//     신청 뒤 원수업이 바뀌었으면(동의한 교사가 달라질 수 있음) 승인을 거부해 재신청하게 합니다.
//   - 동의 대상은 보강 교사와 수업을 내어주는 교사 중 신청자가 아닌 교사이며, 기존 수업교환 동의·승인 흐름을 그대로 씁니다.
//   - 내어주는 과목의 여유 시수는 서버가 산정하지 않고, 승인 시 일과계의 확인 메모를 필수로 기록합니다.

// ErrMakeupSurplusConfirmRequired는 수업 대체형 보강 승인 시 내어주는 과목의 여유 확인이 없을 때 반환됩니다.
var ErrMakeupSurplusConfirmRequired = errors.New("내어주는 과목의 여유 시수 확인이 필요합니다")

// ErrMakeupRequesterForbidden은 일반 교사가 본인이 보강 교사·내어주는 교사가 아닌 수업 대체형 보강을 신청할 때 반환됩니다.
var ErrMakeupRequesterForbidden = errors.New("권한 없음: 수업 대체형 보강은 보강 교사나 수업을 내어주는 교사 본인 또는 일과계만 신청할 수 있습니다")

// replaceMakeupNoteTag는 주차 시간표에서 수업 대체형 보강으로 바뀐 수업에 붙는 표시입니다.
const replaceMakeupNoteTag = "[수업대체 보강]"

// 이미 대강·보강이 반영된 수업은 원수업으로 볼 수 없어 대체하지 않습니다(중첩 처리 우선순위 미확정).
var replaceBlockedNotes = []string{"[일일보강]", "[시수확보 보충]", replaceMakeupNoteTag, "[보강 표시 보류]"}

// IsMakeupReplaceRequest는 원수업을 보강 과목으로 바꾸는 수업 대체형 보강인지 판별합니다.
func IsMakeupReplaceRequest(rq protocol.TimetableChangeRequest) bool {
	return isMakeupRequest(rq) && strings.EqualFold(strings.TrimSpace(rq.MakeupMode), protocol.MakeupModeReplaceLesson)
}

// normalizeMakeupMode는 보강 방식 값을 검증하고 대문자로 맞춥니다.
func normalizeMakeupMode(req *protocol.TimetableChangeRequest) error {
	mode := strings.ToUpper(strings.TrimSpace(req.MakeupMode))
	if !isMakeupRequest(*req) {
		if mode != "" {
			return fmt.Errorf("%w: 보강(MAKEUP_CLASS) 신청만 보강 방식(makeupMode)을 지정할 수 있습니다", ErrMakeupSlotConflict)
		}
		return nil
	}
	if mode != protocol.MakeupModeEmptySlot && mode != protocol.MakeupModeReplaceLesson {
		return fmt.Errorf("%w: 보강 방식은 비워 두거나 REPLACE_LESSON이어야 합니다 (입력: %q)", ErrMakeupSlotConflict, req.MakeupMode)
	}
	req.MakeupMode = mode
	return nil
}

func hasReplaceBlockedNote(note string) bool {
	for _, tag := range replaceBlockedNotes {
		if strings.Contains(note, tag) {
			return true
		}
	}
	return false
}

func sortedTeachers(c protocol.TimetableCell) []string {
	ids := protocol.AllCellTeachers(c)
	sort.Strings(ids)
	return ids
}

// sameLesson은 두 수업의 과목과 담당 교사(협력 교사 포함)가 같은지 비교합니다.
func sameLesson(a, b protocol.TimetableCell) bool {
	return strings.TrimSpace(a.Subject) == strings.TrimSpace(b.Subject) && slices.Equal(sortedTeachers(a), sortedTeachers(b))
}

// replaceLessonConflict는 실제 적용 시간표(week)에서 수업 대체형 보강 mk가 바꿀 원수업을 찾고,
// 대체할 수 없으면 사유를 돌려줍니다(대체 가능하면 사유는 빈 문자열).
func replaceLessonConflict(mk protocol.TimetableChangeRequest, week []protocol.TimetableCell) (protocol.TimetableCell, string) {
	cls, subj := makeupClassAndSubject(mk)
	date, period := strings.TrimSpace(mk.TargetDate), mk.TargetCell.Period
	makeupTeachers := protocol.AllCellTeachers(mk.TargetCell)
	if strings.TrimSpace(mk.TargetCell.TeacherID) == "" {
		return protocol.TimetableCell{}, "수업 대체형 보강은 보강 교사(targetCell.teacherId)를 지정해야 합니다"
	}
	origIdx := -1
	for i, c := range week {
		if c.LessonDate != date || c.Period != period || c.ClassName != cls {
			continue
		}
		if origIdx >= 0 {
			return protocol.TimetableCell{}, fmt.Sprintf("%s %s반 %d교시에 수업이 여러 개(분반·선택 수업) 있어 수업 대체형 보강을 지원하지 않습니다", date, cls, period)
		}
		origIdx = i
	}
	if origIdx < 0 {
		return protocol.TimetableCell{}, fmt.Sprintf("%s %s반 %d교시에 대체할 원수업이 없습니다(빈 교시는 일반 보강으로 신청하세요)", date, cls, period)
	}
	orig := week[origIdx]
	origTeachers := protocol.AllCellTeachers(orig)
	switch {
	case orig.ElectiveGroup != "":
		return orig, fmt.Sprintf("%s반 %d교시 %s 수업은 이동수업 블록(%s)이라 수업 대체형 보강을 지원하지 않습니다", cls, period, orig.Subject, orig.ElectiveGroup)
	case orig.BlockedBy != "":
		return orig, fmt.Sprintf("%s %s반 %d교시는 행사(%s)로 수업이 없어 대체할 수 없습니다", date, cls, period, orig.BlockedBy)
	case orig.IsLocked:
		return orig, fmt.Sprintf("%s반 %d교시 %s 수업은 이동금지(고정) 수업이라 대체할 수 없습니다", cls, period, orig.Subject)
	case hasReplaceBlockedNote(orig.ChangeNote):
		return orig, fmt.Sprintf("%s %s반 %d교시 수업은 이미 대강·보강이 반영된 수업(%s)이라 대체할 수 없습니다", date, cls, period, orig.ChangeNote)
	case strings.TrimSpace(orig.Subject) == subj:
		return orig, fmt.Sprintf("%s반 %d교시 원수업이 보강 과목(%s)과 같아 대체할 필요가 없습니다", cls, period, subj)
	case len(origTeachers) == 0:
		return orig, fmt.Sprintf("%s반 %d교시 %s 수업의 담당 교사 정보가 없어 동의 대상을 정할 수 없습니다", cls, period, orig.Subject)
	}
	for _, tid := range makeupTeachers {
		if slices.Contains(origTeachers, tid) {
			return orig, fmt.Sprintf("보강 교사가 %s반 %d교시 %s 원수업 담당이라 공강이 아닙니다", cls, period, orig.Subject)
		}
	}
	room := strings.TrimSpace(mk.TargetCell.Room)
	for i, c := range week {
		if i == origIdx || c.LessonDate != date || c.Period != period {
			continue
		}
		for _, tid := range protocol.AllCellTeachers(c) {
			if slices.Contains(makeupTeachers, tid) {
				return orig, fmt.Sprintf("보강 교사가 %s %d교시에 이미 %s반 %s 수업 중입니다(공강 아님)", date, period, c.ClassName, c.Subject)
			}
		}
		if room != "" && room != strings.TrimSpace(orig.Room) && strings.TrimSpace(c.Room) == room {
			return orig, fmt.Sprintf("%s %d교시에 %s 교실을 %s반 %s 수업이 사용 중입니다", date, period, room, c.ClassName, c.Subject)
		}
	}
	return orig, ""
}

// prepareMakeupReplaceSubmit은 신청 단계에서 실제 원수업으로 sourceCell·partnerId를 정하고, 일반 교사의 신청 권한과
// 동의 상태를 서버 기준으로 맞춥니다. 일반 교사가 보낸 동의 값은 믿지 않고 모두 미동의로 시작합니다.
func prepareMakeupReplaceSubmit(req *protocol.TimetableChangeRequest, orig protocol.TimetableCell, tMap map[string]protocol.Teacher, isAdmin bool) error {
	client := req.SourceCell
	if (strings.TrimSpace(client.Subject) != "" && strings.TrimSpace(client.Subject) != strings.TrimSpace(orig.Subject)) ||
		(len(protocol.AllCellTeachers(client)) > 0 && !slices.Equal(sortedTeachers(client), sortedTeachers(orig))) {
		return fmt.Errorf("%w: 신청 화면의 원수업(%s)과 %s 실제 수업(%s)이 다릅니다. 시간표를 새로 불러와 다시 신청하세요",
			ErrMakeupSlotConflict, client.Subject, req.TargetDate, orig.Subject)
	}
	parsed, _ := time.Parse("2006-01-02", strings.TrimSpace(req.TargetDate))
	req.SourceCell = orig
	req.SourceDate = req.TargetDate
	req.TargetCell.DayOfWeek = int(parsed.Weekday())
	if req.TargetCell.Grade == 0 {
		req.TargetCell.Grade = orig.Grade
	}
	req.PartnerID = orig.TeacherID
	req.PartnerName = teacherName(orig.TeacherID, tMap)
	if isAdmin {
		return nil
	}
	allowed := append(protocol.AllCellTeachers(req.TargetCell), protocol.AllCellTeachers(orig)...)
	if !slices.Contains(allowed, strings.TrimSpace(req.RequesterID)) {
		return ErrMakeupRequesterForbidden
	}
	req.PartnerAgreed, req.PartnerAgreements, req.PartnerAgreedAt, req.AgreementNote = false, nil, "", ""
	return nil
}

// confirmDonorSurplus는 수업 대체형 보강 승인 시 일과계의 여유 확인을 검증해 기록합니다(자동 산정 미지원).
func confirmDonorSurplus(rq *protocol.TimetableChangeRequest, in *protocol.MakeupDonorSurplusInput, reviewerID, reviewerName, now string) error {
	if !IsMakeupReplaceRequest(*rq) {
		return nil
	}
	note := ""
	if in != nil {
		note = strings.TrimSpace(in.DonorSurplusNote)
	}
	if in == nil || !in.DonorSurplusConfirmed || note == "" {
		return fmt.Errorf("%w: 내어주는 과목(%s반 %s)의 여유 시수는 자동 산정하지 않으므로 일과계가 확인(donorSurplusConfirmed)과 근거 메모(donorSurplusNote)를 남겨야 승인할 수 있습니다",
			ErrMakeupSurplusConfirmRequired, rq.SourceCell.ClassName, rq.SourceCell.Subject)
	}
	rq.DonorSurplus = &protocol.MakeupDonorSurplusCheck{
		Basis: protocol.MakeupSurplusBasisManual, DonorSubject: strings.TrimSpace(rq.SourceCell.Subject), Note: note,
		ConfirmedByID: strings.TrimSpace(reviewerID), ConfirmedBy: reviewerName, ConfirmedAt: now,
	}
	return nil
}

// applyMakeupOverlay는 승인된 보강 1건을 주차 시간표(out)에 반영합니다.
// 빈 교시 보강의 날짜·교시가 승인 뒤 확정된 행사로 막히면 보강 칸을 행사 블록(보류 표시)으로 남깁니다.
func applyMakeupOverlay(out []protocol.TimetableCell, rq protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher, events []protocol.SchoolEvent) []protocol.TimetableCell {
	parsed, err := time.Parse("2006-01-02", rq.TargetDate)
	if err != nil || int(parsed.Weekday()) < 1 || int(parsed.Weekday()) > 5 {
		return out
	}
	mc := rq.TargetCell
	if mc.ID == "" {
		mc.ID = fmt.Sprintf("makeup-%s", rq.ID)
	}
	idx := findEffectiveSlot(out, rq.TargetDate, mc.ClassName, mc.Period)
	if IsMakeupReplaceRequest(rq) {
		applyReplaceOverlay(out, idx, rq, mc, tMap)
		return out
	}
	// 학급에 이미 수업이 있으면 같은 교시에 두 수업이 겹쳐 보이지 않도록 추가하지 않고 기존 수업에 보류 표시만 남김
	// (빈 교시 보강의 신청·승인은 makeup_slot.go에서 거부되며, 이 분기는 그 전에 저장된 기존 자료용입니다)
	if idx >= 0 {
		out[idx].ChangeNote = strings.TrimSpace(out[idx].ChangeNote + fmt.Sprintf(" [보강 표시 보류] 승인된 보강(%s %s)이 기존 수업과 겹침", rq.ID, mc.Subject))
		return out
	}
	mc.DayOfWeek = int(parsed.Weekday())
	mc.LessonDate = rq.TargetDate
	mc.ChangeNote = fmt.Sprintf("[시수확보 보충] %s", rq.Reason)
	if title := eventBlocksSlot(events, rq.TargetDate, parseGrade(mc.ClassName, mc.Grade), mc.ClassName, mc.Period); title != "" {
		mc.BlockedBy = title
		mc.ChangeNote = fmt.Sprintf("[보강 표시 보류] 행사(%s)로 승인된 보강(%s %s)을 진행할 수 없습니다", title, rq.ID, mc.Subject)
	}
	return append(out, mc)
}

// applyReplaceOverlay는 원수업 자리를 보강 수업으로 바꿉니다. 승인 뒤 원수업이 달라졌거나(정규 시간표 수정·행사 추가)
// 찾을 수 없으면 엉뚱한 수업을 바꾸지 않고 보류 표시만 남깁니다.
func applyReplaceOverlay(out []protocol.TimetableCell, idx int, rq protocol.TimetableChangeRequest, mc protocol.TimetableCell, tMap map[string]protocol.Teacher) {
	if idx < 0 {
		return
	}
	slot := &out[idx]
	if slot.BlockedBy != "" || !sameLesson(*slot, rq.SourceCell) {
		slot.ChangeNote = strings.TrimSpace(slot.ChangeNote + fmt.Sprintf(" [보강 표시 보류] 승인된 수업 대체 보강(%s %s)의 원수업(%s)이 바뀌었습니다", rq.ID, mc.Subject, rq.SourceCell.Subject))
		return
	}
	orig := *slot
	slot.ID = fmt.Sprintf("makeup-%s", rq.ID)
	slot.Subject, slot.SubjectCode = mc.Subject, mc.SubjectCode
	slot.TeacherID, slot.CoTeacherID = mc.TeacherID, mc.CoTeacherID
	slot.CoTeacherIDs = append([]string(nil), mc.CoTeacherIDs...)
	if strings.TrimSpace(mc.Room) != "" {
		slot.Room = mc.Room
	}
	slot.ElectiveGroup, slot.BlockGroupID, slot.IsLocked = "", "", false
	slot.ChangeNote = fmt.Sprintf("%s 원수업 %s(%s) → %s(%s)", replaceMakeupNoteTag, orig.Subject, teacherName(orig.TeacherID, tMap), mc.Subject, teacherName(mc.TeacherID, tMap))
}
