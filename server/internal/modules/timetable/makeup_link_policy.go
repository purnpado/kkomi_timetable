package timetable

import (
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// planPolicyMakeupActions는 학교 설정 변경에서 소급 적용(APPLY)으로 미인정→인정이 되는 대강마다 연결 보강 처리를 정합니다.
// makeupActions의 키는 그런 대강에 연결된 대기·승인 보강이어야 하며, 실시 전 보강은 빠짐없이 KEEP·CANCEL을 지정해야 합니다.
func planPolicyMakeupActions(imp protocol.SubstitutionCreditPolicyImpact, actions map[string]string, reqs []protocol.TimetableChangeRequest, makeupActions map[string]string, confirmed map[string]bool, today string) (map[string][]plannedMakeupAction, error) {
	owner := map[string]string{} // 보강 ID → 연결 대강 ID (APPLY·미인정→인정 건만)
	for _, it := range imp.Items {
		if it.CurrentCredited || !it.NewCredited || actions[it.RequestID] != protocol.CreditPolicyActionApply {
			continue
		}
		for _, mk := range linkedMakeupsOf(it.RequestID, reqs) {
			if isActiveMakeup(mk) {
				owner[mk.ID] = it.RequestID
			}
		}
	}
	perSub := map[string]map[string]string{}
	for id, act := range makeupActions {
		sub, ok := owner[strings.TrimSpace(id)]
		if !ok {
			return nil, fmt.Errorf("보강(%s)은 이번 설정 변경에서 소급 인정(APPLY)되는 대강에 연결된 처리 대상 보강이 아닙니다", id)
		}
		if perSub[sub] == nil {
			perSub[sub] = map[string]string{}
		}
		perSub[sub][strings.TrimSpace(id)] = act
	}
	subs := make([]string, 0, len(owner))
	seen := map[string]bool{}
	for _, sub := range owner {
		if !seen[sub] {
			seen[sub] = true
			subs = append(subs, sub)
		}
	}
	sort.Strings(subs)
	out := make(map[string][]plannedMakeupAction, len(subs))
	for _, sub := range subs {
		plans, err := planMakeupActions(sub, reqs, perSub[sub], confirmed, today)
		if err != nil {
			return nil, err
		}
		out[sub] = plans
	}
	return out, nil
}
