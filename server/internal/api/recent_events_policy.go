package api

import (
	"slices"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 최근 알림(/api/events/recent) 공개 범위
//
// 감사 로그(audit_logs)는 버스 알림 원문뿐 아니라 트랜잭션 안에서만 남기는 일과계 처리 기록(보강 취소·미실시 정정·
// 자동 출장 대강 취소·철회·재발행 등, "처리자·사유" 포함)을 함께 담고, 알림 대상(targetIds)은 저장하지 않습니다.
// 그래서 감사 로그 원본은 일과계(최고관리자 포함)에게만 돌려주고, 그 밖의 교사에게는 WebSocket으로 받을 수 있었던
// 알림(전체 알림 또는 본인이 대상인 알림)만 버스 기록에서 골라 돌려줍니다.

// recentEventsScanLimit은 일반 교사용 목록을 고를 때 살펴보는 최근 버스 알림 수입니다(버스 보관 한도와 같음).
const recentEventsScanLimit = 300

// recentEventsForTeacher는 일반 교사에게 보여 줄 최근 알림을 최신순으로 limit건까지 돌려줍니다.
//   - 대상이 정해진 알림은 본인이 대상일 때만 포함(WebSocket 전달 규칙과 같음, ws.Hub.BroadcastEvent)
//   - 목록에는 자료(payload)와 다른 교사 ID가 담긴 대상 목록을 싣지 않습니다(예전 감사 로그 응답에도 없던 값)
//   - 트랜잭션 감사 기록은 버스에 발행되지 않으므로 처리자·사유 원문이 섞이지 않습니다
func recentEventsForTeacher(events []protocol.DomainEvent, teacherID string, limit int) []protocol.DomainEvent {
	tid := strings.TrimSpace(teacherID)
	out := make([]protocol.DomainEvent, 0, limit)
	for _, e := range events {
		if len(out) >= limit {
			break
		}
		if len(e.TargetIDs) > 0 && (tid == "" || !slices.Contains(e.TargetIDs, tid)) {
			continue
		}
		e.Payload, e.TargetIDs = nil, nil
		out = append(out, e)
	}
	return out
}
