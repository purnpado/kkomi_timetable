package database

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestPruneOldAutoBackupsProtectsManualAndMinKeep(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 11, 27, 17, 30, 0, 0, time.Local)

	makeFile := func(name string, daysAgo int) {
		t.Helper()
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte("encrypted"), 0o600); err != nil {
			t.Fatalf("테스트 파일 생성 실패(%s): %v", name, err)
		}
		mt := now.AddDate(0, 0, -daysAgo)
		if err := os.Chtimes(p, mt, mt); err != nil {
			t.Fatalf("파일 시각 설정 실패(%s): %v", name, err)
		}
	}

	// 자동 백업 6개 (최신 4개는 30일 이내/최소 유지, 오래된 2개는 35일·45일 전 → 삭제 대상)
	makeFile("kkomi_backup_auto_20261127_173000.kbackup", 0)
	makeFile("kkomi_backup_auto_20261120_173000.kbackup", 7)
	makeFile("kkomi_backup_auto_20261113_173000.kbackup", 14)
	makeFile("kkomi_backup_auto_20261106_173000.kbackup", 21)
	makeFile("kkomi_backup_auto_20261023_173000.kbackup", 35)
	makeFile("kkomi_backup_auto_20261013_173000.kbackup", 45)

	// 수동 백업 및 복원 전 백업은 90일 전이어도 절대 삭제되면 안 됨
	makeFile("kkomi_backup_manual_20260829_100000.kbackup", 90)
	makeFile("kkomi_backup_pre_restore_20260829_100500.kbackup", 90)

	pruned, err := PruneOldAutoBackups(dir, 30, 4, now)
	if err != nil {
		t.Fatalf("자동 백업 정리 실패: %v", err)
	}
	if pruned != 2 {
		t.Fatalf("만료 자동 백업 삭제 건수 오류: got=%d, want=2", pruned)
	}

	for _, mustExist := range []string{
		"kkomi_backup_auto_20261127_173000.kbackup",
		"kkomi_backup_auto_20261120_173000.kbackup",
		"kkomi_backup_auto_20261113_173000.kbackup",
		"kkomi_backup_auto_20261106_173000.kbackup",
		"kkomi_backup_manual_20260829_100000.kbackup",
		"kkomi_backup_pre_restore_20260829_100500.kbackup",
	} {
		if _, err := os.Stat(filepath.Join(dir, mustExist)); err != nil {
			t.Fatalf("유지되어야 할 백업 파일이 삭제되었습니다: %s", mustExist)
		}
	}
	for _, mustGone := range []string{
		"kkomi_backup_auto_20261023_173000.kbackup",
		"kkomi_backup_auto_20261013_173000.kbackup",
	} {
		if _, err := os.Stat(filepath.Join(dir, mustGone)); !os.IsNotExist(err) {
			t.Fatalf("30일 지난 자동 백업이 삭제되지 않았습니다: %s", mustGone)
		}
	}
}
