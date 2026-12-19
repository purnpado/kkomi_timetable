package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupReplaceRecheckAndLedgerWeeksAPI는 승인 보강 재확인 API의 권한(일과계만)·응답 형식과
// 학기별 기준 주수 설정 API의 저장·검증(400)을 확인합니다.
func TestMakeupReplaceRecheckAndLedgerWeeksAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	if code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/makeup-replace-recheck", tokTeacher, nil); code != http.StatusForbidden {
		t.Fatalf("일반 교사는 403이어야 합니다: %d %s", code, raw)
	}
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/makeup-replace-recheck", tokAdmin, nil)
	var report protocol.MakeupSurplusRecheckReport
	if err := json.Unmarshal(raw, &report); err != nil || code != http.StatusOK || report.Items == nil || report.CheckedAt == "" {
		t.Fatalf("재확인 응답이 이상합니다: %d %s", code, raw)
	}
	if _, ok := report.Summary[protocol.MakeupRecheckShortage]; !ok {
		t.Fatalf("요약에 상태별 건수가 있어야 합니다: %s", raw)
	}
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/makeup-replace-recheck", tokAdmin, nil); code != http.StatusMethodNotAllowed {
		t.Fatalf("POST는 405여야 합니다: %d", code)
	}

	bad := map[string]interface{}{"totalWeeks": 17, "semesterWeeks": map[string]int{"3": 5}}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/config", tokAdmin, bad); code != http.StatusBadRequest {
		t.Fatalf("3학기 기준 주수는 400이어야 합니다: %d %s", code, raw)
	}
	good := map[string]interface{}{"totalWeeks": 17, "minRatioPct": 95, "semesterWeeks": map[string]int{"1": 18, "2": 16}}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/config", tokAdmin, good); code != http.StatusOK {
		t.Fatalf("학기별 기준 주수 저장 실패: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/ledger/config", tokTeacher, nil)
	var cfg protocol.SemesterLedgerConfig
	_ = json.Unmarshal(raw, &cfg)
	if code != http.StatusOK || cfg.SemesterWeeks[1] != 18 || cfg.SemesterWeeks[2] != 16 || cfg.EffectiveWeeks != cfg.WeeksForSemester(cfg.ActiveSemester) {
		t.Fatalf("학기별 기준 주수 조회가 이상합니다: %d %s", code, raw)
	}
}
