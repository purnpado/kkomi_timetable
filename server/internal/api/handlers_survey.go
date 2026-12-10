package api

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"kkomi-timetable/pkg/pathutil"
	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/survey"
)

func surveyAssetsDir() (string, error) {
	dir, err := pathutil.DataDir()
	if err != nil {
		return "", err
	}
	target := pathutil.SafeJoin(dir, "survey_assets")
	if err := os.MkdirAll(target, 0o755); err != nil {
		return "", err
	}
	return target, nil
}

// handleSurveys는 교직원 설문조사 목록 조회(GET), 생성(POST, 일반교사 포함), 수정(PUT), 삭제(DELETE)를 처리합니다.
func (a *ServerApp) handleSurveys(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		teachers, _ := database.LoadCollection[protocol.Teacher](a.Store, "teachers")
		list, err := a.Survey.ListSurveys(*actor, teachers)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)

	case http.MethodPost:
		var body survey.Survey
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		created, err := a.Survey.CreateSurvey(*actor, body)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, created)

	case http.MethodPut:
		var body survey.Survey
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		updated, err := a.Survey.UpdateSurvey(*actor, body)
		if err != nil {
			status := http.StatusBadRequest
			if strings.Contains(err.Error(), "작성자 본인") {
				status = http.StatusForbidden
			}
			writeError(w, status, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, updated)

	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeError(w, http.StatusBadRequest, "삭제할 설문 ID가 필요합니다")
			return
		}
		if err := a.Survey.DeleteSurvey(*actor, id); err != nil {
			status := http.StatusBadRequest
			if strings.Contains(err.Error(), "작성자 본인") {
				status = http.StatusForbidden
			}
			writeError(w, status, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"deleted": true, "id": id})

	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleSurveyStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	var body struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := a.Survey.SetSurveyStatus(*actor, body.ID, body.Status)
	if err != nil {
		status := http.StatusBadRequest
		if strings.Contains(err.Error(), "작성자 본인") {
			status = http.StatusForbidden
		}
		writeError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (a *ServerApp) handleSurveyRespond(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	var body struct {
		SurveyID string                         `json:"surveyId"`
		Answers  map[string]survey.SurveyAnswer `json:"answers"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := a.Survey.SubmitResponse(*actor, body.SurveyID, body.Answers); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"submitted": true})
}

func (a *ServerApp) handleSurveyStats(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "설문 ID가 필요합니다")
		return
	}
	teachers, _ := database.LoadCollection[protocol.Teacher](a.Store, "teachers")
	rep, err := a.Survey.GetStats(*actor, id, teachers)
	if err != nil {
		status := http.StatusBadRequest
		if strings.Contains(err.Error(), "작성자 또는 관리자") {
			status = http.StatusForbidden
		}
		writeError(w, status, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (a *ServerApp) handleSurveyExportXLSX(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" {
		writeError(w, http.StatusBadRequest, "설문 ID가 필요합니다")
		return
	}
	teachers, _ := database.LoadCollection[protocol.Teacher](a.Store, "teachers")
	raw, filename, err := a.Survey.ExportSurveyXLSX(*actor, id, teachers)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(filename)))
	_, _ = w.Write(raw)
}

// handleSurveyAssets는 설문 폼빌더 이미지 첨부 업로드(POST) 및 조회(GET)를 처리합니다.
func (a *ServerApp) handleSurveyAssets(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		if err := r.ParseMultipartForm(18 << 20); err != nil {
			writeError(w, http.StatusBadRequest, "파일 크기가 너무 큽니다 (최대 15MB)")
			return
		}
		file, hdr, err := r.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "첨부할 파일(file)이 필요합니다")
			return
		}
		defer file.Close()
		ext := strings.ToLower(filepath.Ext(hdr.Filename))
		switch ext {
		case ".png", ".jpg", ".jpeg", ".webp", ".gif",
			".hwpx", ".hwp", ".pdf", ".xlsx", ".xls", ".docx", ".doc", ".pptx", ".ppt", ".zip", ".txt", ".csv":
		default:
			writeError(w, http.StatusBadRequest, "허용되지 않은 파일 형식입니다 (이미지·한글·PDF·엑셀·워드·PPT·ZIP 지원)")
			return
		}
		raw, err := io.ReadAll(io.LimitReader(file, 15<<20+1))
		if err != nil || len(raw) > 15<<20 {
			writeError(w, http.StatusBadRequest, "첨부파일은 최대 15MB까지 업로드할 수 있습니다")
			return
		}
		dir, err := surveyAssetsDir()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		fname := hex.EncodeToString(b) + ext
		if err := os.WriteFile(pathutil.SafeJoin(dir, fname), raw, 0o644); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"url":  "/api/surveys/assets/" + fname,
			"name": filepath.Base(hdr.Filename),
			"size": len(raw),
		})
		return
	}

	if r.Method == http.MethodGet {
		name := filepath.Base(strings.TrimPrefix(r.URL.Path, "/api/surveys/assets/"))
		if name == "" || name == "." || name == "/" {
			http.NotFound(w, r)
			return
		}
		dir, err := surveyAssetsDir()
		if err != nil {
			http.NotFound(w, r)
			return
		}
		if dlName := strings.TrimSpace(r.URL.Query().Get("download")); dlName != "" {
			w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(filepath.Base(dlName))))
		}
		http.ServeFile(w, r, pathutil.SafeJoin(dir, name))
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
}

// handleSurveyPublic은 교육메신저 등 외부 링크로 접속한 교사에게 로그인 없이 설문 정보를 제공합니다.
func (a *ServerApp) handleSurveyPublic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	teachers, _ := database.LoadCollection[protocol.Teacher](a.Store, "teachers")
	schoolName := ""
	if cfg, err := a.Timetable.GetSchoolConfig(); err == nil {
		schoolName = cfg.SchoolName
	}
	view, err := a.Survey.GetPublicSurveyByToken(token, schoolName, teachers)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, view)
}

// handleSurveyPublicRespond는 무로그인 외부 링크 설문 응답 제출을 처리합니다.
func (a *ServerApp) handleSurveyPublicRespond(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	var body survey.PublicRespondInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	teachers, _ := database.LoadCollection[protocol.Teacher](a.Store, "teachers")
	if err := a.Survey.SubmitPublicResponse(body, teachers); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"submitted": true})
}
