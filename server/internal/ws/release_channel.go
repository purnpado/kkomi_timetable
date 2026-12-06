package ws

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"kkomi-timetable/pkg/pathutil"
	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
)

const (
	DefaultGiteaURL  = "https://gitea.gguk.link"
	DefaultGiteaRepo = "purnpadosori/kkomi_timetable"
)

// UpdateSourceConfig는 자동 업데이트 조회 채널(Gitea 프리뷰 ↔ GitHub 정식) 설정입니다.
type UpdateSourceConfig struct {
	Provider          string `json:"provider"`          // "gitea" (기본) | "github"
	GiteaBaseURL      string `json:"giteaBaseUrl"`      // 예: "https://gitea.gguk.link"
	GiteaRepo         string `json:"giteaRepo"`         // 예: "purnpadosori/kkomi_timetable"
	GitHubRepo        string `json:"githubRepo"`        // 예: "purnpado/kkomi_timetable"
	IncludePrerelease bool   `json:"includePrerelease"` // -rc 프리뷰 릴리즈 포함 여부
	AutoCheck         bool   `json:"autoCheck"`         // 서버 기동/주기적 자동 업데이트 감지
	AuthToken         string `json:"authToken,omitempty"`
}

// UpdateSourceConfigView는 토큰 평문을 마스킹하여 클라이언트에 안전하게 전달하는 설정 뷰입니다.
type UpdateSourceConfigView struct {
	Provider             string `json:"provider"`
	GiteaBaseURL         string `json:"giteaBaseUrl,omitempty"`
	GiteaRepo            string `json:"giteaRepo,omitempty"`
	GitHubRepo           string `json:"githubRepo"`
	IncludePrerelease    bool   `json:"includePrerelease"`
	AutoCheck            bool   `json:"autoCheck"`
	HasAuthToken         bool   `json:"hasAuthToken"`
	TokenSource          string `json:"tokenSource"` // "DB" | "ENV" | "FILE" | "NONE"
	AllowInternalChannel bool   `json:"allowInternalChannel"`
}

// AllowInternalGiteaChannel은 공개 체험 서버 또는 내부 프리뷰 플래그가 켜진 경우에만 Gitea 채널을 허용합니다.
func AllowInternalGiteaChannel() bool {
	for _, key := range []string{"KKOMI_PUBLIC_DEMO", "KKOMI_ENABLE_GITEA"} {
		v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
		if v == "1" || v == "true" {
			return true
		}
	}
	return false
}

// UpdateSourceUpdateReq는 관리자가 업데이트 채널이나 토큰을 변경할 때 사용하는 요청입니다.
type UpdateSourceUpdateReq struct {
	Provider          string `json:"provider"`
	GiteaBaseURL      string `json:"giteaBaseUrl"`
	GiteaRepo         string `json:"giteaRepo"`
	GitHubRepo        string `json:"githubRepo"`
	IncludePrerelease *bool  `json:"includePrerelease,omitempty"`
	AutoCheck         *bool  `json:"autoCheck,omitempty"`
	AuthToken         string `json:"authToken,omitempty"`
	ClearToken        bool   `json:"clearToken,omitempty"`
}

var updateCacheState struct {
	mu           sync.Mutex
	checkedAt    time.Time
	cacheKey     string
	lastInfo     *GitHubReleaseInfo
	announcedTag string
}

// DefaultUpdateSourceConfig는 기본 GitHub 공개 릴리즈 채널 설정을 반환합니다. (토큰 없이 자동 업데이트 지원)
func DefaultUpdateSourceConfig() UpdateSourceConfig {
	return UpdateSourceConfig{
		Provider:          "github",
		GiteaBaseURL:      DefaultGiteaURL,
		GiteaRepo:         DefaultGiteaRepo,
		GitHubRepo:        GitHubRepoOwner + "/" + GitHubRepoName,
		IncludePrerelease: true,
		AutoCheck:         true,
	}
}

