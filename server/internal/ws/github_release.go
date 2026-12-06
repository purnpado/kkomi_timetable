package ws

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"runtime"
	"strconv"
	"strings"
	"time"

	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
)

const (
	// GitHubRepoOwner는 꼬미시간 공식 GitHub 릴리즈 저장소 소유자입니다.
	GitHubRepoOwner = "purnpado"
	// GitHubRepoName은 꼬미시간 공식 GitHub 릴리즈 저장소 이름입니다.
	GitHubRepoName = "kkomi_timetable"
)

var gitHubLatestReleaseAPI = fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/latest", GitHubRepoOwner, GitHubRepoName)

// GitHubReleaseInfo는 Gitea/GitHub Releases 최신 릴리즈 조회 결과 및 다운로드 URL 정보입니다.
type GitHubReleaseInfo struct {
	Provider         string `json:"provider"`                   // "gitea" | "github"
	Repository       string `json:"repository"`
	CurrentVersion   string `json:"currentVersion"`
	TagName          string `json:"tagName"`
	Version          string `json:"version"`
	Prerelease       bool   `json:"prerelease"`
	HasUpdate        bool   `json:"hasUpdate"`
	HTMLURL          string `json:"htmlUrl"`
	PublishedAt      string `json:"publishedAt"`
	Body             string `json:"body"`
	ServerAssetName      string `json:"serverAssetName"`
	ServerAssetURL       string `json:"serverAssetUrl"`
	LinuxServerAssetName string `json:"linuxServerAssetName,omitempty"`
	LinuxServerAssetURL  string `json:"linuxServerAssetUrl,omitempty"`
	ClientAssetName      string `json:"clientAssetName"`
	ClientAssetURL       string `json:"clientAssetUrl"`
	PortableZipName  string `json:"portableZipName"`
	PortableZipURL   string `json:"portableZipUrl"`
	ChecksumAssetURL string `json:"checksumAssetUrl,omitempty"`
}

type ghReleasePayload struct {
	TagName     string `json:"tag_name"`
	Name        string `json:"name"`
	Body        string `json:"body"`
	HTMLURL     string `json:"html_url"`
	PublishedAt string `json:"published_at"`
	Draft       bool   `json:"draft"`
	Prerelease  bool   `json:"prerelease"`
	Assets      []struct {
		Name               string `json:"name"`
		Label              string `json:"label"`
		BrowserDownloadURL string `json:"browser_download_url"`
	} `json:"assets"`
}

// ParseVersionTuple은 "v0.2.1-rc.3" 같은 버전 문자열의 주 버전 정수 슬라이스를 반환합니다.
func ParseVersionTuple(ver string) []int {
	s := strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(ver, "v"), "V"))
	if idx := strings.IndexAny(s, "-+"); idx >= 0 {
		s = s[:idx]
	}
	if s == "" {
		return nil
	}
	parts := strings.Split(s, ".")
	nums := make([]int, 0, len(parts))
	for _, p := range parts {
		n, err := strconv.Atoi(strings.TrimSpace(p))
		if err != nil {
			nums = append(nums, 0)
			continue
		}
		nums = append(nums, n)
	}
	return nums
}

func splitVersionPrerelease(ver string) ([]int, string) {
	s := strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(ver, "v"), "V"))
	if plusIdx := strings.Index(s, "+"); plusIdx >= 0 {
		s = s[:plusIdx]
	}
	pre := ""
	if dashIdx := strings.Index(s, "-"); dashIdx >= 0 {
		pre = strings.TrimSpace(s[dashIdx+1:])
	}
	return ParseVersionTuple(s), pre
}

func comparePrerelease(a, b string) int {
	a, b = strings.TrimSpace(strings.ToLower(a)), strings.TrimSpace(strings.ToLower(b))
	if a == b {
		return 0
	}
	if a == "" {
		return 1 // 정식 릴리즈 > 프리릴리즈
	}
	if b == "" {
		return -1
	}
	ap := strings.FieldsFunc(a, func(r rune) bool { return r == '.' || r == '-' || r == '_' })
	bp := strings.FieldsFunc(b, func(r rune) bool { return r == '.' || r == '-' || r == '_' })
	maxLen := len(ap)
	if len(bp) > maxLen {
		maxLen = len(bp)
	}
	for i := 0; i < maxLen; i++ {
		if i >= len(ap) {
			return -1
		}
		if i >= len(bp) {
			return 1
		}
		ai, aErr := strconv.Atoi(ap[i])
		bi, bErr := strconv.Atoi(bp[i])
		switch {
		case aErr == nil && bErr == nil:
			if ai != bi {
				if ai > bi {
					return 1
				}
				return -1
			}
		case ap[i] != bp[i]:
			if ap[i] > bp[i] {
				return 1
			}
			return -1
		}
	}
	return 0
}

