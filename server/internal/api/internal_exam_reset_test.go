package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// TestInternalExamResetAPI는 교내 시험감독 초기화(POST /api/internal-exam/reset)의
// 권한 차단(403), 슬롯·시간표·시험날짜 초기화(오늘 날짜 가짜 편성 방지), 연간 누적 횟수 보존/초기화 옵션을 검증합니다.
func TestInternalExamResetAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	tokInternal := loginForToken(t, h, "internal", "1234")
	tokTeacher := loginForToken(t, h, "t06", "1234")

	// 1) 일반 교사 호출은 403 차단
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/internal-exam/reset", tokTeacher, map[string]interface{}{}); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 시험감독 초기화 요청은 403이어야 합니다: got=%d", code)
	}

	// 교사 연간 누적 통계 사전 세팅
	tc, _ := database.LoadRecord[protocol.Teacher](app.Store, "teachers", "t06")
	tc.InternalExamCount = 5
	tc.AnnualMainCount = 3
	_ = app.Store.SaveRecord("teachers", tc.ID, *tc)

	// 2) 연간 누적 보존 모드(resetAnnualCounts=false)로 초기화
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/internal-exam/reset", tokInternal, map[string]interface{}{
		"resetAnnualCounts": false,
	})
	if code != http.StatusOK {
		t.Fatalf("시험감독 초기화 실패: status=%d, body=%s", code, string(raw))
	}

	// 초기화 후 조회 시 슬롯 0건, specs 0건, examDate 빈 문자열이어야 함
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/internal-exam/slots", tokInternal, nil)
	if code != http.StatusOK {
		t.Fatalf("초기화 후 슬롯 조회 실패: status=%d", code)
	}
	var after struct {
		Config protocol.ExamConfig `json:"config"`
		Slots  []protocol.ExamSlot `json:"slots"`
		Specs  []interface{}       `json:"specs"`
	}
	if err := json.Unmarshal(raw, &after); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if len(after.Slots) != 0 || len(after.Specs) != 0 || after.Config.ExamDate != "" {
		t.Fatalf("초기화 후 빈 상태가 아닙니다: slots=%d, specs=%d, examDate=%q", len(after.Slots), len(after.Specs), after.Config.ExamDate)
	}
	tcAfterKeep, _ := database.LoadRecord[protocol.Teacher](app.Store, "teachers", "t06")
	if tcAfterKeep.InternalExamCount != 5 || tcAfterKeep.AnnualMainCount != 3 {
		t.Fatalf("연간 누적 횟수 보존 실패: internal=%d, main=%d", tcAfterKeep.InternalExamCount, tcAfterKeep.AnnualMainCount)
	}

	// 3) 연간 누적 포함 초기화(resetAnnualCounts=true) 검증
	code, _ = doRecorderReq(t, h, http.MethodPost, "/api/internal-exam/reset", tokInternal, map[string]interface{}{
		"resetAnnualCounts": true,
	})
	if code != http.StatusOK {
		t.Fatalf("연간 누적 포함 초기화 실패: status=%d", code)
	}
	tcAfterZero, _ := database.LoadRecord[protocol.Teacher](app.Store, "teachers", "t06")
	if tcAfterZero.InternalExamCount != 0 || tcAfterZero.AnnualMainCount != 0 {
		t.Fatalf("연간 누적 횟수 0 초기화 실패: internal=%d, main=%d", tcAfterZero.InternalExamCount, tcAfterZero.AnnualMainCount)
	}
}
