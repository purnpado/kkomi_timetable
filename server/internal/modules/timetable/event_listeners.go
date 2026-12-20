package timetable

import (
	"log"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 행사·외부 감독 연동 자동 출장 대강은 이벤트 자료 대신 트랜잭션 안에서 다시 읽은 현재 원천 상태로 맞춥니다(auto_trip_sync.go).
// 이벤트 자료는 원천 ID를 알아내는 데만 써서, 순서가 뒤바뀐 옛 이벤트가 최신 결과를 덮지 않습니다.

func (s *Service) syncAutoTripsLogged(allKind string, sources ...autoTripSource) {
	if err := s.syncAutoTripSources(allKind, sources...); err != nil {
		log.Printf("[경고] 자동 출장 대강 대기열 동기화 실패 (%v %s): %v", sources, allKind, err)
	}
}

func (s *Service) onExternalExamConfirmed(evt protocol.DomainEvent) {
	if notice, ok := evt.Payload.(protocol.ExternalExamNotice); ok && strings.TrimSpace(notice.ID) != "" {
		s.syncAutoTripsLogged("", autoTripSource{kind: protocol.AutoTripKindExternalExam, id: notice.ID})
	}
}

// onExternalExamUpdated는 공고 삭제({deletedId})와 공고 수정(시험일 변경 등)에 맞춰 파견 출장 대기 건을 다시 맞춥니다.
// 확정되지 않은 공고는 원하는 항목이 없어 남은 승인 대기 건만 정리됩니다.
func (s *Service) onExternalExamUpdated(evt protocol.DomainEvent) {
	id := ""
	switch p := evt.Payload.(type) {
	case map[string]string:
		id = p["deletedId"]
	case protocol.ExternalExamNotice:
		id = p.ID
	}
	if id = strings.TrimSpace(id); id != "" {
		s.syncAutoTripsLogged("", autoTripSource{kind: protocol.AutoTripKindExternalExam, id: id})
	}
}

// onSchoolEventPublished는 행사 확정·수정 재발행 때 인솔 출장 대기 건을 현재 행사 내용에 맞춥니다.
// [학년/전교 수업블록]·[공휴일/휴업일]은 정규 timetable_cells를 오염시키지 않고 해당 주차 조회에서 동적 합성합니다.
func (s *Service) onSchoolEventPublished(evt protocol.DomainEvent) {
	if ev, ok := evt.Payload.(protocol.SchoolEvent); ok && strings.TrimSpace(ev.ID) != "" {
		s.syncAutoTripsLogged("", autoTripSource{kind: protocol.AutoTripKindSchoolEvent, id: ev.ID})
	}
}

// onSchoolEventDeleted는 행사 삭제 때 승인 대기 건을 정리합니다. 일괄 초기화처럼 행사 ID가 없으면
// 기록된 모든 행사 원천을 현재 상태로 맞춥니다(삭제된 행사의 대기 건 정리, 남은 행사는 변화 없음).
func (s *Service) onSchoolEventDeleted(evt protocol.DomainEvent) {
	if ev, ok := evt.Payload.(protocol.SchoolEvent); ok && strings.TrimSpace(ev.ID) != "" {
		s.syncAutoTripsLogged("", autoTripSource{kind: protocol.AutoTripKindSchoolEvent, id: ev.ID})
		return
	}
	s.syncAutoTripsLogged(protocol.AutoTripKindSchoolEvent)
}

func compactIDs(ids ...string) []string {
	var out []string
	for _, id := range ids {
		if strings.TrimSpace(id) != "" {
			out = append(out, id)
		}
	}
	return out
}
