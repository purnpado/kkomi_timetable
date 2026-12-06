package api

import (
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"kkomi-timetable/pkg/protocol"
)

const (
	loginMaxFailures    = 5
	demoAcctMaxFailures = 20
	loginFailureWindow  = 10 * time.Minute
	loginLockDuration   = 5 * time.Minute
)

type loginAttemptEntry struct {
	failures    int
	firstFailed time.Time
	lockedUntil time.Time
}

// loginRateLimiter는 IP·계정 조합별(및 체험 모드 계정 단위) 연속 로그인 실패 횟수를 제한해 무차별 대입 공격을 차단합니다.
type loginRateLimiter struct {
	mu      sync.Mutex
	entries map[string]*loginAttemptEntry
}

func newLoginRateLimiter() *loginRateLimiter {
	return &loginRateLimiter{
		entries: make(map[string]*loginAttemptEntry),
	}
}

func extractRemoteIP(remoteAddr string) string {
	raw := strings.TrimSpace(remoteAddr)
	if raw == "" {
		return "unknown"
	}
	if host, _, err := net.SplitHostPort(raw); err == nil && host != "" {
		return strings.Trim(host, "[]")
	}
	return strings.Trim(raw, "[]")
}

// isTrustedProxy는 요청을 직접 전달한 RemoteAddr가 127.0.0.1, ::1 또는
// 환경변수 KKOMI_TRUSTED_PROXIES(쉼표 구분 IP/CIDR)에 포함된 신뢰 프록시인지 확인합니다.
func isTrustedProxy(ipStr string) bool {
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil {
		return false
	}
	if ip.IsLoopback() {
		return true
	}
	raw := strings.TrimSpace(os.Getenv("KKOMI_TRUSTED_PROXIES"))
	if raw == "" {
		return false
	}
	for _, item := range strings.Split(raw, ",") {
		entry := strings.TrimSpace(item)
		if entry == "" {
			continue
		}
		if strings.Contains(entry, "/") {
			if _, cidr, err := net.ParseCIDR(entry); err == nil && cidr.Contains(ip) {
				return true
			}
			continue
		}
		if allowedIP := net.ParseIP(entry); allowedIP != nil && allowedIP.Equal(ip) {
			return true
		}
	}
	return false
}

// extractClientIP는 신뢰할 수 있는 프록시(127.0.0.1, ::1, KKOMI_TRUSTED_PROXIES)에서 온 요청일 때만
// X-Forwarded-For(오른쪽부터 신뢰 프록시가 아닌 첫 IP)와 X-Real-IP를 사용합니다.
func extractClientIP(r *http.Request) string {
	remoteIP := extractRemoteIP(r.RemoteAddr)
	if !isTrustedProxy(remoteIP) {
		return remoteIP
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		parts := strings.Split(xff, ",")
		for i := len(parts) - 1; i >= 0; i-- {
			cand := strings.TrimSpace(parts[i])
			if cand == "" {
				continue
			}
			if !isTrustedProxy(cand) {
				return cand
			}
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	return remoteIP
}

func normalizeLoginAccount(username, name, subject string) string {
	acct := strings.ToLower(strings.TrimSpace(username))
	if acct == "" {
		acct = strings.ToLower(strings.TrimSpace(name) + "|" + strings.TrimSpace(subject))
	}
	return acct
}

func buildLoginLimitKey(r *http.Request, username, name, subject string) string {
	return extractClientIP(r) + "::" + normalizeLoginAccount(username, name, subject)
}

func buildDemoAccountLimitKey(username, name, subject string) string {
	acct := normalizeLoginAccount(username, name, subject)
	if acct == "" || acct == "|" {
		return ""
	}
	return "acct::" + acct
}

// CheckRequest는 IP·계정 조합 제한 및 (공개 체험 모드 한정) 계정 단위 보조 제한을 함께 확인합니다.
func (l *loginRateLimiter) CheckRequest(r *http.Request, username, name, subject string) (bool, string) {
	if allowed, msg := l.Check(buildLoginLimitKey(r, username, name, subject)); !allowed {
		return false, msg
	}
	if protocol.IsPublicDemoMode() {
		if acctKey := buildDemoAccountLimitKey(username, name, subject); acctKey != "" {
			if allowed, msg := l.Check(acctKey); !allowed {
				return false, msg
			}
		}
	}
	return true, ""
}

// RecordRequestFailure는 IP·계정 조합 실패(5회 잠금) 및 체험 모드 계정 단위 실패(20회 잠금)를 기록합니다.
func (l *loginRateLimiter) RecordRequestFailure(r *http.Request, username, name, subject string) {
	l.recordFailureWithLimit(buildLoginLimitKey(r, username, name, subject), loginMaxFailures)
	if protocol.IsPublicDemoMode() {
		if acctKey := buildDemoAccountLimitKey(username, name, subject); acctKey != "" {
			l.recordFailureWithLimit(acctKey, demoAcctMaxFailures)
		}
	}
}

// ResetRequest는 로그인 성공 시 IP·계정 실패 이력을 초기화합니다.
func (l *loginRateLimiter) ResetRequest(r *http.Request, username, name, subject string) {
	l.Reset(buildLoginLimitKey(r, username, name, subject))
	if protocol.IsPublicDemoMode() {
		if acctKey := buildDemoAccountLimitKey(username, name, subject); acctKey != "" {
			l.Reset(acctKey)
		}
	}
}

// Check는 현재 키가 로그인 잠금 상태인지 확인하고, 잠금 중이면 남은 대기 시간과 안내 메시지를 반환합니다.
func (l *loginRateLimiter) Check(key string) (bool, string) {
	if l == nil || key == "" {
		return true, ""
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	ent, ok := l.entries[key]
	if !ok {
		return true, ""
	}
	if !ent.lockedUntil.IsZero() && now.Before(ent.lockedUntil) {
		remain := int(time.Until(ent.lockedUntil).Seconds()) + 1
		return false, fmt.Sprintf("로그인 시도가 너무 많습니다. 약 %d초 후 다시 시도해 주세요", remain)
	}
	if !ent.lockedUntil.IsZero() && !now.Before(ent.lockedUntil) {
		delete(l.entries, key)
	}
	return true, ""
}

// RecordFailure는 기본 임계치(5회)로 로그인 실패를 기록합니다.
func (l *loginRateLimiter) RecordFailure(key string) {
	l.recordFailureWithLimit(key, loginMaxFailures)
}

func (l *loginRateLimiter) recordFailureWithLimit(key string, maxFailures int) {
	if l == nil || key == "" {
		return
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.entries) > 4096 {
		for k, v := range l.entries {
			if now.Sub(v.firstFailed) > loginFailureWindow && (v.lockedUntil.IsZero() || now.After(v.lockedUntil)) {
				delete(l.entries, k)
			}
		}
	}
	ent, ok := l.entries[key]
	if !ok || now.Sub(ent.firstFailed) > loginFailureWindow {
		ent = &loginAttemptEntry{firstFailed: now}
		l.entries[key] = ent
	}
	ent.failures++
	if ent.failures >= maxFailures {
		ent.lockedUntil = now.Add(loginLockDuration)
	}
}

// Reset은 로그인 성공 시 해당 키의 실패 이력을 초기화합니다.
func (l *loginRateLimiter) Reset(key string) {
	if l == nil || key == "" {
		return
	}
	l.mu.Lock()
	delete(l.entries, key)
	l.mu.Unlock()
}
