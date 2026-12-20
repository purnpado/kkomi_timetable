package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/timetable"
)

func (a *ServerApp) handleSchoolConfig(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		cfg, err := a.Timetable.GetSchoolConfig()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, cfg)
	case http.MethodPost:
		if _, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin); !ok {
			return
		}
		var cfg protocol.SchoolConfig
		if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		saved, err := a.Timetable.SaveSchoolConfig(cfg)
		if errors.Is(err, timetable.ErrCreditPolicyChoiceRequired) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, saved)
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleTeachingLoads(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		loads, err := a.Timetable.ListTeachingLoads()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		summary, _ := a.Timetable.ValidateCurriculum()
		cfg, _ := a.Timetable.GetSchoolConfig()
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"loads":   loads,
			"summary": summary,
			"config":  cfg,
		})
	case http.MethodPost:
		if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin); !ok {
			return
		}
		var ld protocol.TeachingLoad
		if err := json.NewDecoder(r.Body).Decode(&ld); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		saved, err := a.Timetable.SaveTeachingLoad(ld)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, saved)
	case http.MethodDelete:
		if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin); !ok {
			return
		}
		id := r.URL.Query().Get("id")
		if err := a.Timetable.DeleteTeachingLoad(id); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"deleted": id})
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleImportTeachingLoadsXLSX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "엑셀 파일(file)이 필요합니다")
		return
	}
	defer file.Close()

	if auth.HasRole(actor, protocol.RoleTimetableAdmin) {
		rawRep := strings.TrimSpace(r.FormValue("replaceSubject"))
		if rawRep == "" {
			rawRep = strings.TrimSpace(r.URL.Query().Get("replaceSubject"))
		}
		replaceSubj := rawRep == "1" || strings.EqualFold(rawRep, "true")
		_, cnt, impErr := a.Timetable.ImportTeachingLoadsXLSXWithOptions(file, timetable.LoadImportOptions{
			ReplaceBySubject: replaceSubj,
		})
		if impErr != nil {
			writeError(w, http.StatusBadRequest, impErr.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"importedCount":  cnt,
			"mode":           "APPLIED",
			"replaceSubject": replaceSubj,
		})
		return
	}

	loads, pErr := a.Timetable.ParseTeachingLoadsXLSX(file)
	if pErr != nil {
		writeError(w, http.StatusBadRequest, pErr.Error())
		return
	}
	deptName := strings.TrimSpace(r.FormValue("department"))
	if deptName == "" {
		deptName = strings.TrimSpace(loads[0].Subject)
	}
	if deptName == "" {
		deptName = strings.TrimSpace(actor.Subject)
	}
	sub, sErr := a.Timetable.SubmitDeptLoads(protocol.DeptLoadSubmission{
		Department:  deptName,
		GradeScope:  "엑셀 제출",
		SubmitterID: actor.ID,
		Submitter:   actor.Name,
		Note:        "교사 엑셀 양식 직접 업로드 제출",
		Loads:       loads,
	})
	if sErr != nil {
		writeError(w, http.StatusBadRequest, sErr.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"importedCount": len(loads),
		"mode":          "SUBMITTED",
		"submission":    sub,
	})
}

func (a *ServerApp) handleImportTeachersXLSX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin); !ok {
		return
	}
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "엑셀 파일(file)이 필요합니다")
		return
	}
	defer file.Close()

	cnt, err := a.Timetable.ImportTeachersXLSX(file)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"importedCount": cnt})
}

func writeCurriculumXLSX(w http.ResponseWriter, fileName string, raw []byte, err error) {
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(fileName)))
	_, _ = w.Write(raw)
}

func (a *ServerApp) handleCrossWeekCandidates(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	var body struct {
		SourceCellID    string `json:"sourceCellId"`
		SourceDate      string `json:"sourceDate"`
		TargetWeekStart string `json:"targetWeekStart"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cands, err := a.Timetable.FindCrossWeekSwapCandidates(body.SourceCellID, body.SourceDate, body.TargetWeekStart)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cands)
}

func (a *ServerApp) handleAbsencePlan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	var req protocol.AbsencePlanRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	plans, err := a.Timetable.PlanTeacherAbsence(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, plans)
}

func (a *ServerApp) handleAbsenceApply(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	var req protocol.AbsenceApplyRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	canAutoApprove := auth.HasRole(actor, protocol.RoleTimetableAdmin)
	// 일반 교사는 본인 결근 대책만 등록합니다(수업 변경 신청 API와 같이 신청자를 로그인 교사로 고정).
	// 대강·교환 교사의 동의는 각 교사가 직접 해야 하며 일괄 등록이 대신 동의 처리하지 않습니다(absence.go).
	if !canAutoApprove {
		req.RequesterID, req.RequesterName, req.AutoApprove = actor.ID, actor.Name, false
	}
	if req.RequesterID == "" {
		req.RequesterID = actor.ID
	}
	if req.RequesterName == "" {
		req.RequesterName = actor.Name
	}
	// 항목 전체를 한 트랜잭션으로 처리하므로 실패 응답이면 저장·승인된 항목이 없습니다(absence_batch.go).
	// 원수업 불일치·보강 칸 충돌·동의 대상 불일치 등 실제 시간표 충돌은 409, 그 밖의 입력 오류는 기존처럼 400입니다.
	res, err := a.Timetable.ApplyAbsenceResolutions(req, actor.Name, canAutoApprove)
	if err != nil {
		writeError(w, makeupCommitErrorStatus(err), err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"appliedCount": len(res),
		"autoApproved": req.AutoApprove && canAutoApprove,
		"requests":     res,
	})
}

// handleSyncLoadsFromCells는 수동·자동 배치된 실제 시간표(timetable_cells)를 기준으로
// 교사별·학급별 시수표(teaching_loads)를 일괄 동기화합니다.
func (a *ServerApp) handleSyncLoadsFromCells(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	cnt, err := a.Timetable.SyncLoadsFromCells(actor.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	summary, _ := a.Timetable.ValidateCurriculum()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"syncedCount": cnt,
		"summary":     summary,
	})
}
