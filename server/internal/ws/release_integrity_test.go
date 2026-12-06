package ws

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestApplyReleaseInfo_SHA256MandatoryAndRC1Upgrade(t *testing.T) {
	// 테스트용 클라이언트 패치 바이트 (Windows PE 헤더 MZ 시작)
	validExe := append([]byte("MZ"), []byte("kkomi-client-v0.2.14-payload")...)
	sum := sha256.Sum256(validExe)
	validHash := hex.EncodeToString(sum[:])

	var servedSums string
	var authHeaderSeen string
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/purnpadosori/kkomi_timetable/releases", func(w http.ResponseWriter, r *http.Request) {
		base := "http://" + r.Host
		payload := []map[string]interface{}{
			{
				"tag_name":   "v0.2.14",
				"name":       "꼬미시간 v0.2.14 정식",
				"prerelease": false,
				"assets": []map[string]string{
					{"name": "kkomi-timetable-client.exe", "browser_download_url": base + "/assets/kkomi-timetable-client.exe"},
					{"name": "SHA256SUMS.txt", "browser_download_url": base + "/assets/SHA256SUMS.txt"},
				},
			},
		}
		_ = json.NewEncoder(w).Encode(payload)
	})
	mux.HandleFunc("/assets/SHA256SUMS.txt", func(w http.ResponseWriter, r *http.Request) {
		authHeaderSeen = r.Header.Get("Authorization")
		if servedSums == "__404__" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(servedSums))
	})
	mux.HandleFunc("/assets/kkomi-timetable-client.exe", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(validExe)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	// 1. 릴리즈에 SHA256SUMS.txt URL이 아예 없을 때 거부
	infoNoSums := &GitHubReleaseInfo{
		Version:         "0.2.14",
		ClientAssetName: "kkomi-timetable-client.exe",
		ClientAssetURL:  srv.URL + "/assets/kkomi-timetable-client.exe",
	}
	if _, err := applyReleaseInfo(infoNoSums, "", srv.URL, "client", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "SHA256SUMS.txt") {
		t.Fatalf("검사표 URL 누락 시 거부되어야 합니다: err=%v", err)
	}

	// 2. SHA256SUMS.txt 다운로드 실패(404) 시 거부
	servedSums = "__404__"
	infoWithSums := &GitHubReleaseInfo{
		Version:          "0.2.14",
		ClientAssetName:  "kkomi-timetable-client.exe",
		ClientAssetURL:   srv.URL + "/assets/kkomi-timetable-client.exe",
		ChecksumAssetURL: srv.URL + "/assets/SHA256SUMS.txt",
	}
	if _, err := applyReleaseInfo(infoWithSums, "", srv.URL, "client", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "SHA256SUMS.txt") {
		t.Fatalf("검사표 다운로드 실패 시 거부되어야 합니다: err=%v", err)
	}

	// 3. 검사표에 대상 파일 이름이 없을 때 거부
	servedSums = validHash + "  other-file.exe\n"
	if _, err := applyReleaseInfo(infoWithSums, "", srv.URL, "client", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "검사값이 없어") {
		t.Fatalf("검사표에 파일명 누락 시 거부되어야 합니다: err=%v", err)
	}

	// 4. 검사값이 다를 때 거부 (12자 미만 짧은 해시도 패닉 없이 거부)
	servedSums = strings.Repeat("0", 64) + "  kkomi-timetable-client.exe\n"
	if _, err := applyReleaseInfo(infoWithSums, "", srv.URL, "client", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "무결성 불일치") {
		t.Fatalf("해시 불일치 시 거부되어야 합니다: err=%v", err)
	}
	if _, err := downloadReleaseAssetForHost(srv.Client(), infoWithSums.ClientAssetURL, "", srv.URL, "short"); err == nil {
		t.Fatalf("짧은 해시값은 패닉 없이 거부되어야 합니다")
	}

	// 5. rc.1 → 다음 버전(0.2.14) 조회 + 검사값 일치 시 정상 통과 + 설정된 Gitea 호스트에만 토큰 전송
	servedSums = validHash + "  kkomi-timetable-client.exe\n"
	cfg := UpdateSourceConfig{
		Provider:          "gitea",
		GiteaBaseURL:      srv.URL,
		GiteaRepo:         "purnpadosori/kkomi_timetable",
		IncludePrerelease: true,
		AuthToken:         "secret-tok-rc1",
	}
	nextInfo, err := FetchLatestReleaseFromChannel(cfg, "0.2.14-rc.1")
	if err != nil {
		t.Fatalf("rc.1 기준 다음 버전 조회 실패: %v", err)
	}
	if !nextInfo.HasUpdate || nextInfo.Version != "0.2.14" {
		t.Fatalf("0.2.14-rc.1 → 0.2.14 업데이트 감지가 필요합니다: %+v", nextInfo)
	}
	if _, err := applyReleaseInfo(nextInfo, cfg.AuthToken, cfg.GiteaBaseURL, "client", nil, nil, nil); err != nil {
		t.Fatalf("정상 SHA-256 일치 시 업데이트가 통과되어야 합니다: %v", err)
	}
	if authHeaderSeen != "token secret-tok-rc1" {
		t.Fatalf("설정된 Gitea 호스트에 토큰 헤더가 전달되지 않았습니다: got=%q", authHeaderSeen)
	}

	// 6. 호스트에 "gitea"가 포함돼도 설정된 GiteaBaseURL과 다르면 토큰 전송 금지
	if isGiteaHostURLForBase("https://gitea.evil.example/a/b", "https://gitea.gguk.link") {
		t.Fatalf("다른 도메인(gitea.evil.example)에는 Gitea 토큰을 보내면 안 됩니다")
	}
	if !isGiteaHostURLForBase("https://gitea.gguk.link/purnpadosori/kkomi_timetable", "https://gitea.gguk.link") {
		t.Fatalf("정확히 일치하는 Gitea 호스트는 true여야 합니다")
	}
}
