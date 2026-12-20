package timetable

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/eventbus"
)

func TestNoticePrivacyAndEmptyTargets(t *testing.T) {
	r := protocol.TimetableChangeRequest{ForceApproveReason: "비공개", MakeupLinkHistory: []protocol.MakeupLinkDecision{{Reason: "사유", DecidedBy: "담당자", DecidedByID: "admin"}}}
	redacted := notHeldNotifyPayload(r)
	if redacted.ForceApproveReason != "" || redacted.MakeupLinkHistory[0].Reason != "" || redacted.MakeupLinkHistory[0].DecidedBy != "" || redacted.MakeupLinkHistory[0].DecidedByID != "" {
		t.Fatal("일반 교사 알림에 비공개 기록이 남았습니다")
	}
	if r.MakeupLinkHistory[0].Reason == "" || r.MakeupLinkHistory[0].DecidedBy == "" {
		t.Fatal("원본 이력이 변경되었습니다")
	}
	bus := eventbus.New()
	s := &Service{bus: bus}
	s.publishTargeted(protocol.DomainEvent{Title: "대상 없음"})
	if len(bus.RecentEvents(10)) != 0 {
		t.Fatal("수신자가 없는 개별 알림이 발행되었습니다")
	}
	s.publishTargeted(protocol.DomainEvent{Title: "대상 있음", TargetIDs: []string{"t01"}})
	if len(bus.RecentEvents(10)) != 1 {
		t.Fatal("수신자가 있는 개별 알림이 누락되었습니다")
	}
}
