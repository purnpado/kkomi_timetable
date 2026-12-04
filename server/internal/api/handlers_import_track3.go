package api

import (
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/exporter"
	"kkomi-timetable/server/internal/modules/event_calendar"
)

func readUploadedXLSXBytes(r *http.Request) ([]byte, error) {
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		return nil, fmt.Errorf("업로드 파일 파싱 실패: %w", err)
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		return nil, fmt.Errorf("엑셀 파일(file)이 첨부되지 않았습니다: %w", err)
	}
	defer func() { _ = file.Close() }()
	return io.ReadAll(io.LimitReader(file, 16<<20))
}

// handleImportCalendarXLSX는 학사일정 엑셀(.xlsx)을 일괄 반입해 주중·월중 행사로 등록합니다.
func (a *ServerApp) handleImportCalendarXLSX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleEventAdmin, protocol.RoleMaster)
	if !ok {
		return
	}
	raw, err := readUploadedXLSXBytes(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	events, err := exporter.ParseCalendarEventsXLSX(raw, actor.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	autoApprove := r.URL.Query().Get("autoApprove") == "1" || r.URL.Query().Get("autoApprove") == "true"
	imported := 0
	for _, ev := range events {
		saved, pErr := a.Calendar.ProposeEvent(ev)
		if pErr != nil {
			continue
		}
		if autoApprove {
			_, _ = a.Calendar.CommitEvent(saved.ID, actor.Name, true)
		}
		imported++
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"importedCount": imported,
		"totalRows":     len(events),
		"autoApproved":  autoApprove,
	})
}

// handleParseCalendarHWPX는 한글(.hwpx) 학사일정표를 파싱해 미리보기 목록을 반환합니다.
func (a *ServerApp) handleParseCalendarHWPX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleEventAdmin, protocol.RoleMaster)
	if !ok {
		return
	}
	raw, err := readUploadedXLSXBytes(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := exporter.ParseCalendarEventsHWPX(raw, a.calendarImportYear(r), actor.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// calendarImportYear는 ?year= 값, 없으면 학교 설정의 학년도를 돌려줍니다.
func (a *ServerApp) calendarImportYear(r *http.Request) int {
	year, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("year")))
	if year < 2000 || year > 2100 {
		if cfg, cfgErr := a.Timetable.GetSchoolConfig(); cfgErr == nil && cfg.AcademicYear >= 2000 {
			year = cfg.AcademicYear
		}
	}
	return year
}

// handleParseActivityPlanXLSX는 창의적 체험활동 운영계획 엑셀을 읽어 주중·월중 행사 미리보기 목록을 돌려줍니다.
// 창체 운영계획 모양이 아니면 422를 돌려주어, 화면이 기존 학사일정 양식 업로드로 넘어가게 합니다.
func (a *ServerApp) handleParseActivityPlanXLSX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleEventAdmin, protocol.RoleMaster)
	if !ok {
		return
	}
	raw, err := readUploadedXLSXBytes(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := exporter.ParseActivityPlanXLSX(raw, a.calendarImportYear(r), actor.Name)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// handleImportCalendarBatch는 미리보기에서 검수·선택된 학사일정 목록을 일괄 등록합니다.
func (a *ServerApp) handleImportCalendarBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleEventAdmin, protocol.RoleMaster)
	if !ok {
		return
	}
	var body struct {
		Events      []protocol.SchoolEvent `json:"events"`
		AutoApprove bool                   `json:"autoApprove"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	imported := 0
	for _, ev := range body.Events {
		if strings.TrimSpace(ev.Title) == "" || strings.TrimSpace(ev.EventDate) == "" {
			continue
		}
		if ev.ProposedBy == "" {
			ev.ProposedBy = actor.Name
		}
		saved, pErr := a.Calendar.ProposeEvent(ev)
		if pErr != nil {
			continue
		}
		if body.AutoApprove {
			_, _ = a.Calendar.CommitEvent(saved.ID, actor.Name, true)
		}
		imported++
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"importedCount": imported,
		"autoApproved":  body.AutoApprove,
	})
}

// handleClearCalendarEvents는 행사 담당교사/마스터가 주중·월중 행사를 전체 또는 범위별(부서·월)로 일괄 초기화합니다.
func (a *ServerApp) handleClearCalendarEvents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleEventAdmin, protocol.RoleMaster)
	if !ok {
		return
	}
	var body struct {
		Scope        string `json:"scope"`
		Month        string `json:"month"`
		Department   string `json:"department"`
		IncludeTrips bool   `json:"includeTrips"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	deleted, remaining, err := a.Calendar.ClearEvents(event_calendar.ClearEventsOptions{
		Scope:        body.Scope,
		Month:        body.Month,
		Department:   body.Department,
		IncludeTrips: body.IncludeTrips,
	}, actor.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"deletedCount":   deleted,
		"remainingCount": remaining,
	})
}

