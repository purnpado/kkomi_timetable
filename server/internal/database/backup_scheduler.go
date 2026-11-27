package database

import (
	"context"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/pathutil"
)

const (
	backupScheduleCollection = "system_settings"
	backupScheduleRecordID   = "backup_schedule"
	autoBackupPrefix         = "kkomi_backup_auto_"
)

// BackupScheduleConfig는 주간 자동 백업 및 1개월 자동 정리 정책 설정입니다.
type BackupScheduleConfig struct {
	Enabled       bool   `json:"enabled"`
	Weekday       int    `json:"weekday"`       // 0=일..5=금..6=토 (기본 5=금요일)
	Hour          int    `json:"hour"`          // 0~23 (기본 17)
	Minute        int    `json:"minute"`        // 0~59 (기본 30)
	RetentionDays int    `json:"retentionDays"` // 자동 백업 보관 일수 (기본 30일=1개월)
	MinKeepCount  int    `json:"minKeepCount"`  // 최소 유지할 최근 자동 백업 개수 (기본 4개)
	LastAutoAt    string `json:"lastAutoAt,omitempty"`
	LastAutoFile  string `json:"lastAutoFile,omitempty"`
	LastPrunedCnt int    `json:"lastPrunedCount,omitempty"`
}

// DefaultBackupScheduleConfig는 매주 금요일 17:30 자동 백업 + 30일(1개월) 자동 정리 기본 정책을 반환합니다.
func DefaultBackupScheduleConfig() BackupScheduleConfig {
	return BackupScheduleConfig{
		Enabled:       true,
		Weekday:       int(time.Friday),
		Hour:          17,
		Minute:        30,
		RetentionDays: 30,
		MinKeepCount:  4,
	}
}

func normalizeBackupScheduleConfig(cfg BackupScheduleConfig) BackupScheduleConfig {
	if cfg.Weekday < 0 || cfg.Weekday > 6 {
		cfg.Weekday = int(time.Friday)
	}
	if cfg.Hour < 0 || cfg.Hour > 23 {
		cfg.Hour = 17
	}
	if cfg.Minute < 0 || cfg.Minute > 59 {
		cfg.Minute = 30
	}
	if cfg.RetentionDays < 7 {
		cfg.RetentionDays = 30
	}
	if cfg.MinKeepCount < 2 {
		cfg.MinKeepCount = 4
	}
	return cfg
}

// GetBackupScheduleConfig는 저장된 자동 백업 스케줄 정책을 조회합니다.
func (s *Store) GetBackupScheduleConfig() BackupScheduleConfig {
	rec, err := LoadRecord[BackupScheduleConfig](s, backupScheduleCollection, backupScheduleRecordID)
	if err != nil || rec == nil {
		return DefaultBackupScheduleConfig()
	}
	return normalizeBackupScheduleConfig(*rec)
}

// SaveBackupScheduleConfig는 자동 백업 스케줄 정책을 저장합니다.
func (s *Store) SaveBackupScheduleConfig(cfg BackupScheduleConfig) (BackupScheduleConfig, error) {
	norm := normalizeBackupScheduleConfig(cfg)
	if err := s.SaveRecord(backupScheduleCollection, backupScheduleRecordID, norm); err != nil {
		return norm, err
	}
	return norm, nil
}

