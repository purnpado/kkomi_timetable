package timetable

import (
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 대강 인정 변경·정책 변경(APPLY)의 연결 보강 CANCEL에서 당일 승인 보강의 실제 미실시 확인
//
// 개별 취소(confirmSameDayNotHeld)와 같은 기준입니다. 당일 보강은 실시 전으로 보아 취소할 수 있지만,
// 이미 실시했을 수 있으므로 CANCEL을 고른 승인·당일 보강마다 confirmSameDayNotHeldMakeupIds에 ID가 있어야 합니다.
//   - 빠진 보강이 있으면 ErrMakeupCancelConflict + ErrMakeupSameDayConfirmRequired(API 409), 트랜잭션 전체 롤백
//   - CANCEL 대상인 당일 승인 보강이 아닌 ID가 있으면 400(잘못된 입력)
//   - 승인 대기 보강은 시간표에 반영되지 않아 실시될 수 없으므로 확인 대상이 아닙니다.

// makeupSameDay는 승인 보강의 날짜가 오늘(서버 현지 날짜)인지 판별합니다.
func makeupSameDay(rq protocol.TimetableChangeRequest, today string) bool {
	return rq.Status == protocol.StatusApproved && strings.TrimSpace(rq.TargetDate) == today
}

// sameDayConfirmSet은 확인 ID 목록을 집합으로 바꿉니다(공백 제거, 빈 값 무시).
func sameDayConfirmSet(ids []string) map[string]bool {
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		if id = strings.TrimSpace(id); id != "" {
			out[id] = true
		}
	}
	return out
}

// requireSameDayConfirmations는 대강 subID의 계획 중 CANCEL할 승인·당일 보강이 모두 확인되었는지 검사합니다.
func requireSameDayConfirmations(subID string, plans []plannedMakeupAction, confirmed map[string]bool) error {
	var missing []string
	for _, p := range plans {
		if p.sameDay && !confirmed[p.makeup.ID] {
			missing = append(missing, fmt.Sprintf("%s(%s %d교시)", p.makeup.ID, p.makeup.TargetDate, p.makeup.TargetCell.Period))
		}
	}
	if len(missing) == 0 {
		return nil
	}
	sort.Strings(missing)
	return fmt.Errorf("%w: %w — 대강(%s)의 당일 연결 보강 %s. 실시하지 않은 것이 맞으면 confirmSameDayNotHeldMakeupIds에 보강 ID를 넣어 다시 요청하세요",
		ErrMakeupCancelConflict, ErrMakeupSameDayConfirmRequired, subID, strings.Join(missing, ", "))
}

// checkSameDayConfirmTargets는 확인 ID가 모두 이번 요청에서 CANCEL하는 승인·당일 보강인지 검사합니다(아니면 400).
func checkSameDayConfirmTargets(ids []string, plans ...[]plannedMakeupAction) error {
	targets := map[string]bool{}
	for _, ps := range plans {
		for _, p := range ps {
			if p.sameDay {
				targets[p.makeup.ID] = true
			}
		}
	}
	for id := range sameDayConfirmSet(ids) {
		if !targets[id] {
			return fmt.Errorf("보강(%s)은 이번 처리에서 취소(CANCEL)하는 당일 승인 보강이 아니므로 실제 미실시 확인(confirmSameDayNotHeldMakeupIds) 대상이 아닙니다", id)
		}
	}
	return nil
}
