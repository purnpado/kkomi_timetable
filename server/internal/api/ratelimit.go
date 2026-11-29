package api

import (
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	loginMaxFailures   = 5
	loginFailureWindow = 10 * time.Minute
	loginLockDuration  = 1 * time.Minute
)

type loginAttemptEntry struct {
	failures    int
	firstFailed time.Time
	lockedUntil time.Time
}

// loginRateLimiter는 IP·계정 조합별 연속 로그인 실패 횟수를 제한해 무차별 대입 공격을 차단합니다.
type loginRateLimiter struct {
	mu      sync.Mutex
	entries map[string]*loginAttemptEntry
}

func newLoginRateLimiter() *loginRateLimiter {
	return &loginRateLimiter{
		entries: make(map[string]*loginAttemptEntry),
	}
}

func extractClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		if idx := strings.IndexByte(xff, ','); idx >= 0 {
			xff = strings.TrimSpace(xff[:idx])
		}
		if xff != "" {
			return xff
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	if r.RemoteAddr != "" {
		return strings.TrimSpace(r.RemoteAddr)
	}
	return "unknown"
}

func buildLoginLimitKey(r *http.Request, username, name, subject string) string {
	acct := strings.ToLower(strings.TrimSpace(username))
	if acct == "" {
		acct = strings.ToLower(strings.TrimSpace(name) + "|" + strings.TrimSpace(subject))
	}
	return extractClientIP(r) + "::" + acct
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

// RecordFailure는 로그인 실패를 기록하고 임계치 초과 시 일정 시간 잠금을 설정합니다.
func (l *loginRateLimiter) RecordFailure(key string) {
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
	if ent.failures >= loginMaxFailures {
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
