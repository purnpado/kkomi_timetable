package timetable

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 자동 출장 대강의 원천 해석과 철회 기록(auto_trip_sync.go에서 사용)
//
// 철회·재발행 정책
//   - 출장 교사(신청자)나 일과계가 자동 출장 대기 건을 신청 취소(DELETE /api/timetable/requests)하면 요청은 예전처럼 지우되,
//     같은 트랜잭션에서 그 발생분(원천·날짜·교사·칸)의 철회 기록(auto_trip_withdrawals)과 감사 로그를 남깁니다.
//   - 철회 기록이 있는 발생분은 행사·공고 제목 수정 등 재발행 동기화가 다시 만들지 않습니다(같은 ID 부활 금지).
//     날짜·교사·칸이 바뀐 다른 발생분은 철회 기록과 무관하게 새로 만듭니다.
//   - 다시 필요하면 일과계가 사유와 함께 재발행(POST /api/timetable/auto-trip-withdrawals/reissue)합니다. 새 대기 건은
//     철회된 ID를 다시 쓰지 않는 새 ID(-vN)로 만들며 동의는 새로 받습니다(철회 전 동의 기록은 이어받지 않음).
//     출장 교사가 직접 다시 신청하려면 일반 대강 신청을 씁니다.
//   - 철회 기록은 지우지 않고 재발행 처리자·사유·새 요청 ID를 덧붙입니다(시간표 초기화 때만 함께 지움).
//   - 지난 날짜(서버 기준 오늘보다 앞) 발생분은 수동 대강의 지난 날짜 사후 기록 확인과 같이 일과계가 confirmPastReissue
//     (그날 실제 출장·대강이 있었고 사후 등록함)를 확인해야 하며, 없으면 409입니다. 확인하면 철회 기록 reissuePastConfirmed와
//     감사 로그(지난 날짜 사후 등록 확인)에 남깁니다. 오늘·미래 발생분은 예전처럼 사유만 필요합니다.
//     재발행은 대기 건만 만들며 원장 반영은 이후 승인 때 일어납니다.
//   - 날짜 판정·중복 재발행 확인·저장은 모두 한 트랜잭션(Store 락) 안에서 하므로 동시 요청 중 하나만 성공하고 나머지는 409입니다.

const autoTripWithdrawalCollection = "auto_trip_withdrawals"

// ErrAutoTripReissueConflict는 재발행할 수 없는 상태(이미 재발행, 원천이 더는 대상 아님 등)일 때 반환됩니다(409).
var ErrAutoTripReissueConflict = errors.New("자동 출장 대강을 재발행할 수 없습니다")

// autoTripResolver는 출처 기록이 없는 예전 ID의 원천 해석 충돌을 현재 행사 기록으로 정합니다.
type autoTripResolver struct {
	events map[string]bool // 존재하는 학교 행사 ID
}

// origin은 요청의 원천을 정합니다. claim은 지금 동기화 중인 원천 ID(없으면 빈 값)입니다.
// 해석이 둘이면(예전 하루 행사 ID 'lg-2026-11-16'과 여러 날 행사 'lg'+날짜) 실제로 있는 행사를 고르고,
// 둘 다 있으면 원천 ID가 정확히 같은 해석(그대로), 둘 다 없으면 동기화 중인 원천과 같은 해석, 그것도 아니면 예전 해석(날짜 뗀 것)을 씁니다.
func (rs autoTripResolver) origin(r protocol.TimetableChangeRequest, claim string) (protocol.AutoTripOrigin, bool) {
	c := autoTripOriginCandidates(r)
	switch len(c) {
	case 0:
		return protocol.AutoTripOrigin{}, false
	case 1:
		return c[0], true
	}
	full, strip := c[0], c[1]
	switch {
	case rs.events[full.SourceID]:
		return full, true
	case rs.events[strip.SourceID]:
		return strip, true
	case claim != "" && claim == full.SourceID:
		return full, true
	}
	return strip, true
}

// autoTripSyncCtx는 한 번의 동기화에서 함께 쓰는 판정 자료입니다.
type autoTripSyncCtx struct {
	resolve   autoTripResolver
	withdrawn map[string]bool // 재발행되지 않은 철회 기록의 발생분 키
	usedIDs   map[string]bool // 철회된 요청 ID(새 대기 건에 다시 쓰지 않음)
}

