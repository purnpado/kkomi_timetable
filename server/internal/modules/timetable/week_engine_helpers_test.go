package timetable

import "kkomi-timetable/pkg/protocol"

// 판정 기록(frozen) 없이 주차 시간표·보류를 계산하는 테스트 전용 도우미입니다.
// 운영 코드는 반드시 frozen을 넘기는 buildWeeksWith·buildEffectiveWeekCells를 써야 해서(조회·후보·검사·승인 정합성)
// 이 함수들은 _test.go에만 둡니다.

func buildWeeks(mons []string, base []protocol.TimetableCell, tMap map[string]protocol.Teacher,
	reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, holds map[string]protocol.OverlayHold) map[string][]protocol.TimetableCell {
	return buildWeeksWith(mons, base, tMap, reqs, events, holds, nil)
}

func buildWeekCellsWithHolds(monStr string, baseCells []protocol.TimetableCell, tMap map[string]protocol.Teacher,
	reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent, holds map[string]protocol.OverlayHold) []protocol.TimetableCell {
	mon := NormalizeMonday(monStr)
	return buildWeeks([]string{mon}, baseCells, tMap, reqs, events, holds)[mon]
}

func overlayHoldsFor(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent) map[string]protocol.OverlayHold {
	return overlayHoldsWith(cells, tMap, reqs, events, nil, nil, todayDate())
}

func heldMakeupIDs(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, reqs []protocol.TimetableChangeRequest, events []protocol.SchoolEvent) map[string]bool {
	return heldMakeupIDsWith(cells, tMap, reqs, events, nil)
}

func markPastOverlayHolds(holds map[string]protocol.OverlayHold, reqs []protocol.TimetableChangeRequest, today string) {
	settlePastOverlayHolds(holds, reqs, nil, today)
}