// PruneOldAutoBackups는 자동 백업(kkomi_backup_auto_*.kbackup) 중 보관 기간(기본 30일)이 지난 파일을 정리합니다.
// 수동 백업(manual) 및 복원 직전 백업(pre_restore)은 절대 삭제하지 않으며, 최소 minKeep개는 항상 유지합니다.
func PruneOldAutoBackups(backupDir string, retentionDays, minKeep int, now time.Time) (int, error) {
	entries, err := os.ReadDir(backupDir)
	if err != nil {
		return 0, err
	}
	type autoEntry struct {
		name    string
		modTime time.Time
	}
	var autos []autoEntry
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasPrefix(name, autoBackupPrefix) || filepath.Ext(name) != ".kbackup" {
			continue
		}
		info, iErr := entry.Info()
		if iErr != nil {
			continue
		}
		autos = append(autos, autoEntry{name: name, modTime: info.ModTime()})
	}
	// 최신 파일 우선 정렬
	sort.Slice(autos, func(i, j int) bool {
		if !autos[i].modTime.Equal(autos[j].modTime) {
			return autos[i].modTime.After(autos[j].modTime)
		}
		return autos[i].name > autos[j].name
	})

	cutoff := now.AddDate(0, 0, -retentionDays)
	pruned := 0
	for idx, item := range autos {
		if idx < minKeep {
			continue
		}
		if item.modTime.Before(cutoff) {
			if rmErr := os.Remove(pathutil.SafeJoin(backupDir, item.name)); rmErr == nil {
				pruned++
			}
		}
	}
	return pruned, nil
}

// RunWeeklyAutoBackupIfDue는 주간 백업 시점이 도래했거나 마지막 자동 백업으로부터 7일이 지났을 때 자동 백업 및 정리를 수행합니다.
func (s *Store) RunWeeklyAutoBackupIfDue(now time.Time, force bool) (string, int, bool, error) {
	cfg := s.GetBackupScheduleConfig()
	if !force && !cfg.Enabled {
		return "", 0, false, nil
	}
	if !force {
		due := false
		if cfg.LastAutoAt == "" {
			due = true
		} else if lastT, err := time.ParseInLocation("2006-01-02 15:04:05", cfg.LastAutoAt, time.Local); err == nil {
			if now.Sub(lastT) >= 7*24*time.Hour {
				due = true
			} else if int(now.Weekday()) == cfg.Weekday &&
				(now.Hour() > cfg.Hour || (now.Hour() == cfg.Hour && now.Minute() >= cfg.Minute)) &&
				lastT.Format("2006-01-02") != now.Format("2006-01-02") {
				due = true
			}
		}
		if !due {
			return "", 0, false, nil
		}
	}

	backupPath, err := s.ExportEncryptedBackup("auto")
	if err != nil {
		return "", 0, false, err
	}
	backupDir, dirErr := pathutil.BackupDir()
	pruned := 0
	if dirErr == nil {
		pruned, _ = PruneOldAutoBackups(backupDir, cfg.RetentionDays, cfg.MinKeepCount, now)
	}
	cfg.LastAutoAt = now.Format("2006-01-02 15:04:05")
	cfg.LastAutoFile = filepath.Base(backupPath)
	cfg.LastPrunedCnt = pruned
	_, _ = s.SaveBackupScheduleConfig(cfg)
	return backupPath, pruned, true, nil
}

// StartWeeklyBackupScheduler는 서버 실행 중 백그라운드에서 주간 자동 백업과 1개월 자동 정리를 수행합니다.
func (s *Store) StartWeeklyBackupScheduler(ctx context.Context) {
	go func() {
		// 기동 직후 10초 뒤 1회 점검 (전주에 PC가 꺼져 있어 놓친 주간 백업 보완)
		select {
		case <-time.After(10 * time.Second):
			if path, pruned, ran, err := s.RunWeeklyAutoBackupIfDue(time.Now(), false); err != nil {
				log.Printf("[자동백업] 기동 점검 실패: %v", err)
			} else if ran {
				log.Printf("[자동백업] 주간 자동 백업 완료: %s (만료 정리 %d건)", filepath.Base(path), pruned)
			}
		case <-ctx.Done():
			return
		}

		ticker := time.NewTicker(15 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				if path, pruned, ran, err := s.RunWeeklyAutoBackupIfDue(now, false); err != nil {
					log.Printf("[자동백업] 실행 실패: %v", err)
				} else if ran {
					log.Printf("[자동백업] 주간 자동 백업 완료: %s (만료 정리 %d건)", fmt.Sprint(filepath.Base(path)), pruned)
				}
			}
		}
	}()
}
