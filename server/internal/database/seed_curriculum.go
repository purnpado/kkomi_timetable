package database

import "kkomi-timetable/pkg/protocol"

// DefaultSeedCurriculumSubjects는 체험·초기 시드용 2022 개정 교육과정 기본 편제표(통합 창체 포함)를 반환합니다.
func DefaultSeedCurriculumSubjects() []protocol.CurriculumSubject {
	return []protocol.CurriculumSubject{
		{ID: "seed-kor", Group: "국어", Subject: "국어", ShortSubject: "국어", GradeHours: map[int]int{1: 4, 2: 4, 3: 4}, GradeHasExam: map[int]bool{1: true, 2: true, 3: true}, BlockHours: 1},
		{ID: "seed-mat", Group: "수학", Subject: "수학", ShortSubject: "수학", GradeHours: map[int]int{1: 4, 2: 4, 3: 4}, GradeHasExam: map[int]bool{1: true, 2: true, 3: true}, DedicatedRoom: "수학전용1실", BlockHours: 1},
		{ID: "seed-eng", Group: "영어", Subject: "영어", ShortSubject: "영어", GradeHours: map[int]int{1: 4, 2: 4, 3: 4}, GradeHasExam: map[int]bool{1: true, 2: true, 3: true}, BlockHours: 1},
		{ID: "seed-soc", Group: "사회", Subject: "사회", ShortSubject: "사회", GradeHours: map[int]int{1: 3, 2: 3, 3: 3}, GradeHasExam: map[int]bool{1: true, 2: true, 3: true}, BlockHours: 1},
		{ID: "seed-his", Group: "사회", Subject: "역사", ShortSubject: "역사", GradeHours: map[int]int{1: 3, 2: 2, 3: 2}, GradeHasExam: map[int]bool{1: true, 2: true, 3: true}, BlockHours: 1},
		{ID: "seed-sci", Group: "과학", Subject: "과학", ShortSubject: "과학", GradeHours: map[int]int{1: 4, 2: 4, 3: 4}, GradeHasExam: map[int]bool{1: true, 2: true, 3: true}, DedicatedRoom: "과학실1", BlockHours: 1},
		{ID: "seed-inf", Group: "기술·가정/정보", Subject: "정보", ShortSubject: "정보", GradeHours: map[int]int{1: 2, 2: 2, 3: 2}, GradeHasExam: map[int]bool{1: false, 2: false, 3: false}, DedicatedRoom: "컴퓨터실", BlockHours: 2},
		{ID: "seed-pe", Group: "체육", Subject: "체육", ShortSubject: "체육", GradeHours: map[int]int{1: 2, 2: 2, 3: 2}, GradeHasExam: map[int]bool{1: false, 2: false, 3: false}, DedicatedRoom: "체육관", BlockHours: 1},
		{ID: "seed-mus", Group: "예술", Subject: "음악", ShortSubject: "음악", GradeHours: map[int]int{1: 1, 2: 1, 3: 1}, GradeHasExam: map[int]bool{1: false, 2: false, 3: false}, DedicatedRoom: "음악실", BlockHours: 1},
		{ID: "seed-art", Group: "예술", Subject: "미술", ShortSubject: "미술", GradeHours: map[int]int{1: 1, 2: 1, 3: 1}, GradeHasExam: map[int]bool{1: false, 2: false, 3: false}, DedicatedRoom: "미술실", BlockHours: 1},
		{ID: "seed-ca", Group: "창체", Subject: "창의적 체험활동", ShortSubject: "창체", GradeHours: map[int]int{1: 2, 2: 3, 3: 3}, GradeHasExam: map[int]bool{1: false, 2: false, 3: false}, IsNonGraded: true, BlockHours: 1},
	}
}

// DefaultSchoolConfig는 기본 학년별 학급수·요일별 기준시수·교과교실·1·2학기/겨울방학·편제표 설정을 반환합니다.
func DefaultSchoolConfig() protocol.SchoolConfig {
	return protocol.SchoolConfig{
		ID:                  "default",
		SchoolName:          "꼬미중·고등학교",
		SchoolLevel:         "HIGH",
		AcademicYear:        2026,
		Semester:            2,
		Semester1Start:      "2026-03-02",
		Semester1End:        "2026-07-17",
		Semester2Start:      "2026-08-24",
		Semester2End:        "2027-02-05",
		WinterBreakStart:    "2027-01-01",
		WinterBreakEnd:      "2027-01-31",
		GradeClassCounts:    map[int]int{1: 2, 2: 2, 3: 2},
		VirtualClassCounts:  map[int]int{1: 0, 2: 1, 3: 0},
		SetupCompletedSteps: []string{"school", "classes", "curriculum", "teachers"},
		CurriculumSubjects:  DefaultSeedCurriculumSubjects(),
		DailyPeriodLimits: map[int]map[int]int{
			1: {1: 6, 2: 6, 3: 6, 4: 6, 5: 6},
			2: {1: 6, 2: 6, 3: 6, 4: 6, 5: 6},
			3: {1: 6, 2: 6, 3: 6, 4: 6, 5: 6},
		},
		SpecialRooms: []protocol.SpecialRoom{
			{ID: "rm-sci1", Name: "과학실1", Subject: "과학", Capacity: 35},
			{ID: "rm-comp", Name: "컴퓨터실", Subject: "정보", Capacity: 32},
			{ID: "rm-music", Name: "음악실", Subject: "음악", Capacity: 35},
			{ID: "rm-art", Name: "미술실", Subject: "미술", Capacity: 35},
			{ID: "rm-gym", Name: "체육관", Subject: "체육", Capacity: 70, MaxConcurrent: 2},
			{ID: "rm-math1", Name: "수학전용1실", Subject: "수학", Capacity: 30},
		},
		Departments: []string{
			"교무기획부",
			"교육연구부",
			"학생생활안전부",
			"진로진학부",
			"창의적체험활동부",
			"교육정보부",
			"행정실",
		},
	}
}
