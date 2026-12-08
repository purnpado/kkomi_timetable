package internal_exam

import (
	"fmt"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ResetExamResult는 교내 시험감독 초기화 실행 결과를 담습니다.
type ResetExamResult struct {
	DeletedSlots      int  `json:"deletedSlots"`
	DeletedSpecs      int  `json:"deletedSpecs"`
	DeletedConfigs    int  `json:"deletedConfigs"`
	ResetAnnualCounts bool `json:"resetAnnualCounts"`
}

// ResetExam은 현재 편성된 교내 시험 설정·과목 시간표·감독 배정 슬롯을 모두 초기화합니다.
// resetAnnualCounts가 true일 때만 교사별 연간 누적 감독 횟수도 0으로 초기화하며, 기본(false)은 연간 공정성 통계를 보존합니다.
func (s *Service) ResetExam(resetAnnualCounts bool, actorName string) (ResetExamResult, error) {
	slots, _ := database.LoadCollection[protocol.ExamSlot](s.store, "exam_slots")
	specs, _ := database.LoadCollection[ExamPeriodSpec](s.store, "exam_specs")
	cfgs, _ := database.LoadCollection[protocol.ExamConfig](s.store, "exam_configs")
	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")

	err := s.store.WithTx(func(tx *database.TxStore) error {
		if err := tx.ClearCollections("exam_slots", "exam_specs", "exam_configs"); err != nil {
			return err
		}
		if resetAnnualCounts {
			for _, tc := range teachers {
				tc.InternalExamCount = 0
				tc.AnnualMainCount = 0
				tc.AnnualSubCount = 0
				tc.AnnualCorridorCount = 0
				if err := tx.SaveRecord("teachers", tc.ID, tc); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return ResetExamResult{}, err
	}

	res := ResetExamResult{
		DeletedSlots:      len(slots),
		DeletedSpecs:      len(specs),
		DeletedConfigs:    len(cfgs),
		ResetAnnualCounts: resetAnnualCounts,
	}
	if s.bus != nil {
		msg := fmt.Sprintf("시험 배정 슬롯 %d건과 시험 시간표 %d건을 초기화했습니다.", res.DeletedSlots, res.DeletedSpecs)
		if resetAnnualCounts {
			msg += " (연간 누적 감독 횟수 포함 초기화)"
		}
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventExamScheduleUpdated,
			Title:     "교내 시험감독 배정 초기화",
			Message:   msg,
			ActorName: actorName,
		})
	}
	return res, nil
}
