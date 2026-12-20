package eventbus

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
)

func TestClearHistoryKeepsNewEvents(t *testing.T) {
	b := New()
	b.Publish(protocol.DomainEvent{Title: "복원 전"})
	b.ClearHistory()
	b.Publish(protocol.DomainEvent{Title: "복원 완료"})
	events := b.RecentEvents(10)
	if len(events) != 1 || events[0].Title != "복원 완료" {
		t.Fatalf("복원 이전 알림이 남았습니다: %+v", events)
	}
}
