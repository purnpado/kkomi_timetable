package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestTrack1SchoolConfigAndCurriculumAPI는 트랙 1 학교 초기 설정(학교급·학기·2022 교육과정 편제표) 저장,
// 정규화, 권한 차단 및 대시보드 통합 응답 연동을 검증합니다.
func TestTrack1SchoolConfigAndCurriculumAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")
	tokTeacher := loginForToken(t, h, "t06", "1234")

	// 1. 일반 교사 계정은 학교 기본설정을 수정할 수 없음 (403)
	code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/config", tokTeacher, map[string]interface{}{
		"schoolName":  "임의학교",
		"schoolLevel": "MIDDLE",
	})
	if code != http.StatusForbidden {
		t.Fatalf("일반 교사 학교설정 수정 차단 실패: status=%d (403 기대)", code)
	}

	// 2. 중학교·1학기·2022 교육과정 편제표(빈 ID/단축명/연강시수 정규화 포함) 저장
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/config", tokAdmin, map[string]interface{}{
		"id":           "default",
		"schoolName":   "한빛중학교",
		"schoolLevel":  "middle",
		"academicYear": 2026,
		"semester":     1,
		"gradeClassCounts": map[string]int{
			"1": 6, "2": 6, "3": 5,
		},
		"virtualClassCounts": map[string]int{
			"1": 0, "2": 0, "3": 0,
		},
		"dailyPeriodLimits": map[string]map[string]int{
			"1": {"1": 7, "2": 7, "3": 6, "4": 7, "5": 6},
			"2": {"1": 7, "2": 7, "3": 6, "4": 7, "5": 6},
			"3": {"1": 7, "2": 7, "3": 6, "4": 7, "5": 6},
		},
		"curriculumSubjects": []map[string]interface{}{
			{
				"group":          "국어",
				"subject":        "국어",
				"gradeHours":     map[string]int{"1": 4, "2": 4, "3": 4},
				"gradeHasExam":   map[string]bool{"1": false, "2": true, "3": true},
				"isFreeSemester": map[string]bool{"1": true},
			},
			{
				"id":            "sub-info",
				"group":         "과학/기술·가정/정보",
				"subject":       "정보",
				"gradeHours":    map[string]int{"1": 2, "2": 0, "3": 0},
				"dedicatedRoom": "컴퓨터실",
				"blockHours":    2,
			},
			{
				"group":   "빈행",
				"subject": "   ",
			},
		},
		"setupCompletedSteps": []string{"school", "classes", "curriculum"},
	})
	if code != http.StatusOK {
		t.Fatalf("학교 초기 설정 저장 실패: status=%d, body=%s", code, string(raw))
	}

	var saved protocol.SchoolConfig
	if err := json.Unmarshal(raw, &saved); err != nil {
		t.Fatalf("저장 응답 역직렬화 실패: %v", err)
	}
	if saved.SchoolName != "한빛중학교" || saved.SchoolLevel != "MIDDLE" || saved.Semester != 1 {
		t.Fatalf("학교 기본정보 정규화 오류: %+v", saved)
	}
	if len(saved.CurriculumSubjects) != 2 {
		t.Fatalf("빈 과목행 제외 및 편제 과목 저장 개수 오류: got=%d, want=2", len(saved.CurriculumSubjects))
	}
	if saved.CurriculumSubjects[0].ID == "" || saved.CurriculumSubjects[0].ShortSubject != "국어" || saved.CurriculumSubjects[0].BlockHours != 1 {
		t.Fatalf("편제 과목 자동 정규화 누락: %+v", saved.CurriculumSubjects[0])
	}
	if !saved.CurriculumSubjects[0].IsFreeSemester[1] || !saved.CurriculumSubjects[0].GradeHasExam[2] {
		t.Fatalf("자유학기제 및 지필여부 필드 저장 누락: %+v", saved.CurriculumSubjects[0])
	}

	// 3. GET /api/timetable/config 및 GET /api/dashboard 에서 동일하게 조회되는지 검증
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/config", tokTeacher, nil)
	if code != http.StatusOK {
		t.Fatalf("학교 기본설정 조회 실패: status=%d", code)
	}
	var fetched protocol.SchoolConfig
	if err := json.Unmarshal(raw, &fetched); err != nil {
		t.Fatalf("학교 기본설정 파싱 실패: %v", err)
	}
	if fetched.SchoolName != "한빛중학교" || len(fetched.CurriculumSubjects) != 2 {
		t.Fatalf("조회된 설정 불일치: %+v", fetched)
	}

	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/dashboard", tokTeacher, nil)
	if code != http.StatusOK {
		t.Fatalf("대시보드 조회 실패: status=%d", code)
	}
	var dash protocol.DashboardSummary
	if err := json.Unmarshal(raw, &dash); err != nil {
		t.Fatalf("대시보드 파싱 실패: %v", err)
	}
	if dash.SchoolConfig.SchoolName != "한빛중학교" || dash.SchoolConfig.SchoolLevel != "MIDDLE" {
		t.Fatalf("대시보드 SchoolConfig 연동 실패: %+v", dash.SchoolConfig)
	}
	if dash.TeachingLoadsCount <= 0 {
		t.Fatalf("대시보드 TeachingLoadsCount 누락: %d", dash.TeachingLoadsCount)
	}
}
