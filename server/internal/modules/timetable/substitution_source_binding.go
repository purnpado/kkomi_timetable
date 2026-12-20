package timetable

import (
	"slices"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 원수업 ID 칸(EXACT_ID) 일회성 대강의 반영 허용 교사 고정
//
// 반영 결속 검사(substitution_overlay_guard.go)는 수업 교사가 신청자 본인이거나 참여 교사(CollectParticipantTeacherIDs)면 반영합니다.
// 참여 교사 목록은 동의 요구·감사 기록이라 지우거나 줄이지 않는데, 이 기준 도입 전 분반 칸 대기 건은 예전 칸 찾기(학급·교시 첫 칸)로
// 다른 분반 수업 교사가 VerifiedParticipantIDs·동의 맵에 들어 있을 수 있습니다. 승인 때 원수업을 실제 ID 칸으로 고정(EXACT_ID)한 뒤에도
// 그 무관한 옛 참여 교사가 나중에 고정 수업을 맡게 되면(정규 교사 변경·일회성 교환 등) 그 교사는 이 수업 대강에 동의한 적이 없는데도
// 참여 교사라는 이유로 대강이 반영됩니다.
//
// 그래서 EXACT_ID 대강을 승인할 때 그 시점 반영 칸의 실제 원수업 교사(협력 교사 포함)를 반영 허용 범위로 따로 고정합니다
// (SourceTeacherBinding). 이 교사들은 승인 검사(참여 교사 재확인·전원 동의 또는 일과계 대리 확인·사유 있는 예외 확정, 본인 수업이면
// 신청자와 그 협력 교사)를 직접 거친 교사입니다. 반영할 때는 기존 결속 검사와 함께 이 범위도 통과해야 합니다(기존 검사 완화 없음).
//   - 승인 때 반영 칸이 비어 원수업이 없으면 빈 범위로 고정해, 나중에 그 칸에 들어온 수업은 반영하지 않습니다(보류: 동의 대상 아님).
//   - 범위 밖 교사가 그 수업을 맡으면 칸을 바꾸지 않고 기존 보류(PARTICIPANT_MISMATCH)로 표시합니다(자료 보존, 재신청 필요).
//   - 승인 기록에 한 번만 남기며(대기 상태에서만 승인 가능), 신청 자료로 보낸 값은 저장 전에 지웁니다(sanitize·saveNewRequestTx).
//   - 규칙 값이 없는 기존 기록·정규 대강·이 기록 도입 전 승인 건(nil)은 예전 검사만 써 소급해 바꾸지 않습니다.

// bindSubstitutionSourceTx는 승인 검사를 통과한 EXACT_ID 일회성 대강 loaded에 반영 허용 원수업 교사를 고정합니다.
// 다른 승인 건이 모두 적용된 그 시점 실제 칸(이번 건은 확정 시각이 가장 늦어 마지막에 적용됨)을 기준으로 합니다.
func bindSubstitutionSourceTx(tx *database.TxStore, loaded *protocol.TimetableChangeRequest) error {
	if !needsSourceBinding(*loaded) {
		return nil
	}
	r, err := newLessonResolverTx(tx, loaded.ID)
	if err != nil {
		return err
	}
	date := substitutionApplyDate(*loaded)
	cells := r.cellsFor(true, date)
	b := &protocol.SubstitutionSourceBinding{LessonID: strings.TrimSpace(loaded.SourceCell.ID), ForceApproved: loaded.ForceApproved, BoundAt: loaded.CommittedAt}
	if idx := findEffectiveSlotByReq(cells, date, *loaded); idx >= 0 {
		b.LessonID = cells[idx].ID
		b.TeacherIDs = uniqueIDs(protocol.AllCellTeachers(cells[idx]))
	}
	loaded.SourceTeacherBinding = b
	return nil
}

// needsSourceBinding은 승인 때 반영 허용 교사를 고정하는 신청(원수업 ID 칸 규칙의 일회성 대강)인지 판단합니다.
func needsSourceBinding(rq protocol.TimetableChangeRequest) bool {
	return !isMakeupRequest(rq) && isSubstitutionType(rq.RequestType) && rq.Scope == "DATE_ONLY" && rq.SourceSlotRule == SourceSlotRuleExactID
}

// sourceBindingAllows는 승인 때 고정한 반영 허용 범위가 수업 slot의 교사 전원을 포함하는지 판단합니다(고정 기록이 없으면 true).
func sourceBindingAllows(slot protocol.TimetableCell, rq protocol.TimetableChangeRequest) bool {
	b := rq.SourceTeacherBinding
	if b == nil {
		return true
	}
	for _, id := range protocol.AllCellTeachers(slot) {
		if id = strings.TrimSpace(id); id != "" && !slices.Contains(b.TeacherIDs, id) {
			return false
		}
	}
	return true
}
