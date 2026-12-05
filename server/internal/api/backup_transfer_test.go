package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"path/filepath"
	"testing"
)

// TestBackupDownloadAndUploadRoundTrip는 암호화 백업 생성 → PC 다운로드 → 재업로드 무결성 검증 및 손상 파일 차단을 확인합니다.
func TestBackupDownloadAndUploadRoundTrip(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")
	tokT06 := loginForToken(t, h, "t06", "1234")

	// 1. 백업 생성
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/system/backups", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("백업 생성 실패: %d %s", code, string(raw))
	}
	var created struct {
		BackupFile string `json:"backupFile"`
	}
	_ = json.Unmarshal(raw, &created)
	baseName := filepath.Base(created.BackupFile)
	if baseName == "" || baseName == "." {
		t.Fatalf("생성된 백업 파일명이 비어 있습니다: %+v", created)
	}

	// 2. 일반 교사 다운로드 차단(403)
	code, _ = doRecorderReq(t, h, http.MethodGet, "/api/system/backups/download?file="+url.QueryEscape(baseName), tokT06, nil)
	if code != http.StatusForbidden {
		t.Fatalf("일반 교사의 백업 다운로드는 403이어야 하나 %d 반환", code)
	}

	// 3. 마스터 PC 다운로드 성공
	code, dlBytes := doRecorderReq(t, h, http.MethodGet, "/api/system/backups/download?file="+url.QueryEscape(baseName), tokAdmin, nil)
	if code != http.StatusOK || len(dlBytes) < 32 {
		t.Fatalf("백업 다운로드 실패: code=%d len=%d", code, len(dlBytes))
	}

	// 4. 손상된 파일 업로드 차단(400)
	code, _ = uploadMultipartForTest(t, h, "/api/system/backups/upload", tokAdmin, "broken.kbackup", []byte("not-a-valid-encrypted-backup-payload-data"))
	if code != http.StatusBadRequest {
		t.Fatalf("손상된 백업 업로드는 400이어야 하나 %d 반환", code)
	}

	// 5. 정상 백업 파일 업로드 검증 통과
	code, upRaw := uploadMultipartForTest(t, h, "/api/system/backups/upload", tokAdmin, baseName, dlBytes)
	if code != http.StatusOK {
		t.Fatalf("정상 백업 업로드 실패: %d %s", code, string(upRaw))
	}
	var uploaded struct {
		FileName string `json:"fileName"`
	}
	_ = json.Unmarshal(upRaw, &uploaded)
	if uploaded.FileName == "" {
		t.Fatalf("업로드된 백업 파일명 반환 누락")
	}
}
