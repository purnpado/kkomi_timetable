package api

import (
	"encoding/json"
	"net/http"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/auth"
)

// handleTimetableRequests는 수업 변경·결보강 신청 목록 조회(GET), 신규 신청(POST), 대기 중 신청 취소(DELETE)를 처리합니다.
func (a *ServerApp) handleTimetableRequests(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		reqs, err := a.Timetable.ListRequests()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, reqs)
	case http.MethodPost:
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		var req protocol.TimetableChangeRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if !auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			req.RequesterID = actor.ID
			req.RequesterName = actor.Name
			req.AutoApprove = false
		}
		saved, err := a.Timetable.SubmitRequest(req)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if req.AutoApprove && auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			committed, cErr := a.Timetable.CommitRequestWithOptions(saved.ID, actor.ID, actor.Name, true, "", req.ForceApproved, req.ForceApproveReason)
			if cErr != nil {
				_ = a.Store.DeleteRecord("timetable_requests", saved.ID)
				writeError(w, http.StatusBadRequest, cErr.Error())
				return
			}
			writeJSON(w, http.StatusOK, committed)
			return
		}
		writeJSON(w, http.StatusOK, saved)
	case http.MethodDelete:
		a.handleDeleteTimetableRequest(w, r)
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

// handleDeleteTimetableRequest는 대기 중인 결보강·수업변경 신청을 신청자 본인 또는 관리자가 취소(철회)하는 API입니다.
func (a *ServerApp) handleDeleteTimetableRequest(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	reqID := strings.TrimSpace(r.URL.Query().Get("id"))
	if reqID == "" {
		writeError(w, http.StatusBadRequest, "취소할 신청 ID(id)가 필요합니다")
		return
	}
	isAdmin := auth.HasRole(actor, protocol.RoleTimetableAdmin)
	cancelled, err := a.Timetable.CancelRequest(reqID, actor.ID, actor.Name, isAdmin)
	if err != nil {
		msg := err.Error()
		switch {
		case strings.Contains(msg, "권한 없음"):
			writeError(w, http.StatusForbidden, msg)
		case strings.Contains(msg, "찾을 수 없습니다"):
			writeError(w, http.StatusNotFound, msg)
		default:
			writeError(w, http.StatusBadRequest, msg)
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"deleted": cancelled.ID,
		"request": cancelled,
	})
}
