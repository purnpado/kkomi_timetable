package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestExtractClientIP_TrustedProxyAndSpoofDefense(t *testing.T) {
	t.Setenv("KKOMI_TRUSTED_PROXIES", "")

	// 1. 비신뢰 외부 IP에서 X-Forwarded-For 위조 → 무시하고 RemoteAddr 사용
	spoofReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	spoofReq.RemoteAddr = "203.0.113.9:54321"
	spoofReq.Header.Set("X-Forwarded-For", "198.51.100.77")
	spoofReq.Header.Set("X-Real-IP", "198.51.100.88")
	if got := extractClientIP(spoofReq); got != "203.0.113.9" {
		t.Fatalf("비신뢰 RemoteAddr의 XFF 위조가 차단되어야 합니다: got=%q", got)
	}

	// 2. 로컬 루프백(127.0.0.1) 신뢰 프록시 뒤 → 오른쪽부터 신뢰 프록시가 아닌 첫 IP 추출
	loopReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	loopReq.RemoteAddr = "127.0.0.1:41234"
	loopReq.Header.Set("X-Forwarded-For", "1.1.1.1, 198.51.100.42, 127.0.0.1")
	if got := extractClientIP(loopReq); got != "198.51.100.42" {
		t.Fatalf("신뢰 프록시 뒤 오른쪽 첫 비신뢰 IP가 추출되어야 합니다: got=%q", got)
	}

	// 3. KKOMI_TRUSTED_PROXIES CIDR 설정 시 해당 프록시 뒤 실제 클라이언트 IP 추출
	t.Setenv("KKOMI_TRUSTED_PROXIES", "10.0.0.0/8, 172.18.0.2")
	cidrReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	cidrReq.RemoteAddr = "172.18.0.2:38123"
	cidrReq.Header.Set("X-Forwarded-For", "9.9.9.9, 198.51.100.55, 10.10.0.5")
	if got := extractClientIP(cidrReq); got != "198.51.100.55" {
		t.Fatalf("CIDR 신뢰 프록시 뒤 실제 IP가 추출되어야 합니다: got=%q", got)
	}
}

func TestLoginRateLimiter_SpoofBlockedAndDemoAccountLimit(t *testing.T) {
	// 1. 학교 내부망 모드: X-Forwarded-For를 매번 바꿔도 RemoteAddr 기준으로 5회 실패 시 차단
	t.Setenv("KKOMI_PUBLIC_DEMO", "")
	t.Setenv("KKOMI_TRUSTED_PROXIES", "")
	lim := newLoginRateLimiter()
	for i := 0; i < 5; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
		req.RemoteAddr = "203.0.113.50:12345"
		req.Header.Set("X-Forwarded-For", "198.51.100."+string(rune('1'+i)))
		lim.RecordRequestFailure(req, "t06", "", "")
	}
	checkReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	checkReq.RemoteAddr = "203.0.113.50:22222"
	checkReq.Header.Set("X-Forwarded-For", "198.51.100.99")
	if ok, _ := lim.CheckRequest(checkReq, "t06", "", ""); ok {
		t.Fatalf("XFF 헤더를 바꿔도 동일 RemoteAddr는 5회 실패 후 차단되어야 합니다")
	}
	// 학교 내부망 모드에서는 다른 IP에서 20회 실패해도 계정 단위 잠금은 걸리지 않음
	otherIP := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	otherIP.RemoteAddr = "203.0.113.51:22222"
	if ok, _ := lim.CheckRequest(otherIP, "t06", "", ""); !ok {
		t.Fatalf("학교 내부망 모드에서는 다른 PC(다른 IP) 접속까지 막히면 안 됩니다")
	}

	// 2. 공개 체험 모드: 여러 IP에서 같은 계정에 20회 실패 시 계정 단위 보조 잠금 발동
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	demoLim := newLoginRateLimiter()
	for i := 0; i < demoAcctMaxFailures; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
		req.RemoteAddr = "198.51.100." + string(rune('1'+(i%9))) + ":10000"
		demoLim.RecordRequestFailure(req, "purnpadosori", "", "")
	}
	freshIP := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	freshIP.RemoteAddr = "203.0.113.200:10000"
	if ok, _ := demoLim.CheckRequest(freshIP, "purnpadosori", "", ""); ok {
		t.Fatalf("공개 체험 모드에서는 여러 IP 합산 20회 실패 시 계정 단위 잠금이 걸려야 합니다")
	}
}
