package timetable

import (
	"fmt"
	"sort"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestHighSchoolCreditSystemSimulation은 고교학점제(24학급·792교시: 2학년 선택 A/B그룹, 3학년 선택 C/D그룹,
// 2연강 실험 블록, 특별실, 고정 공강 제약, 순회교사, 창체 고정) 환경에서의 자동 편성 품질을 로컬 시뮬레이션으로 검증합니다.
func TestHighSchoolCreditSystemSimulation(t *testing.T) {
	cfg := protocol.SchoolConfig{
		ID:               "default",
		SchoolLevel:      "HIGH",
		GradeClassCounts: map[int]int{1: 8, 2: 8, 3: 8},
		DailyPeriodLimits: map[int]map[int]int{
			1: {1: 6, 2: 6, 3: 7, 4: 7, 5: 7},
			2: {1: 6, 2: 6, 3: 7, 4: 7, 5: 7},
			3: {1: 6, 2: 6, 3: 7, 4: 7, 5: 7},
		},
		SpecialRooms: []protocol.SpecialRoom{
			{Name: "과학실", MaxConcurrent: 2},
			{Name: "정보실", MaxConcurrent: 2},
			{Name: "체육관", MaxConcurrent: 2},
		},
	}

	tMap := make(map[string]protocol.Teacher)
	var loads []protocol.TeachingLoad
	var constraints []protocol.TeacherConstraint
	tSeq := 0
	addTeacher := func(name, subj string, itin []int) string {
		tSeq++
		tid := fmt.Sprintf("ht%02d", tSeq)
		tMap[tid] = protocol.Teacher{ID: tid, Name: name, Subject: subj, ItinerantDays: itin}
		return tid
	}

	// 1. 공통 교과 교사군 생성 (국·수·영·사·과·체·음미·정보 등)
	makePool := func(subj string, cnt int) []string {
		out := make([]string, 0, cnt)
		for i := 1; i <= cnt; i++ {
			out = append(out, addTeacher(fmt.Sprintf("%s교사%d", subj, i), subj, nil))
		}
		return out
	}
	korPool := makePool("국어", 9)
	mathPool := makePool("수학", 9)
	engPool := makePool("영어", 9)
	socPool := makePool("사회", 7)
	sciPool := makePool("과학", 7)
	pePool := makePool("체육", 4)
	artPool := makePool("예술", 3)
	infoPool := makePool("정보", 3)
	// 순회교사 (월·수·금 출강)
	itinLang2 := addTeacher("중국어순회", "중국어", []int{1, 3, 5})

	// 고정 공강 제약(부장회의 화요일 6교시: 5명)
	for _, tid := range []string{korPool[0], mathPool[0], engPool[0], socPool[0], sciPool[0]} {
		constraints = append(constraints, protocol.TeacherConstraint{
			TeacherID: tid, DayOfWeek: 2, Period: 6, ConstraintType: protocol.ConstraintHardAvoid, Reason: "부장회의",
		})
	}

	addGradeLoads := func(grade int, subj string, pool []string, hours, blockHours int, room, simGroup string) {
		byT := make(map[string]map[string]int)
		for c := 1; c <= 8; c++ {
			tid := pool[(c-1)%len(pool)]
			if byT[tid] == nil {
				byT[tid] = make(map[string]int)
			}
			byT[tid][fmt.Sprintf("%d-%d", grade, c)] = hours
		}
		tids := make([]string, 0, len(byT))
		for tid := range byT {
			tids = append(tids, tid)
		}
		sort.Strings(tids)
		for _, tid := range tids {
			ch := byT[tid]
			loads = append(loads, protocol.TeachingLoad{
				ID:                fmt.Sprintf("ld-g%d-%s-%s-%s", grade, subj, simGroup, tid),
				TeacherID:         tid,
				Grade:             grade,
				Subject:           subj,
				BlockHours:        blockHours,
				DedicatedRoom:     room,
				SimultaneousGroup: simGroup,
				ClassHours:        ch,
			})
		}
	}

	// [1학년] 공통과목 30h + 창체 3h = 33h (과학탐구실험 2연강 포함)
	addGradeLoads(1, "공통국어", korPool[0:3], 4, 1, "", "")
	addGradeLoads(1, "공통수학", mathPool[0:3], 4, 1, "", "")
	addGradeLoads(1, "공통영어", engPool[0:3], 4, 1, "", "")
	addGradeLoads(1, "통합사회", socPool[0:3], 4, 1, "", "")
	addGradeLoads(1, "통합과학", sciPool[0:3], 4, 1, "", "")
	addGradeLoads(1, "과학탐구실험", sciPool[3:5], 2, 2, "과학실", "") // 2연강 + 전용실
	addGradeLoads(1, "한국사", socPool[3:5], 3, 1, "", "")
	addGradeLoads(1, "체육", pePool[0:2], 2, 1, "체육관", "")
	addGradeLoads(1, "음악·미술", artPool[0:2], 2, 1, "", "")
	addGradeLoads(1, "정보", infoPool[0:2], 1, 1, "정보실", "")

	// [2학년] 필수 22h + 고교학점제 선택 A그룹(4h) + 선택 B그룹(4h) + 창체 3h = 33h
	addGradeLoads(2, "문학", korPool[3:6], 4, 1, "", "")
	addGradeLoads(2, "대수", mathPool[3:6], 4, 1, "", "")
	addGradeLoads(2, "영어I", engPool[3:6], 4, 1, "", "")
	addGradeLoads(2, "체육2", pePool[1:3], 2, 1, "체육관", "")
	addGradeLoads(2, "예술2", artPool[1:3], 2, 1, "", "")
	addGradeLoads(2, "진로영어", engPool[6:9], 3, 1, "", "")
	addGradeLoads(2, "정보2", infoPool[1:3], 3, 1, "정보실", "")
	// 2학년 선택 A그룹 (8개 반 동시 이동수업, 8명 교사가 각 1분반씩 4시간)
	selATeachers := []string{sciPool[0], sciPool[1], sciPool[2], sciPool[3], socPool[0], socPool[1], socPool[2], socPool[3]}
	selASubjects := []string{"물리학", "화학", "생명과학", "지구과학", "세계지리", "경제", "정치와법", "사회문화"}
	for c := 1; c <= 8; c++ {
		loads = append(loads, protocol.TeachingLoad{
			ID:                fmt.Sprintf("ld-g2-selA-%d", c),
			TeacherID:         selATeachers[c-1],
			Grade:             2,
			Subject:           selASubjects[c-1],
			BlockHours:        1,
			SimultaneousGroup: "2학년_선택A",
			ClassHours:        map[string]int{fmt.Sprintf("2-%d", c): 4},
		})
	}
	// 2학년 선택 B그룹 (8개 반 동시 이동수업, 4시간)
	selBTeachers := []string{korPool[6], korPool[7], mathPool[6], mathPool[7], socPool[4], socPool[5], sciPool[4], sciPool[5]}
	selBSubjects := []string{"화법과작문", "언어와매체", "미적분", "확률과통계", "동아시아사", "세계사", "물리실험", "화학실험"}
	for c := 1; c <= 8; c++ {
		loads = append(loads, protocol.TeachingLoad{
			ID:                fmt.Sprintf("ld-g2-selB-%d", c),
			TeacherID:         selBTeachers[c-1],
			Grade:             2,
			Subject:           selBSubjects[c-1],
			BlockHours:        1,
			SimultaneousGroup: "2학년_선택B",
			ClassHours:        map[string]int{fmt.Sprintf("2-%d", c): 4},
		})
	}

	// [3학년] 필수 18h + 고교학점제 선택 C그룹(4h) + 선택 D그룹(4h) + 선택 E그룹(4h) + 창체 3h = 33h
	addGradeLoads(3, "독서", korPool[6:9], 4, 1, "", "")
	addGradeLoads(3, "심화수학", mathPool[6:9], 4, 1, "", "")
	addGradeLoads(3, "영어독해", engPool[6:9], 4, 1, "", "")
	addGradeLoads(3, "스포츠생활", pePool[2:4], 2, 1, "체육관", "")
	addGradeLoads(3, "생활과윤리", socPool[5:7], 2, 1, "", "")
	addGradeLoads(3, "제2외국어", []string{itinLang2, infoPool[0], artPool[0], korPool[8]}, 2, 1, "", "")
	selCTeachers := []string{sciPool[0], sciPool[1], sciPool[2], sciPool[3], socPool[0], socPool[1], socPool[2], socPool[3]}
	for c := 1; c <= 8; c++ {
		loads = append(loads, protocol.TeachingLoad{
			ID:                fmt.Sprintf("ld-g3-selC-%d", c),
			TeacherID:         selCTeachers[c-1],
			Grade:             3,
			Subject:           "심화탐구C" + fmt.Sprintf("%d", c),
			BlockHours:        1,
			SimultaneousGroup: "3학년_선택C",
			ClassHours:        map[string]int{fmt.Sprintf("3-%d", c): 4},
		})
	}
	selDTeachers := []string{korPool[3], korPool[4], mathPool[3], mathPool[4], engPool[3], engPool[4], sciPool[5], sciPool[6]}
	for c := 1; c <= 8; c++ {
		loads = append(loads, protocol.TeachingLoad{
			ID:                fmt.Sprintf("ld-g3-selD-%d", c),
			TeacherID:         selDTeachers[c-1],
			Grade:             3,
			Subject:           "진로선택D" + fmt.Sprintf("%d", c),
			BlockHours:        1,
			SimultaneousGroup: "3학년_선택D",
			ClassHours:        map[string]int{fmt.Sprintf("3-%d", c): 4},
		})
	}
	selETeachers := []string{korPool[5], korPool[8], mathPool[5], mathPool[8], engPool[5], socPool[6], infoPool[2], artPool[2]}
	for c := 1; c <= 8; c++ {
		loads = append(loads, protocol.TeachingLoad{
			ID:                fmt.Sprintf("ld-g3-selE-%d", c),
			TeacherID:         selETeachers[c-1],
			Grade:             3,
			Subject:           "융합선택E" + fmt.Sprintf("%d", c),
			BlockHours:        1,
			SimultaneousGroup: "3학년_선택E",
			ClassHours:        map[string]int{fmt.Sprintf("3-%d", c): 4},
		})
	}

	st := newSchedState(cfg, tMap, constraints)
	// 창체 3슬롯 고정 (수7, 목7, 금7) - 24학급
	locked := make([]protocol.TimetableCell, 0, 72)
	for _, d := range []int{3, 4, 5} {
		ci := 0
		for g := 1; g <= 3; g++ {
			for c := 1; c <= 8; c++ {
				ci++
				tid := fmt.Sprintf("ht%02d", ci)
				cell := protocol.TimetableCell{
					ID: fmt.Sprintf("c-%d-7-%d-%d", d, g, c), DayOfWeek: d, Period: 7,
					ClassName: fmt.Sprintf("%d-%d", g, c), Grade: g, Subject: "창체",
					TeacherID: tid, IsLocked: true,
				}
				st.mark(cell, true)
				locked = append(locked, cell)
			}
		}
	}

	var units []allocUnit
	for _, ld := range loads {
		keys := make([]string, 0, len(ld.ClassHours))
		for cls := range ld.ClassHours {
			keys = append(keys, cls)
		}
		sort.Strings(keys)
		for _, cls := range keys {
			rem := ld.ClassHours[cls]
			if ld.BlockHours >= 2 {
				for rem >= ld.BlockHours {
					units = append(units, allocUnit{Load: ld, ClassName: cls, Hours: ld.BlockHours})
					rem -= ld.BlockHours
				}
			}
			for rem > 0 {
				units = append(units, allocUnit{Load: ld, ClassName: cls, Hours: 1})
				rem--
			}
		}
	}
	for _, c := range locked {
		st.teacherTotalTarget[c.TeacherID]++
	}
	for _, u := range units {
		st.teacherTotalTarget[u.Load.TeacherID] += u.Hours
	}

	// 실제 AutoGenerateFromCurriculumDetailed와 동일한 배치 파이프라인 실행
	sort.SliceStable(units, func(i, j int) bool {
		score := func(u allocUnit) int {
			p := 0
			if u.Load.SimultaneousGroup != "" {
				p += 120
			}
			if len(tMap[u.Load.TeacherID].ItinerantDays) > 0 {
				p += 80
			}
			if u.Hours >= 2 {
				p += 50
			}
			if u.Load.DedicatedRoom != "" {
				p += 30
			}
			p += st.teacherTotalTarget[u.Load.TeacherID]
			return p
		}
		if score(units[i]) != score(units[j]) {
			return score(units[i]) > score(units[j])
		}
		if units[i].ClassName != units[j].ClassName {
			return units[i].ClassName < units[j].ClassName
		}
		return units[i].Load.ID < units[j].Load.ID
	})

	start := time.Now()
	var created []protocol.TimetableCell
	placeUnit := func(u allocUnit, day, startP int) {
		roomName := effectiveRoomWithConfig(u.Load, tMap[u.Load.TeacherID], u.ClassName, cfg)
		blockID := ""
		if u.Hours >= 2 {
			blockID = fmt.Sprintf("blk-%s-%d-%d", u.ClassName, day, startP)
		}
		for off := 0; off < u.Hours; off++ {
			curP := startP + off
			cell := protocol.TimetableCell{
				ID: fmt.Sprintf("c-%d-%d-%s", day, curP, u.ClassName), DayOfWeek: day, Period: curP,
				ClassName: u.ClassName, Grade: parseGrade(u.ClassName, u.Load.Grade),
				Subject: u.Load.Subject, TeacherID: u.Load.TeacherID, Room: roomName,
				ElectiveGroup: u.Load.SimultaneousGroup, BlockGroupID: blockID,
			}
			st.mark(cell, true)
			created = append(created, cell)
		}
	}

	simQueues := make(map[string]map[string][]allocUnit)
	var simOrder []string
	var normalUnits []allocUnit
	for _, u := range units {
		if g := u.Load.SimultaneousGroup; g != "" {
			if _, ok := simQueues[g]; !ok {
				simOrder = append(simOrder, g)
				simQueues[g] = make(map[string][]allocUnit)
			}
			mk := u.Load.ID + "|" + u.ClassName
			simQueues[g][mk] = append(simQueues[g][mk], u)
		} else {
			normalUnits = append(normalUnits, u)
		}
	}

	var unplacedUnits []allocUnit
	for _, gKey := range simOrder {
		memberMap := simQueues[gKey]
		memberKeys := make([]string, 0, len(memberMap))
		maxRounds := 0
		for mk, q := range memberMap {
			memberKeys = append(memberKeys, mk)
			if len(q) > maxRounds {
				maxRounds = len(q)
			}
		}
		sort.Strings(memberKeys)
		for round := 0; round < maxRounds; round++ {
			var roundUnits []allocUnit
			for _, mk := range memberKeys {
				if round < len(memberMap[mk]) {
					roundUnits = append(roundUnits, memberMap[mk][round])
				}
			}
			placed := false
			for _, allowSoft := range []bool{false, true} {
				if placed {
					break
				}
				for _, allowDup := range []bool{false, true} {
					if day, p, ok := st.bestGroupPlacement(roundUnits, allowDup, allowSoft); ok {
						for _, u := range roundUnits {
							placeUnit(u, day, p)
						}
						placed = true
						break
					}
				}
			}
			if !placed {
				unplacedUnits = append(unplacedUnits, roundUnits...)
			}
		}
	}

	for _, u := range normalUnits {
		placed := false
		for _, allowSoft := range []bool{false, true} {
			if placed {
				break
			}
			for _, allowDup := range []bool{false, true} {
				if day, p, ok := st.bestPlacement(u, allowDup, allowSoft); ok {
					placeUnit(u, day, p)
					placed = true
					break
				}
			}
		}
		if !placed {
			for k := 0; k < u.Hours; k++ {
				unplacedUnits = append(unplacedUnits, allocUnit{Load: u.Load, ClassName: u.ClassName, Hours: 1})
			}
		}
	}

	repaired, unplaced := 0, 0
	var remUnplaced []allocUnit
	for _, u := range unplacedUnits {
		nextCreated, _, ok := repairUnplacedWithEjectionChain(u, st, created, cfg, tMap, 5, 900)
		if ok {
			created = nextCreated
			repaired++
		} else {
			remUnplaced = append(remUnplaced, u)
		}
	}

	measure := func() (s4, s3, freeDays, skewed int) {
		for tid, tc := range tMap {
			tot, mn, mx := 0, 99, 0
			for d := 1; d <= 5; d++ {
				cnt := st.teacherDayCount[fmt.Sprintf("%s-%d", tid, d)]
				tot += cnt
				if len(tc.ItinerantDays) == 0 {
					if cnt < mn {
						mn = cnt
					}
					if cnt > mx {
						mx = cnt
					}
				}
				streak := 0
				flush := func() {
					if streak >= 4 {
						s4++
					} else if streak == 3 {
						s3++
					}
					streak = 0
				}
				for p := 1; p <= 8; p++ {
					if p == 5 {
						flush()
					}
					if st.streakMap[tid] != nil && st.streakMap[tid][d*10+p] {
						streak++
					} else {
						flush()
					}
				}
				flush()
			}
			if len(tc.ItinerantDays) == 0 && tot >= 10 && mn == 0 {
				freeDays++
			}
			if len(tc.ItinerantDays) == 0 && mx-mn >= 3 {
				skewed++
			}
		}
		return
	}

	b4, b3, bFree, bSkew := measure()
	st.reduceTeacherThreeStreaks(created)
	st.optimizeElectiveGroupSlots(created)
	st.reduceTeacherThreeStreaks(created)
	if len(remUnplaced) > 0 {
		st.relaxStreakLimit = true
		for _, u := range remUnplaced {
			nextCreated, _, ok := repairUnplacedWithEjectionChain(u, st, created, cfg, tMap, 5, 1200)
			if ok {
				created = nextCreated
				repaired++
			} else {
				unplaced++
				diag := diagnoseUnplacedUnit(u, st, tMap)
				t.Logf("  [미배정 진단] %s반 %s(%s, 총%dh) — %s", u.ClassName, u.Load.Subject, tMap[u.Load.TeacherID].Name, st.teacherTotalTarget[u.Load.TeacherID], diag.PrimaryCause)
				for d := 1; d <= 5; d++ {
					for p := 1; p <= st.maxPeriod(2, d); p++ {
						if !st.slotBusy[fmt.Sprintf("%s-%d-%d", u.ClassName, d, p)] {
							t.Logf("    -> %s반 빈칸: 요일%d %d교시 (교사바쁨=%v)", u.ClassName, d, p, st.teacherBusy[fmt.Sprintf("%s-%d-%d", u.Load.TeacherID, d, p)])
						}
					}
				}
			}
		}
		st.relaxStreakLimit = false
		st.reduceTeacherThreeStreaks(created)
		st.optimizeElectiveGroupSlots(created)
		st.reduceTeacherThreeStreaks(created)
	}
	a4, a3, aFree, aSkew := measure()
	elapsed := time.Since(start)

	t.Logf("[고교학점제 24학급 792교시 시뮬레이션] 배치=%d/792 (선택5그룹+2연강+전용실+공강+순회, FET복구=%d), 미배정=%d, 소요=%v",
		len(locked)+len(created), repaired, unplaced, elapsed)
	t.Logf("  후처리 전: 4연강+=%d, 3연강=%d, 전일공강(10h+)=%d명, 요일편차3+=%d명", b4, b3, bFree, bSkew)
	t.Logf("  후처리 후: 4연강+=%d, 3연강=%d, 전일공강(10h+)=%d명, 요일편차3+=%d명", a4, a3, aFree, aSkew)

	if unplaced > 1 {
		t.Fatalf("고교학점제 시뮬레이션 미배정 %d건 발생 (허용 상한: 1건 이하)", unplaced)
	}
	if a4 > 0 {
		t.Fatalf("고교학점제 시뮬레이션 4연강+ %d건 남음", a4)
	}
	if a3 > 10 {
		t.Fatalf("고교학점제 시뮬레이션 3연강 %d건 남음 (목표: 10건 이하)", a3)
	}
}
