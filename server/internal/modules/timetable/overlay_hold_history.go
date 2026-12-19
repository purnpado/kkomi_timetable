package timetable

import (
	"fmt"
	"strings"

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
// 당일 전환: 반영 날짜 당일에 '반영' 기록이 '보류'로 바뀐 쪽(정규 시간표·교사 변경 등)은 이미 수업을 실시한 뒤였을 수 있습니다.
// 이런 쪽은 AppliedSameDay로 표시해 날짜가 지나도 확정 보류(frozen, 실제 미실시)로 보지 않고, 현재 계산이 보류면 집계 유지 + 확인 필요로 둡니다.
// 기록 없이 당일 처음 보류로 판정된 쪽(전날까지 승인된 건)도 당일 이전 상태를 알 수 없어 같은 기준입니다.
// 기록 쓰기는 overlay_hold_record.go: 저장 트랜잭션 안에서 최신 자료·이력으로 다시 계산해(복원·초기화와 겹친 오래된 계산이 덮어쓰지 않게)
// 바뀐 오늘 이후 날짜만 저장하고, 계산 중 날짜가 바뀌면(자정) 저장하지 않습니다.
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
	// AppliedSameDay는 반영 날짜 당일에 반영→보류로 바뀌었거나 당일 처음 보류로 기록된 쪽입니다(그날 이미 실시했을 수 있음).
	// 날짜가 지나도 확정 보류로 쓰지 않고 확인 필요로 둡니다.
	AppliedSameDay bool `json:"appliedSameDay,omitempty"`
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
			if d >= today || !ok || !side.Held || side.AppliedSameDay {
				continue // 당일 반영 뒤 보류로 바뀐 쪽은 실제 미실시로 확정하지 않음(settlePastOverlayHolds에서 확인 필요)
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
		missing, sameDay, lastSeen := false, false, ""
		for _, d := range validHoldDates(rq) {
			if d >= today {
				future++
				continue
			}
			past++
			side, has := hist[rq.ID].Sides[d]
			if !has {
				missing = true
				continue
			}
			if side.Held && side.AppliedSameDay {
				sameDay = true
			}
			if side.ObservedOn > lastSeen {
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
		case sameDay: // 당일 반영 기록 뒤 보류로 바뀜: 이미 실시했을 수 있어 미실시로 확정하지 않음(행사로 막힌 경우 포함)
			h.PastReview, h.Recorded, h.RecordedOn, h.HistoryMissing = true, true, lastSeen, missing
			h.Reason += " · 반영 날짜 당일에 반영 기록 뒤 보류로 바뀌어 이미 수업을 실시했을 수 있습니다. 실제 미실시로 확정하지 않고 집계를 유지하니 실제 실시 여부를 확인하세요"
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
			old, hasOld := rec.Sides[d]
			if held {
				want.Code, want.Reason = h.Code, baseHoldReason(overlayHoldKind(rq), h.Code)
				// 당일 전환: 반영 기록이 당일 보류로 바뀌었거나(이미 실시했을 수 있음), 전날까지 승인된 건이 기록 없이 당일 처음 보류로 판정됨
				want.AppliedSameDay = d == today && ((hasOld && (!old.Held || old.AppliedSameDay)) || (!hasOld && committedBefore(rq, today)))
			}
			if hasOld && old.Held == want.Held && old.Code == want.Code && old.AppliedSameDay == want.AppliedSameDay {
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

// committedBefore는 요청이 today 이전에 승인(확정)됐는지 봅니다(승인 시각이 없으면 등록 시각, 둘 다 없으면 이전으로 봄).
func committedBefore(rq protocol.TimetableChangeRequest, today string) bool {
	at := strings.TrimSpace(rq.CommittedAt)
	if at == "" {
		at = strings.TrimSpace(rq.CreatedAt)
	}
	if len(at) < 10 {
		return true
	}
	return at[:10] < today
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
	hist, err := loadOverlayHoldHistoryTx(tx)
	if err != nil {
		return nil, err
	}
	return frozenHoldsFrom(reqs, hist, todayDate()), nil
}

// loadOverlayHoldHistoryTx는 트랜잭션 안에서 판정 기록을 요청 ID별로 읽습니다(읽기 전용).
func loadOverlayHoldHistoryTx(tx *database.TxStore) (map[string]overlayHoldRecord, error) {
	list, err := database.LoadCollectionTx[overlayHoldRecord](tx, overlayHoldHistoryCollection)
	if err != nil {
		return nil, fmt.Errorf("반영 보류 판정 기록을 불러오지 못했습니다: %w", err)
	}
	hist := make(map[string]overlayHoldRecord, len(list))
	for _, r := range list {
		hist[r.ID] = r
	}
	return hist, nil
}
