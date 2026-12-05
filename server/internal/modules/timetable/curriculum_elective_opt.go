package timetable

import (
	"fmt"
	"sort"

	"kkomi-timetable/pkg/protocol"
)

type electiveRoundSlot struct {
	group   string
	day     int
	period  int
	indices []int
	classes map[string]bool
	grade   int
}

func (st *schedState) needsBalancePass(tid string) bool {
	if tid == "" {
		return false
	}
	total, minC, maxC := 0, 99, 0
	t := st.tMap[tid]
	for day := 1; day <= 5; day++ {
		if countDayTeacher3Plus(st.streakMap[tid], day) > 0 {
			return true
		}
		if len(t.ItinerantDays) > 0 && !containsInt(t.ItinerantDays, day) {
			continue
		}
		c := st.teacherDayCount[fmt.Sprintf("%s-%d", tid, day)]
		total += c
		if c < minC {
			minC = c
		}
		if c > maxC {
			maxC = c
		}
	}
	if maxC-minC >= 3 || maxC >= 5 {
		return true
	}
	return len(t.ItinerantDays) == 0 && total >= 10 && minC == 0
}

// optimizeElectiveGroupSlots는 고교학점제 등 동시 이동수업(ElectiveGroup) 블록을 깨뜨리지 않고
// 같은 학급군의 다른 교시(일반 수업 묶음 또는 타 선택 블록)와 통째로 맞교환하여 교사 3·4연강 및 요일 편중을 해소합니다.
func (st *schedState) optimizeElectiveGroupSlots(created []protocol.TimetableCell) {
	if len(created) < 2 {
		return
	}

	canMoveCell := func(c protocol.TimetableCell, newDay, newP int) bool {
		if newP > st.maxPeriod(c.Grade, newDay) {
			return false
		}
		for _, tid := range protocol.AllCellTeachers(c) {
			t := st.tMap[tid]
			if len(t.ItinerantDays) > 0 && !containsInt(t.ItinerantDays, newDay) {
				return false
			}
			if st.teacherBusy[fmt.Sprintf("%s-%d-%d", tid, newDay, newP)] {
				return false
			}
			if hardConstraintReason(tid, newDay, newP, st.constraints, st.tMap) != "" {
				return false
			}
			if softConstraintReason(tid, newDay, newP, st.constraints, st.tMap) != "" {
				return false
			}
		}
		if protocol.IsSubjectClassroomEnabled(st.cfg) && c.Room != "" && c.Room != c.ClassName+"교실" {
			rk := fmt.Sprintf("%s-%d-%d", c.Room, newDay, newP)
			if st.roomBusyCount[rk] >= protocol.RoomMaxConcurrent(st.cfg, c.Room) {
				return false
			}
		}
		prevSubj := st.classSlotSubj[fmt.Sprintf("%s-%d-%d", c.ClassName, newDay, newP-1)]
		nextSubj := st.classSlotSubj[fmt.Sprintf("%s-%d-%d", c.ClassName, newDay, newP+1)]
		if prevSubj == c.Subject || nextSubj == c.Subject {
			return false
		}
		if newDay != c.DayOfWeek && st.dayHasSubj[fmt.Sprintf("%s-%d-%s", c.ClassName, newDay, c.Subject)] > 0 {
			return false
		}
		return true
	}

	for pass := 0; pass < 8; pass++ {
		// 현재 선택 라운드 슬롯 수집
		roundMap := make(map[string]*electiveRoundSlot)
		slotIndexByClass := make(map[string]int, len(created))
		for i, c := range created {
			slotIndexByClass[fmt.Sprintf("%s-%d-%d", c.ClassName, c.DayOfWeek, c.Period)] = i
			if c.IsLocked || c.BlockGroupID != "" || c.ElectiveGroup == "" {
				continue
			}
			rk := fmt.Sprintf("%s|%d|%d", c.ElectiveGroup, c.DayOfWeek, c.Period)
			r := roundMap[rk]
			if r == nil {
				r = &electiveRoundSlot{
					group:   c.ElectiveGroup,
					day:     c.DayOfWeek,
					period:  c.Period,
					classes: make(map[string]bool),
					grade:   c.Grade,
				}
				roundMap[rk] = r
			}
			r.indices = append(r.indices, i)
			r.classes[c.ClassName] = true
		}
		if len(roundMap) == 0 {
			return
		}
		keys := make([]string, 0, len(roundMap))
		for k := range roundMap {
			keys = append(keys, k)
		}
		sort.Strings(keys)

		improved := false
		for _, rk := range keys {
			r := roundMap[rk]
			if len(r.indices) == 0 {
				continue
			}
			// 이 선택 라운드 참여 교사 중 연강 또는 편중이 있는 교사가 있는지 확인
			hasNeed := false
			for _, idx := range r.indices {
				if st.needsBalancePass(created[idx].TeacherID) {
					hasNeed = true
					break
				}
			}
			if !hasNeed {
				continue
			}

			bestDay, bestP, bestGain := 0, 0, 0
			var bestTargetIndices []int

			for d := 1; d <= 5; d++ {
				maxP := st.maxPeriod(r.grade, d)
				for p := 1; p <= maxP; p++ {
					if d == r.day && p == r.period {
						continue
					}
					// 대상 교시(d, p)에서 r.classes에 속한 모든 반의 기존 셀 수집
					validTarget := true
					var targetIndices []int
					targetGroups := make(map[string]int)
					for cls := range r.classes {
						ck := fmt.Sprintf("%s-%d-%d", cls, d, p)
						if idx, ok := slotIndexByClass[ck]; ok {
							tc := created[idx]
							if tc.IsLocked || tc.BlockGroupID != "" {
								validTarget = false
								break
							}
							if tc.ElectiveGroup != "" {
								targetGroups[tc.ElectiveGroup]++
							}
							targetIndices = append(targetIndices, idx)
						} else if st.slotBusy[ck] {
							// locked 셀(created 외부 keptCells)이 점유 중이면 스왑 불가
							validTarget = false
							break
						}
					}
					if !validTarget {
						continue
					}
					// 대상 교시에 선택 그룹이 부분적으로만 걸쳐 있으면 깨지므로 제외
					for gName, cnt := range targetGroups {
						otherKey := fmt.Sprintf("%s|%d|%d", gName, d, p)
						if other := roundMap[otherKey]; other != nil && cnt != len(other.indices) {
							validTarget = false
							break
						}
					}
					if !validTarget {
						continue
					}

					// 영향받는 교사 집합의 현재 페널티 계산
					affected := make(map[string]bool)
					for _, idx := range r.indices {
						for _, tid := range protocol.AllCellTeachers(created[idx]) {
							affected[tid] = true
						}
					}
					for _, idx := range targetIndices {
						for _, tid := range protocol.AllCellTeachers(created[idx]) {
							affected[tid] = true
						}
					}
					before := 0
					for tid := range affected {
						before += st.teacherWeekPenalty(tid)
					}

					// 임시 해제
					for _, idx := range r.indices {
						st.mark(created[idx], false)
					}
					for _, idx := range targetIndices {
						st.mark(created[idx], false)
					}

					// 이동 가능성 검증 (한 번에 모두 옮긴 상태로 순차 검사)
					allOK := true
					movedA := make([]protocol.TimetableCell, 0, len(r.indices))
					movedB := make([]protocol.TimetableCell, 0, len(targetIndices))
					for _, idx := range r.indices {
						nc := created[idx]
						if !canMoveCell(nc, d, p) {
							allOK = false
							break
						}
						nc.DayOfWeek, nc.Period = d, p
						st.mark(nc, true)
						movedA = append(movedA, nc)
					}
					if allOK {
						for _, idx := range targetIndices {
							nc := created[idx]
							if !canMoveCell(nc, r.day, r.period) {
								allOK = false
								break
							}
							nc.DayOfWeek, nc.Period = r.day, r.period
							st.mark(nc, true)
							movedB = append(movedB, nc)
						}
					}

					if allOK {
						after := 0
						for tid := range affected {
							after += st.teacherWeekPenalty(tid)
						}
						if gain := before - after; gain > bestGain {
							bestGain = gain
							bestDay = d
							bestP = p
							bestTargetIndices = append([]int(nil), targetIndices...)
						}
					}

					// 원복
					for _, c := range movedB {
						st.mark(c, false)
					}
					for _, c := range movedA {
						st.mark(c, false)
					}
					for _, idx := range r.indices {
						st.mark(created[idx], true)
					}
					for _, idx := range targetIndices {
						st.mark(created[idx], true)
					}
				}
			}

			if bestGain > 0 && bestDay > 0 {
				for _, idx := range r.indices {
					st.mark(created[idx], false)
				}
				for _, idx := range bestTargetIndices {
					st.mark(created[idx], false)
				}
				for _, idx := range r.indices {
					nc := created[idx]
					nc.DayOfWeek, nc.Period = bestDay, bestP
					nc.ID = fmt.Sprintf("c-%d-%d-%s", nc.DayOfWeek, nc.Period, nc.ClassName)
					created[idx] = nc
					st.mark(nc, true)
				}
				for _, idx := range bestTargetIndices {
					nc := created[idx]
					nc.DayOfWeek, nc.Period = r.day, r.period
					nc.ID = fmt.Sprintf("c-%d-%d-%s", nc.DayOfWeek, nc.Period, nc.ClassName)
					created[idx] = nc
					st.mark(nc, true)
				}
				improved = true
				break // 인덱스 맵 갱신을 위해 다음 패스로
			}
		}
		if !improved {
			break
		}
	}

	// 2단계: 1:1 맞교환으로 풀리지 않는 잔여 3·4연강을 같은 학급 내 삼각 순환(A→B→C→A) 스왑으로 추가 해소
	st.optimizeThreeWayStreaks(created, canMoveCell)
}