func normalizeUpdateSourceConfig(cfg UpdateSourceConfig) UpdateSourceConfig {
	def := DefaultUpdateSourceConfig()
	p := strings.ToLower(strings.TrimSpace(cfg.Provider))
	if p != "gitea" {
		p = "github"
	}
	cfg.Provider = p
	cfg.GiteaBaseURL = strings.TrimRight(strings.TrimSpace(cfg.GiteaBaseURL), "/")
	if cfg.GiteaBaseURL == "" {
		cfg.GiteaBaseURL = def.GiteaBaseURL
	}
	cfg.GiteaRepo = strings.Trim(strings.TrimSpace(cfg.GiteaRepo), "/")
	if cfg.GiteaRepo == "" {
		cfg.GiteaRepo = def.GiteaRepo
	}
	cfg.GitHubRepo = strings.Trim(strings.TrimSpace(cfg.GitHubRepo), "/")
	if cfg.GitHubRepo == "" {
		cfg.GitHubRepo = def.GitHubRepo
	}
	return cfg
}

// ResolveEffectiveToken은 활성 채널에 맞는 인증 토큰을 조회합니다.
// GitHub 공개 저장소 채널에서는 Gitea 토큰(GITEA_TOKEN / gitea_token.txt)을 오인 전송하지 않도록 분리합니다.
func ResolveEffectiveToken(cfg UpdateSourceConfig) (string, string) {
	if tok := strings.TrimSpace(cfg.AuthToken); tok != "" {
		return tok, "DB"
	}
	if strings.ToLower(strings.TrimSpace(cfg.Provider)) == "github" {
		for _, envKey := range []string{"KKOMI_GITHUB_TOKEN", "GITHUB_TOKEN"} {
			if tok := strings.TrimSpace(os.Getenv(envKey)); tok != "" {
				return tok, "ENV"
			}
		}
		return "", "NONE"
	}
	for _, envKey := range []string{"KKOMI_UPDATE_TOKEN", "GITEA_TOKEN"} {
		if tok := strings.TrimSpace(os.Getenv(envKey)); tok != "" {
			return tok, "ENV"
		}
	}
	tokenFile := pathutil.SafeJoin(pathutil.BaseDir(), "gitea_token.txt")
	if raw, err := os.ReadFile(tokenFile); err == nil {
		if tok := strings.TrimSpace(string(raw)); tok != "" {
			return tok, "FILE"
		}
	}
	return "", "NONE"
}

// LoadUpdateSourceConfig는 DB에서 업데이트 채널 설정을 조회하며 일반 학교 운영 환경에서는 공개 GitHub 채널로 강제 정규화합니다.
func LoadUpdateSourceConfig(store *database.Store) UpdateSourceConfig {
	cfg := DefaultUpdateSourceConfig()
	if store != nil {
		if saved, err := database.LoadRecord[UpdateSourceConfig](store, "system_config", "update_source"); err == nil && saved != nil {
			cfg = *saved
		}
	}
	cfg = normalizeUpdateSourceConfig(cfg)
	if !AllowInternalGiteaChannel() && cfg.Provider == "gitea" {
		cfg.Provider = "github"
	}
	return cfg
}

// ToView는 토큰 평문을 제거하고, 일반 학교 배포판에서는 사내 Gitea 주소를 숨긴 안전한 응답용 뷰를 반환합니다.
func (c UpdateSourceConfig) ToView() UpdateSourceConfigView {
	tok, src := ResolveEffectiveToken(c)
	allowInternal := AllowInternalGiteaChannel()
	view := UpdateSourceConfigView{
		Provider:             c.Provider,
		GitHubRepo:           c.GitHubRepo,
		IncludePrerelease:    c.IncludePrerelease,
		AutoCheck:            c.AutoCheck,
		HasAuthToken:         tok != "",
		TokenSource:          src,
		AllowInternalChannel: allowInternal,
	}
	if allowInternal {
		view.GiteaBaseURL = c.GiteaBaseURL
		view.GiteaRepo = c.GiteaRepo
	}
	return view
}

