package timetable

import (
	"errors"
	"slices"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 대강 반영 시점의 원수업 교사 동의 결속 검사
//
// 일회성(DATE_ONLY) 대강은 승인 뒤에도 주차 시간표를 그릴 때마다 학급·교시 칸에 다시 적용됩니다(buildEffectiveWeekCells).
// 신청·승인 때 그 칸에 실제 수업이 없으면(request_participants.go가 원수업을 찾지 못하면) 동의 대상은 신청 자료의 교사 값으로 정해지므로,
// 빈 칸을 본인 수업이라 적어 대강 교사 동의만으로 승인받은 뒤 정규 이동·교환·행사 등으로 다른 교사 수업이 그 칸에 들어오면
// 그 교사가 동의하지 않았는데도 대강 교사로 바뀌는 동의 우회가 생깁니다(승인 시점 이후의 칸 변경도 같음).
// 그래서 반영할 때마다 승인 때와 같은 기준으로 다시 확인합니다.
//   - 신청자가 그 수업 교사(협력 교사 포함)면 본인 수업 대강이라 그대로 반영합니다.
//   - 아니면 그 수업 교사 전원이 이 신청의 참여 교사(확인된 원수업 교사·대강 교사·신청 자료의 원수업 교사)여야 반영합니다.
//     참여 교사는 승인 때 동의했거나 일과계가 사유를 남겨 예외 확정한 교사입니다.
//   - 조건을 벗어나면 칸을 바꾸지 않고 미반영 표시만 남깁니다(자료는 보존, 일과계가 재신청·재확인).
//   - 원수업이 없거나 확정 행사·휴업일로 막힌 칸도 반영하지 않습니다.
// 반영 보류 건은 원장·나이스 도우미에서 보류로 구분해 결강·대강 시수와 결손·부채에 넣지 않습니다(overlay_hold.go).

// ErrLessonParticipantMismatch는 승인 반영 직전 바꿀 수업의 교사가 신청의 동의 대상과 달라 반영할 수 없을 때 반환됩니다(API 409).
var ErrLessonParticipantMismatch = errors.New("원수업 교사가 신청의 동의 대상과 달라 반영할 수 없습니다")

// substitutionOverlayNote는 원수업 교사가 동의 대상과 달라 반영하지 않은 대강 칸 표시입니다.
const substitutionOverlayNote = "[대강 미반영·원수업 교사 확인 필요]"

// substitutionTargetsConsentedLesson은 대강 신청 rq가 수업 slot의 교사를 바꿔도 되는지(동의 결속) 판단합니다.
// 승인 때 반영 허용 교사를 고정한 EXACT_ID 대강은 그 범위도 함께 통과해야 합니다(substitution_source_binding.go).
func substitutionTargetsConsentedLesson(slot protocol.TimetableCell, rq protocol.TimetableChangeRequest) bool {
	if !sourceBindingAllows(slot, rq) {
		return false
	}
	teachers := protocol.AllCellTeachers(slot)
	if slices.Contains(teachers, strings.TrimSpace(rq.RequesterID)) {
		return true
	}
	allowed := CollectParticipantTeacherIDs(rq)
	for _, id := range teachers {
		if id = strings.TrimSpace(id); id != "" && !slices.Contains(allowed, id) {
			return false
		}
	}
	return true
}

// substitutionBlockedNote는 확정 행사·휴업일로 수업이 열리지 않아 반영하지 않은 대강 칸 표시입니다.
const substitutionBlockedNote = "[대강 미반영·행사로 수업 없음]"

// applySubstitutionOverlay는 일회성 대강을 주차 칸에 반영하고 빈 문자열을 돌려줍니다.
// 행사·휴업일로 막힌 칸이거나 동의하지 않은 교사의 수업이면 칸을 바꾸지 않고 미반영 표시만 남긴 뒤 보류 사유 코드를 돌려줍니다.
func applySubstitutionOverlay(slot *protocol.TimetableCell, rq protocol.TimetableChangeRequest, note string) string {
	if strings.TrimSpace(slot.BlockedBy) != "" {
		appendOverlayNote(slot, substitutionBlockedNote)
		return protocol.OverlayHoldSourceBlocked
	}
	if !substitutionTargetsConsentedLesson(*slot, rq) {
		appendOverlayNote(slot, substitutionOverlayNote)
		return protocol.OverlayHoldParticipantMismatch
	}
	if rq.PartnerID != "" {
		replaceSlotTeacher(slot, rq.RequesterID, rq.PartnerID)
	}
	if rq.TargetCell.Subject != "" {
		slot.Subject = rq.TargetCell.Subject
	}
	slot.ChangeNote = note
	return ""
}

// appendOverlayNote는 칸 표시에 미반영 표시를 한 번만 덧붙입니다(기존 행사·변경 표시는 보존).
func appendOverlayNote(slot *protocol.TimetableCell, tag string) {
	if !strings.Contains(slot.ChangeNote, tag) {
		slot.ChangeNote = strings.TrimSpace(slot.ChangeNote + " " + tag)
	}
}

// substitutionHoldReasons는 대강 반영 보류 사유 코드별 안내 문구입니다.
var substitutionHoldReasons = map[string]string{
	protocol.OverlayHoldNoSourceLesson:      "그 날짜·학급·교시에 실제 수업이 없어 대강을 시간표에 반영하지 않았습니다",
	protocol.OverlayHoldSourceBlocked:       "확정 행사·휴업일로 그 수업이 열리지 않아 대강을 시간표에 반영하지 않았습니다",
	protocol.OverlayHoldParticipantMismatch: "실제 수업 교사가 이 신청의 동의 대상이 아니어서 대강을 시간표에 반영하지 않았습니다(재신청 또는 재확인 필요)",
}

// recordSubstitutionHold는 반영 보류된 일회성 대강을 holds(nil이면 무시)에 기록합니다. code가 비어 있으면 반영된 것입니다.
func recordSubstitutionHold(holds map[string]protocol.OverlayHold, rq protocol.TimetableChangeRequest, date string, week []protocol.TimetableCell, idx int, code string) {
	if holds == nil || code == "" {
		return
	}
	h := protocol.OverlayHold{RequestID: rq.ID, RequestType: rq.RequestType, Kind: protocol.OverlayHoldKindSubstitution,
		Code: code, Reason: substitutionHoldReasons[code], Date: date, ClassName: rq.SourceCell.ClassName, Period: rq.SourceCell.Period}
	if idx >= 0 {
		h.ClassName, h.Period = week[idx].ClassName, week[idx].Period
		h.ActualTeacherIDs = protocol.AllCellTeachers(week[idx])
	}
	holds[rq.ID] = h
}
