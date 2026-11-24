package modules_test

import (
	"fmt"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/internal_exam"
)

func makeTrack2Teachers(n int) []protocol.Teacher {
	subjects := []string{"국어", "수학", "영어", "사회", "과학", "도덕", "기술가정", "음악", "미술", "체육"}
	out := make([]protocol.Teacher, 0, n)
	for i := 1; i <= n; i++ {
		hr := ""
		if i <= 6 {
			hr = fmt.Sprintf("%d-%d", (i-1)/2+1, (i-1)%2+1)
		}
		out = append(out, protocol.Teacher{
			ID:            fmt.Sprintf("t%02d", i),
			Name:          fmt.Sprintf("교사%02d", i),
			Subject:       subjects[(i-1)%len(subjects)],
			HomeroomClass: hr,
		})
	}
	return out
}

func TestTrack2TimeRangeOverlapBlocking(t *testing.T) {
	teachers := makeTrack2Teachers(12)
	cfg := protocol.ExamConfig{
		ID:                      "exam-overlap-test",
		Title:                   "시·분 구간 겹침 차단 테스트",
		ExamDate:                "2026-10-14",
		BalanceMode:             "FATIGUE",
		FatigueBalanceOn:        true,
		TransitionBufferMinutes: 5,
		SubjectTeacherPolicy:    protocol.SubjectModeCorridorFirst,
	}
	// 교시 번호는 1교시 vs 2교시로 다르지만 시·분 구간이 09:30~09:40(10분) 겹치는 상황
	specs := []internal_exam.ExamPeriodSpec{
		{
			ExamDate: "2026-10-14", Period: 1, Grade: 2, Subject: "수학",
			StartTime: "08:50", EndTime: "09:40", DurationMinutes: 50,
			ClassRooms: []string{"2-1", "2-2"},
		},
		{
			ExamDate: "2026-10-14", Period: 2, Grade: 3, Subject: "영어",
			StartTime: "09:30", EndTime: "10:15", DurationMinutes: 45,
			ClassRooms: []string{"3-1", "3-2"},
		},
		// 2교시 종료(10:15) 후 3분 뒤 시작(10:18) → 이동 여유 5분 설정으로 겹침 차단 대상
		{
			ExamDate: "2026-10-14", Period: 3, Grade: 1, Subject: "국어",
			StartTime: "10:18", EndTime: "10:48", DurationMinutes: 30,
			ClassRooms: []string{"1-1", "1-2"},
		},
	}

	slots := internal_exam.AssignSlotsFull(cfg, specs, teachers, nil, nil, nil)
	if len(slots) == 0 {
		t.Fatal("감독 슬롯이 생성되지 않았습니다")
	}

	_, _, _, overlaps, _ := internal_exam.ComputeFatigueMetrics(slots, cfg, map[string]bool{})
	if overlaps != 0 {
		t.Fatalf("교시 번호가 달라도 시·분 구간(이동 여유 5분 포함)이 겹치는 감독 배정이 %d건 발생했습니다", overlaps)
	}
}