func loadAutoTripSyncCtxTx(tx *database.TxStore) (autoTripSyncCtx, error) {
	ctx := autoTripSyncCtx{resolve: autoTripResolver{events: map[string]bool{}}, withdrawn: map[string]bool{}, usedIDs: map[string]bool{}}
	events, err := database.LoadCollectionTx[protocol.SchoolEvent](tx, "school_events")
	if err != nil {
		return ctx, err
	}
	for _, ev := range events {
		ctx.resolve.events[ev.ID] = true
	}
	ws, err := database.LoadCollectionTx[protocol.AutoTripWithdrawal](tx, autoTripWithdrawalCollection)
	if err != nil {
		return ctx, err
	}
	for _, w := range ws {
		ctx.usedIDs[w.RequestID] = true
		if w.ReissuedAt == "" {
			ctx.withdrawn[autoTripKey(w.Origin)] = true
		}
	}
	return ctx, nil
}

// recordAutoTripWithdrawalTx는 자동 출장 대기 건을 철회(삭제)할 때 같은 트랜잭션에서 철회 기록을 남깁니다.
// 자동 출장 건이 아니면 아무것도 하지 않습니다.
func recordAutoTripWithdrawalTx(tx *database.TxStore, r protocol.TimetableChangeRequest, actorID, actorName string, isAdmin bool, now string) error {
	if r.RequestType != "EVENT_TRIP" && r.RequestType != "EXTERNAL_TRIP" {
		return nil
	}
	ctx, err := loadAutoTripSyncCtxTx(tx)
	if err != nil {
		return err
	}
	o, ok := ctx.resolve.origin(r, "")
	if !ok {
		return nil // 사용자가 직접 만든 출장 대강(자동 생성 아님)
	}
	w := protocol.AutoTripWithdrawal{RequestID: r.ID, Origin: o, WithdrawnByID: strings.TrimSpace(actorID), WithdrawnBy: actorName,
		ByAdmin: isAdmin, WithdrawnAt: now}
	if err := tx.SaveRecord(autoTripWithdrawalCollection, r.ID, w); err != nil {
		return err
	}
	return tx.AppendAuditLog(protocol.DomainEvent{
		Type: protocol.EventTimetableRejected, ActorID: w.WithdrawnByID, ActorName: actorName, OccurredAt: now,
		Title:   fmt.Sprintf("[자동 출장 대강 철회] %s %s", o.Date, r.RequesterName),
		Message: fmt.Sprintf("자동 출장 대기 건(%s, 원천 %s/%s) 철회 · 처리자: %s · 재발행으로 다시 만들지 않음", r.ID, o.Kind, o.SourceID, actorName),
	})
}

// ListAutoTripWithdrawals는 철회 기록을 철회 시각 역순으로 돌려줍니다(일과계 확인·재발행용).
func (s *Service) ListAutoTripWithdrawals() ([]protocol.AutoTripWithdrawal, error) {
	list, err := database.LoadCollection[protocol.AutoTripWithdrawal](s.store, autoTripWithdrawalCollection)
	if err != nil {
		return nil, err
	}
	slices.SortFunc(list, func(a, b protocol.AutoTripWithdrawal) int {
		if c := strings.Compare(b.WithdrawnAt, a.WithdrawnAt); c != 0 {
			return c
		}
		return strings.Compare(a.RequestID, b.RequestID)
	})
	return list, nil
}

