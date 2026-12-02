package ws

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGitHubReleaseVersionCompareAndParse(t *testing.T) {
	if !IsNewerVersion("v0.1.01", "0.1.0") {
		t.Fatalf("v0.1.01은 0.1.0보다 최신 버전이어야 합니다")
	}
	if !IsNewerVersion("v0.1.02", "0.1.01") {
		t.Fatalf("v0.1.02는 0.1.01보다 최신 버전이어야 합니다")
	}
	if IsNewerVersion("v0.1.01", "0.1.01") {
		t.Fatalf("동일 버전(v0.1.01 == 0.1.01)은 업데이트 대상으로 판정하면 안 됩니다")
	}
	if !IsNewerVersion("v0.2.1-rc.3", "0.2.1-rc.2") {
		t.Fatalf("v0.2.1-rc.3은 0.2.1-rc.2보다 최신 버전이어야 합니다")
	}
	if !IsNewerVersion("v0.2.1", "0.2.1-rc.3") {
		t.Fatalf("정식 v0.2.1은 프리릴리즈 0.2.1-rc.3보다 최신 버전이어야 합니다")
	}
	if IsNewerVersion("v0.2.1-rc.3", "0.2.1") {
		t.Fatalf("프리릴리즈 v0.2.1-rc.3은 정식 0.2.1보다 최신일 수 없습니다")
	}
	if IsNewerVersion("v0.2.1-rc.3", "0.2.1-rc.3") {
		t.Fatalf("동일 프리릴리즈 버전은 업데이트 대상이 아닙니다")
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"tag_name":     "v0.1.02",
			"html_url":     "https://github.com/purnpado/kkomi_timetable/releases/tag/v0.1.02",
			"published_at": "2026-11-16T06:00:00Z",
			"body":         "안정화 업데이트",
			"assets": []map[string]string{
				{"name": "kkomi-timetable-server.exe", "label": "꼬미시간서버.exe", "browser_download_url": "https://example.com/server.exe"},
				{"name": "kkomi-timetable-client.exe", "label": "꼬미시간.exe", "browser_download_url": "https://example.com/client.exe"},
				{"name": "kkomi-timetable_v0.1.02.zip", "label": "꼬미시간_v0.1.02_windows_portable.zip", "browser_download_url": "https://example.com/portable.zip"},
			},
		})
	}))
	defer srv.Close()

	info, err := FetchLatestGitHubReleaseFrom(srv.URL, "0.1.01")
	if err != nil {
		t.Fatalf("GitHub 릴리즈 파싱 실패: %v", err)
	}
	if !info.HasUpdate || info.Version != "0.1.02" {
		t.Fatalf("버전 비교 오류: %+v", info)
	}
	if info.ServerAssetURL != "https://example.com/server.exe" || info.ClientAssetURL != "https://example.com/client.exe" || info.PortableZipURL != "https://example.com/portable.zip" {
		t.Fatalf("영문/라벨 에셋 매칭 오류: %+v", info)
	}

	// 비표준 이름 + 한글 label 조합에서도 정상 매칭되는지 검증
	srvLabel := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"tag_name": "v0.1.03",
			"assets": []map[string]string{
				{"name": "release-win-a.exe", "label": "꼬미시간서버.exe", "browser_download_url": "https://example.com/lbl-server.exe"},
				{"name": "release-win-b.exe", "label": "꼬미시간.exe", "browser_download_url": "https://example.com/lbl-client.exe"},
			},
		})
	}))
	defer srvLabel.Close()

	labelInfo, err := FetchLatestGitHubReleaseFrom(srvLabel.URL, "0.1.01")
	if err != nil {
		t.Fatalf("라벨 기반 릴리즈 파싱 실패: %v", err)
	}
	if labelInfo.ServerAssetURL != "https://example.com/lbl-server.exe" || labelInfo.ClientAssetURL != "https://example.com/lbl-client.exe" {
		t.Fatalf("라벨 기반 에셋 매칭 오류: %+v", labelInfo)
	}
}

func TestGiteaChannelAuthAndSHA256Verification(t *testing.T) {
	clientPayload := []byte("MZ-kkomi-client-payload-bytes")
	sum := sha256.Sum256(clientPayload)
	wantHex := hex.EncodeToString(sum[:])

	var authHeader string
	mux := http.NewServeMux()
	srv := httptest.NewServer(mux)
	defer srv.Close()

	mux.HandleFunc("/api/v1/repos/purnpadosori/kkomi_timetable/releases", func(w http.ResponseWriter, r *http.Request) {
		authHeader = r.Header.Get("Authorization")
		if authHeader != "token test-gitea-secret" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"Only signed in user is allowed"}`))
			return
		}
		_ = json.NewEncoder(w).Encode([]map[string]interface{}{
			{
				"tag_name":   "v0.2.1-rc.2",
				"prerelease": true,
				"assets":     []map[string]string{},
			},
			{
				"tag_name":     "v0.2.1-rc.4",
				"prerelease":   true,
				"html_url":     srv.URL + "/releases/v0.2.1-rc.4",
				"published_at": "2026-11-24T02:00:00Z",
				"assets": []map[string]string{
					{"name": "kkomi-timetable-client.exe", "browser_download_url": srv.URL + "/dl/client.exe"},
					{"name": "SHA256SUMS.txt", "browser_download_url": srv.URL + "/dl/SHA256SUMS.txt"},
				},
			},
		})
	})
	mux.HandleFunc("/dl/client.exe", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(clientPayload)
	})
	mux.HandleFunc("/dl/SHA256SUMS.txt", func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "%s  kkomi-timetable-client.exe\n", wantHex)
	})

	cfg := DefaultUpdateSourceConfig()
	cfg.Provider = "gitea"
	cfg.GiteaBaseURL = srv.URL
	cfg.AuthToken = "test-gitea-secret"

	info, err := FetchLatestReleaseFromChannel(cfg, "0.2.1-rc.3")
	if err != nil {
		t.Fatalf("Gitea 채널 조회 실패: %v", err)
	}
	if authHeader != "token test-gitea-secret" || !info.HasUpdate || info.TagName != "v0.2.1-rc.4" || info.Provider != "gitea" {
		t.Fatalf("Gitea 채널 파싱 불일치: %+v", info)
	}
	if info.ChecksumAssetURL == "" {
		t.Fatalf("SHA256SUMS.txt 에셋 URL이 누락되었습니다")
	}
	httpCli := &http.Client{}
	shaMap := fetchExpectedSHA256Map(httpCli, info.ChecksumAssetURL, cfg.AuthToken)
	gotBytes, err := downloadReleaseAsset(httpCli, info.ClientAssetURL, cfg.AuthToken, shaMap[info.ClientAssetName])
	if err != nil || string(gotBytes) != string(clientPayload) {
		t.Fatalf("SHA-256 검증 다운로드 실패: %v", err)
	}
	if _, err := downloadReleaseAsset(httpCli, info.ClientAssetURL, cfg.AuthToken, "0000000000000000000000000000000000000000000000000000000000000000"); err == nil {
		t.Fatalf("SHA-256 불일치 시 에러를 반환해야 합니다")
	}
}
