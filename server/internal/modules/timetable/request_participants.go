package timetable

import (
	"fmt"
	"slices"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 수업교환·대강 신청의 실제 원수업 참여 교사 확인
//
// 신청 자료의 sourceCell·targetCell·chainSteps 교사 값은 화면이 보낸 값이라 그대로 믿지 않습니다.
// 서버가 승인 반영과 같은 방법(일회성은 해당 주차 실제 적용 시간표, 정규 변경은 정규 시간표)으로 수업을 다시 찾아
// 그 수업의 교사(협력 교사 포함)를 동의 대상(VerifiedParticipantIDs)으로 기록하고, 신청 자료의 교사 값을 실제 값으로 고칩니다.
//   - 교환형(SWAP·MOVE·TRIANGLE·QUAD·BLOCK_MOVE·CROSS_WEEK_SWAP): 움직이는 모든 수업의 교사 전원이 동의 대상입니다.
//   - 대강형(SUBSTITUTE·ABSENCE_SUBSTITUTE·EXTERNAL_TRIP·EVENT_TRIP): 신청자가 그 수업 교사가 아니면(다른 교사 수업 대리 신청)
//     원수업 교사 전원이 동의 대상입니다. 신청자가 그 수업 교사(협력 교사 포함)면 기존처럼 대강 교사만 동의합니다.
//   - 보강(MAKEUP_CLASS)은 makeup_replace.go·makeup_reschedule.go가 따로 정합니다.
//   - 실제 수업을 찾지 못하면 신청 자료의 교사 값을 동의 대상으로 둡니다(lessonTeachersFromRequest, 기존 자료도 같음).
//     이 폴백 값으로 승인된 일회성 대강이 나중에 그 칸에 들어온 다른 교사 수업을 바꾸지 않도록,
//     반영 시점마다 수업 교사가 신청자 본인 또는 참여 교사인지 다시 확인합니다(substitution_overlay_guard.go).
// 승인 때 다시 확인해, 신청 뒤 원수업 교사가 바뀌어 새 참여 교사가 생기면 미동의로 기록하고 사유 있는 예외 확정만 허용합니다.
// 일과계 신청의 사전 합의 확인(partnerAgreed=true)은 확인된 원수업 교사까지 포함한 대리 확인으로 보고,
// 일과계가 등록하는 대강형 신청은 원수업 교사(결근·출장 교사) 확인을 일과계 등록으로 갈음합니다(교환형은 원수업 교사 동의 필요).

// isExchangeRequestType은 수업 자체를 다른 칸으로 옮기는(교환·이동·연쇄) 신청 유형입니다.
func isExchangeRequestType(reqType string) bool {
	switch reqType {
	case "SWAP", "MOVE", "TRIANGLE", "QUAD", "BLOCK_MOVE", "CROSS_WEEK_SWAP":
		return true
	}
	return false
}

// lessonTeachersFromRequest는 신청 자료에 적힌 원수업(교환은 상대 수업 포함) 교사입니다(요청자 제외 전, 중복 허용).
func lessonTeachersFromRequest(req protocol.TimetableChangeRequest) []string {
	switch {
	case isMakeupRequest(req):
		return nil
	case isSubstitutionType(req.RequestType):
		src := protocol.AllCellTeachers(req.SourceCell)
		if slices.Contains(src, strings.TrimSpace(req.RequesterID)) {
			return nil
		}
		return src
	case isExchangeRequestType(req.RequestType):
		ids := protocol.AllCellTeachers(req.SourceCell)
		if req.RequestType == "SWAP" || req.RequestType == "CROSS_WEEK_SWAP" {
			ids = append(ids, protocol.AllCellTeachers(req.TargetCell)...)
		}
		return ids
	}
	return nil
}

// lessonResolver는 한 트랜잭션 안에서 정규·주차 시간표를 한 번씩만 만들어 수업을 찾습니다.
type lessonResolver struct {
	base   []protocol.TimetableCell
	tMap   map[string]protocol.Teacher
	others []protocol.TimetableChangeRequest
	events []protocol.SchoolEvent
	weeks  map[string][]protocol.TimetableCell
	frozen map[string]protocol.OverlayHold // 판정 기록으로 확정된 보류(시간표 조회와 같은 기준)
}

// newLessonResolverTx는 excludeID 요청 자신을 뺀 승인 변경으로 실제 시간표를 만드는 조회기를 준비합니다.
func newLessonResolverTx(tx *database.TxStore, excludeID string) (*lessonResolver, error) {
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return nil, fmt.Errorf("원수업 참여 교사를 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return nil, fmt.Errorf("원수업 참여 교사를 확인하지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return nil, fmt.Errorf("원수업 참여 교사를 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return nil, fmt.Errorf("원수업 참여 교사를 확인하지 못했습니다: %w", err)
	}
	r := &lessonResolver{base: cells, tMap: make(map[string]protocol.Teacher, len(teachers)), events: events, weeks: map[string][]protocol.TimetableCell{}}
	for _, t := range teachers {
		r.tMap[t.ID] = t
	}
	for _, rq := range reqs {
		if rq.ID != excludeID {
			r.others = append(r.others, rq)
		}
	}
	if r.frozen, err = loadFrozenHoldsTx(tx, reqs); err != nil {
		return nil, fmt.Errorf("원수업 참여 교사를 확인하지 못했습니다: %w", err)
	}
	return r, nil
}

// cellsFor는 일회성(dateOnly) 신청이면 날짜 주차의 실제 적용 시간표, 아니면 정규 시간표를 돌려줍니다.
func (r *lessonResolver) cellsFor(dateOnly bool, date string) []protocol.TimetableCell {
	date = strings.TrimSpace(date)
	if !dateOnly || date == "" {
		return r.base
	}
	mon := NormalizeMonday(date)
	if cached, ok := r.weeks[mon]; ok {
		return cached
	}
	week := buildEffectiveWeekCells(mon, r.base, r.tMap, r.others, r.events, r.frozen)
	r.weeks[mon] = week
	return week
}

func findCellByID(cells []protocol.TimetableCell, id string) (protocol.TimetableCell, bool) {
	if id = strings.TrimSpace(id); id != "" {
		for _, c := range cells {
			if c.ID == id {
				return c, true
			}
		}
	}
	return protocol.TimetableCell{}, false
}

// findBaseSlot은 정규 시간표에서 학급·요일·교시로 수업을 찾습니다(정규 대강 신청용).
func findBaseSlot(cells []protocol.TimetableCell, ref protocol.TimetableCell) (protocol.TimetableCell, bool) {
	for _, c := range cells {
		if c.ClassName == ref.ClassName && c.DayOfWeek == ref.DayOfWeek && c.Period == ref.Period {
			return c, true
		}
	}
	return protocol.TimetableCell{}, false
}

// setCellTeachers는 신청 자료 셀의 교사 값을 실제 수업 값으로 고칩니다.
func setCellTeachers(dst *protocol.TimetableCell, actual protocol.TimetableCell) {
	dst.TeacherID, dst.CoTeacherID = actual.TeacherID, actual.CoTeacherID
	dst.CoTeacherIDs = slices.Clone(actual.CoTeacherIDs)
}

// resolve는 req가 실제로 바꾸는 수업을 승인 반영과 같은 방법으로 찾아 신청 자료의 교사 값을 고치고,
// 동의를 받아야 하는 원수업 참여 교사(요청자 포함 가능, 중복 제거)를 돌려줍니다.
func (r *lessonResolver) resolve(req *protocol.TimetableChangeRequest) []string {
	var ids []string
	take := func(dst *protocol.TimetableCell, c protocol.TimetableCell) {
		setCellTeachers(dst, c)
		ids = append(ids, protocol.AllCellTeachers(c)...)
	}
	dateOnly := req.Scope == "DATE_ONLY"
	switch {
	case isMakeupRequest(*req):
		return nil
	case req.RequestType == "CROSS_WEEK_SWAP": // 주차 교환은 두 날짜의 학급·교시 칸으로 반영(multiweek.go)
		if idx := findEffectiveSlot(r.cellsFor(true, req.SourceDate), req.SourceDate, req.SourceCell.ClassName, req.SourceCell.Period); idx >= 0 {
			take(&req.SourceCell, r.cellsFor(true, req.SourceDate)[idx])
		}
		if idx := findEffectiveSlot(r.cellsFor(true, req.TargetDate), req.TargetDate, req.TargetCell.ClassName, req.TargetCell.Period); idx >= 0 {
			take(&req.TargetCell, r.cellsFor(true, req.TargetDate)[idx])
		}
	case isSubstitutionType(req.RequestType):
		date := req.TargetDate
		if date == "" {
			date = req.SourceDate
		}
		cells := r.cellsFor(dateOnly, date)
		var c protocol.TimetableCell
		found := false
		if dateOnly {
			if idx := findEffectiveSlotByReq(cells, date, *req); idx >= 0 {
				c, found = cells[idx], true
			}
		} else if c, found = findCellByID(cells, req.SourceCell.ID); !found {
			c, found = findBaseSlot(cells, req.SourceCell)
		}
		if found {
			setCellTeachers(&req.SourceCell, c)
			if !slices.Contains(protocol.AllCellTeachers(c), strings.TrimSpace(req.RequesterID)) {
				ids = append(ids, protocol.AllCellTeachers(c)...)
			}
		}
	case isExchangeRequestType(req.RequestType): // 일회성·정규 교환은 수업 ID로 반영(multiweek.go·validateAndApplyCellUpdateTx)
		date := req.SourceDate
		if date == "" {
			date = req.TargetDate
		}
		cells := r.cellsFor(dateOnly, date)
		if len(req.ChainSteps) > 0 {
			for i := range req.ChainSteps {
				if c, ok := findCellByID(cells, req.ChainSteps[i].CellID); ok {
					req.ChainSteps[i].TeacherID = c.TeacherID
					if t, tOK := r.tMap[c.TeacherID]; tOK {
						req.ChainSteps[i].TeacherName = t.Name
					}
					ids = append(ids, protocol.AllCellTeachers(c)...)
				}
			}
		}
		if c, ok := findCellByID(cells, req.SourceCell.ID); ok {
			take(&req.SourceCell, c)
		}
		if req.RequestType == "SWAP" {
			if c, ok := findCellByID(cells, req.TargetCell.ID); ok {
				take(&req.TargetCell, c)
			}
		}
	}
	return uniqueIDs(ids)
}

// resolveLessonParticipantsTx는 신청 저장 직전에 실제 원수업 참여 교사를 확인해 기록합니다(saveNewRequest).
// 일과계 신청의 사전 합의 확인(partnerAgreed=true)은 새로 확인된 원수업 교사에게도 대리 확인으로 적용합니다.
func resolveLessonParticipantsTx(tx *database.TxStore, req *protocol.TimetableChangeRequest, isAdmin bool) error {
	req.VerifiedParticipantIDs = nil
	if isMakeupRequest(*req) {
		return nil
	}
	r, err := newLessonResolverTx(tx, req.ID)
	if err != nil {
		return err
	}
	if err := r.pinSubstitutionSource(req); err != nil { // 일회성 대강 원수업·날짜 확인 후 원수업 ID 칸 고정(substitution_source_guard.go)
		return err
	}
	requester := strings.TrimSpace(req.RequesterID)
	for _, id := range r.resolve(req) {
		if id != requester {
			req.VerifiedParticipantIDs = append(req.VerifiedParticipantIDs, id)
		}
	}
	// 일과계 신청: 일부 교사만 적힌 사전 합의 확인 맵은 확인된 원수업 교사까지 대리 확인으로 넓히고,
	// 일과계가 등록하는 결근·출장 대강(사전 합의 미확인)은 원수업 교사 확인을 일과계 등록으로 갈음합니다(대강 교사 동의는 그대로 필요).
	// 사전 합의 확인 + 빈 맵은 normalizeRequestAgreements가 전원 동의로 채웁니다.
	seedAll := req.PartnerAgreed && len(req.PartnerAgreements) > 0
	seedSource := !req.PartnerAgreed && isSubstitutionType(req.RequestType)
	if isAdmin && (seedAll || seedSource) {
		if req.PartnerAgreements == nil {
			req.PartnerAgreements = make(map[string]bool, len(req.VerifiedParticipantIDs))
		}
		for _, id := range req.VerifiedParticipantIDs {
			if _, ok := req.PartnerAgreements[id]; !ok {
				req.PartnerAgreements[id] = true
			}
		}
	}
	return nil
}

// pinSourceOnApproveTx는 승인 검사 전에 일회성 대강의 원수업을 대상 날짜 실제 칸으로 확인·고정하고(substitution_source_guard.go),
// 고정 전 신청 자료 기준의 기존 참여 교사(known)를 돌려줍니다.
// 고정은 원수업 교사 값을 실제 칸 값으로 고치므로, known을 고정 뒤에 계산하면 신청 뒤 바뀐 원수업 교사가 이미 아는 교사로 보여
// 새 참여 교사 미동의 판정이 빠집니다. 보강 덮어쓰기 검사(checkMakeupOverwriteTx)·동의 재확인·반영 보류 검사가
// 모두 같은 반영 칸(EXACT_ID)을 보도록 commitRequestTx가 이 함수를 그 검사들보다 먼저 부릅니다.
func pinSourceOnApproveTx(tx *database.TxStore, loaded *protocol.TimetableChangeRequest) ([]string, error) {
	known := CollectParticipantTeacherIDs(*loaded)
	if isMakeupRequest(*loaded) || !isSubstitutionType(loaded.RequestType) || loaded.Scope != "DATE_ONLY" {
		return known, nil
	}
	r, err := newLessonResolverTx(tx, loaded.ID)
	if err != nil {
		return nil, err
	}
	// 신청 뒤 그 날짜 수업이 바뀌었거나 기존 대기 자료가 어긋나면 거부, 기존 대기 건도 여기서 원수업 ID 칸으로 고정
	if err := r.pinSubstitutionSource(loaded); err != nil {
		return nil, err
	}
	return known, nil
}

// checkParticipantAgreementTx는 승인 직전 원수업 참여 교사를 다시 확인하고 참여 교사 전원 동의를 검증합니다.
// known은 원수업 고정 전 신청 자료 기준 참여 교사입니다(pinSourceOnApproveTx).
// 신청 뒤 원수업 교사가 바뀌어 새 참여 교사가 생기면 미동의로 기록하며, 미동의 건은 사유 있는 예외 확정으로만 승인합니다.
func checkParticipantAgreementTx(tx *database.TxStore, loaded *protocol.TimetableChangeRequest, known []string, forceApprove bool, forceApproveReason string) error {
	var added []string
	if !isMakeupRequest(*loaded) {
		r, err := newLessonResolverTx(tx, loaded.ID)
		if err != nil {
			return err
		}
		probe := *loaded
		probe.ChainSteps = slices.Clone(loaded.ChainSteps)
		for _, id := range r.resolve(&probe) {
			if id != strings.TrimSpace(loaded.RequesterID) && !slices.Contains(known, id) {
				added = append(added, id)
			}
		}
		if len(added) > 0 {
			fillAgreementMap(loaded, known) // 기존 참여 교사의 동의 상태를 먼저 고정한 뒤 새 교사를 미동의로 추가
			loaded.VerifiedParticipantIDs = uniqueIDs(append(loaded.VerifiedParticipantIDs, added...))
			for _, id := range added {
				loaded.PartnerAgreements[id] = false
			}
			loaded.PartnerAgreed, loaded.PartnerAgreedAt = false, ""
		}
	}
	participants := CollectParticipantTeacherIDs(*loaded)
	if len(participants) == 0 || participantsAllAgreed(*loaded, participants) {
		return nil
	}
	if !forceApprove {
		if len(added) > 0 {
			return fmt.Errorf("신청 뒤 원수업 교사가 바뀌어 새 참여 교사(%s)의 동의가 없습니다. 다시 신청하거나 사유를 입력해 예외 확정해 주세요", strings.Join(added, ", "))
		}
		return fmt.Errorf("참여 교사 전원의 동의가 완료되지 않아 확정할 수 없습니다 (예외 확정이 필요하면 사유를 입력해 주세요)")
	}
	trimmed := strings.TrimSpace(forceApproveReason)
	if trimmed == "" {
		return fmt.Errorf("미동의 예외 확정 시에는 사유를 반드시 입력해야 합니다")
	}
	loaded.ForceApproved, loaded.ForceApproveReason = true, trimmed
	return nil
}
