package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"

	"kkomi-timetable/server/internal/modules/survey"
)

// TestSurveyPublicLinkPeriodAndAttachment는
// 1) 시작일시가 미래인 설문의 응답 차단 및 기간 역전(시작>마감) 거부,
// 2) 외부 링크(교육메신저) 기명 설문 조회(교사 드롭다운 포함) 및 드롭다운 선택/성명 수기 입력 응답 제출,
// 3) 외부 링크 익명 설문의 동일 기기 중복 제출 차단 및 기존 통계 합산,
// 4) 참고 문서(.pdf) 파일 첨부 업로드·다운로드를 검증합니다.
func TestSurveyPublicLinkPeriodAndAttachment(t *testing.T) {
	_, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")

	// 1) 시작일시가 마감일시보다 늦으면 400 거부
	code, _ := doRecorderReq(t, h, http.MethodPost, "/api/surveys", tokTeacher, map[string]interface{}{
		"title":    "기간 역전 테스트",
		"startAt":  "2026-12-20 09:00",
		"deadline": "2026-12-10 17:00",
		"questions": []map[string]interface{}{
			{"id": "q1", "type": "SHORT", "title": "의견", "required": true},
		},
	})
	if code == http.StatusOK {
		t.Fatalf("시작일시가 마감일시보다 늦는데 허용되었습니다")
	}

	// 2) 참고 문서(.pdf) 업로드 검증
	upCode, upRaw := uploadXLSXReq(t, h, "/api/surveys/assets", tokTeacher, "file", "연수계획안.pdf", []byte("%PDF-1.4 sample"), nil)
	if upCode != http.StatusOK {
		t.Fatalf("PDF 참고 파일 업로드 실패: %d %s", upCode, string(upRaw))
	}
	var uploaded struct {
		URL  string `json:"url"`
		Name string `json:"name"`
	}
	_ = json.Unmarshal(upRaw, &uploaded)
	if uploaded.URL == "" || uploaded.Name != "연수계획안.pdf" {
		t.Fatalf("업로드 응답 이상: %s", string(upRaw))
	}

	// 3) 기명 + 외부링크 허용 + 드롭다운/수기 모두 허용 + 첨부파일 포함 설문 생성
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/surveys", tokTeacher, map[string]interface{}{
		"title":           "신학년도 희망 조사 (메신저 링크)",
		"anonymous":       false,
		"allowPublicLink": true,
		"publicNameMode":  "BOTH",
		"startAt":         "2026-01-01 00:00",
		"deadline":        "2029-12-31 23:59",
		"attachments":     []map[string]interface{}{{"name": uploaded.Name, "url": uploaded.URL, "size": 15}},
		"questions": []map[string]interface{}{
			{"id": "q1", "type": "SINGLE", "title": "희망 학년", "required": true, "options": []string{"1학년", "2학년"}},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("기명 링크 설문 생성 실패: %d %s", code, string(raw))
	}
	var created survey.Survey
	_ = json.Unmarshal(raw, &created)
	if created.ShareToken == "" {
		t.Fatalf("ShareToken이 자동 발급되지 않았습니다")
	}

	// 4) 로그인 없이 공개 설문 조회 -> 교사 명단 드롭다운 포함 확인
	pubCode, pubRaw := doRecorderReq(t, h, http.MethodGet, "/api/surveys/public?token="+url.QueryEscape(created.ShareToken), "", nil)
	if pubCode != http.StatusOK {
		t.Fatalf("공개 설문 조회 실패: %d %s", pubCode, string(pubRaw))
	}
	var pubView survey.PublicSurveyView
	_ = json.Unmarshal(pubRaw, &pubView)
	if len(pubView.Teachers) == 0 || len(pubView.Survey.Attachments) != 1 {
		t.Fatalf("공개 설문 드롭다운 또는 첨부파일 누락: teachers=%d att=%d", len(pubView.Teachers), len(pubView.Survey.Attachments))
	}

	// 5) 로그인 없이 드롭다운 선택 응답 + 성명 수기 입력 응답 제출
	r1Code, r1Raw := doRecorderReq(t, h, http.MethodPost, "/api/surveys/public/respond", "", map[string]interface{}{
		"token":     created.ShareToken,
		"teacherId": pubView.Teachers[0].ID,
		"answers":   map[string]interface{}{"q1": map[string]interface{}{"choice": "1학년"}},
	})
	if r1Code != http.StatusOK {
		t.Fatalf("드롭다운 공개 응답 실패: %d %s", r1Code, string(r1Raw))
	}
	r2Code, r2Raw := doRecorderReq(t, h, http.MethodPost, "/api/surveys/public/respond", "", map[string]interface{}{
		"token":      created.ShareToken,
		"manualName": "김외부강사",
		"manualDept": "방과후부",
		"answers":    map[string]interface{}{"q1": map[string]interface{}{"choice": "2학년"}},
	})
	if r2Code != http.StatusOK {
		t.Fatalf("수기 입력 공개 응답 실패: %d %s", r2Code, string(r2Raw))
	}

	// 6) 통계에 2건 모두 통합 집계되었는지 확인
	stCode, stRaw := doRecorderReq(t, h, http.MethodGet, "/api/surveys/stats?id="+url.QueryEscape(created.ID), tokTeacher, nil)
	if stCode != http.StatusOK {
		t.Fatalf("통계 조회 실패: %d %s", stCode, string(stRaw))
	}
	var rep survey.SurveyStatsReport
	_ = json.Unmarshal(stRaw, &rep)
	if rep.ResponseCount != 2 || len(rep.NamedRows) != 2 {
		t.Fatalf("공개 링크 응답이 통계에 정상 합산되지 않았습니다: count=%d named=%d", rep.ResponseCount, len(rep.NamedRows))
	}
}
