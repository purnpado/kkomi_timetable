package timetable

import (
	"testing"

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
