package timetable

import (
	"fmt"
	"math"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// isCoreAcademicSubject는 학생의 인지 피로도가 높은 주요 교과(국·영·수·사·역·과·도덕·한문 등) 여부를 판별합니다.
func isCoreAcademicSubject(subject string) bool {
	s := strings.TrimSpace(subject)
	if s == "" {
		return false
	}
	nonCoreHints := []string{
		"체육", "스포츠", "음악", "미술", "예술", "기술", "가정", "기가",
		"정보", "창체", "자율", "동아리", "진로", "봉사", "주제선택", "보건", "연극",
	}
	for _, hint := range nonCoreHints {
		if strings.Contains(s, hint) {
			return false
		}
	}
	coreHints := []string{
		"국어", "문학", "독서", "화법", "작문", "언어",
		"수학", "미적분", "확률", "기하", "대수",
		"영어", "사회", "역사", "한국사", "도덕", "윤리", "지리", "경제", "정치",
		"과학", "물리", "화학", "생명", "지구", "한문", "제2외국어", "중국어", "일본어",
	}
	for _, hint := range coreHints {
		if strings.Contains(s, hint) {
			return true
		}
	}
	return false
}

func isPhysicalSubject(subject string) bool {
	s := strings.TrimSpace(subject)
	return strings.Contains(s, "체육") || strings.Contains(s, "스포츠")
}

// scorePlacement는 특정 슬롯(day, startP)에 수업 단위 u를 배치할 때의 시간표 품질 점수를 산출합니다.
// 1) 블록 미지정 동일과목 연강 강력 차단
// 2) 하루 주요 교과(국·영·수·사·역·과) 몰림 방지 및 예체능·실습 균형 분산
// 3) 주요 교과 오전 선호 · 체육 점심 직후(5교시) 회피
// 4) 교사 연속 수업(연강) 최소화 및 요일별 부하 균형
func (st *schedState) scorePlacement(u allocUnit, day, startP int) int {
	score := 0
	subj := strings.TrimSpace(u.Load.Subject)
	cdKey := fmt.Sprintf("%s-%d", u.ClassName, day)

	// 1. 비지정(blockHours == 1) 동일 과목 연강 강력 차단 및 동일 요일 2회 배정 시 오전/오후 분리 유도
	if u.Hours == 1 {
		prevSubj := st.classSlotSubj[fmt.Sprintf("%s-%d-%d", u.ClassName, day, startP-1)]
		nextSubj := st.classSlotSubj[fmt.Sprintf("%s-%d-%d", u.ClassName, day, startP+1)]
		if prevSubj == subj || nextSubj == subj {
			score -= 5000
		}
		if st.dayHasSubj[fmt.Sprintf("%s-%d-%s", u.ClassName, day, subj)] > 0 {
			sameHalf := false
			for p := 1; p <= 8; p++ {
				if st.classSlotSubj[fmt.Sprintf("%s-%d-%d", u.ClassName, day, p)] == subj {
					if (p <= 4 && startP <= 4) || (p >= 5 && startP >= 5) {
						sameHalf = true
					}
				}
			}
			if sameHalf {
				score -= 1400
			} else {
				score -= 350
			}
		}
	}

	// 2. 학생 하루 주요 교과(국·영·수·사·역·과) 피로도 균형 분산
	coreCnt := st.dayCoreCount[cdKey]
	nonCoreCnt := st.dayNonCoreCount[cdKey]
	isCore := isCoreAcademicSubject(subj)
	if isCore {
		switch {
		case coreCnt == 0:
			score += 70
		case coreCnt == 1:
			score += 50
		case coreCnt == 2:
			score += 25
		case coreCnt == 3:
			score -= 20
		case coreCnt == 4:
			score -= 240
		default:
			score -= 480 * (coreCnt - 3)
		}
	} else {
		if coreCnt >= 3 {
			score += 45
		} else if coreCnt >= 2 {
			score += 20
		}
		if nonCoreCnt >= 2 {
			score -= 55 * nonCoreCnt
		}
	}

	// 3. 교시별 교과 적합성 (주요 교과 오전 선호, 예체능·실습 오후·중반 균형, 체육 점심 직후 5교시 회피)
	if isCore {
		if startP <= 4 {
			score += 24
		} else if startP == 5 {
			score += 4
		} else {
			score -= 18
		}
	} else {
		if startP >= 3 && startP <= 6 {
			score += 14
		} else if startP == 1 {
			score -= 12
		}
		if isPhysicalSubject(subj) && startP == 5 {
			score -= 28
		}
	}

	// 4. 교사 연속 수업(연강) 정밀 계산 및 주간 시수 대비 월~금 균등 분산
	for _, tid := range protocol.AllLoadTeachers(u.Load) {
		streak := projectedTeacherStreak(st.streakMap[tid], day, startP, u.Hours)
		switch {
		case streak >= 4:
			score -= 9000
		case streak == 3:
			score -= 3800
		case streak == 2:
			score -= 60
		}
		tdCount := st.teacherDayCount[fmt.Sprintf("%s-%d", tid, day)]
		totalTarget := st.teacherTotalTarget[tid]
		activeDays := 5
		if t, ok := st.tMap[tid]; ok && len(t.ItinerantDays) > 0 {
			activeDays = len(t.ItinerantDays)
		}
		avgDay := float64(totalTarget) / float64(activeDays)
		if avgDay < 1.5 {
			avgDay = 2.0
		}
		switch {
		case tdCount == 0:
			score += 280
		case float64(tdCount) < avgDay-0.4:
			score += 95
		case float64(tdCount) <= avgDay+0.5:
			score += 0
		default:
			over := float64(tdCount) - avgDay
			score -= int(over * 340)
		}
		if tdCount >= 4 {
			score -= 520 * (tdCount - 3)
		}
	}

	// 5. 학급·과목별 요일 쏠림 방지용 결정론적 미세 분산
	hash := 0
	for _, r := range u.ClassName + subj {
		hash += int(r)
	}
	score += ((day*7 + startP*3 + hash) % 5)
	return score
}

// bestPlacement는 배치 가능한 모든 (요일, 교시) 후보 중 품질 점수가 가장 높은 슬롯을 반환합니다.
func (st *schedState) bestPlacement(u allocUnit, allowDup, allowSoft bool) (int, int, bool) {
	bestScore := math.MinInt32
	bestDay, bestPeriod := 0, 0
	grade := parseGrade(u.ClassName, u.Load.Grade)
	for day := 1; day <= 5; day++ {
		maxP := st.maxPeriod(grade, day)
		for p := 1; p <= maxP; p++ {
			if !st.canPlace(u, day, p, allowDup, allowSoft) {
				continue
			}
			sc := st.scorePlacement(u, day, p)
			if sc > bestScore {
				bestScore = sc
				bestDay = day
				bestPeriod = p
			}
		}
	}
	if bestDay == 0 {
		return 0, 0, false
	}
	return bestDay, bestPeriod, true
}

// bestGroupPlacement는 동시수업 그룹의 모든 구성원이 동시 배치 가능한 슬롯 중 합산 품질 점수가 가장 높은 슬롯을 반환합니다.
func (st *schedState) bestGroupPlacement(roundUnits []allocUnit, allowDup, allowSoft bool) (int, int, bool) {
	bestScore := math.MinInt32
	bestDay, bestPeriod := 0, 0
	for day := 1; day <= 5; day++ {
		for p := 1; p <= 8; p++ {
			allOK := true
			totalScore := 0
			for _, u := range roundUnits {
				if !st.canPlace(u, day, p, allowDup, allowSoft) {
					allOK = false
					break
				}
				totalScore += st.scorePlacement(u, day, p)
			}
			if allOK {
				// 고정 공강(부장회의 등)이 몰린 교시에는 대규모 동시수업 배치를 피하도록 유도
				for _, ct := range st.constraints {
					if ct.ConstraintType == protocol.ConstraintHardAvoid && ct.DayOfWeek == day && ct.Period == p {
						totalScore -= 150
					}
				}
				if totalScore > bestScore {
					bestScore = totalScore
					bestDay = day
					bestPeriod = p
				}
			}
		}
	}
	if bestDay == 0 {
		return 0, 0, false
	}
	return bestDay, bestPeriod, true
}

// projectedTeacherStreak는 (day, startP..startP+hours-1) 배치 시 해당 교사의 실제 연속 교시 길이를 계산합니다.
func projectedTeacherStreak(slots map[int]bool, day, startP, hours int) int {
	left := 0
	for p := startP - 1; p >= 1; p-- {
		if slots != nil && slots[day*10+p] {
			left++
		} else {
			break
		}
	}
	right := 0
	for p := startP + hours; p <= 8; p++ {
		if slots != nil && slots[day*10+p] {
			right++
		} else {
			break
		}
	}
	return left + hours + right
}

func countDayTeacher3Plus(slots map[int]bool, day int) int {
	if slots == nil {
		return 0
	}
	cnt, streak := 0, 0
	for p := 1; p <= 8; p++ {
		if slots[day*10+p] {
			streak++
		} else {
			if streak >= 3 {
				cnt += streak - 2
			}
			streak = 0
		}
	}
	if streak >= 3 {
		cnt += streak - 2
	}
	return cnt
}

// teacherWeekPenalty는 교사 1명의 주간 시간표에서 4연강+·3연강·하루 몰림·불필요한 전일 공강·요일 편차를 합산 평가합니다.
func (st *schedState) teacherWeekPenalty(tid string) int {
	if tid == "" {
		return 0
	}
	slots := st.streakMap[tid]
	total := 0
	var dayCnt [6]int
	pen := 0
	for day := 1; day <= 5; day++ {
		c := st.teacherDayCount[fmt.Sprintf("%s-%d", tid, day)]
		dayCnt[day] = c
		total += c
		if c >= 5 {
			pen += 600 * (c - 4)
		}
		streak := 0
		for p := 1; p <= 8; p++ {
			if slots != nil && slots[day*10+p] {
				streak++
			} else {
				if streak >= 4 {
					pen += 12000 * (streak - 3)
				} else if streak == 3 {
					pen += 2400
				} else if streak == 2 {
					pen += 20
				}
				streak = 0
			}
		}
		if streak >= 4 {
			pen += 12000 * (streak - 3)
		} else if streak == 3 {
			pen += 2400
		} else if streak == 2 {
			pen += 20
		}
	}
	t := st.tMap[tid]
	isFixedDays := len(t.ItinerantDays) > 0 || strings.EqualFold(string(t.TeacherType), "PART_TIME")
	activeDays := 5
	if len(t.ItinerantDays) > 0 {
		activeDays = len(t.ItinerantDays)
	}
	avg := float64(total) / float64(activeDays)
	for day := 1; day <= 5; day++ {
		if len(t.ItinerantDays) > 0 && !containsInt(t.ItinerantDays, day) {
			continue
		}
		if !isFixedDays && total >= 10 && dayCnt[day] == 0 {
			pen += 500
		}
		diff := float64(dayCnt[day]) - avg
		pen += int(diff * diff * 65)
	}
	return pen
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

// reduceTeacherThreeStreaks는 초기 자동 편성 직후 잔여 교사 3·4연강 및 요일별 시수 편중·전일 공강을
// 같은 학급 내 일반 셀 맞교환 및 빈 교시 이동으로 반복 최적화합니다.
func (st *schedState) reduceTeacherThreeStreaks(created []protocol.TimetableCell) {
	if len(created) < 2 {
		return
	}
	byClass := make(map[string][]int)
	for i := range created {
		c := created[i]
		if c.IsLocked || c.BlockGroupID != "" || c.ElectiveGroup != "" {
			continue
		}
		byClass[c.ClassName] = append(byClass[c.ClassName], i)
	}

	canMoveTo := func(c protocol.TimetableCell, newDay, newP int) bool {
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
		// 비지정 동일 과목 연강 생성 방지 및 동일 요일 중복 악화 방지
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

	for pass := 0; pass < 14; pass++ {
		improved := false
		for i := range created {
			a := created[i]
			if a.IsLocked || a.BlockGroupID != "" || a.ElectiveGroup != "" {
				continue
			}
			if !st.needsBalancePass(a.TeacherID) {
				continue
			}
			bestJ := -1
			bestGain := 0
			basePenA := st.teacherWeekPenalty(a.TeacherID)
			for _, j := range byClass[a.ClassName] {
				if i == j {
					continue
				}
				b := created[j]
				if b.TeacherID == a.TeacherID || (a.DayOfWeek == b.DayOfWeek && a.Period == b.Period) {
					continue
				}
				before := basePenA + st.teacherWeekPenalty(b.TeacherID)
				st.mark(a, false)
				st.mark(b, false)
				okA := canMoveTo(a, b.DayOfWeek, b.Period)
				okB := okA && canMoveTo(b, a.DayOfWeek, a.Period)
				if okB {
					newA, newB := a, b
					newA.DayOfWeek, newA.Period = b.DayOfWeek, b.Period
					newB.DayOfWeek, newB.Period = a.DayOfWeek, a.Period
					st.mark(newA, true)
					st.mark(newB, true)
					after := st.teacherWeekPenalty(a.TeacherID) + st.teacherWeekPenalty(b.TeacherID)
					if gain := before - after; gain > bestGain {
						bestGain = gain
						bestJ = j
					}
					st.mark(newA, false)
					st.mark(newB, false)
				}
				st.mark(a, true)
				st.mark(b, true)
			}
			if bestJ >= 0 {
				b := created[bestJ]
				st.mark(a, false)
				st.mark(b, false)
				newA, newB := a, b
				newA.DayOfWeek, newA.Period = b.DayOfWeek, b.Period
				newA.ID = fmt.Sprintf("c-%d-%d-%s", newA.DayOfWeek, newA.Period, newA.ClassName)
				newB.DayOfWeek, newB.Period = a.DayOfWeek, a.Period
				newB.ID = fmt.Sprintf("c-%d-%d-%s", newB.DayOfWeek, newB.Period, newB.ClassName)
				st.mark(newA, true)
				st.mark(newB, true)
				created[i], created[bestJ] = newA, newB
				improved = true
			}
		}
		if !improved {
			break
		}
	}
}

func containsInt(list []int, target int) bool {
	for _, v := range list {
		if v == target {
			return true
		}
	}
	return false
}