// handleImportInternalExamSpecsXLSX는 교내 지필고사 시험시간표 엑셀(.xlsx)을 반입해 편성 스펙으로 반환합니다.
func (a *ServerApp) handleImportInternalExamSpecsXLSX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleInternalExamAdmin, protocol.RoleMaster); !ok {
		return
	}
	raw, err := readUploadedXLSXBytes(r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	specs, err := exporter.ParseInternalExamSpecsXLSX(raw)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"importedCount": len(specs),
		"specs":         specs,
	})
}

// handleImportCurriculumFile은 학교별 교육과정 편제표(.xlsx/.hwpx/.pdf/.csv) 및
// 나이스(NEIS) 학년·학기별 편제 보고서 다중 파일을 파싱·병합해 미리보기용 편제 목록을 반환합니다.
func (a *ServerApp) handleImportCurriculumFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin, protocol.RoleMaster); !ok {
		return
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("업로드 파일 파싱 실패: %v", err))
		return
	}
	headers := append([]*multipart.FileHeader{}, r.MultipartForm.File["files"]...)
	headers = append(headers, r.MultipartForm.File["file"]...)
	if len(headers) == 0 {
		writeError(w, http.StatusBadRequest, "편제표 파일(file 또는 files)이 첨부되지 않았습니다")
		return
	}
	sem, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("semester")))
	if sem != 2 {
		sem = 1
	}

	parsedList := make([]exporter.CurriculumImportResult, 0, len(headers))
	for _, header := range headers {
		f, err := header.Open()
		if err != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("파일(%s) 열기 실패: %v", header.Filename, err))
			return
		}
		raw, rErr := io.ReadAll(io.LimitReader(f, 16<<20))
		_ = f.Close()
		if rErr != nil {
			writeError(w, http.StatusBadRequest, rErr.Error())
			return
		}
		ext := strings.ToLower(filepath.Ext(header.Filename))
		var res exporter.CurriculumImportResult
		switch ext {
		case ".hwpx":
			res, err = exporter.ParseCurriculumHWPX(raw, sem)
		case ".hwp":
			writeError(w, http.StatusBadRequest, "구형 한글(.hwp) 파일은 직접 읽을 수 없습니다. 한글 프로그램에서 [다른 이름으로 저장 → 한글 표준 문서(.hwpx) 또는 PDF(.pdf)]로 저장 후 업로드해 주세요")
			return
		case ".pdf":
			res, err = exporter.ParseCurriculumPDF(raw, sem)
		case ".csv":
			res, err = exporter.ParseCurriculumCSV(raw, sem)
		case ".xlsx", ".xlsm":
			res, err = exporter.ParseCurriculumXLSX(raw, sem)
		default:
			writeError(w, http.StatusBadRequest, "지원하는 편제표 형식은 엑셀(.xlsx), 한글(.hwpx), PDF(.pdf), CSV(.csv)입니다")
			return
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("파일(%s) 분석 실패: %v", header.Filename, err))
			return
		}
		parsedList = append(parsedList, res)
	}
	merged := exporter.MergeCurriculumImports(parsedList, sem)
	writeJSON(w, http.StatusOK, merged)
}
