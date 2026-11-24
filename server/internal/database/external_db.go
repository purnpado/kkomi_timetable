package database

import (
	"database/sql"
	"fmt"
	"log"
	"strings"
	"time"
)

// openExternalMariaDB는 Proxmox 공용 MariaDB 11.4 등 외부 DB(KKOMI_DB_DSN)에 연결합니다.
// 포터블 MariaDB 데몬을 띄우지 않으며, 재시도(최대 15초)로 컨테이너 기동 직후의 DB 대기 상황에 대응합니다.
func openExternalMariaDB(rawDSN string, masterKey []byte) (*Store, error) {
	dsn := ensureDSNParams(rawDSN)
	dbName := extractDBNameFromDSN(dsn)
	if dbName == "" {
		dbName = "kkomi_timetable_db"
	}

	mariaDB, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, fmt.Errorf("외부 MariaDB 연결 열기 실패: %w", err)
	}

	var pingErr error
	for i := 0; i < 15; i++ {
		if pingErr = mariaDB.Ping(); pingErr == nil {
			break
		}
		time.Sleep(1 * time.Second)
	}
	if pingErr != nil {
		_ = mariaDB.Close()
		return nil, fmt.Errorf("외부 MariaDB 응답 확인 실패: %w", pingErr)
	}

	mariaDB.SetMaxOpenConns(30)
	mariaDB.SetMaxIdleConns(10)
	mariaDB.SetConnMaxLifetime(5 * time.Minute)

	s := &Store{
		db:          mariaDB,
		dbName:      dbName,
		dropOnClose: false,
		ownsDaemon:  false,
		modeLabel:   "공용 MariaDB 11.4 (웹서버 · AES-256 백업)",
		masterKey:   masterKey,
	}
	if err := s.initSchema(); err != nil {
		_ = s.Close()
		return nil, err
	}
	log.Printf("[DB] %s 연결 성공 (스키마: %s)", s.modeLabel, s.dbName)
	return s, nil
}

func ensureDSNParams(dsn string) string {
	trimmed := strings.TrimSpace(dsn)
	if !strings.Contains(trimmed, "?") {
		return trimmed + "?charset=utf8mb4&parseTime=true&loc=Local"
	}
	low := strings.ToLower(trimmed)
	if !strings.Contains(low, "charset=") {
		trimmed += "&charset=utf8mb4"
	}
	if !strings.Contains(low, "parsetime=") {
		trimmed += "&parseTime=true"
	}
	return trimmed
}

func extractDBNameFromDSN(dsn string) string {
	slashIdx := strings.LastIndex(dsn, "/")
	if slashIdx < 0 || slashIdx+1 >= len(dsn) {
		return ""
	}
	rest := dsn[slashIdx+1:]
	if qIdx := strings.Index(rest, "?"); qIdx >= 0 {
		rest = rest[:qIdx]
	}
	return strings.TrimSpace(rest)
}