// IsNewerVersion은 remoteVer가 currentVer보다 높은 버전인지 판정합니다 (-rc 프리릴리즈 비교 포함).
func IsNewerVersion(remoteVer, currentVer string) bool {
	rNums, rPre := splitVersionPrerelease(remoteVer)
	cNums, cPre := splitVersionPrerelease(currentVer)
	maxLen := len(rNums)
	if len(cNums) > maxLen {
		maxLen = len(cNums)
	}
	for i := 0; i < maxLen; i++ {
		rv, cv := 0, 0
		if i < len(rNums) {
			rv = rNums[i]
		}
		if i < len(cNums) {
			cv = cNums[i]
		}
		if rv != cv {
			return rv > cv
		}
	}
	return comparePrerelease(rPre, cPre) > 0
}

func parseReleasePayload(provider, repository, currentVer string, raw ghReleasePayload) *GitHubReleaseInfo {
	remoteVer := strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(raw.TagName), "v"), "V")
	info := &GitHubReleaseInfo{
		Provider:       provider,
		Repository:     repository,
		CurrentVersion: currentVer,
		TagName:        raw.TagName,
		Version:        remoteVer,
		Prerelease:     raw.Prerelease,
		HasUpdate:      IsNewerVersion(remoteVer, currentVer),
		HTMLURL:        raw.HTMLURL,
		PublishedAt:    raw.PublishedAt,
		Body:           raw.Body,
	}
	for _, a := range raw.Assets {
		low := strings.ToLower(a.Name)
		isServer := strings.Contains(a.Name, "서버") || strings.Contains(a.Label, "서버") || strings.Contains(low, "server")
		isClient := strings.Contains(a.Name, "꼬미시간") || strings.Contains(a.Label, "꼬미시간") || strings.Contains(low, "client") || strings.Contains(low, "kkomi-timetable")
		switch {
		case low == "sha256sums.txt" || strings.Contains(low, "sha256"):
			info.ChecksumAssetURL = a.BrowserDownloadURL
		case strings.HasSuffix(low, ".zip") && (strings.Contains(low, "portable") || strings.Contains(low, "kkomi-timetable")):
			info.PortableZipName = a.Name
			info.PortableZipURL = a.BrowserDownloadURL
		case strings.HasSuffix(low, ".exe") && isServer:
			info.ServerAssetName = a.Name
			info.ServerAssetURL = a.BrowserDownloadURL
		case !strings.HasSuffix(low, ".exe") && !strings.HasSuffix(low, ".zip") && !strings.HasSuffix(low, ".txt") && !strings.HasSuffix(low, ".md") && strings.Contains(low, "linux") && isServer:
			info.LinuxServerAssetName = a.Name
			info.LinuxServerAssetURL = a.BrowserDownloadURL
		case strings.HasSuffix(low, ".exe") && !isServer && isClient:
			info.ClientAssetName = a.Name
			info.ClientAssetURL = a.BrowserDownloadURL
		}
	}
	return info
}

// CheckGitHubLatestRelease는 공식 GitHub 저장소에서 최신 릴리즈 메타데이터를 조회합니다.
func CheckGitHubLatestRelease() (*GitHubReleaseInfo, error) {
	return FetchLatestGitHubReleaseFrom(gitHubLatestReleaseAPI, ServerVersion)
}

// FetchLatestGitHubReleaseFrom은 지정된 GitHub Releases API 엔드포인트에서 릴리즈 정보를 파싱합니다.
func FetchLatestGitHubReleaseFrom(apiURL, currentVer string) (*GitHubReleaseInfo, error) {
	client := &http.Client{Timeout: 12 * time.Second}
	req, err := http.NewRequest(http.MethodGet, apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "KkomiTimetable-Updater/"+currentVer)

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("GitHub 릴리즈 조회 연결 실패 (인터넷 연결 확인): %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, errors.New("GitHub 저장소에 아직 게시된 정식 릴리즈가 없습니다")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub API 응답 오류 (상태코드 %d)", resp.StatusCode)
	}

	var raw ghReleasePayload
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("GitHub 릴리즈 정보 파싱 실패: %w", err)
	}
	return parseReleasePayload("github", GitHubRepoOwner+"/"+GitHubRepoName, currentVer, raw), nil
}

