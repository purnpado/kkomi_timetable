package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/ws"
)

func (a *ServerApp) handleSystemBackups(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		list, err := a.Store.ListBackups()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)
		return
	}
	if r.Method == http.MethodPost {
		path, err := a.Store.ExportEncryptedBackup("manual")
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"backupFile": path})
		return
	}
	if r.Method == http.MethodDelete {
		if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
			writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자 계정만 백업을 삭제할 수 있습니다")
			return
		}
		fileName := r.URL.Query().Get("fileName")
		if fileName != "" {
			if err := a.Store.DeleteBackup(fileName); err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]interface{}{"deleted": fileName, "deletedCount": 1})
			return
		}
		var body struct {
			FileNames []string `json:"fileNames"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.FileNames) == 0 {
			writeError(w, http.StatusBadRequest, "삭제할 백업 파일 목록을 지정해 주세요")
			return
		}
		deleted := make([]string, 0, len(body.FileNames))
		var firstErr error
		for _, fn := range body.FileNames {
			if err := a.Store.DeleteBackup(fn); err != nil {
				if firstErr == nil {
					firstErr = err
				}
				continue
			}
			deleted = append(deleted, fn)
		}
		if len(deleted) == 0 && firstErr != nil {
			writeError(w, http.StatusBadRequest, firstErr.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"deletedFiles": deleted, "deletedCount": len(deleted)})
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
}

// handleBackupSchedule은 주간 자동 백업 및 1개월 자동 정리 정책을 조회·수정·즉시 실행합니다.
func (a *ServerApp) handleBackupSchedule(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireRole(w, r, protocol.RoleMaster); !ok {
		return
	}
	if r.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, a.Store.GetBackupScheduleConfig())
		return
	}
	if r.Method == http.MethodPost {
		var body struct {
			database.BackupScheduleConfig
			RunNow bool `json:"runNow"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		cur := a.Store.GetBackupScheduleConfig()
		body.LastAutoAt = cur.LastAutoAt
		body.LastAutoFile = cur.LastAutoFile
		body.LastPrunedCnt = cur.LastPrunedCnt
		saved, err := a.Store.SaveBackupScheduleConfig(body.BackupScheduleConfig)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if body.RunNow {
			if _, _, _, runErr := a.Store.RunWeeklyAutoBackupIfDue(time.Now(), true); runErr != nil {
				writeError(w, http.StatusInternalServerError, runErr.Error())
				return
			}
			saved = a.Store.GetBackupScheduleConfig()
		}
		writeJSON(w, http.StatusOK, saved)
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
}

func (a *ServerApp) handleRestoreBackup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 백업 복원을 실행할 수 있습니다")
		return
	}
	var body struct {
		FileName string `json:"fileName"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	preBackup, cnt, err := a.Store.RestoreEncryptedBackup(body.FileName)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	a.Bus.ClearHistory()
	a.Bus.Publish(protocol.DomainEvent{
		Type:      protocol.EventSystemRestored,
		Title:     "암호화 백업 데이터 복원 완료",
		Message:   fmt.Sprintf("백업(%s)에서 %d건의 데이터가 복원되었습니다. 모든 세션이 재인증됩니다.", body.FileName, cnt),
		Urgent:    true,
		ActorID:   actor.ID,
		ActorName: actor.Name,
		Payload:   map[string]interface{}{"fileName": body.FileName, "restoredCount": cnt},
	})
	a.Auth.RevokeAllSessions()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":        "암호화 백업 복원이 완료되었습니다",
		"fileName":      body.FileName,
		"restoredCount": cnt,
		"preBackupFile": preBackup,
	})
}

// handleDownloadBackup은 서버의 .kbackup 암호화 백업 파일을 관리자 PC로 직접 내려받습니다.
func (a *ServerApp) handleDownloadBackup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleMaster); !ok {
		return
	}
	fileName := strings.TrimSpace(r.URL.Query().Get("file"))
	raw, cleanName, err := a.Store.ReadBackupBytes(fileName)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s\"; filename*=UTF-8''%s", cleanName, url.PathEscape(cleanName)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

// handleUploadBackup은 관리자 PC에 보관해 둔 .kbackup 파일을 업로드·검증해 백업 목록에 추가합니다.
func (a *ServerApp) handleUploadBackup(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 백업 업로드를 실행할 수 있습니다")
		return
	}
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "업로드 파일 파싱 실패: "+err.Error())
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "백업 파일(file)이 첨부되지 않았습니다")
		return
	}
	defer func() { _ = file.Close() }()
	raw, err := io.ReadAll(io.LimitReader(file, 64<<20))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	savedName, err := a.Store.SaveUploadedBackup(header.Filename, raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":   "백업 파일 업로드 및 무결성 검증이 완료되었습니다",
		"fileName": savedName,
	})
}

func (a *ServerApp) handleSystemReset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	var body struct {
		Mode string `json:"mode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) && body.Mode != "DEMO_SEED_RESET" {
		writeError(w, http.StatusForbidden, "공개 체험 서버에서는 체험 데이터 초기화만 허용됩니다 (전체 초기화는 시스템 admin 전용)")
		return
	}
	backupPath, err := a.Store.ResetSystem(body.Mode)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	a.Bus.ClearHistory()
	a.Bus.Publish(protocol.DomainEvent{
		Type:      protocol.EventSystemReset,
		Title:     "시스템 데이터 초기화 실행",
		Message:   fmt.Sprintf("초기화 모드(%s)가 완료되었습니다. 다시 로그인해 주세요.", body.Mode),
		Urgent:    true,
		ActorID:   actor.ID,
		ActorName: actor.Name,
		Payload:   map[string]string{"mode": body.Mode},
	})
	a.Auth.RevokeAllSessions()
	writeJSON(w, http.StatusOK, map[string]string{
		"status":     "시스템 초기화가 완료되었습니다",
		"mode":       body.Mode,
		"backupFile": backupPath,
	})
}

