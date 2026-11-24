package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestPhase1ClassCount7thPeriodCreativeAndSubSubjects는 실사용 피드백 1~5번 해결 사항
// (학년별 1학급 준수, 7교시 자동 편성, 전학년 창체 시수기반 일괄배정 및 시수표 반영, 교사 겸임과목)을 검증합니다.
func TestPhase1ClassCount7thPeriodCreativeAndSubSubjects(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")

	// 1. 학년별 1학급 + 7교시(월·화·목·금 7교시, 수 6교시) 설정
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/config", tokAdmin, map[string]interface{}{
		"id":               "default",
		"schoolName":       "산들중학교",
		"schoolLevel":      "MIDDLE",
		"academicYear":     2026,
		"semester":         1,
		"gradeClassCounts": map[string]int{"1": 1, "2": 1, "3": 1},
		"dailyPeriodLimits": map[string]map[string]int{
			"1": {"1": 7, "2": 7, "3": 6, "4": 7, "5": 7},
			"2": {"1": 7, "2": 7, "3": 6, "4": 7, "5": 7},
			"3": {"1": 7, "2": 7, "3": 6, "4": 7, "5": 7},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("학교 설정 저장 실패: status=%d, body=%s", code, string(raw))
	}

	// 2. classesPerGrade: 0 으로 기초 시간표 자동 생성 시 1학급(1-1, 2-1, 3-1)만 생성되고 7교시 셀이 포함되는지 확인
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/auto-generate", tokAdmin, map[string]interface{}{
		"grades":          []int{1, 2, 3},
		"classesPerGrade": 0,
		"clearExisting":   true,
	})
	if code != http.StatusOK {
		t.Fatalf("기초 시간표 자동 생성 실패: status=%d, body=%s", code, string(raw))
	}
	var genRes struct {
		Cells []protocol.TimetableCell `json:"cells"`
	}
	if err := json.Unmarshal(raw, &genRes); err != nil {
		t.Fatalf("생성 응답 파싱 실패: %v", err)
	}
	has7th := false
	for _, c := range genRes.Cells {
		if c.ClassName != "1-1" && c.ClassName != "2-1" && c.ClassName != "3-1" {
			t.Fatalf("1학급 설정인데 2반 이상(%s)이 생성되었습니다", c.ClassName)
		}
		if c.DayOfWeek == 3 && c.Period == 7 {
			has7th = has7th || false
			t.Fatalf("수요일은 6교시 기준인데 7교시(%s)가 생성되었습니다", c.ClassName)
		}
		if c.Period == 7 {
			has7th = true
		}
	}
	if !has7th {
		t.Fatalf("7교시 설정에도 불구하고 7교시 수업 셀이 하나도 생성되지 않았습니다")
	}

	// 3. 전학년 동시 자율(LOW_LOAD 모드) 일괄 배정 시 동시간대 동일 교사 중복 없이 배정되고 시수표에 반영되는지 확인
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{
		"slots": []map[string]interface{}{
			{
				"title":        "창체(자율·자치)",
				"dayOfWeek":    5,
				"period":       6,
				"grade":        0,
				"locked":       true,
				"simultaneous": true,
				"assignMode":   "LOW_LOAD",
			},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("전학년 창체 일괄 배정 실패: status=%d, body=%s", code, string(raw))
	}
	var caRes struct {
		AppliedCount int                      `json:"appliedCount"`
		Cells        []protocol.TimetableCell `json:"cells"`
	}
	if err := json.Unmarshal(raw, &caRes); err != nil || caRes.AppliedCount != 3 {
		t.Fatalf("전학년 1학급 창체 적용 개수 오류(기대=3): err=%v, res=%+v", err, caRes)
	}
	seenCA := make(map[string]bool)
	for _, c := range caRes.Cells {
		if seenCA[c.TeacherID] {
			t.Fatalf("동시간대 전학년 창체에서 동일 교사(%s)가 중복 배정되었습니다", c.TeacherID)
		}
		seenCA[c.TeacherID] = true
	}

	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/loads", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("시수표 조회 실패: %d", code)
	}
	var loadsRes struct {
		Loads []protocol.TeachingLoad `json:"loads"`
	}
	_ = json.Unmarshal(raw, &loadsRes)
	foundCALoad := false
	for _, ld := range loadsRes.Loads {
		if ld.Subject == "창체(자율·자치)" {
			foundCALoad = true
		}
	}
	if !foundCALoad {
		t.Fatalf("전학년 창체 시수가 teaching_loads 시수표에 합산 반영되지 않았습니다")
	}

	// 4. 소규모학교 다교과 겸임(subSubjects) 등록 및 조회 검증
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/teachers", tokAdmin, map[string]interface{}{
		"teacher": map[string]interface{}{
			"id":          "t-multi-subj",
			"username":    "multisubj",
			"name":        "김겸임",
			"subject":     "수학",
			"subSubjects": []string{"스포츠클럽", "정보", "수학", "  스포츠클럽 "},
			"roles":       []string{"TEACHER"},
		},
		"password": "1234",
	})
	if code != http.StatusOK {
		t.Fatalf("겸임교사 저장 실패: status=%d, body=%s", code, string(raw))
	}
	var savedTeacher protocol.Teacher
	_ = json.Unmarshal(raw, &savedTeacher)
	if len(savedTeacher.SubSubjects) != 2 || savedTeacher.SubSubjects[0] != "스포츠클럽" || savedTeacher.SubSubjects[1] != "정보" {
		t.Fatalf("겸임과목 정규화 오류: %+v", savedTeacher.SubSubjects)
	}
}
