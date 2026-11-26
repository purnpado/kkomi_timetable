package modules_test

import (
	"slices"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/internal_exam"
)

// TestBuildRoomCatalogExcludesNonGradedAndPerformanceOnly는 성적 미산출(창체·자유학기·학교자율시간)과
// 수행평가 100%(음·미·체뿐 아니라 정보·도덕·기술가정·사회 등 학교 지정 수행100% 과목 포함) 과목이
// 교내 시험감독 과목 후보 및 선택과목 고사실 목록에서 정확히 제외되는지 검증합니다.
func TestBuildRoomCatalogExcludesNonGradedAndPerformanceOnly(t *testing.T) {
	store, bus := setupTestEnv(t)
	if err := store.ClearCollections("school_configs", "timetable_cells", "teaching_loads"); err != nil {
		t.Fatalf("테스트 컬렉션 초기화 실패: %v", err)
	}

	cfg := protocol.SchoolConfig{
		ID:               "cfg-1",
		SchoolName:       "한빛중학교",
		SchoolLevel:      "MIDDLE",
		GradeClassCounts: map[int]int{1: 2, 2: 2, 3: 2},
		CurriculumSubjects: []protocol.CurriculumSubject{
			{
				ID: "s-kor", Group: "국어", Subject: "국어", ShortSubject: "국어",
				GradeHours:     map[int]int{1: 4, 2: 4, 3: 4},
				GradeHasExam:   map[int]bool{1: false, 2: true, 3: true},
				IsFreeSemester: map[int]bool{1: true},
			},
			{
				ID: "s-soc", Group: "사회/역사/도덕", Subject: "사회", ShortSubject: "사회",
				GradeHours:   map[int]int{1: 0, 2: 2, 3: 2},
				GradeHasExam: map[int]bool{1: false, 2: false, 3: true}, // 2학년 수행100%, 3학년 지필+수행
			},
			{
				ID: "s-inf", Group: "과학/기술·가정/정보", Subject: "정보", ShortSubject: "정보",
				GradeHours:    map[int]int{1: 0, 2: 2, 3: 0},
				GradeHasExam:  map[int]bool{1: false, 2: false, 3: false}, // 수행100% 과목
				DedicatedRoom: "컴퓨터실",
			},
			{
				ID: "s-pe", Group: "체육", Subject: "체육", ShortSubject: "체육",
				GradeHours:    map[int]int{1: 3, 2: 3, 3: 2},
				GradeHasExam:  map[int]bool{1: false, 2: false, 3: false},
				DedicatedRoom: "체육관",
			},
			{
				ID: "s-cre", Group: "창체", Subject: "창체(자치·동아리·진로)", ShortSubject: "창체",
				GradeHours:   map[int]int{1: 3, 2: 3, 3: 3},
				GradeHasExam: map[int]bool{1: false, 2: false, 3: false},
				IsNonGraded:  true,
			},
			{
				ID: "s-free", Group: "자유학기", Subject: "자유학기(주제선택)", ShortSubject: "주제",
				GradeHours:     map[int]int{1: 2, 2: 0, 3: 0},
				GradeHasExam:   map[int]bool{1: false, 2: false, 3: false},
				IsFreeSemester: map[int]bool{1: true},
				IsNonGraded:    true,
			},
			{
				ID: "s-auto", Group: "학교자율시간", Subject: "AI와 생활", ShortSubject: "AI",
				GradeHours:   map[int]int{1: 0, 2: 2, 3: 0},
				GradeHasExam: map[int]bool{1: false, 2: false, 3: false},
				IsNonGraded:  true,
			},
		},
	}
	if err := store.SaveRecord("school_configs", cfg.ID, cfg); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}

	loads := []protocol.TeachingLoad{
		{ID: "ld-1", Grade: 2, Subject: "정보", DedicatedRoom: "컴퓨터실", SimultaneousGroup: "선택A"},
		{ID: "ld-2", Grade: 2, Subject: "창체(자치·동아리·진로)", SimultaneousGroup: "창체동시"},
		{ID: "ld-3", Grade: 1, Subject: "자유학기(주제선택)", SimultaneousGroup: "자유학기A"},
		{ID: "ld-4", Grade: 2, Subject: "사회", DedicatedRoom: "사회실", SimultaneousGroup: "사회분반"},
		{ID: "ld-5", Grade: 3, Subject: "사회", DedicatedRoom: "사회실", SimultaneousGroup: "사회분반"},
		{ID: "ld-6", Grade: 2, Subject: "AI와 생활", SimultaneousGroup: "자율시간"},
	}
	for _, ld := range loads {
		if err := store.SaveRecord("teaching_loads", ld.ID, ld); err != nil {
			t.Fatalf("시수표 저장 실패: %v", err)
		}
	}

	svc := internal_exam.NewService(store, bus)
	cat := svc.BuildRoomCatalog()

	// 1학년은 자유학기제이므로 지필평가 과목이 0개여야 함
	if len(cat.ExamSubjectsByGrade[1]) != 0 {
		t.Fatalf("자유학기 1학년 지필평가 과목은 비어 있어야 합니다: got=%v", cat.ExamSubjectsByGrade[1])
	}
	// 2학년은 국어만 지필평가(사회·정보·체육은 수행100%, 창체·AI와 생활은 미산출)
	if !slices.Equal(cat.ExamSubjectsByGrade[2], []string{"국어"}) {
		t.Fatalf("2학년 지필평가 과목 필터 오류: got=%v, want=[국어]", cat.ExamSubjectsByGrade[2])
	}
	// 3학년은 국어·사회만 지필평가
	if !slices.Equal(cat.ExamSubjectsByGrade[3], []string{"국어", "사회"}) {
		t.Fatalf("3학년 지필평가 과목 필터 오류: got=%v, want=[국어 사회]", cat.ExamSubjectsByGrade[3])
	}

	// 선택과목 고사실에는 3학년 사회(지필 실시)만 포함되고 창체·자유학기·정보(수행100%)·2학년 사회(수행100%)·AI와 생활(미산출)은 모두 제외되어야 함
	if len(cat.ElectiveRooms) != 1 || cat.ElectiveRooms[0].Grade != 3 || cat.ElectiveRooms[0].Subject != "사회" {
		t.Fatalf("선택과목 고사실 필터 오류 (미산출·수행100%% 과목이 포함됨): got=%+v", cat.ElectiveRooms)
	}
}
