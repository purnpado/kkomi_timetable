package timetable

import (
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 반영 보류(overlay_hold.go)의 나이스 도우미·승인 검사·다른 모듈용 보류 목록

// NEISHelperList는 확정(APPROVED)된 일일 변경 내역을 나이스(NEIS) 입력 순서대로 정렬해 반환합니다.
// 실제 시간표에 반영되지 못한 일회성 대강·주차 교환은 목록에 남기되(자료 보존) overlayHold로 구분합니다.
func (s *Service) NEISHelperList() ([]protocol.NEISHelperItem, error) {
	reqs, err := s.ListRequests()
	if err != nil {
		return nil, err
	}
	var approved []protocol.TimetableChangeRequest
	for _, r := range reqs {
		if r.Status == protocol.StatusApproved {
			approved = append(approved, r)
		}
	}
	sort.Slice(approved, func(i, j int) bool {
		if approved[i].TargetDate != approved[j].TargetDate {
			return approved[i].TargetDate < approved[j].TargetDate
		}
		if approved[i].SourceCell.ClassName != approved[j].SourceCell.ClassName {
			return approved[i].SourceCell.ClassName < approved[j].SourceCell.ClassName
		}
		return approved[i].SourceCell.Period < approved[j].SourceCell.Period
	})
	holds := map[string]protocol.OverlayHold{}
	if len(approved) > 0 {
		state, sErr := s.currentHoldState(reqs, true)
		if sErr != nil {
			return nil, sErr
		}
		holds = state.holds
	}
	out := make([]protocol.NEISHelperItem, 0, len(approved))
	for _, rq := range approved {
		item := protocol.NEISHelperItem{TimetableChangeRequest: rq}
		if h, ok := holds[rq.ID]; ok {
			item.OverlayHold = &h
		}
		if isMakeupRequest(rq) { // 연결 대강이 반영 보류(집계 제외)면 보강 시수 확정 전 확인 필요
			if h, ok := holds[strings.TrimSpace(rq.LinkedSubstitutionID)]; ok && overlayHoldExcluded(h) && h.Kind == protocol.OverlayHoldKindSubstitution {
				item.LinkedSubstitutionHold = &h
			}
		}
		out = append(out, item)
	}
	return out, nil
}

// holdState는 판정 기록을 반영한 반영 보류 계산 결과입니다.
type holdState struct {
	cells  []protocol.TimetableCell
	tMap   map[string]protocol.Teacher
	events []protocol.SchoolEvent
	holds  map[string]protocol.OverlayHold
	frozen map[string]protocol.OverlayHold
}

// currentHoldState는 시간표·교사·행사를 불러와(실패 시 오류) 판정 기록 기준 보류를 계산합니다.
// record=false면 판정 기록을 바로 저장하지 않고 필요할 때 백그라운드 갱신만 예약합니다(공개 조회용).
func (s *Service) currentHoldState(reqs []protocol.TimetableChangeRequest, record bool) (holdState, error) {
	var st holdState
	cells, err := s.ListCells()
	if err != nil {
		return st, fmt.Errorf("시간표를 불러오지 못했습니다: %w", err)
	}
	tMap, _, events, err := s.weekInputs()
	if err != nil {
		return st, err
	}
	holds, frozen, err := s.evaluateOverlayHolds(cells, tMap, reqs, events, record)
	if err != nil {
		return st, err
	}
	return holdState{cells: cells, tMap: tMap, events: events, holds: holds, frozen: frozen}, nil
}

// checkOverlayHoldOnApproveTx는 승인 직전(참여 교사 재확인 뒤) 이 일회성 대강·주차 교환이 승인 즉시 반영 보류가 되는지 확인합니다.
//   - 승인된 보강 칸 때문에 보류되면 ErrMakeupSlotConflict(보강을 덮거나 무시하는 변경 거부와 같은 기준)
//   - 동의하지 않은 교사의 수업이라 보류되면 ErrLessonParticipantMismatch
//   - 원수업 없음·행사로 막힘·과목 변경은 기존처럼 승인하고(행사 취소 등으로 나중에 반영될 수 있음) 원장·나이스 도우미에서 보류로 표시합니다.
//
// 이미 승인된 자료는 건드리지 않습니다.
func checkOverlayHoldOnApproveTx(tx *database.TxStore, rq protocol.TimetableChangeRequest) error {
	probe := rq
	probe.Status = protocol.StatusApproved
	dates := overlayHoldDates(probe)
	if len(dates) == 0 {
		return nil
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return fmt.Errorf("시간표 반영 여부를 확인하지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return fmt.Errorf("시간표 반영 여부를 확인하지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("시간표 반영 여부를 확인하지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return fmt.Errorf("시간표 반영 여부를 확인하지 못했습니다: %w", err)
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	withProbe := make([]protocol.TimetableChangeRequest, 0, len(reqs)+1)
	for _, o := range reqs {
		if o.ID != rq.ID {
			withProbe = append(withProbe, o)
		}
	}
	withProbe = append(withProbe, probe)
	holds := map[string]protocol.OverlayHold{}
	var mons []string
	for _, date := range dates {
		if mon, ok := weekdayMonday(date); ok {
			mons = append(mons, mon)
		}
	}
	if len(mons) == 0 {
		return nil
	}
	frozen, err := loadFrozenHoldsTx(tx, reqs) // 다른 승인 건의 확정 보류도 시간표 조회와 같게(overlay_hold_history.go)
	if err != nil {
		return err
	}
	delete(frozen, rq.ID)                                                        // 이번에 승인하는 건은 현재 상태로 판정
	weeks := buildWeeksWith(mons, cells, tMap, withProbe, events, holds, frozen) // 두 주를 함께 만들어 양쪽 판정이 같게(week_engine.go)
	h, held := holds[rq.ID]
	if !held {
		return nil
	}
	msg := fmt.Sprintf("%s %s반 %d교시: %s", h.Date, h.ClassName, h.Period, h.Reason)
	if week := weeks[NormalizeMonday(h.Date)]; week != nil {
		if idx := findEffectiveSlot(week, h.Date, h.ClassName, h.Period); idx >= 0 && isMakeupSlot(week[idx]) {
			return fmt.Errorf("%w: %s. 그 칸은 승인된 보강 수업입니다. 보강을 먼저 조정한 뒤 다시 신청하세요", ErrMakeupSlotConflict, msg)
		}
	}
	if h.Code == protocol.OverlayHoldParticipantMismatch {
		return fmt.Errorf("%w: %s", ErrLessonParticipantMismatch, msg)
	}
	return nil
}

// isMakeupSlot은 주차 시간표 칸이 승인된 보강(빈 교시 추가·수업 대체)으로 채워진 칸인지 판별합니다.
func isMakeupSlot(c protocol.TimetableCell) bool {
	return strings.HasPrefix(c.ID, "makeup-") || strings.Contains(c.ChangeNote, "[시수확보 보충]") || strings.Contains(c.ChangeNote, replaceMakeupNoteTag)
}

// RequestHoldIndex는 승인됐지만 실제 주차 시간표에 반영되지 못한 요청을 다른 모듈(기간 통계·교실보드·내보내기)이
// 원장·나이스 도우미와 같은 기준으로 구분하도록 돌려줍니다.
//   - Held: 집계에서 빼는 보류 건(반영 보류 대강·주차 교환, 적용 보류 보강). 값은 사유입니다.
//   - Review: 지난 날짜라 현재 시간표 기준으로는 보류지만 집계를 유지하는 확인 필요 건(settlePastOverlayHolds)과
//     반영 보류 대강에 연결된 승인 보강(시수 확정 전 확인 필요).
func (s *Service) RequestHoldIndex() (protocol.RequestHoldIndex, error) {
	return s.requestHoldIndex(true)
}

// PublicRequestHoldIndex는 RequestHoldIndex와 같은 기준의 보류 목록을 판정 기록 저장 없이 돌려줍니다.
// 인증 없이 자주 조회하는 공개 교실보드용이며, 기록이 필요하면 간격을 두고 백그라운드 갱신만 예약합니다.
func (s *Service) PublicRequestHoldIndex() (protocol.RequestHoldIndex, error) {
	return s.requestHoldIndex(false)
}

func (s *Service) requestHoldIndex(record bool) (protocol.RequestHoldIndex, error) {
	idx := protocol.RequestHoldIndex{Held: map[string]string{}, Review: map[string]string{}}
	reqs, err := s.ListRequests()
	if err != nil {
		return idx, err
	}
	hasApproved := false
	for _, rq := range reqs {
		if rq.Status == protocol.StatusApproved {
			hasApproved = true
			break
		}
	}
	if !hasApproved {
		return idx, nil
	}
	st, err := s.currentHoldState(reqs, record)
	if err != nil {
		return idx, err
	}
	for id, h := range st.holds {
		if overlayHoldExcluded(h) {
			idx.Held[id] = h.Reason
		} else {
			idx.Review[id] = h.Reason
		}
	}
	for _, mk := range heldLinkedMakeups(reqs, st.holds) { // 보강 자체는 반영됐지만 연결 대강이 보류라 시수 확정 전 확인 필요
		idx.Review[mk.ID] = "연결된 대강이 시간표에 반영 보류되어, 이 보강이 회복할 결손이 확정되지 않았습니다. 시수 확정 전 확인하세요"
	}
	for id := range heldMakeupIDsWith(st.cells, st.tMap, reqs, st.events, st.frozen) {
		delete(idx.Review, id)
		idx.Held[id] = "승인 보강이 실제 주차 시간표에 들어가지 못해 적용 보류 중입니다"
	}
	return idx, nil
}

// RedactNEISHelperItems는 나이스 입력 도우미 항목에서 열람 권한이 없는 사용자에게 비공개 기록(대강 인정 근거·이력,
// 보강 처리·미실시 정정·개별 취소 사유와 처리자)을 변경 목록(RedactSubstitutionCredit)과 같은 기준으로 숨깁니다.
func RedactNEISHelperItems(items []protocol.NEISHelperItem, actorID string, isAdmin bool) {
	reqs := make([]protocol.TimetableChangeRequest, len(items))
	for i := range items {
		reqs[i] = items[i].TimetableChangeRequest
	}
	RedactSubstitutionCredit(reqs, actorID, isAdmin)
	for i := range items {
		items[i].TimetableChangeRequest = reqs[i]
	}
}
