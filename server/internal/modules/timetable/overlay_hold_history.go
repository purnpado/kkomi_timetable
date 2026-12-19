package timetable

import (
	"fmt"
	"log"
	"runtime/debug"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 반영 보류 판정 기록(overlay_hold_history)
//
// 보류 판정(overlay_hold.go)은 늘 "현재" 정규 시간표·요청·행사로 다시 계산합니다. 그래서 기록이 없으면
//   - 미래에 이미 보류였던 대강·교환이 날짜가 지난 뒤에는 '지난 날짜 확인 필요'로 바뀌어 집계(실적)로 되돌아가고,
//   - 날짜가 지난 뒤 정규 시간표를 고치면 당시 보류였던 건이 반영된 것처럼 보입니다.
// 이를 막기 위해 서버는 날짜가 지나기 전(오늘 포함) 각 반영 날짜의 판정(반영·보류, 사유)을 기록하고, 날짜가 지나면 그 날짜 판정을 고정합니다.
//   - 지난 날짜 판정이 보류로 기록된 요청: 현재 상태와 관계없이 보류 유지(주차 교환은 남은 쪽도 반영하지 않음, week_engine.go frozen).
//   - 지난 날짜 판정이 반영으로 기록됐는데 지금은 보류로 계산되는 요청: 당시 반영 기록이 있으므로 집계는 유지하고 확인 필요(PastReview).
//   - 기록이 없는 지난 날짜 건(이 기능 이전 자료): 당시 상태를 알 수 없어 기존처럼 집계 유지 + 확인 필요(HistoryMissing).
//   - 주차 교환의 한쪽 날짜만 지난 건: 남은 쪽은 시간표에 반영하지 않으므로 교실보드·통계와 맞게 집계에서 빼고 지난 쪽 확인 필요(PartialPast).
// 기록은 시간표 관련 도메인 이벤트(승인·정규 시간표·행사·교사 변경 등) 직후(백그라운드)와 원장·나이스 도우미·보류 목록 조회 때 갱신합니다.
// 기록으로 확정된 보류(frozen)는 시간표 조회뿐 아니라 교환 후보·결근 대책·보강 후보·예상 시수·승인 검증·보강 취소 검사·참여 교사 확인 등
// 모든 주차 계산에 같은 기준으로 넘깁니다(buildEffectiveWeekCells·buildWeeksWith의 frozen 인자, 트랜잭션 안은 loadFrozenHoldsTx).
// 한계: 서버가 꺼져 있는 등으로 날짜 전 마지막 변경 뒤 한 번도 판정하지 못한 건은 기록이 없거나 그 이전 판정 기준입니다.

const overlayHoldHistoryCollection = "overlay_hold_history"

// overlayRecordedHoldNote는 판정 기록으로 보류를 유지한 대강 칸 표시입니다.
const overlayRecordedHoldNote = "[대강 미반영·보류 기록 유지]"

// overlayHoldSide는 요청 1건의 반영 날짜 1개에 대한 마지막 판정입니다.
type overlayHoldSide struct {
	Held       bool   `json:"held"`
	Code       string `json:"code,omitempty"`
	Reason     string `json:"reason,omitempty"`
	ObservedOn string `json:"observedOn"` // 이 판정이 처음 기록된 날짜(판정이 바뀔 때마다 갱신)
}

// overlayHoldRecord는 요청 1건의 날짜별 판정 기록입니다(ID = 요청 ID).
type overlayHoldRecord struct {
	ID        string                     `json:"id"`
	Sides     map[string]overlayHoldSide `json:"sides"`
	UpdatedAt string                     `json:"updatedAt"`
}

// validHoldDates는 보류 판정 대상 요청의 평일 반영 날짜입니다(주말·날짜 오류 제외).
func validHoldDates(rq protocol.TimetableChangeRequest) []string {
	var out []string
	for _, d := range overlayHoldDates(rq) {
		if _, ok := weekdayMonday(d); ok {
			out = append(out, strings.TrimSpace(d))
		}
	}
	return out
}

func overlayHoldKind(rq protocol.TimetableChangeRequest) string {
	if rq.RequestType == "CROSS_WEEK_SWAP" {
		return protocol.OverlayHoldKindCrossWeekSwap
	}
	return protocol.OverlayHoldKindSubstitution
}

// baseHoldReason은 사유 코드의 기본 안내 문구입니다(덧붙인 확인 문구 없이 기록).
func baseHoldReason(kind, code string) string {
	if kind == protocol.OverlayHoldKindCrossWeekSwap {
		return crossWeekSwapHoldReasons[code]
	}
	return substitutionHoldReasons[code]
}

// frozenHoldsFrom은 지난 반영 날짜의 판정이 보류로 기록된 승인 요청을 돌려줍니다(날짜가 지나도 보류 유지).
func frozenHoldsFrom(reqs []protocol.TimetableChangeRequest, hist map[string]overlayHoldRecord, today string) map[string]protocol.OverlayHold {
	out := map[string]protocol.OverlayHold{}
	for _, rq := range reqs {
		rec, ok := hist[rq.ID]
		if !ok {
			continue
		}
		for _, d := range validHoldDates(rq) {
			side, ok := rec.Sides[d]
			if d >= today || !ok || !side.Held {
				continue
			}
			cell := rq.SourceCell
			if rq.RequestType == "CROSS_WEEK_SWAP" && d != strings.TrimSpace(rq.SourceDate) {
				cell = rq.TargetCell
			}
			out[rq.ID] = protocol.OverlayHold{RequestID: rq.ID, RequestType: rq.RequestType, Kind: overlayHoldKind(rq), Code: side.Code,
				Reason: side.Reason + fmt.Sprintf(" · %s 판정 기록 기준으로 보류를 유지합니다(날짜가 지나도 실적으로 되돌리지 않음)", side.ObservedOn),
				Date:   d, ClassName: cell.ClassName, Period: cell.Period, Recorded: true, RecordedOn: side.ObservedOn}
			break
		}
	}
	return out
}

// applyFrozenHold는 판정 기록으로 보류가 확정된 요청의 칸을 바꾸지 않고 미반영 표시와 보류만 남깁니다.
func (e *weekEngine) applyFrozenHold(rq protocol.TimetableChangeRequest, h protocol.OverlayHold) {
	if rq.RequestType == "CROSS_WEEK_SWAP" {
		for _, sd := range []swapSide{e.swapSide(rq.SourceDate, rq.SourceCell), e.swapSide(rq.TargetDate, rq.TargetCell)} {
			if sd.found {
				appendOverlayNote(&e.weeks[sd.mon][sd.idx], crossWeekSwapHoldNote)
				if sd.date == h.Date {
					h.ActualTeacherIDs = protocol.AllCellTeachers(sd.slot)
				}
			}
		}
	} else {
		date := strings.TrimSpace(rq.TargetDate)
		if date == "" {
			date = strings.TrimSpace(rq.SourceDate)
		}
		if mon, ok := e.weekFor(date); ok {
			if idx := findEffectiveSlotByReq(e.weeks[mon], date, rq); idx >= 0 {
				appendOverlayNote(&e.weeks[mon][idx], overlayRecordedHoldNote)
				h.ActualTeacherIDs = protocol.AllCellTeachers(e.weeks[mon][idx])
			}
		}
	}
	if e.holds != nil {
		e.holds[rq.ID] = h
	}
}

// settlePastOverlayHolds는 현재 계산으로 보류인(판정 기록으로 확정되지 않은) 건 중 날짜가 지난 쪽이 있는 건을 기록에 따라 정리합니다.
// hist가 nil이면 모든 지난 날짜를 기록 없음으로 봅니다.
func settlePastOverlayHolds(holds map[string]protocol.OverlayHold, reqs []protocol.TimetableChangeRequest, hist map[string]overlayHoldRecord, today string) {
	if len(holds) == 0 {
		return
	}
	for _, rq := range reqs {
		h, ok := holds[rq.ID]
		if !ok || h.Recorded {
			continue
		}
		var past, future int
		missing, lastSeen := false, ""
		for _, d := range validHoldDates(rq) {
			if d >= today {
				future++
				continue
			}
			past++
			side, has := hist[rq.ID].Sides[d]
			if !has {
				missing = true
			} else if side.ObservedOn > lastSeen {
				lastSeen = side.ObservedOn
			}
		}
		if past == 0 {
			continue
		}
		switch {
		case future > 0: // 한쪽 날짜만 지난 주차 교환: 남은 쪽은 반영하지 않으므로 집계에서 빼고 지난 쪽 확인
			h.PartialPast, h.HistoryMissing = true, missing
			h.Reason += " · 한쪽 날짜는 이미 지났습니다. 남은 쪽은 시간표에 반영하지 않아 집계에서 뺐으니 지난 쪽의 실제 실시 여부를 확인하세요"
		case h.Code == protocol.OverlayHoldSourceBlocked:
			continue // 행사·휴업일로 막힌 건은 그 날짜 자체의 일정이라 지난 날짜여도 보류
		case missing:
			h.PastReview, h.HistoryMissing = true, true
			h.Reason += " · 날짜가 지난 건이라 현재 시간표 기준 판정입니다(당시 판정 기록 없음). 실제 실시 여부를 확인하세요(집계는 기존대로 유지)"
		default:
			h.PastReview, h.Recorded, h.RecordedOn = true, true, lastSeen
			h.Reason += " · 날짜 전에는 반영된 것으로 기록되어 있어 집계는 유지합니다. 이후 시간표 변경으로 현재 기준 미반영이니 실제 실시 여부를 확인하세요"
		}
		holds[rq.ID] = h
	}
}

// overlayHoldHistoryUpdates는 오늘 이후(오늘 포함) 반영 날짜의 판정이 기록과 다르거나 기록이 없는 요청의 새 기록을 돌려줍니다.
// holds는 시간표 엔진 기준 보류(판정 기록으로 확정된 보류 포함)입니다.
func overlayHoldHistoryUpdates(reqs []protocol.TimetableChangeRequest, holds map[string]protocol.OverlayHold,
	hist map[string]overlayHoldRecord, today, now string) []overlayHoldRecord {
	var out []overlayHoldRecord
	for _, rq := range reqs {
		dates := validHoldDates(rq)
		if len(dates) == 0 {
			continue
		}
		h, held := holds[rq.ID]
		rec := overlayHoldRecord{ID: rq.ID, Sides: map[string]overlayHoldSide{}}
		for d, side := range hist[rq.ID].Sides {
			rec.Sides[d] = side
		}
		changed := false
		for _, d := range dates {
			if d < today {
				continue // 지난 날짜 판정은 고정
			}
			want := overlayHoldSide{Held: held, ObservedOn: today}
			if held {
				want.Code, want.Reason = h.Code, baseHoldReason(overlayHoldKind(rq), h.Code)
			}
			if old, ok := rec.Sides[d]; ok && old.Held == want.Held && old.Code == want.Code {
				continue
			}
			rec.Sides[d] = want
			changed = true
		}
		if changed {
			rec.UpdatedAt = now
			out = append(out, rec)
		}
	}
	return out
}

// loadOverlayHoldHistory는 저장된 판정 기록을 요청 ID별로 불러옵니다.
func (s *Service) loadOverlayHoldHistory() (map[string]overlayHoldRecord, error) {
	list, err := database.LoadCollection[overlayHoldRecord](s.store, overlayHoldHistoryCollection)
	if err != nil {
		return nil, fmt.Errorf("반영 보류 판정 기록을 불러오지 못했습니다: %w", err)
	}
	out := make(map[string]overlayHoldRecord, len(list))
	for _, r := range list {
		out[r.ID] = r
	}
	return out, nil
}

// loadFrozenHolds는 주차 시간표를 그릴 때 쓸, 판정 기록으로 보류가 확정된 요청입니다(읽기 전용, 기록 쓰기 없음).
func (s *Service) loadFrozenHolds(reqs []protocol.TimetableChangeRequest) (map[string]protocol.OverlayHold, error) {
	hist, err := s.loadOverlayHoldHistory()
	if err != nil {
		return nil, err
	}
	return frozenHoldsFrom(reqs, hist, todayDate()), nil
}

// loadFrozenHoldsTx는 트랜잭션 안(승인·취소·신청 검증)에서 같은 기준의 확정 보류를 읽습니다(읽기 전용).
// Store.WithTx가 저장소 잠금을 쥐고 있으므로 반드시 트랜잭션 조회를 씁니다(교착 방지).
func loadFrozenHoldsTx(tx *database.TxStore, reqs []protocol.TimetableChangeRequest) (map[string]protocol.OverlayHold, error) {
	list, err := database.LoadCollectionTx[overlayHoldRecord](tx, overlayHoldHistoryCollection)
	if err != nil {
		return nil, fmt.Errorf("반영 보류 판정 기록을 불러오지 못했습니다: %w", err)
	}
	hist := make(map[string]overlayHoldRecord, len(list))
	for _, r := range list {
		hist[r.ID] = r
	}
	return frozenHoldsFrom(reqs, hist, todayDate()), nil
}

// evaluateOverlayHolds는 판정 기록을 반영해 넘겨받은 자료 기준 보류 건을 계산하고, 오늘 이후 날짜의 판정을 기록합니다.
// 돌려주는 frozen은 같은 기준으로 다른 주차 계산(보강 적용 보류 등)에 넘길 확정 보류입니다.
// 기록은 넘겨받은 자료가 아니라 잠금 안에서 다시 읽은 최신 자료로 계산합니다(오래된 조회가 최신 판정을 덮어쓰지 않게).
// 기록 저장 실패는 조회를 막지 않고 로그만 남깁니다(계산 결과는 기존 기록 기준으로 정확하고, 다음 조회·이벤트 때 다시 기록).
func (s *Service) evaluateOverlayHolds(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher,
	reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent) (holds, frozen map[string]protocol.OverlayHold, err error) {
	s.holdMu.Lock()
	defer s.holdMu.Unlock()
	hist, err := s.loadOverlayHoldHistory()
	if err != nil {
		return nil, nil, err
	}
	today := todayDate()
	frozen = frozenHoldsFrom(reqs, hist, today)
	holds = overlayHoldsWith(cells, tMap, reqs, events, hist, frozen, today)
	if rErr := s.recordOverlayHoldHistoryLocked(hist); rErr != nil {
		log.Printf("[시간표] 반영 보류 판정 기록 저장 실패(조회는 계속): %v", rErr)
	}
	return holds, frozen, nil
}

// recordOverlayHoldHistoryLocked는 holdMu를 쥔 상태에서 최신 시간표·교사·요청·행사를 다시 읽어 판정 기록을 갱신합니다.
// 바뀐 기록은 한 트랜잭션으로 저장합니다(일부만 저장되는 것 방지).
func (s *Service) recordOverlayHoldHistoryLocked(hist map[string]overlayHoldRecord) error {
	cells, err := s.ListCells()
	if err != nil {
		return fmt.Errorf("시간표를 불러오지 못했습니다: %w", err)
	}
	tMap, reqs, events, err := s.weekInputs()
	if err != nil {
		return err
	}
	today := todayDate()
	frozen := frozenHoldsFrom(reqs, hist, today)
	holds := overlayHoldsWith(cells, tMap, reqs, events, hist, frozen, today)
	updates := overlayHoldHistoryUpdates(reqs, holds, hist, today, currentTime().Format("2006-01-02 15:04:05"))
	if len(updates) == 0 {
		return nil
	}
	return s.store.WithTx(func(tx *database.TxStore) error {
		for _, rec := range updates {
			if sErr := tx.SaveRecord(overlayHoldHistoryCollection, rec.ID, rec); sErr != nil {
				return fmt.Errorf("반영 보류 판정 기록을 저장하지 못했습니다: %w", sErr)
			}
		}
		return nil
	})
}

// weekInputs는 주차 시간표 계산에 필요한 교사·요청·행사를 불러옵니다. 하나라도 실패하면 오류입니다
// (행사·교사를 못 읽은 채 계산하면 막힌 칸·동의 대상 판정이 정상 반영으로 잘못 나옵니다).
func (s *Service) weekInputs() (map[string]protocol.Teacher, []protocol.TimetableChangeRequest, []protocol.SchoolEvent, error) {
	teachers, err := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	if err != nil {
		return nil, nil, nil, fmt.Errorf("교사 목록을 불러오지 못했습니다: %w", err)
	}
	reqs, err := s.ListRequests()
	if err != nil {
		return nil, nil, nil, fmt.Errorf("변경 요청 목록을 불러오지 못했습니다: %w", err)
	}
	events, err := database.LoadCollection[protocol.SchoolEvent](s.store, "school_events")
	if err != nil {
		return nil, nil, nil, fmt.Errorf("학교 행사 목록을 불러오지 못했습니다: %w", err)
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	return tMap, reqs, events, nil
}

// refreshOverlayHoldHistory는 시간표 관련 도메인 이벤트 직후 판정 기록 갱신을 예약합니다.
// 이벤트 버스는 구독자를 발행한 요청의 고루틴에서 바로 부르므로, 여기서 직접 DB를 읽으면
//   - 발행이 Store.WithTx 안에서 일어날 때 저장소 잠금을 다시 잡으려다 교착하고,
//   - 승인 응답이 전체 주차 재계산만큼 늦어집니다.
// 그래서 백그라운드 고루틴 하나로 미루고, 실행 전 들어온 이벤트는 한 번으로 합칩니다(실행 시작 뒤 들어온 이벤트는 다음 실행 예약).
// 실행은 커밋 뒤 저장소 잠금을 얻은 다음 최신 자료를 읽으므로 발행 시점과 관계없이 확정 자료 기준입니다.
// 실패는 로그만 남기며 다음 이벤트나 원장·나이스 도우미·보류 목록 조회 때 다시 기록합니다.
func (s *Service) refreshOverlayHoldHistory(protocol.DomainEvent) {
	if !s.holdRefreshQueued.CompareAndSwap(false, true) {
		return // 이미 예약된 실행이 최신 자료로 함께 기록
	}
	s.holdRefreshWG.Add(1)
	go func() {
		defer s.holdRefreshWG.Done()
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[시간표] 반영 보류 판정 기록 갱신 중 패닉 복구: %v\n%s", r, debug.Stack())
			}
		}()
		s.holdMu.Lock()
		defer s.holdMu.Unlock()
		s.holdRefreshQueued.Store(false)
		if s.store == nil || s.store.Closed() {
			return // 종료 중(저장소 닫힘): 다음 시작 뒤 조회·이벤트 때 다시 기록
		} // 이 뒤의 이벤트는 새 실행을 예약(이번 실행은 지금부터 자료를 읽음)
		hist, err := s.loadOverlayHoldHistory()
		if err == nil {
			err = s.recordOverlayHoldHistoryLocked(hist)
		}
		if err != nil {
			log.Printf("[시간표] 반영 보류 판정 기록 갱신 실패(%s): %v", time.Now().Format("15:04:05"), err)
		}
	}()
}

// WaitOverlayHoldRefresh는 예약된 판정 기록 갱신이 모두 끝날 때까지 기다립니다(테스트·종료 처리용).
func (s *Service) WaitOverlayHoldRefresh() { s.holdRefreshWG.Wait() }

// overlayHoldRefreshEvents는 반영 보류 판정을 바꿀 수 있는 도메인 이벤트입니다.
var overlayHoldRefreshEvents = []protocol.EventType{
	protocol.EventTimetableApproved, protocol.EventTimetableCellsUpdated, protocol.EventSchoolEventPublished,
	protocol.EventSchoolEventDeleted, protocol.EventTeacherUpdated, protocol.EventMakeupCancelled,
	protocol.EventMakeupRescheduled, protocol.EventMakeupNotHeldCorrected, protocol.EventSystemRestored,
}
