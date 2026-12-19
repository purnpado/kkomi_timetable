package timetable

import (
	"errors"
	"fmt"
	"log"
	"runtime/debug"
	"sort"
	"sync"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 반영 보류 판정 기록 쓰기(overlay_hold_history.go의 기록을 언제·어떻게 저장하는지)
//
//   - 조회 경로(원장·나이스 도우미·보류 목록)는 넘겨받은 자료로 판정만 하고, 오늘 이후 날짜 판정이 기록과 다를 때만 저장 단계로 갑니다.
//     공개 교실보드처럼 인증 없이 자주 부르는 조회는 저장하지 않고 백그라운드 갱신만 예약합니다(간격 제한, 쓰기·재계산 부하 방지).
//   - 저장은 Store.WithTx 안에서 시간표·교사·요청·행사·판정 기록을 모두 다시 읽어 다시 계산한 결과만 씁니다.
//     백업 복원·시스템 초기화·준비실 승격도 같은 저장소 잠금·트랜잭션으로 돌아가므로, 그 전에 시작한 오래된 계산이
//     복원·초기화된 이력(과거 판정)을 덮어쓰거나 사라진 요청의 기록을 되살리지 않습니다.
//   - 저장 직전 날짜를 다시 확인해 계산 중 자정이 지나면 저장하지 않고 다시 계산합니다(지난 날짜가 된 쪽을 오늘 판정으로 덮어쓰지 않게).
//   - 서버 종료(StopOverlayHoldRefresh) 뒤에는 새 갱신을 예약하지 않고 진행 중 갱신만 마칩니다.

// errHoldDayChanged는 저장 트랜잭션 안에서 계산하는 동안 날짜가 바뀌었음을 뜻합니다(저장 취소 후 다시 계산).
var errHoldDayChanged = errors.New("판정 중 날짜가 바뀌어 기록을 저장하지 않았습니다")

// publicHoldNudgeInterval은 공개 조회가 백그라운드 판정 기록 갱신을 예약하는 최소 간격입니다.
const publicHoldNudgeInterval = 30 * time.Second

// evaluateOverlayHolds는 판정 기록을 반영해 넘겨받은 자료 기준 보류 건을 계산합니다.
// 돌려주는 frozen은 같은 기준으로 다른 주차 계산(보강 적용 보류 등)에 넘길 확정 보류입니다.
// 오늘 이후 날짜의 판정이 기록과 다를 때만 record=true면 바로(트랜잭션 안 재계산으로) 저장하고, false면 백그라운드 갱신을 예약합니다.
// 기록 저장 실패는 조회를 막지 않고 로그만 남깁니다(지난 날짜 판정은 저장과 무관해 계산 결과는 정확하고, 다음 조회·이벤트 때 다시 기록).
func (s *Service) evaluateOverlayHolds(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher,
	reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, record bool) (holds, frozen map[string]protocol.OverlayHold, err error) {
	hist, err := s.loadOverlayHoldHistory()
	if err != nil {
		return nil, nil, err
	}
	today := todayDate()
	frozen = frozenHoldsFrom(reqs, hist, today)
	holds = overlayHoldsWith(cells, tMap, reqs, events, hist, frozen, today)
	if len(overlayHoldHistoryUpdates(reqs, holds, hist, today, "")) == 0 {
		return holds, frozen, nil // 기록과 같음: 쓰기·재계산 없음
	}
	if !record {
		s.nudgeOverlayHoldRefresh()
		return holds, frozen, nil
	}
	s.holdMu.Lock()
	defer s.holdMu.Unlock()
	if rErr := s.recordOverlayHoldHistoryLocked(); rErr != nil {
		log.Printf("[시간표] 반영 보류 판정 기록 저장 실패(조회는 계속): %v", rErr)
	}
	return holds, frozen, nil
}

// recordOverlayHoldHistoryLocked는 holdMu를 쥔 상태에서 판정 기록을 갱신합니다.
// 트랜잭션 밖에서 먼저 계산해 바뀐 기록이 없으면 저장소 잠금을 잡지 않고, 있으면 트랜잭션 안에서 최신 자료로 다시 계산해 저장합니다.
func (s *Service) recordOverlayHoldHistoryLocked() error {
	if !s.overlayHoldNeedsRecord() {
		return nil
	}
	runHoldHook(func(h holdHooks) func() { return h.beforeTx })
	var err error
	for attempt := 0; attempt < 2; attempt++ {
		if err = s.store.WithTx(saveOverlayHoldHistoryTx); !errors.Is(err, errHoldDayChanged) {
			return err
		}
	}
	return err
}

// overlayHoldNeedsRecord는 현재 저장 자료 기준으로 저장할 판정 기록이 있는지 미리 봅니다(읽기 전용).
// 읽기 실패면 트랜잭션 안에서 다시 확인하도록 true를 돌려줍니다.
func (s *Service) overlayHoldNeedsRecord() bool {
	cells, err := s.ListCells()
	if err != nil {
		return true
	}
	tMap, reqs, events, err := s.weekInputs()
	if err != nil {
		return true
	}
	hist, err := s.loadOverlayHoldHistory()
	if err != nil {
		return true
	}
	today := todayDate()
	holds := overlayHoldsWith(cells, tMap, reqs, events, hist, frozenHoldsFrom(reqs, hist, today), today)
	return len(overlayHoldHistoryUpdates(reqs, holds, hist, today, "")) > 0
}

// saveOverlayHoldHistoryTx는 트랜잭션 안에서 최신 시간표·교사·요청·행사·판정 기록을 읽어 다시 계산하고 바뀐 기록만 저장합니다.
// 다른 쓰기(복원·초기화·승인)와 같은 저장소 잠금 안이므로 저장하는 기록은 항상 커밋 시점 자료와 맞습니다.
func saveOverlayHoldHistoryTx(tx *database.TxStore) error {
	today := todayDate()
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return fmt.Errorf("시간표를 불러오지 못했습니다: %w", err)
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return fmt.Errorf("교사 목록을 불러오지 못했습니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("변경 요청 목록을 불러오지 못했습니다: %w", err)
	}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return fmt.Errorf("학교 행사 목록을 불러오지 못했습니다: %w", err)
	}
	list, err := database.LoadCollectionTx[overlayHoldRecord](tx, overlayHoldHistoryCollection)
	if err != nil {
		return fmt.Errorf("반영 보류 판정 기록을 불러오지 못했습니다: %w", err)
	}
	sort.Slice(reqs, func(i, j int) bool { return reqs[i].CreatedAt > reqs[j].CreatedAt }) // ListRequests와 같은 순서
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	hist := make(map[string]overlayHoldRecord, len(list))
	for _, r := range list {
		hist[r.ID] = r
	}
	holds := overlayHoldsWith(cells, tMap, reqs, events, hist, frozenHoldsFrom(reqs, hist, today), today)
	updates := overlayHoldHistoryUpdates(reqs, holds, hist, today, currentTime().Format("2006-01-02 15:04:05"))
	if len(updates) == 0 {
		return nil
	}
	runHoldHook(func(h holdHooks) func() { return h.beforeSave })
	if todayDate() != today {
		return errHoldDayChanged // 자정 경과: 지난 날짜가 된 쪽을 어제 기준 판정으로 저장하지 않음
	}
	for _, rec := range updates {
		if sErr := tx.SaveRecord(overlayHoldHistoryCollection, rec.ID, rec); sErr != nil {
			return fmt.Errorf("반영 보류 판정 기록을 저장하지 못했습니다: %w", sErr)
		}
	}
	return nil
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
//
// 그래서 백그라운드 고루틴 하나로 미루고, 실행 전 들어온 이벤트는 한 번으로 합칩니다(실행 시작 뒤 들어온 이벤트는 다음 실행 예약).
// 실행은 커밋 뒤 저장소 잠금을 얻은 다음 최신 자료를 읽으므로 발행 시점과 관계없이 확정 자료 기준입니다.
// 실패는 로그만 남기며 다음 이벤트나 원장·나이스 도우미·보류 목록 조회 때 다시 기록합니다.
func (s *Service) refreshOverlayHoldHistory(protocol.DomainEvent) { s.scheduleOverlayHoldRefresh() }

// scheduleOverlayHoldRefresh는 백그라운드 판정 기록 갱신을 예약합니다(종료 뒤에는 예약하지 않음).
func (s *Service) scheduleOverlayHoldRefresh() {
	s.holdSchedMu.Lock()
	if s.holdStopping || !s.holdRefreshQueued.CompareAndSwap(false, true) {
		s.holdSchedMu.Unlock()
		return // 종료 중이거나 이미 예약된 실행이 최신 자료로 함께 기록
	}
	s.holdRefreshWG.Add(1) // 예약 잠금 안에서 더해 StopOverlayHoldRefresh의 Wait와 겹치지 않게 함
	s.holdSchedMu.Unlock()
	go func() {
		defer s.holdRefreshWG.Done()
		defer func() {
			if r := recover(); r != nil {
				log.Printf("[시간표] 반영 보류 판정 기록 갱신 중 패닉 복구: %v\n%s", r, debug.Stack())
			}
		}()
		s.holdMu.Lock()
		defer s.holdMu.Unlock()
		s.holdRefreshQueued.Store(false) // 이 뒤의 이벤트는 새 실행을 예약(이번 실행은 지금부터 자료를 읽음)
		if s.overlayHoldStopping() || s.store == nil || s.store.Closed() {
			return // 종료 중(저장소 닫힘): 다음 시작 뒤 조회·이벤트 때 다시 기록
		}
		if err := s.recordOverlayHoldHistoryLocked(); err != nil {
			log.Printf("[시간표] 반영 보류 판정 기록 갱신 실패(%s): %v", time.Now().Format("15:04:05"), err)
		}
	}()
}

// nudgeOverlayHoldRefresh는 공개 조회에서 기록이 필요할 때 간격을 두고 백그라운드 갱신만 예약합니다.
func (s *Service) nudgeOverlayHoldRefresh() {
	now := time.Now().UnixNano()
	last := s.holdNudgeAt.Load()
	if last != 0 && now-last < int64(publicHoldNudgeInterval) {
		return
	}
	if s.holdNudgeAt.CompareAndSwap(last, now) {
		s.scheduleOverlayHoldRefresh()
	}
}

func (s *Service) overlayHoldStopping() bool {
	s.holdSchedMu.Lock()
	defer s.holdSchedMu.Unlock()
	return s.holdStopping
}

// WaitOverlayHoldRefresh는 예약된 판정 기록 갱신이 모두 끝날 때까지 기다립니다(테스트용).
func (s *Service) WaitOverlayHoldRefresh() { s.holdRefreshWG.Wait() }

// StopOverlayHoldRefresh는 서버 종료 때 새 판정 기록 갱신 예약을 막고 진행 중 갱신이 끝나기를 timeout까지 기다립니다.
// 저장소를 닫기 전에 불러 갱신이 닫힌 저장소에 쓰다 실패하거나 종료를 늦추지 않게 합니다. 시간 안에 끝나면 true입니다.
func (s *Service) StopOverlayHoldRefresh(timeout time.Duration) bool {
	s.holdSchedMu.Lock()
	s.holdStopping = true
	s.holdSchedMu.Unlock()
	done := make(chan struct{})
	go func() {
		s.holdRefreshWG.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-time.After(timeout):
		return false
	}
}

// overlayHoldRefreshEvents는 반영 보류 판정을 바꿀 수 있는 도메인 이벤트입니다.
// TimetableRejected는 대강 인정·정책 변경에 따른 연결 보강 취소 알림도 이 형식으로 나가므로 포함합니다(바뀐 판정이 없으면 쓰기 없음).
var overlayHoldRefreshEvents = []protocol.EventType{
	protocol.EventTimetableApproved, protocol.EventTimetableRejected, protocol.EventTimetableCellsUpdated, protocol.EventSchoolEventPublished,
	protocol.EventSchoolEventDeleted, protocol.EventTeacherUpdated, protocol.EventMakeupCancelled,
	protocol.EventMakeupRescheduled, protocol.EventMakeupNotHeldCorrected, protocol.EventMakeupSourceConfirmed,
	protocol.EventSubstitutionCreditChanged, protocol.EventSystemRestored, protocol.EventSystemReset,
}

// holdHooks는 테스트에서 기록 저장 단계 사이에 복원·자정 경과를 끼워 넣는 지점입니다(운영에서는 비어 있음).
type holdHooks struct{ beforeTx, beforeSave func() }

var (
	holdHookMu sync.RWMutex
	holdHook   holdHooks
)

func runHoldHook(pick func(holdHooks) func()) {
	holdHookMu.RLock()
	fn := pick(holdHook)
	holdHookMu.RUnlock()
	if fn != nil {
		fn()
	}
}

// SetOverlayHoldRecordHooksForTest는 테스트 전용으로 판정 기록 저장 트랜잭션 직전(beforeTx, 저장소 잠금 밖)과
// 트랜잭션 안 재계산 뒤 저장 직전(beforeSave, 저장소 잠금 안이므로 DB 쓰기 금지)에 부를 함수를 정합니다.
func SetOverlayHoldRecordHooksForTest(beforeTx, beforeSave func()) (restore func()) {
	holdHookMu.Lock()
	prev := holdHook
	holdHook = holdHooks{beforeTx: beforeTx, beforeSave: beforeSave}
	holdHookMu.Unlock()
	return func() {
		holdHookMu.Lock()
		holdHook = prev
		holdHookMu.Unlock()
	}
}
