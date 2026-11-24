package internal_exam

import (
	"math"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// DefaultFatigueWeights는 역할별·연속감독 기본 피로도 가중치(45분 기준)를 반환합니다.
func DefaultFatigueWeights() map[string]float64 {
	return map[string]float64{
		"MAIN":        1.2,
		"ISOLATED":    1.1,
		"SUB":         1.0,
		"CORRIDOR":    0.7,
		"SELF_STUDY":  0.6,
		"STUDY_HALL":  0.6,
		"CONSECUTIVE": 0.3,
	}
}

// EffectiveFatigueWeights는 학교 설정 가중치와 기본값을 병합해 반환합니다.
func EffectiveFatigueWeights(cfg protocol.ExamConfig) map[string]float64 {
	out := DefaultFatigueWeights()
	for k, v := range cfg.FatigueWeights {
		if v >= 0 {
			out[strings.ToUpper(strings.TrimSpace(k))] = v
		}
	}
	return out
}

// SlotFatiguePoints는 단일 감독 슬롯의 피로도 지수(역할 가중치 × 시험시간/45분)를 계산합니다.
func SlotFatiguePoints(sl protocol.ExamSlot, weights map[string]float64) float64 {
	if sl.SlotRole == "HONORARY" {
		return 0
	}
	dur := EffectiveDurationMinutes(sl.StartTime, sl.EndTime, sl.DurationMinutes)
	key := strings.ToUpper(strings.TrimSpace(sl.SlotRole))
	if key == "MAIN" && isIsolatedExamRoom(sl.RoomName) {
		key = "ISOLATED"
	}
	w, ok := weights[key]
	if !ok {
		w = 1.0
	}
	return w * (float64(dur) / 45.0)
}

// round2는 피로도 지수를 소수점 둘째 자리로 반올림합니다.
func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

// ComputeFatigueMetrics는 전체 감독 슬롯에서 교사별 피로도 지수, 총 감독시간(분), 연강 건수,
// 그리고 시·분 구간 겹침 충돌 건수를 정밀 산출합니다.
func ComputeFatigueMetrics(
	slots []protocol.ExamSlot,
	cfg protocol.ExamConfig,
	exemptIDs map[string]bool,
) (
	fatigueMap map[string]float64,
	minutesMap map[string]int,
	consecMap map[string]int,
	overlapConflicts int,
	selfStudyCount int,
) {
	weights := EffectiveFatigueWeights(cfg)
	fatigueMap = make(map[string]float64)
	minutesMap = make(map[string]int)
	consecMap = make(map[string]int)

	type daySpan struct {
		period int
		tr     TimeRange
	}
	byDayTeacher := make(map[string]map[string][]daySpan)

	for _, sl := range slots {
		if sl.SlotRole == "SELF_STUDY" || sl.SlotRole == "STUDY_HALL" {
			selfStudyCount++
		}
		if sl.TeacherID == "" || sl.SlotRole == "HONORARY" {
			continue
		}
		dur := EffectiveDurationMinutes(sl.StartTime, sl.EndTime, sl.DurationMinutes)
		minutesMap[sl.TeacherID] += dur
		fatigueMap[sl.TeacherID] += SlotFatiguePoints(sl, weights)

		d := strings.TrimSpace(sl.ExamDate)
		if byDayTeacher[d] == nil {
			byDayTeacher[d] = make(map[string][]daySpan)
		}
		byDayTeacher[d][sl.TeacherID] = append(byDayTeacher[d][sl.TeacherID], daySpan{
			period: sl.Period,
			tr:     SlotTimeRange(sl),
		})
	}

	consecWeight := weights["CONSECUTIVE"]
	for _, teacherMap := range byDayTeacher {
		for tid, list := range teacherMap {
			if len(list) < 2 {
				continue
			}
			sort.Slice(list, func(i, j int) bool {
				if list[i].tr.Valid && list[j].tr.Valid && list[i].tr.StartMin != list[j].tr.StartMin {
					return list[i].tr.StartMin < list[j].tr.StartMin
				}
				return list[i].period < list[j].period
			})
			for i := 0; i < len(list); i++ {
				for j := i + 1; j < len(list); j++ {
					if AreTimeSlotsConflicting("", list[i].period, list[i].tr, "", list[j].period, list[j].tr, cfg.TransitionBufferMinutes) {
						overlapConflicts++
					}
				}
				if i+1 < len(list) && AreTimeSlotsConsecutive(list[i].period, list[i].tr, list[i+1].period, list[i+1].tr) {
					if !exemptIDs[tid] {
						consecMap[tid]++
						fatigueMap[tid] += consecWeight
					}
				}
			}
		}
	}

	for tid, score := range fatigueMap {
		fatigueMap[tid] = round2(score)
	}
	return fatigueMap, minutesMap, consecMap, overlapConflicts, selfStudyCount
}