// SaveUpdateSourceConfig는 업데이트 채널 설정을 갱신 저장하고 캐시를 무효화합니다.
func SaveUpdateSourceConfig(store *database.Store, req UpdateSourceUpdateReq) (UpdateSourceConfig, error) {
	cur := LoadUpdateSourceConfig(store)
	if strings.TrimSpace(req.Provider) != "" {
		cur.Provider = req.Provider
	}
	if strings.TrimSpace(req.GiteaBaseURL) != "" {
		cur.GiteaBaseURL = req.GiteaBaseURL
	}
	if strings.TrimSpace(req.GiteaRepo) != "" {
		cur.GiteaRepo = req.GiteaRepo
	}
	if strings.TrimSpace(req.GitHubRepo) != "" {
		cur.GitHubRepo = req.GitHubRepo
	}
	if req.IncludePrerelease != nil {
		cur.IncludePrerelease = *req.IncludePrerelease
	}
	if req.AutoCheck != nil {
		cur.AutoCheck = *req.AutoCheck
	}
	if req.ClearToken {
		cur.AuthToken = ""
	} else if tok := strings.TrimSpace(req.AuthToken); tok != "" {
		cur.AuthToken = tok
	}
	cur = normalizeUpdateSourceConfig(cur)
	if store != nil {
		if err := store.SaveRecord("system_config", "update_source", cur); err != nil {
			return cur, err
		}
	}
	updateCacheState.mu.Lock()
	updateCacheState.checkedAt = time.Time{}
	updateCacheState.lastInfo = nil
	updateCacheState.announcedTag = ""
	updateCacheState.mu.Unlock()
	return cur, nil
}

// FetchLatestReleaseFromChannel은 지정된 채널(Gitea/GitHub)에서 최신 릴리즈를 조회합니다.
func FetchLatestReleaseFromChannel(cfg UpdateSourceConfig, currentVer string) (*GitHubReleaseInfo, error) {
	cfg = normalizeUpdateSourceConfig(cfg)
	token, _ := ResolveEffectiveToken(cfg)
	client := &http.Client{Timeout: 12 * time.Second}

	var apiURL, repoLabel string
	if cfg.Provider == "github" {
		repoLabel = cfg.GitHubRepo
		if cfg.IncludePrerelease {
			apiURL = fmt.Sprintf("https://api.github.com/repos/%s/releases?per_page=10", cfg.GitHubRepo)
		} else {
			apiURL = fmt.Sprintf("https://api.github.com/repos/%s/releases/latest", cfg.GitHubRepo)
		}
	} else {
		repoLabel = cfg.GiteaRepo
		apiURL = fmt.Sprintf("%s/api/v1/repos/%s/releases?limit=15", cfg.GiteaBaseURL, cfg.GiteaRepo)
	}

	req, err := http.NewRequest(http.MethodGet, apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "KkomiTimetable-Updater/"+currentVer)
	if cfg.Provider == "github" {
		req.Header.Set("Accept", "application/vnd.github+json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
	} else if token != "" {
		req.Header.Set("Authorization", "token "+token)
	}

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%s 릴리즈 조회 연결 실패: %w", strings.ToUpper(cfg.Provider), err)
	}
	defer resp.Body.Close()

	rawBytes, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, errors.New("Gitea/원격 저장소 API 접근 권한이 필요합니다. [관리자 > 업데이트] 또는 서버 폴더의 gitea_token.txt에 읽기 토큰을 등록해 주세요")
	}
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("%s 저장소에 게시된 릴리즈가 아직 없습니다", strings.ToUpper(cfg.Provider))
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s 릴리즈 API 오류 (HTTP %d)", strings.ToUpper(cfg.Provider), resp.StatusCode)
	}

	var list []ghReleasePayload
	trimmed := bytes.TrimSpace(rawBytes)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		if err := json.Unmarshal(trimmed, &list); err != nil {
			return nil, fmt.Errorf("릴리즈 목록 파싱 실패: %w", err)
		}
	} else {
		var single ghReleasePayload
		if err := json.Unmarshal(trimmed, &single); err != nil {
			return nil, fmt.Errorf("릴리즈 정보 파싱 실패: %w", err)
		}
		list = []ghReleasePayload{single}
	}

	var best *GitHubReleaseInfo
	for _, item := range list {
		if item.Draft {
			continue
		}
		if item.Prerelease && !cfg.IncludePrerelease {
			continue
		}
		cand := parseReleasePayload(cfg.Provider, repoLabel, currentVer, item)
		if best == nil || IsNewerVersion(cand.Version, best.Version) {
			best = cand
		}
	}
	if best == nil {
		return nil, fmt.Errorf("%s 채널에 조건에 맞는 릴리즈가 없습니다", strings.ToUpper(cfg.Provider))
	}
	return best, nil
}