func TestTrack2FreeSemesterSelfStudyAndRegularClassExclusion(t *testing.T) {
	teachers := makeTrack2Teachers(10)
	// t01은 1-1 담임, t02는 1-2 담임, t08은 겸임과목 "역사" 보유
	teachers[7].SubSubjects = []string{"역사"}

	cfg := protocol.ExamConfig{
		ID:                     "exam-free-semester",
		Title:                  "자유학기제 자습감독 및 정규수업 연동 테스트",
		ExamDate:               "2026-10-15",
		GradeModes:             map[int]string{1: "SELF_STUDY", 2: "EXAM", 3: "REGULAR_CLASS"},
		SelfStudyHomeroomFirst: true,
		FatigueBalanceOn:       true,
	}
	specs := []internal_exam.ExamPeriodSpec{
		{
			ExamDate: "2026-10-15", Period: 1, Grade: 1, Subject: "자습",
			StartTime: "08:50", EndTime: "09:35", DurationMinutes: 45,
			ClassRooms: []string{"1-1", "1-2"},
		},
		{
			ExamDate: "2026-10-15", Period: 1, Grade: 2, Subject: "역사",
			StartTime: "08:50", EndTime: "09:35", DurationMinutes: 45,
			ClassRooms: []string{"2-1", "2-2"},
		},
		{
			ExamDate: "2026-10-15", Period: 1, Grade: 3, Subject: "정규수업",
			StartTime: "08:50", EndTime: "09:35", DurationMinutes: 45,
			ClassRooms: []string{"3-1", "3-2"},
		},
	}

	slots := internal_exam.AssignSlotsFull(cfg, specs, teachers, nil, nil, nil)

	selfStudyCount := 0
	grade3Slots := 0
	homeroom11Matched := false
	for _, sl := range slots {
		if sl.Grade == 3 {
			grade3Slots++
		}
		if sl.Grade == 1 {
			if sl.SlotRole != "SELF_STUDY" {
				t.Fatalf("자유학기 1학년 슬롯은 SELF_STUDY 역할이어야 합니다: got %s", sl.SlotRole)
			}
			selfStudyCount++
			if sl.RoomName == "1-1 자습실" && sl.TeacherID == "t01" {
				homeroom11Matched = true
			}
		}
		if sl.Grade == 2 && (sl.SlotRole == "MAIN" || sl.SlotRole == "SUB") && sl.TeacherID == "t08" {
			t.Fatalf("겸임과목(역사) 보유 교사 t08이 역사 시험 고사장(%s)에 배정되었습니다", sl.RoomName)
		}
	}
	if selfStudyCount != 2 {
		t.Fatalf("1학년 자습감독 슬롯은 2개여야 합니다: got %d", selfStudyCount)
	}
	if !homeroom11Matched {
		t.Fatalf("자습감독 담임 우선 옵션 시 1-1 자습실에 담임(t01)이 배정되어야 합니다")
	}
	if grade3Slots != 0 {
		t.Fatalf("정규수업 유지(REGULAR_CLASS) 3학년은 시험감독 슬롯이 생성되지 않아야 합니다: got %d", grade3Slots)
	}
}

func TestTrack2FatigueBalancing(t *testing.T) {
	teachers := makeTrack2Teachers(8)
	cfg := protocol.ExamConfig{
		ID:               "exam-fatigue-balance",
		Title:            "피로도 지수 균등화 테스트",
		ExamDate:         "2026-10-16",
		BalanceMode:      "FATIGUE",
		FatigueBalanceOn: true,
		AvoidConsecutive: true,
		GradeModes:       map[int]string{1: "SELF_STUDY", 2: "EXAM"},
	}
	specs := []internal_exam.ExamPeriodSpec{
		{
			ExamDate: "2026-10-16", Period: 1, Grade: 1, Subject: "자습",
			StartTime: "08:50", EndTime: "09:20", DurationMinutes: 30,
			ClassRooms: []string{"1-1", "1-2"},
		},
		{
			ExamDate: "2026-10-16", Period: 1, Grade: 2, Subject: "수학",
			StartTime: "08:50", EndTime: "09:40", DurationMinutes: 50,
			ClassRooms: []string{"2-1", "2-2"},
		},
		{
			ExamDate: "2026-10-16", Period: 2, Grade: 1, Subject: "자습",
			StartTime: "10:15", EndTime: "10:45", DurationMinutes: 30,
			ClassRooms: []string{"1-1", "1-2"},
		},
		{
			ExamDate: "2026-10-16", Period: 2, Grade: 2, Subject: "영어",
			StartTime: "10:15", EndTime: "11:05", DurationMinutes: 50,
			ClassRooms: []string{"2-1", "2-2"},
		},
	}

	slots := internal_exam.AssignSlotsFull(cfg, specs, teachers, nil, nil, nil)
	fatigueMap, minMap, _, overlaps, selfCnt := internal_exam.ComputeFatigueMetrics(slots, cfg, map[string]bool{})
	if overlaps != 0 {
		t.Fatalf("피로도 균등화 후 시각 겹침이 발생했습니다: %d건", overlaps)
	}
	if selfCnt != 4 {
		t.Fatalf("자습감독 슬롯 수가 4건이어야 합니다: got %d", selfCnt)
	}
	minF, maxF := 1e9, 0.0
	for _, tc := range teachers {
		f := fatigueMap[tc.ID]
		if f < minF {
			minF = f
		}
		if f > maxF {
			maxF = f
		}
		if minMap[tc.ID] == 0 {
			t.Fatalf("교사 %s의 감독 시간이 0분입니다", tc.ID)
		}
	}
	if maxF-minF > 1.5 {
		t.Fatalf("피로도 지수 편차가 과도합니다: min=%.2f max=%.2f gap=%.2f", minF, maxF, maxF-minF)
	}
}
