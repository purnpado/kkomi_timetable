package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/timetable"
)

// handleTimetableRequests는 수업 변경·결보강 신청 목록 조회(GET), 신규 신청(POST), 대기 중 신청 취소(DELETE)를 처리합니다.
func (a *ServerApp) handleTimetableRequests(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		reqs, err := a.Timetable.ListRequests()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		// 대강 시수 인정 근거·이력은 일과계 담당자, 원수업 교사, 대강 교사에게만 노출
		timetable.RedactSubstitutionCredit(reqs, actor.ID, auth.HasRole(actor, protocol.RoleTimetableAdmin))
		writeJSON(w, http.StatusOK, reqs)
	case http.MethodPost:
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		var body struct {
			protocol.TimetableChangeRequest
			protocol.SubstitutionCreditInput
			protocol.MakeupDonorSurplusInput
			protocol.MakeupRescheduleApproveInput
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		req := body.TimetableChangeRequest
		credit := creditInputOrNil(body.SubstitutionCreditInput)
		if credit == nil && req.SameSubjectSub != nil && timetable.IsSubstitutionCreditTarget(req) {
			// 이전 방식(sameSubjectSub 직접 지정)은 건별 판정 입력으로 변환 (기본 정책과 다르면 승인 시 사유 필요)
			credit = &protocol.SubstitutionCreditInput{Mode: protocol.SubstitutionCreditNoCredit}
			if *req.SameSubjectSub {
				credit.Mode = protocol.SubstitutionCreditCredit
			}
		}
		isAdmin := auth.HasRole(actor, protocol.RoleTimetableAdmin)
		if !isAdmin {
			req.RequesterID = actor.ID
			req.RequesterName = actor.Name
			req.AutoApprove = false
			credit = nil
		}
		saved, err := a.Timetable.SubmitRequestAs(req, isAdmin)
		if errors.Is(err, timetable.ErrRequestIDConflict) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		if errors.Is(err, timetable.ErrMakeupRequesterForbidden) || errors.Is(err, timetable.ErrMakeupRescheduleForbidden) {
			writeError(w, http.StatusForbidden, err.Error())
			return
		}
		if errors.Is(err, timetable.ErrMakeupLinkInvalid) || errors.Is(err, timetable.ErrMakeupRescheduleInvalid) {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if errors.Is(err, timetable.ErrMakeupSlotConflict) || errors.Is(err, timetable.ErrMakeupRescheduleConflict) {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if req.AutoApprove && isAdmin {
			committed, cErr := a.Timetable.CommitRequestReschedule(saved.ID, actor.ID, actor.Name, true, "", req.ForceApproved, req.ForceApproveReason, credit, &body.MakeupDonorSurplusInput, &body.MakeupRescheduleApproveInput)
			if cErr != nil {
				_ = a.Store.DeleteRecord("timetable_requests", saved.ID)
				writeError(w, makeupCommitErrorStatus(cErr), cErr.Error())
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