func (a *ServerApp) handleClientPatch(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		patchPath, origName := ws.LatestClientPatchPath()
		if patchPath == "" {
			writeError(w, http.StatusNotFound, "등록된 클라이언트 패치 파일이 없습니다")
			return
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(origName)))
		http.ServeFile(w, r, patchPath)
		return
	}
	if r.Method == http.MethodPost {
		actor, ok := a.requireRole(w, r, protocol.RoleMaster)
		if !ok {
			return
		}
		if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
			writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 클라이언트 패치를 업로드할 수 있습니다")
			return
		}
		if err := r.ParseMultipartForm(128 << 20); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		file, hdr, err := r.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "업로드 파일(file)이 필요합니다")
			return
		}
		defer file.Close()
		ver := r.FormValue("version")
		if ver == "" {
			ver = ws.ServerVersion
		}
		saved, err := ws.SaveClientPatch(ver, hdr.Filename, file, a.Bus)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"savedPath": saved, "version": ver})
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
}

func (a *ServerApp) handleClientPatchMeta(w http.ResponseWriter, r *http.Request) {
	meta, err := ws.LoadClientPatchMeta()
	if err != nil {
		writeError(w, http.StatusNotFound, "등록된 클라이언트 패치 메타데이터가 없습니다")
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

func (a *ServerApp) handleServerSelfUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 서버 바이너리를 교체할 수 있습니다")
		return
	}
	if err := r.ParseMultipartForm(128 << 20); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "새 서버 바이너리(file)가 필요합니다")
		return
	}
	defer file.Close()
	if err := ws.SelfReplaceServerAndRestart(file, a.Store, a.OnShutdown); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "DB 암호화 백업 완료. 2초 내 서버 무중단 재시작을 진행합니다."})
}

func (a *ServerApp) handleUpdateConfig(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		cfg := ws.LoadUpdateSourceConfig(a.Store)
		writeJSON(w, http.StatusOK, cfg.ToView())
	case http.MethodPost:
		actor, ok := a.requireRole(w, r, protocol.RoleMaster)
		if !ok {
			return
		}
		if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
			writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 업데이트 채널·토큰을 변경할 수 있습니다")
			return
		}
		var req ws.UpdateSourceUpdateReq
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		saved, err := ws.SaveUpdateSourceConfig(a.Store, req)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, saved.ToView())
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleReleaseCheck(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	force := r.URL.Query().Get("force") == "1" || r.URL.Query().Get("force") == "true"
	cfg := ws.LoadUpdateSourceConfig(a.Store).ToView()
	meta, _ := ws.LoadClientPatchMeta()
	info, err := ws.CheckActiveChannelRelease(a.Store, a.Bus, force)
	resp := map[string]interface{}{
		"config":        cfg,
		"serverVersion": ws.ServerVersion,
		"clientPatch":   meta,
	}
	if err != nil {
		resp["error"] = err.Error()
		writeJSON(w, http.StatusOK, resp)
		return
	}
	resp["release"] = info
	writeJSON(w, http.StatusOK, resp)
}

func (a *ServerApp) handleReleaseUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 원격 업데이트를 실행할 수 있습니다")
		return
	}
	var body struct {
		Target string `json:"target"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.Target == "" {
		body.Target = "all"
	}
	info, err := ws.ApplyActiveChannelUpdate(body.Target, a.Store, a.Bus, a.OnShutdown)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	chName := "Gitea 프리뷰"
	if info.Provider == "github" {
		chName = "GitHub"
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":  fmt.Sprintf("%s 최신 릴리즈(%s) 기반 %s 업데이트를 적용했습니다.", chName, info.TagName, body.Target),
		"release": info,
		"bootId":  serverBootID,
	})
}

func (a *ServerApp) handleGitHubRelease(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	force := r.URL.Query().Get("force") == "1" || r.URL.Query().Get("force") == "true"
	info, err := ws.CheckActiveChannelRelease(a.Store, a.Bus, force)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (a *ServerApp) handleGitHubUpdate(w http.ResponseWriter, r *http.Request) {
	a.handleReleaseUpdate(w, r)
}
