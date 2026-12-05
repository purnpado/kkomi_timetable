package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWithCORS_LanModeAllowsAllOrigins(t *testing.T) {
	t.Setenv("KKOMI_PUBLIC_DEMO", "")
	t.Setenv("KKOMI_ALLOWED_ORIGINS", "")

	h := withCORS(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	req.Header.Set("Origin", "http://192.168.0.55:3000")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("LAN 모드 요청이 실패했습니다: got=%d", rec.Code)
	}
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("LAN 모드 CORS 헤더가 '*'이어야 합니다: got=%q", got)
	}
}

func TestWithCORS_PublicDemoRestrictsAllowedOrigins(t *testing.T) {
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	t.Setenv("KKOMI_ALLOWED_ORIGINS", "")

	h := withCORS(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// 1. 기본 허용 출처 (https://time.gguk.link)
	okReq := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	okReq.Header.Set("Origin", "https://time.gguk.link")
	okRec := httptest.NewRecorder()
	h.ServeHTTP(okRec, okReq)
	if got := okRec.Header().Get("Access-Control-Allow-Origin"); got != "https://time.gguk.link" {
		t.Fatalf("허용 출처 응답 헤더 불일치: got=%q", got)
	}

	// 2. 미허용 외부 출처 GET → ACAO 헤더 미반환
	badGet := httptest.NewRequest(http.MethodGet, "/api/health", nil)
	badGet.Header.Set("Origin", "https://evil.example")
	badGetRec := httptest.NewRecorder()
	h.ServeHTTP(badGetRec, badGet)
	if got := badGetRec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("미허용 출처에 CORS 헤더가 반환되면 안 됩니다: got=%q", got)
	}

	// 3. 미허용 외부 출처 OPTIONS 프리플라이트 → 403 차단
	badOpt := httptest.NewRequest(http.MethodOptions, "/api/auth/login", nil)
	badOpt.Header.Set("Origin", "https://evil.example")
	badOptRec := httptest.NewRecorder()
	h.ServeHTTP(badOptRec, badOpt)
	if badOptRec.Code != http.StatusForbidden {
		t.Fatalf("미허용 출처 OPTIONS는 403이어야 합니다: got=%d", badOptRec.Code)
	}

	// 4. 환경변수 KKOMI_ALLOWED_ORIGINS 다중 출처 커스텀 허용
	t.Setenv("KKOMI_ALLOWED_ORIGINS", "https://time.gguk.link, https://preview.gguk.link/")
	customReq := httptest.NewRequest(http.MethodOptions, "/api/health", nil)
	customReq.Header.Set("Origin", "https://preview.gguk.link")
	customRec := httptest.NewRecorder()
	h.ServeHTTP(customRec, customReq)
	if customRec.Code != http.StatusNoContent {
		t.Fatalf("커스텀 허용 출처 OPTIONS는 204여야 합니다: got=%d", customRec.Code)
	}
	if got := customRec.Header().Get("Access-Control-Allow-Origin"); got != "https://preview.gguk.link" {
		t.Fatalf("커스텀 허용 출처 헤더 불일치: got=%q", got)
	}
}