// CheckActiveChannelRelease는 현재 활성화된 채널(Gitea/GitHub)을 조회하고 새 버전 발견 시 이벤트를 발행합니다.
func CheckActiveChannelRelease(store *database.Store, bus *eventbus.Bus, force bool) (*GitHubReleaseInfo, error) {
	cfg := LoadUpdateSourceConfig(store)
	tok, _ := ResolveEffectiveToken(cfg)
	key := fmt.Sprintf("%s|%s|%s|%s|%v|%v", cfg.Provider, cfg.GitHubRepo, cfg.GiteaBaseURL, cfg.GiteaRepo, cfg.IncludePrerelease, tok != "")

	updateCacheState.mu.Lock()
	if !force && updateCacheState.cacheKey == key && updateCacheState.lastInfo != nil && time.Since(updateCacheState.checkedAt) < 10*time.Minute {
		cached := *updateCacheState.lastInfo
		updateCacheState.mu.Unlock()
		return &cached, nil
	}
	updateCacheState.mu.Unlock()

	info, err := FetchLatestReleaseFromChannel(cfg, ServerVersion)
	if err != nil {
		return nil, err
	}

	updateCacheState.mu.Lock()
	updateCacheState.checkedAt = time.Now()
	updateCacheState.cacheKey = key
	infoCopy := *info
	updateCacheState.lastInfo = &infoCopy
	shouldNotify := info.HasUpdate && bus != nil && updateCacheState.announcedTag != info.TagName
	if shouldNotify {
		updateCacheState.announcedTag = info.TagName
	}
	updateCacheState.mu.Unlock()

	if shouldNotify {
		chLabel := "Gitea 프리뷰"
		if info.Provider == "github" {
			chLabel = "GitHub"
		}
		bus.Publish(protocol.DomainEvent{
			Type:    protocol.EventSystemUpdateAvailable,
			Title:   fmt.Sprintf("꼬미시간 새 버전(%s) 출시됨", info.TagName),
			Message: fmt.Sprintf("[%s] 새 업데이트(%s → %s)가 감지되었습니다. 클릭하여 업데이트할 수 있습니다.", chLabel, ServerVersion, info.TagName),
			Urgent:  true,
			Payload: map[string]interface{}{
				"source":      "channel",
				"provider":    info.Provider,
				"version":     info.Version,
				"tagName":     info.TagName,
				"hasUpdate":   true,
				"htmlUrl":     info.HTMLURL,
				"downloadUrl": "/api/system/client-patch",
			},
		})
	}
	return info, nil
}

