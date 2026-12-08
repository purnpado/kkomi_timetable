package modules

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestVersionConsistency는 저장소 최상단 VERSION 파일의 단일 버전 값이
// README.md, AGENTS.md, ROADMAP.md, docker-compose.yml 2종, client/frontend/package.json에
// 모두 일관되게 반영되어 있는지 자동 검증합니다.
func TestVersionConsistency(t *testing.T) {
	root, err := filepath.Abs(filepath.Join("..", "..", ".."))
	if err != nil {
		t.Fatalf("저장소 루트 경로 확인 실패: %v", err)
	}
	verBytes, err := os.ReadFile(filepath.Join(root, "VERSION"))
	if err != nil {
		t.Fatalf("VERSION 파일 읽기 실패: %v", err)
	}
	ver := strings.TrimSpace(string(verBytes))
	if ver == "" {
		t.Fatal("VERSION 파일이 비어 있습니다")
	}
	tag := "v" + ver

	checkContains := func(relPath string, required ...string) {
		t.Helper()
		raw, rErr := os.ReadFile(filepath.Join(root, relPath))
		if rErr != nil {
			t.Fatalf("%s 읽기 실패: %v", relPath, rErr)
		}
		text := string(raw)
		for _, want := range required {
			if !strings.Contains(text, want) {
				t.Errorf("%s에 VERSION(%s) 기준 문구 %q가 누락되었습니다", relPath, ver, want)
			}
		}
	}

	checkLineContains := func(relPath, lineAnchor, want string) {
		t.Helper()
		raw, rErr := os.ReadFile(filepath.Join(root, relPath))
		if rErr != nil {
			t.Fatalf("%s 읽기 실패: %v", relPath, rErr)
		}
		foundAnchor := false
		for _, ln := range strings.Split(string(raw), "\n") {
			if strings.Contains(ln, lineAnchor) {
				foundAnchor = true
				if !strings.Contains(ln, want) {
					t.Errorf("%s의 %q 줄에 %q가 없습니다 (실제: %s)", relPath, lineAnchor, want, strings.TrimSpace(ln))
				}
			}
		}
		if !foundAnchor {
			t.Errorf("%s에서 기준 줄(%q)을 찾지 못했습니다", relPath, lineAnchor)
		}
	}

	checkLineContains("README.md", "통합 포터블 배포판:", "꼬미시간_"+tag+"_windows_portable.zip")
	checkLineContains("README.md", "통합 포터블 배포판:", "kkomi-timetable_"+tag+".zip")
	checkLineContains("AGENTS.md", "현재 최신 버전은", tag)
	checkLineContains("ROADMAP.md", "기준 버전:", tag)
	checkContains("docker-compose.yml", "${KKOMI_VERSION:-"+ver+"}")
	checkContains(filepath.Join("deploy", "docker-compose.yml"), "${KKOMI_VERSION:-"+ver+"}")

	pkgRaw, err := os.ReadFile(filepath.Join(root, "client", "frontend", "package.json"))
	if err != nil {
		t.Fatalf("package.json 읽기 실패: %v", err)
	}
	var pkg struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(pkgRaw, &pkg); err != nil {
		t.Fatalf("package.json 파싱 실패: %v", err)
	}
	if strings.TrimSpace(pkg.Version) != ver {
		t.Errorf("client/frontend/package.json version 불일치: got=%q, want=%q", pkg.Version, ver)
	}
}