func (st *schedState) optimizeThreeWayStreaks(created []protocol.TimetableCell, canMoveCell func(protocol.TimetableCell, int, int) bool) {
	byClass := make(map[string][]int)
	for i, c := range created {
		if c.IsLocked || c.BlockGroupID != "" || c.ElectiveGroup != "" {
			continue
		}
		byClass[c.ClassName] = append(byClass[c.ClassName], i)
	}

	for pass := 0; pass < 6; pass++ {
		improved := false
		for i := range created {
			a := created[i]
			if a.IsLocked || a.BlockGroupID != "" || a.ElectiveGroup != "" {
				continue
			}
			if countDayTeacher3Plus(st.streakMap[a.TeacherID], a.DayOfWeek) == 0 {
				continue
			}
			list := byClass[a.ClassName]
			swapped := false
			for _, j := range list {
				if j == i || swapped {
					continue
				}
				b := created[j]
				if b.TeacherID == a.TeacherID {
					continue
				}
				// 빠른 사전 필터: A가 B 자리에 들어갈 수 있어야 함
				if st.teacherBusy[fmt.Sprintf("%s-%d-%d", a.TeacherID, b.DayOfWeek, b.Period)] {
					continue
				}
				for _, k := range list {
					if k == i || k == j {
						continue
					}
					c := created[k]
					if c.TeacherID == a.TeacherID || c.TeacherID == b.TeacherID {
						continue
					}
					// 빠른 사전 필터: B→C, C→A 교사 충돌 여부 체크
					if st.teacherBusy[fmt.Sprintf("%s-%d-%d", b.TeacherID, c.DayOfWeek, c.Period)] ||
						st.teacherBusy[fmt.Sprintf("%s-%d-%d", c.TeacherID, a.DayOfWeek, a.Period)] {
						continue
					}

					before := st.teacherWeekPenalty(a.TeacherID) + st.teacherWeekPenalty(b.TeacherID) + st.teacherWeekPenalty(c.TeacherID)
					st.mark(a, false)
					st.mark(b, false)
					st.mark(c, false)
					ok := canMoveCell(a, b.DayOfWeek, b.Period) &&
						canMoveCell(b, c.DayOfWeek, c.Period) &&
						canMoveCell(c, a.DayOfWeek, a.Period)
					if ok {
						nA, nB, nC := a, b, c
						nA.DayOfWeek, nA.Period = b.DayOfWeek, b.Period
						nA.ID = fmt.Sprintf("c-%d-%d-%s", nA.DayOfWeek, nA.Period, nA.ClassName)
						nB.DayOfWeek, nB.Period = c.DayOfWeek, c.Period
						nB.ID = fmt.Sprintf("c-%d-%d-%s", nB.DayOfWeek, nB.Period, nB.ClassName)
						nC.DayOfWeek, nC.Period = a.DayOfWeek, a.Period
						nC.ID = fmt.Sprintf("c-%d-%d-%s", nC.DayOfWeek, nC.Period, nC.ClassName)
						st.mark(nA, true)
						st.mark(nB, true)
						st.mark(nC, true)
						after := st.teacherWeekPenalty(a.TeacherID) + st.teacherWeekPenalty(b.TeacherID) + st.teacherWeekPenalty(c.TeacherID)
						if after < before {
							created[i], created[j], created[k] = nA, nB, nC
							improved = true
							swapped = true
							break
						}
						st.mark(nA, false)
						st.mark(nB, false)
						st.mark(nC, false)
					}
					st.mark(a, true)
					st.mark(b, true)
					st.mark(c, true)
				}
			}
		}
		if !improved {
			break
		}
	}
}