// ApplyActiveChannelUpdate는 활성 채널의 최신 릴리즈 에셋을 내려받아 SHA-256 검증 후 적용합니다.
func ApplyActiveChannelUpdate(target string, store *database.Store, bus *eventbus.Bus, onShutdown func()) (*GitHubReleaseInfo, error) {
	cfg := LoadUpdateSourceConfig(store)
	tok, _ := ResolveEffectiveToken(cfg)
	info, err := FetchLatestReleaseFromChannel(cfg, ServerVersion)
	if err != nil {
		return nil, err
	}
	return applyReleaseInfo(info, tok, cfg.GiteaBaseURL, target, store, bus, onShutdown)
}

// StartAutoUpdateMonitor는 서버 기동 후 백그라운드에서 주기적으로 새 릴리즈를 감지합니다.
func StartAutoUpdateMonitor(ctx context.Context, store *database.Store, bus *eventbus.Bus) {
	go func() {
		timer := time.NewTimer(5 * time.Second)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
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
			if info.HasUpdate {
				log.Printf("[자동 업데이트] 새 버전 감지됨 (%s: %s -> %s)", info.Provider, info.CurrentVersion, info.TagName)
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

func shortHashPrefix(h string) string {
	s := strings.TrimSpace(h)
	if len(s) > 12 {
		return s[:12]
	}
	return s
}

func fetchExpectedSHA256Map(client *http.Client, rawURL, authToken string) map[string]string {
	return fetchExpectedSHA256MapForHost(client, rawURL, authToken, "")
}

func fetchExpectedSHA256MapForHost(client *http.Client, rawURL, authToken, giteaBaseURL string) map[string]string {
	raw, err := downloadRawAsset(client, rawURL, authToken, giteaBaseURL)
	if err != nil {
		return nil
	}
	res := make(map[string]string)
	for _, line := range strings.Split(string(raw), "\n") {
		fields := strings.Fields(strings.TrimSpace(line))
		if len(fields) >= 2 && len(fields[0]) == 64 {
			res[strings.TrimPrefix(fields[1], "*")] = strings.ToLower(fields[0])
		}
	}
	return res
}

func downloadRawAsset(client *http.Client, rawURL, authToken, giteaBaseURL string) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	if authToken != "" && isGiteaHostURLForBase(rawURL, giteaBaseURL) {
		req.Header.Set("Authorization", "token "+authToken)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("에셋 다운로드 HTTP %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 160<<20))
}

func downloadReleaseAsset(client *http.Client, rawURL, authToken, expectedSHA256 string) ([]byte, error) {
	return downloadReleaseAssetForHost(client, rawURL, authToken, "", expectedSHA256)
}

func downloadReleaseAssetForHost(client *http.Client, rawURL, authToken, giteaBaseURL, expectedSHA256 string) ([]byte, error) {
	expected := strings.TrimSpace(expectedSHA256)
	if len(expected) != 64 {
		return nil, errors.New("릴리즈 무결성 정보(SHA256SUMS.txt)를 확인할 수 없어 업데이트를 중단했습니다")
	}
	raw, err := downloadRawAsset(client, rawURL, authToken, giteaBaseURL)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(raw)
	actual := hex.EncodeToString(sum[:])
	if !strings.EqualFold(actual, expected) {
		return nil, fmt.Errorf("SHA-256 무결성 불일치 (기대=%s, 실제=%s)", shortHashPrefix(expected), shortHashPrefix(actual))
	}
	return raw, nil
}

// isGiteaHostURLForBase는 요청 URL의 호스트가 설정된 GiteaBaseURL의 호스트와 정확히 일치할 때만 true를 반환합니다.
func isGiteaHostURLForBase(rawURL, giteaBaseURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Host == "" {
		return false
	}
	baseRaw := strings.TrimSpace(giteaBaseURL)
	if baseRaw == "" {
		baseRaw = DefaultGiteaURL
	}
	base, err := url.Parse(baseRaw)
	if err != nil || base.Host == "" {
		return false
	}
	return strings.EqualFold(u.Host, base.Host)
}
