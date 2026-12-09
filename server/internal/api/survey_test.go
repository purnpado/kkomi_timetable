package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/survey"
)

// TestFacultySurveyLifecycleAnonymousStatsAndXLSX는
// 1) 일반교사(t06)의 설문 생성(단일·복수·5점척도·표형그리드·서술형),
// 2) 익명 모드 응답 시 응답자 정보 비식별 분리 저장 및 중복 응답 차단,
// 3) 문항별 통계 집계 정확도 및 엑셀(.xlsx) 내보내기,
// 4) 타인의 설문 삭제 403 차단 및 작성자 본인 삭제를 검증합니다.
func TestFacultySurveyLifecycleAnonymousStatsAndXLSX(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")
	tokOther := loginForToken(t, h, "timetable", "1234")
	tokAdmin := loginForToken(t, h, "kim", "1234")

	// 1) 일반교사가 익명 설문 생성 (7종 중 핵심 5종 혼합)
	createPayload := map[string]interface{}{
		"title":           "2학기 체험학습 만족도 조사",
		"description":     "익명으로 진행됩니다.",
		"anonymous":       true,
		"showResultToAll": true,
		"targetScope":     "ALL",
		"bannerTable":     [][]string{{"구분", "일정"}, {"1학년", "10/15"}},
		"questions": []map[string]interface{}{
			{"id": "q1", "type": "SINGLE", "title": "전반적 의견", "required": true, "options": []string{"찬성", "반대"}},
			{"id": "q2", "type": "MULTI", "title": "선호 프로그램", "required": true, "maxSelect": 2, "options": []string{"박물관", "과학관", "미술관"}},
			{"id": "q3", "type": "SCALE", "title": "만족도 점수", "required": true, "scaleMin": 1, "scaleMax": 5},
			{"id": "q4", "type": "GRID", "title": "세부 평가", "required": true, "gridRows": []string{"안전", "일정"}, "gridCols": []string{"좋음", "보통"}},
			{"id": "q5", "type": "LONG", "title": "자유 의견", "required": false},
		},
	}
	code, rawCreate := doRecorderReq(t, h, http.MethodPost, "/api/surveys", tokTeacher, createPayload)
	if code != http.StatusOK {
		t.Fatalf("일반교사 설문 생성 실패: %d %s", code, string(rawCreate))
	}
	var created survey.Survey
	_ = json.Unmarshal(rawCreate, &created)
	if created.ID == "" {
		t.Fatalf("생성된 설문 ID가 비어 있습니다: %s", string(rawCreate))
	}

	// 2) 교사 2명 응답 제출 + 중복 응답 차단 확인
	resp1 := map[string]interface{}{
		"surveyId": created.ID,
		"answers": map[string]interface{}{
			"q1": map[string]interface{}{"choice": "찬성"},
			"q2": map[string]interface{}{"choices": []string{"박물관", "과학관"}},
			"q3": map[string]interface{}{"scale": 5},
			"q4": map[string]interface{}{"grid": map[string]string{"안전": "좋음", "일정": "보통"}},
			"q5": map[string]interface{}{"text": "알찼습니다"},
		},
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/surveys/respond", tokOther, resp1); code != http.StatusOK {
		t.Fatalf("첫 번째 응답 실패: %d %s", code, string(raw))
	}
	// 중복 응답 차단
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/surveys/respond", tokOther, resp1); code != http.StatusBadRequest {
		t.Fatalf("익명 설문 중복 응답이 차단되어야 합니다: got=%d", code)
	}
	resp2 := map[string]interface{}{
		"surveyId": created.ID,
		"answers": map[string]interface{}{
			"q1": map[string]interface{}{"choice": "찬성"},
			"q2": map[string]interface{}{"choices": []string{"박물관"}},
			"q3": map[string]interface{}{"scale": 3},
			"q4": map[string]interface{}{"grid": map[string]string{"안전": "좋음", "일정": "좋음"}},
			"q5": map[string]interface{}{"text": "좋아요"},
		},
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/surveys/respond", tokAdmin, resp2); code != http.StatusOK {
		t.Fatalf("두 번째 응답 실패: %d %s", code, string(raw))
	}

	// DB 응답 레코드에 익명 비식별 보장 확인
	allResps, _ := database.LoadCollection[survey.SurveyResponse](app.Store, "survey_responses")
	for _, r := range allResps {
		if r.SurveyID == created.ID && (r.RespondentID != "" || r.RespondentName != "") {
			t.Fatalf("익명 설문 응답에 응답자 정보가 기록되었습니다: %+v", r)
		}
	}

	// 3) 통계 집계 및 엑셀 다운로드 검증
	code, rawStats := doRecorderReq(t, h, http.MethodGet, "/api/surveys/stats?id="+url.QueryEscape(created.ID), tokTeacher, nil)
	if code != http.StatusOK {
		t.Fatalf("통계 조회 실패: %d %s", code, string(rawStats))
	}
	var rep survey.SurveyStatsReport
	_ = json.Unmarshal(rawStats, &rep)
	if rep.ResponseCount != 2 {
		t.Fatalf("응답 수가 2여야 합니다: got=%d", rep.ResponseCount)
	}
	if rep.Questions[2].ScaleAvg != 4.0 {
		t.Fatalf("5점 척도 평균이 4.0이어야 합니다: got=%v", rep.Questions[2].ScaleAvg)
	}
	if code, rawXlsx := doRecorderReq(t, h, http.MethodGet, "/api/surveys/export-xlsx?id="+url.QueryEscape(created.ID), tokTeacher, nil); code != http.StatusOK || len(rawXlsx) < 1000 {
		t.Fatalf("설문 통계 엑셀 다운로드 실패: code=%d len=%d", code, len(rawXlsx))
	}

	// 4) 타 일반교사의 삭제 시도는 403 차단, 작성자 본인 삭제는 200 성공
	delURL := "/api/surveys?id=" + url.QueryEscape(created.ID)
	if code, _ := doRecorderReq(t, h, http.MethodDelete, delURL, tokOther, nil); code != http.StatusForbidden {
		t.Fatalf("타인의 설문 삭제가 403으로 차단되어야 합니다: got=%d", code)
	}
	if code, rawDel := doRecorderReq(t, h, http.MethodDelete, delURL, tokTeacher, nil); code != http.StatusOK {
		t.Fatalf("작성자 본인 설문 삭제 실패: %d %s", code, string(rawDel))
	}
}
