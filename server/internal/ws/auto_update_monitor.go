package ws

import (
	"context"
	"log"
	"os"
	"strings"
	"sync"
	"time"

	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
)

// ShouldAutoApplyUpdate는 환경변수 KKOMI_AUTO_APPLY_UPDATE=1(또는 true)일 때만 서버 자가 업데이트를 자동 적용하도록 허용합니다.
// 기본값은 꺼짐(false)이며, 공개 체험 서버 등 무인 운영 환경에서만 선택적으로 활성화합니다.
func ShouldAutoApplyUpdate() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("KKOMI_AUTO_APPLY_UPDATE")))
	return v == "1" || v == "true"
}

// autoUpdateTracker는 동일 릴리즈 버전에 대한 30분 주기 중복 로그 및 중복 자동 적용을 방지합니다.
type autoUpdateTracker struct {
	mu           sync.Mutex
	lastLogged   string
	lastAttempt  string
}

func (t *autoUpdateTracker) ShouldLog(provider, tag string) bool {
	key := strings.TrimSpace(provider) + "|" + strings.TrimSpace(tag)
	if key == "|" {
		return false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.lastLogged == key {
		return false
	}
	t.lastLogged = key
	return true
}

func (t *autoUpdateTracker) ShouldAttemptApply(provider, tag string) bool {
	key := strings.TrimSpace(provider) + "|" + strings.TrimSpace(tag)
	if key == "|" {
		return false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.lastAttempt == key {
		return false
	}
	t.lastAttempt = key
	return true
}

// StartAutoUpdateMonitor는 서버 기동 후 백그라운드에서 주기적으로 새 릴리즈를 감지합니다.
func StartAutoUpdateMonitor(ctx context.Context, store *database.Store, bus *eventbus.Bus) {
	StartAutoUpdateMonitorWithShutdown(ctx, store, bus, nil)
}

// StartAutoUpdateMonitorWithShutdown은 새 릴리즈 감지 시 버전이 바뀐 경우에만 로그를 남기고,
// KKOMI_AUTO_APPLY_UPDATE=1이 설정된 환경에서는 자동으로 서버 업데이트를 적용합니다.
func StartAutoUpdateMonitorWithShutdown(ctx context.Context, store *database.Store, bus *eventbus.Bus, onShutdown func()) {
	go func() {
		timer := time.NewTimer(5 * time.Second)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		tracker := &autoUpdateTracker{}
		checkOnce := func() {
			cfg := LoadUpdateSourceConfig(store)
			if !cfg.AutoCheck {
				return
			}
			info, err := CheckActiveChannelRelease(store, bus, true)
			if err != nil {
				log.Printf("[자동 업데이트] 확인 건너뜀: %v", err)
				return
			}
			if !info.HasUpdate {
				return
			}
			if tracker.ShouldLog(info.Provider, info.TagName) {
				log.Printf("[자동 업데이트] 새 버전 감지됨 (%s: %s -> %s)", info.Provider, info.CurrentVersion, info.TagName)
			}
			if ShouldAutoApplyUpdate() && tracker.ShouldAttemptApply(info.Provider, info.TagName) {
				log.Printf("[자동 업데이트] KKOMI_AUTO_APPLY_UPDATE=1 활성화로 새 버전(%s) 자동 적용을 시작합니다.", info.TagName)
				if _, aErr := ApplyActiveChannelUpdate("all", store, bus, onShutdown); aErr != nil {
					log.Printf("[자동 업데이트] 자동 적용 실패(%s): %v", info.TagName, aErr)
				}
			}
		}
		checkOnce()
		ticker := time.NewTicker(30 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				checkOnce()
			}
		}
	}()
}
