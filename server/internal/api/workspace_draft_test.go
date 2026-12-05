package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

func doDraftReq(t *testing.T, h http.Handler, method, path, token string, body interface{}) (int, []byte) {
	t.Helper()
	var rBody *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rBody = bytes.NewReader(b)
	} else {
		rBody = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, rBody)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Workspace", "draft")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

// TestDraftWorkspaceIsolationAndPromotion은 다음 학년도 준비실(병행 작업 공간)이
// 운영 데이터와 완벽히 격리되어 동작하고, 공식 전환 시 자동 백업 후 원자적 승격되는지 검증합니다.
func TestDraftWorkspaceIsolationAndPromotion(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")
	tokT06 := loginForToken(t, h, "t06", "1234")

	// 1. 운영(live)에 2026 행사 1건 등록
	code, _ := doRecorderReq(t, h, http.MethodPost, "/api/calendar/events", tokAdmin, map[string]interface{}{
		"title": "2026_운영중_행사", "department": "교무부", "eventDate": "2026-05-10", "linkType": "SIMPLE_NOTICE",
	})
	if code != http.StatusOK {
		t.Fatalf("운영 행사 등록 실패: %d", code)
	}

	// 2. 2027학년도 준비실 생성
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/workspace/draft/create", tokAdmin, map[string]interface{}{
		"academicYear": 2027,
	})
	if code != http.StatusOK {
		t.Fatalf("준비실 생성 실패: %d %s", code, string(raw))
	}

	// 3. 일반 교사는 준비실 접근 차단(403)
	code, _ = doDraftReq(t, h, http.MethodGet, "/api/calendar/events", tokT06, nil)
	if code != http.StatusForbidden {
		t.Fatalf("일반 교사의 준비실 접근은 403이어야 하나 %d 반환", code)
	}

	// 4. 준비실에서 학교 설정이 2027학년도 1학기인지 확인 + 2027 준비 행사 등록
	code, raw = doDraftReq(t, h, http.MethodGet, "/api/timetable/config", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("준비실 학교 설정 조회 실패: %d %s", code, string(raw))
	}
	var draftCfg protocol.SchoolConfig
	_ = json.Unmarshal(raw, &draftCfg)
	if draftCfg.AcademicYear != 2027 || draftCfg.Semester != 1 {
		t.Fatalf("준비실 학년도/학기 불일치: %d년 %d학기", draftCfg.AcademicYear, draftCfg.Semester)
	}

	code, _ = doDraftReq(t, h, http.MethodPost, "/api/calendar/events", tokAdmin, map[string]interface{}{
		"title": "2027_준비실_신규행사", "department": "교무부", "eventDate": "2027-03-04", "linkType": "SIMPLE_NOTICE",
	})
	if code != http.StatusOK {
		t.Fatalf("준비실 행사 등록 실패: %d", code)
	}

	// 5. 격리 검증: 운영(live)에는 2027 준비실 행사가 절대 노출되지 않음
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/calendar/events", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("운영 행사 조회 실패: %d", code)
	}
	if strings.Contains(string(raw), "2027_준비실_신규행사") || !strings.Contains(string(raw), "2026_운영중_행사") {
		t.Fatalf("운영·준비실 데이터 격리 실패: %s", string(raw))
	}

	// 6. 준비실 공식 승격(Promote) → 자동 백업 생성 + 운영이 2027로 전환
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/workspace/draft/promote", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("준비실 공식 승격 실패: %d %s", code, string(raw))
	}
	var promo struct {
		PromotedCount int    `json:"promotedCount"`
		PreBackupFile string `json:"preBackupFile"`
	}
	_ = json.Unmarshal(raw, &promo)
	if promo.PromotedCount == 0 || promo.PreBackupFile == "" {
		t.Fatalf("승격 결과 누락: %+v", promo)
	}

	// 7. 승격 후 운영(live)에 2027 설정 및 2027 행사 반영 확인
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/calendar/events", tokAdmin, nil)
	if !strings.Contains(string(raw), "2027_준비실_신규행사") || strings.Contains(string(raw), "2026_운영중_행사") {
		t.Fatalf("승격 후 운영 행사 전환 실패: %s", string(raw))
	}
}