// ReissueAutoTrip은 철회된 자동 출장 발생분을 일과계가 사유와 함께 다시 대기 건(새 ID)으로 만듭니다.
// 원천이 지금도 그 발생분을 대상으로 할 때만 허용하며, 재발행 기록·새 대기 건·감사 로그를 한 트랜잭션에 남깁니다.
func (s *Service) ReissueAutoTrip(in protocol.AutoTripReissueInput, actorID, actorName string) (protocol.TimetableChangeRequest, error) {
	var out protocol.TimetableChangeRequest
	id, reason := strings.TrimSpace(in.RequestID), strings.TrimSpace(in.Reason)
	if id == "" {
		return out, errors.New("재발행할 철회 기록의 요청 ID(requestId)가 필요합니다")
	}
	if reason == "" {
		return out, errors.New("재발행 사유(reason)를 입력해야 합니다")
	}
	if utf8.RuneCountInString(reason) > maxNotHeldReasonLen {
		return out, fmt.Errorf("사유는 %d자 이하로 입력해 주세요", maxNotHeldReasonLen)
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	err := s.store.WithTx(func(tx *database.TxStore) error {
		w, lErr := database.LoadRecordTx[protocol.AutoTripWithdrawal](tx, autoTripWithdrawalCollection, id)
		if lErr != nil || w == nil {
			return fmt.Errorf("철회 기록(%s)을 찾을 수 없습니다", id)
		}
		if w.ReissuedAt != "" {
			return fmt.Errorf("%w: 이미 %s에 재발행되었습니다(새 요청 %s)", ErrAutoTripReissueConflict, w.ReissuedAt, w.ReissuedRequestID)
		}
		date := strings.TrimSpace(w.Origin.Date)
		if _, dErr := time.Parse("2006-01-02", date); dErr != nil {
			return fmt.Errorf("%w: 철회 기록의 출장 날짜(%q)를 확인할 수 없습니다", ErrAutoTripReissueConflict, w.Origin.Date)
		}
		past := date < todayDate()
		if past && !in.ConfirmPastReissue {
			return fmt.Errorf("%w: 지난 날짜(%s) 발생분입니다. 그날 실제로 출장·대강이 있었고 사후에 등록하는 것이 맞다면 confirmPastReissue를 확인해 다시 요청하세요(승인하면 학기 원장이 소급해 바뀝니다)",
				ErrAutoTripReissueConflict, date)
		}
		key := autoTripKey(w.Origin)
		plan, pErr := buildAutoTripPlanTx(tx, autoTripSource{kind: w.Origin.Kind, id: w.Origin.SourceID}, now)
		if pErr != nil {
			return pErr
		}
		if _, want := plan.items[key]; !want {
			return fmt.Errorf("%w: 원천 행사·공고가 삭제되었거나 날짜·교사·교시가 바뀌어 이 발생분(%s %s)은 더는 출장 대상이 아닙니다",
				ErrAutoTripReissueConflict, w.Origin.Date, w.Origin.SourceID)
		}
		w.ReissuedAt, w.ReissuedByID, w.ReissuedBy, w.ReissueReason = now, strings.TrimSpace(actorID), actorName, reason
		w.ReissuePastConfirmed = past
		if sErr := tx.SaveRecord(autoTripWithdrawalCollection, w.RequestID, *w); sErr != nil {
			return sErr
		}
		reqs, sErr := syncAutoTripSourcesTx(tx, "", plan.src)
		if sErr != nil {
			return sErr
		}
		ctx, cErr := loadAutoTripSyncCtxTx(tx)
		if cErr != nil {
			return cErr
		}
		for _, r := range reqs {
			if o, ok := ctx.resolve.origin(r, plan.src.id); ok && autoTripKey(o) == key && r.Status == protocol.StatusStaging {
				out = r
			}
		}
		if out.ID == "" {
			return fmt.Errorf("%w: 같은 발생분에 이미 처리된(승인·반려) 기록이 있어 새 대기 건을 만들지 않았습니다", ErrAutoTripReissueConflict)
		}
		w.ReissuedRequestID = out.ID
		if sErr := tx.SaveRecord(autoTripWithdrawalCollection, w.RequestID, *w); sErr != nil {
			return sErr
		}
		return tx.AppendAuditLog(protocol.DomainEvent{
			Type: protocol.EventTimetableRequested, ActorID: w.ReissuedByID, ActorName: actorName, OccurredAt: now,
			Title:   fmt.Sprintf("[자동 출장 대강 재발행] %s", w.Origin.Date),
			Message: fmt.Sprintf("철회 기록(%s) → 새 대기 건 %s · 지난 날짜 사후 등록 확인: %v · 처리자: %s · 사유: %s", w.RequestID, out.ID, past, actorName, reason),
		})
	})
	if err != nil {
		return protocol.TimetableChangeRequest{}, err
	}
	if s.bus != nil {
		s.publishTargeted(hideNoticeActor(protocol.DomainEvent{
			Type: protocol.EventTimetableRequested, Title: "[자동 출장 대강 재발행]",
			Message:   fmt.Sprintf("%s %s 출장 대강 대기 건이 다시 등록되었습니다. 동의를 새로 확인해 주세요.", out.SourceDate, requestSlotLabel(out)),
			TargetIDs: compactIDs(out.RequesterID), ActorID: strings.TrimSpace(actorID), ActorName: actorName, Payload: out,
		}))
	}
	return out, nil
}
