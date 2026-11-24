package internal_exam

import (
	"strconv"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// TimeRange는 하루 중 시작·종료 시각을 분(0~1439) 단위 구간으로 표현합니다.
type TimeRange struct {
	StartMin int
	EndMin   int
	Valid    bool
}

// assignedSpan은 특정 교사가 특정 일자에 배정된 감독 슬롯의 교시·시각 구간 정보입니다.
type assignedSpan struct {
	Period int
	Range  TimeRange
	Role   string
}

// ParseHHMM은 "HH:MM" 문자열을 자정 기준 분(0~1439)으로 변환합니다.
func ParseHHMM(raw string) (int, bool) {
	s := strings.TrimSpace(raw)
	parts := strings.Split(s, ":")
	if len(parts) != 2 {
		return 0, false
	}
	h, errH := strconv.Atoi(strings.TrimSpace(parts[0]))
	m, errM := strconv.Atoi(strings.TrimSpace(parts[1]))
	if errH != nil || errM != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

// ResolveTimeRange는 시작·종료 시각과 시험시간(분)을 바탕으로 유효한 분 단위 구간을 산출합니다.
func ResolveTimeRange(startTime, endTime string, durationMinutes int) TimeRange {
	sMin, okS := ParseHHMM(startTime)
	eMin, okE := ParseHHMM(endTime)
	if okS && okE && eMin > sMin {
		return TimeRange{StartMin: sMin, EndMin: eMin, Valid: true}
	}
	if okS && durationMinutes > 0 {
		return TimeRange{StartMin: sMin, EndMin: sMin + durationMinutes, Valid: true}
	}
	return TimeRange{}
}

// SpecTimeRange는 ExamPeriodSpec의 시각 구간을 반환합니다.
func SpecTimeRange(spec ExamPeriodSpec) TimeRange {
	return ResolveTimeRange(spec.StartTime, spec.EndTime, spec.DurationMinutes)
}

// SlotTimeRange는 ExamSlot의 시각 구간을 반환합니다.
func SlotTimeRange(sl protocol.ExamSlot) TimeRange {
	return ResolveTimeRange(sl.StartTime, sl.EndTime, sl.DurationMinutes)
}

// EffectiveDurationMinutes는 슬롯의 실제 시험/감독 시간(분)을 반환합니다. (미지정 시 기본 45분)
func EffectiveDurationMinutes(startTime, endTime string, durationMinutes int) int {
	if durationMinutes > 0 {
		return durationMinutes
	}
	tr := ResolveTimeRange(startTime, endTime, 0)
	if tr.Valid && tr.EndMin > tr.StartMin {
		return tr.EndMin - tr.StartMin
	}
	return 45
}

// RangesOverlap은 두 시각 구간이 이동 여유시간(bufferMin)을 포함해 겹치는지 판정합니다.
func RangesOverlap(a, b TimeRange, bufferMin int) bool {
	if !a.Valid || !b.Valid {
		return false
	}
	buf := max(0, bufferMin)
	return a.StartMin < b.EndMin+buf && b.StartMin < a.EndMin+buf
}

// AreTimeSlotsConflicting은 두 감독 슬롯이 동일 일자에 동시 수행 불가(시·분 구간 겹침 또는 동일 교시)인지 판정합니다.
// 교시 번호가 달라도 시·분 구간이 1분 이상 겹치면(또는 이동 여유시간 이내면) true를 반환합니다.
func AreTimeSlotsConflicting(dateA string, periodA int, rangeA TimeRange, dateB string, periodB int, rangeB TimeRange, bufferMin int) bool {
	da, db := strings.TrimSpace(dateA), strings.TrimSpace(dateB)
	if da != "" && db != "" && da != db {
		return false
	}
	if rangeA.Valid && rangeB.Valid {
		return RangesOverlap(rangeA, rangeB, bufferMin)
	}
	return periodA == periodB
}

// AreTimeSlotsConsecutive는 두 비겹침 감독 슬롯이 연속 감독(연강)인지 판정합니다.
// 유효한 시·분 구간이 있으면 종료~시작 간격이 25분 이하일 때 연강으로 보고, 시각 미지정 시 교시 번호 차이(1)로 판정합니다.
func AreTimeSlotsConsecutive(periodA int, rangeA TimeRange, periodB int, rangeB TimeRange) bool {
	if rangeA.Valid && rangeB.Valid {
		if RangesOverlap(rangeA, rangeB, 0) {
			return false
		}
		gap := rangeB.StartMin - rangeA.EndMin
		if rangeA.StartMin >= rangeB.EndMin {
			gap = rangeA.StartMin - rangeB.EndMin
		}
		return gap >= 0 && gap <= 25
	}
	diff := periodA - periodB
	return diff == 1 || diff == -1
}

// hasSpanConflict는 해당 교사의 당일 배정 구간 목록과 대상 교시·시각 구간이 겹치는지 확인합니다.
func hasSpanConflict(spans []assignedSpan, period int, tr TimeRange, bufferMin int, excludeIdx int) bool {
	for idx, sp := range spans {
		if idx == excludeIdx {
			continue
		}
		if AreTimeSlotsConflicting("", sp.Period, sp.Range, "", period, tr, bufferMin) {
			return true
		}
	}
	return false
}

// hasSpanConsecutive는 해당 교사의 당일 배정 구간 중 대상 슬롯과 연속(연강) 감독이 되는 항목이 있는지 확인합니다.
func hasSpanConsecutive(spans []assignedSpan, period int, tr TimeRange, excludeIdx int) bool {
	for idx, sp := range spans {
		if idx == excludeIdx {
			continue
		}
		if AreTimeSlotsConsecutive(sp.Period, sp.Range, period, tr) {
			return true
		}
	}
	return false
}
