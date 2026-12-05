package timetable

import (
	"fmt"
	"sort"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

func TestCurriculumScoringAvoidsUnplannedConsecutiveAndCoreOverload(t *testing.T) {
	cfg := protocol.SchoolConfig{
		ID:               "default",
		SchoolLevel:      "MIDDLE",
		GradeClassCounts: map[int]int{1: 1},
		DailyPeriodLimits: map[int]map[int]int{
			1: {1: 6, 2: 6, 3: 6, 4: 6, 5: 6},
		},
	}
	tMap := map[string]protocol.Teacher{
		"t1": {ID: "t1", Name: "김국어", Subject: "국어"},
		"t2": {ID: "t2", Name: "이수학", Subject: "수학"},
		"t3": {ID: "t3", Name: "박체육", Subject: "체육"},
	}
	st := newSchedState(cfg, tMap, nil)

	// 월요일 1~4교시에 국·영·수·과 주요교과 4개를 미리 배치
	preplaced := []protocol.TimetableCell{
		{ID: "c-1-1-1-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t1", Room: "1-1교실"},
		{ID: "c-1-2-1-1", DayOfWeek: 1, Period: 2, ClassName: "1-1", Grade: 1, Subject: "영어", TeacherID: "t2", Room: "1-1교실"},
		{ID: "c-1-3-1-1", DayOfWeek: 1, Period: 3, ClassName: "1-1", Grade: 1, Subject: "사회", TeacherID: "t2", Room: "1-1교실"},
		{ID: "c-1-4-1-1", DayOfWeek: 1, Period: 4, ClassName: "1-1", Grade: 1, Subject: "과학", TeacherID: "t2", Room: "1-1교실"},
	}
	for _, c := range preplaced {
		st.mark(c, true)
	}

	// 1. 주요교과(수학)는 이미 주요교과 4개가 찬 월요일을 피해 화~금 오전에 배정되어야 함
	mathUnit := allocUnit{
		Load:      protocol.TeachingLoad{ID: "ld-math", TeacherID: "t2", Grade: 1, Subject: "수학", BlockHours: 1},
		ClassName: "1-1",
		Hours:     1,
	}
	day, period, ok := st.bestPlacement(mathUnit, false, false)
	if !ok {
		t.Fatalf("수학 배치 슬롯을 찾지 못했습니다")
	}
	if day == 1 {
		t.Fatalf("주요교과 4개가 몰린 월요일에 수학이 추가 배정되었습니다 (day=%d, period=%d)", day, period)
	}

	// 2. 비지정(blockHours=1) 국어를 allowDup=true로 월요일에 추가 배치해야 할 때도 2교시(1교시 국어 인접)가 아닌 5~6교시(점심 후)가 높은 점수를 받아야 함
	korUnit := allocUnit{
		Load:      protocol.TeachingLoad{ID: "ld-kor", TeacherID: "t1", Grade: 1, Subject: "국어", BlockHours: 1},
		ClassName: "1-1",
		Hours:     1,
	}
	scoreAdj := st.scorePlacement(korUnit, 1, 2)
	scoreAfterLunch := st.scorePlacement(korUnit, 1, 5)
	if scoreAdj >= scoreAfterLunch {
		t.Fatalf("비지정 동일과목 연강 점수(%d)가 점심 후 분산 점수(%d)보다 낮아야 합니다", scoreAdj, scoreAfterLunch)
	}

	// 3. 체육은 점심 직후 5교시보다 6교시/오전 말미를 선호해야 함
	peUnit := allocUnit{
		Load:      protocol.TeachingLoad{ID: "ld-pe", TeacherID: "t3", Grade: 1, Subject: "체육", BlockHours: 1},
		ClassName: "1-1",
		Hours:     1,
	}
	if st.scorePlacement(peUnit, 1, 5) >= st.scorePlacement(peUnit, 1, 6) {
		t.Fatalf("체육 5교시(점심 직후) 점수가 6교시 점수보다 낮아야 합니다")
	}
}

func TestCurriculumScoringStronglyAvoidsTeacherThreeConsecutive(t *testing.T) {
	cfg := protocol.SchoolConfig{
		ID:               "default",
		SchoolLevel:      "MIDDLE",
		GradeClassCounts: map[int]int{1: 3},
		DailyPeriodLimits: map[int]map[int]int{
			1: {1: 6, 2: 6, 3: 6, 4: 6, 5: 6},
		},
	}
	tMap := map[string]protocol.Teacher{
		"t1": {ID: "t1", Name: "김국어", Subject: "국어"},
		"t2": {ID: "t2", Name: "이수학", Subject: "수학"},
	}
	st := newSchedState(cfg, tMap, nil)

	// t1 교사가 월요일 1, 2교시에 이미 수업이 있는 상태
	st.mark(protocol.TimetableCell{ID: "c-1-1-1-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t1", Room: "1-1교실"}, true)
	st.mark(protocol.TimetableCell{ID: "c-1-2-1-2", DayOfWeek: 1, Period: 2, ClassName: "1-2", Grade: 1, Subject: "국어", TeacherID: "t1", Room: "1-2교실"}, true)

	u := allocUnit{
		Load:      protocol.TeachingLoad{ID: "ld-kor", TeacherID: "t1", Grade: 1, Subject: "국어", BlockHours: 1},
		ClassName: "1-3",
		Hours:     1,
	}
	// 월요일 3교시(3연강 발생) vs 월요일 6교시(비연강) 점수 비교
	sc3Streak := st.scorePlacement(u, 1, 3)
	scNonStreak := st.scorePlacement(u, 1, 6)
	if sc3Streak >= scNonStreak-1000 {
		t.Fatalf("3연강 점수(%d)가 비연강 점수(%d)보다 압도적으로 낮아야 합니다", sc3Streak, scNonStreak)
	}
	day, p, ok := st.bestPlacement(u, false, false)
	if !ok {
		t.Fatal("배치 후보를 찾지 못했습니다")
	}
	if day == 1 && p == 3 {
		t.Fatalf("2연강 이하 빈자리가 있는데 3연강(월요일 3교시)에 배정되었습니다")
	}
	// 월요일(이미 2시간)보다 수업이 0시간인 다른 요일(화~금)에 우선 분산 배정되어야 함
	if day == 1 {
		t.Fatalf("빈 요일(화~금)이 있는데 이미 2시간이 찬 월요일에 몰아 배정되었습니다 (day=%d, p=%d)", day, p)
	}
}

// TestLargeSchool24ClassesSimulation은 실제 중학교 24학급(792교시, 교사 45명, 창체 3슬롯 고정) 규모로
// 자동 편성 품질(4연강+, 3연강, 전일공강, 요일 편중, 미배정, 소요시간)을 로컬 시뮬레이션으로 검증합니다.
func TestLargeSchool24ClassesSimulation(t *testing.T) {
	cfg := protocol.SchoolConfig{
		ID:               "default",
		SchoolLevel:      "MIDDLE",
		GradeClassCounts: map[int]int{1: 8, 2: 8, 3: 8},
		DailyPeriodLimits: map[int]map[int]int{
			1: {1: 6, 2: 6, 3: 7, 4: 7, 5: 7},
			2: {1: 6, 2: 6, 3: 7, 4: 7, 5: 7},
			3: {1: 6, 2: 6, 3: 7, 4: 7, 5: 7},
		},
	}

	// 학급당 30시간 일반 교과 + 3시간 창체 고정 = 33시간 × 24학급 = 792교시
	type subjSpec struct {
		name     string
		hours    int // 학급당 주당 시수
		teachers int // 해당 교과 교사 수
	}
	specs := []subjSpec{
		{"국어", 4, 6},
		{"수학", 4, 6},
		{"영어", 4, 6},
		{"과학", 4, 6},
		{"사회", 3, 4},
		{"역사", 2, 3},
		{"도덕", 2, 3},
		{"체육", 3, 4},
		{"음악", 2, 3},
		{"미술", 1, 2},
		{"기술·가정", 1, 2},
	}
	tMap := make(map[string]protocol.Teacher)
	var loads []protocol.TeachingLoad
	tIdx := 0
	for _, sp := range specs {
		var tids []string
		for k := 0; k < sp.teachers; k++ {
			tIdx++
			tid := fmt.Sprintf("t%02d", tIdx)
			tMap[tid] = protocol.Teacher{ID: tid, Name: fmt.Sprintf("%s교사%d", sp.name, k+1), Subject: sp.name}
			tids = append(tids, tid)
		}
		// 24학급을 교과 교사들에게 균등 배분
		byTeacher := make(map[string]map[string]int)
		classIdx := 0
		for g := 1; g <= 3; g++ {
			for c := 1; c <= 8; c++ {
				tid := tids[classIdx%len(tids)]
				if byTeacher[tid] == nil {
					byTeacher[tid] = make(map[string]int)
				}
				byTeacher[tid][fmt.Sprintf("%d-%d", g, c)] = sp.hours
				classIdx++
			}
		}
		for _, tid := range tids {
			loads = append(loads, protocol.TeachingLoad{
				ID:         fmt.Sprintf("ld-%s-%s", tid, sp.name),
				TeacherID:  tid,
				Subject:    sp.name,
				BlockHours: 1,
				ClassHours: byTeacher[tid],
			})
		}
	}

	st := newSchedState(cfg, tMap, nil)
	// 창체 3슬롯 고정 (수7, 목7, 금7) - 24학급에 교사 1~24 배정
	locked := make([]protocol.TimetableCell, 0, 72)
	caDays := []int{3, 4, 5}
	for _, d := range caDays {
		ci := 0
		for g := 1; g <= 3; g++ {
			for c := 1; c <= 8; c++ {
				ci++
				tid := fmt.Sprintf("t%02d", ci)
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
			for h := 0; h < ld.ClassHours[cls]; h++ {
				units = append(units, allocUnit{Load: ld, ClassName: cls, Hours: 1})
			}
		}
	}
	for _, c := range locked {
		st.teacherTotalTarget[c.TeacherID]++
	}
	for _, u := range units {
		st.teacherTotalTarget[u.Load.TeacherID] += u.Hours
	}
	sort.SliceStable(units, func(i, j int) bool {
		pi := st.teacherTotalTarget[units[i].Load.TeacherID]
		pj := st.teacherTotalTarget[units[j].Load.TeacherID]
		if pi != pj {
			return pi > pj
		}
		if units[i].ClassName != units[j].ClassName {
			return units[i].ClassName < units[j].ClassName
		}
		return units[i].Load.ID < units[j].Load.ID
	})

	start := time.Now()
	var created []protocol.TimetableCell
	var unplacedUnits []allocUnit
	for _, u := range units {
		placed := false
		for _, allowDup := range []bool{false, true} {
			if day, p, ok := st.bestPlacement(u, allowDup, false); ok {
				c := protocol.TimetableCell{
					ID: fmt.Sprintf("c-%d-%d-%s", day, p, u.ClassName), DayOfWeek: day, Period: p,
					ClassName: u.ClassName, Grade: parseGrade(u.ClassName, 1),
					Subject: u.Load.Subject, TeacherID: u.Load.TeacherID,
				}
				st.mark(c, true)
				created = append(created, c)
				placed = true
				break
			}
		}
		if !placed {
			unplacedUnits = append(unplacedUnits, u)
		}
	}

	repaired := 0
	unplaced := 0
	for _, u := range unplacedUnits {
		nextCreated, _, ok := repairUnplacedWithEjectionChain(u, st, created, cfg, tMap, 4, 400)
		if ok {
			created = nextCreated
			repaired++
		} else {
			unplaced++
		}
	}

	measure := func() (s4, s3, freeDays, skewed int) {
		for tid := range tMap {
			tot, mn, mx := 0, 99, 0
			for d := 1; d <= 5; d++ {
				cnt := st.teacherDayCount[fmt.Sprintf("%s-%d", tid, d)]
				tot += cnt
				if cnt < mn {
					mn = cnt
				}
				if cnt > mx {
					mx = cnt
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
			if tot >= 10 && mn == 0 {
				freeDays++
			}
			if mx-mn >= 3 {
				skewed++
			}
		}
		return
	}

	b4, b3, bFree, bSkew := measure()
	st.reduceTeacherThreeStreaks(created)
	a4, a3, aFree, aSkew := measure()
	elapsed := time.Since(start)

	t.Logf("[24학급 792교시 시뮬레이션] 총배치=%d/792 (고정72+생성%d, FET복구=%d), 미배정=%d, 소요=%v", len(locked)+len(created), len(created), repaired, unplaced, elapsed)
	t.Logf("  후처리 전: 4연강+=%d, 3연강=%d, 전일공강(10h+)=%d명, 요일편차3+=%d명", b4, b3, bFree, bSkew)
	t.Logf("  후처리 후: 4연강+=%d, 3연강=%d, 전일공강(10h+)=%d명, 요일편차3+=%d명", a4, a3, aFree, aSkew)

	if a4 > 0 {
		t.Fatalf("4연강 이상이 %d건 남았습니다 (목표: 0건)", a4)
	}
	if a3 > 10 {
		t.Fatalf("3연강이 %d건으로 너무 많습니다 (목표: 10건 이하)", a3)
	}
}