// ApplyGitHubReleaseUpdate는 GitHub 최신 릴리즈에서 클라이언트 패치(꼬미시간.exe) 또는 서버를 업데이트합니다.
func ApplyGitHubReleaseUpdate(target string, store *database.Store, bus *eventbus.Bus, onShutdown func()) (*GitHubReleaseInfo, error) {
	info, err := CheckGitHubLatestRelease()
	if err != nil {
		return nil, err
	}
	return applyReleaseInfo(info, "", "", target, store, bus, onShutdown)
}

func applyReleaseInfo(info *GitHubReleaseInfo, authToken, giteaBaseURL, target string, store *database.Store, bus *eventbus.Bus, onShutdown func()) (*GitHubReleaseInfo, error) {
	if target != "client" && target != "server" && target != "all" {
		return info, fmt.Errorf("지원하지 않는 업데이트 대상(%s)입니다", target)
	}
	client := &http.Client{Timeout: 180 * time.Second}
	if strings.TrimSpace(info.ChecksumAssetURL) == "" {
		return info, errors.New("릴리즈 무결성 정보(SHA256SUMS.txt)를 확인할 수 없어 업데이트를 중단했습니다")
	}
	expectedHashes := fetchExpectedSHA256MapForHost(client, info.ChecksumAssetURL, authToken, giteaBaseURL)
	if len(expectedHashes) == 0 {
		return info, errors.New("릴리즈 무결성 정보(SHA256SUMS.txt)를 확인할 수 없어 업데이트를 중단했습니다")
	}

	if target == "client" || target == "all" {
		if info.ClientAssetURL == "" {
			return info, errors.New("릴리즈에 클라이언트 실행 파일(꼬미시간.exe) 에셋이 없습니다")
		}
		expected := strings.TrimSpace(expectedHashes[info.ClientAssetName])
		if expected == "" {
			return info, fmt.Errorf("릴리즈 무결성 정보(SHA256SUMS.txt)에 %s 파일의 검사값이 없어 업데이트를 중단했습니다", info.ClientAssetName)
		}
		raw, dlErr := downloadReleaseAssetForHost(client, info.ClientAssetURL, authToken, giteaBaseURL, expected)
		if dlErr != nil {
			return info, fmt.Errorf("클라이언트 바이너리 다운로드/검증 실패: %w", dlErr)
		}
		if _, err := SaveClientPatch(info.Version, info.ClientAssetName, bytes.NewReader(raw), bus); err != nil {
			return info, err
		}
	}

	if target == "server" || target == "all" {
		assetName := info.ServerAssetName
		assetURL := info.ServerAssetURL
		if runtime.GOOS == "linux" && info.LinuxServerAssetURL != "" {
			assetName = info.LinuxServerAssetName
			assetURL = info.LinuxServerAssetURL
		}
		if assetURL == "" {
			return info, fmt.Errorf("릴리즈에 현재 OS(%s)용 서버 실행 파일 에셋이 없습니다", runtime.GOOS)
		}
		isWinAsset := strings.HasSuffix(strings.ToLower(assetName), ".exe")
		if isWinAsset != (runtime.GOOS == "windows") {
			return info, fmt.Errorf("현재 서버 OS(%s)와 릴리즈 에셋(%s)의 운영체제가 달라 서버 바이너리를 직접 교체할 수 없습니다", runtime.GOOS, assetName)
		}
		expected := strings.TrimSpace(expectedHashes[assetName])
		if expected == "" {
			return info, fmt.Errorf("릴리즈 무결성 정보(SHA256SUMS.txt)에 %s 파일의 검사값이 없어 업데이트를 중단했습니다", assetName)
		}
		raw, dlErr := downloadReleaseAssetForHost(client, assetURL, authToken, giteaBaseURL, expected)
		if dlErr != nil {
			return info, fmt.Errorf("서버 바이너리 다운로드/검증 실패: %w", dlErr)
		}
		delay := 800 * time.Millisecond
		if target == "all" {
			// 클라이언트들이 WebSocket 알림을 받고 패치 파일을 내려받을 여유 시간 확보
			delay = 5000 * time.Millisecond
		}
		if err := SelfReplaceServerAndRestartWithDelay(bytes.NewReader(raw), store, onShutdown, delay); err != nil {
			return info, err
		}
	}

	return info, nil
}
