package api

import (
	"encoding/json"
	"net/http"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// handleRoomGrid는 지정 주차(월~금)의 특별실 목록과 4중 연동(시간표·행사·시험·예약) 점유 현황을 반환합니다.
func (a *ServerApp) handleRoomGrid(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
	grid, err := a.RoomBooking.GetWeeklyGrid(weekStart)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, grid)
}

// handleRoomBookings는 특별실 예약 생성(POST) 및 예약 취소(DELETE)를 처리합니다.
func (a *ServerApp) handleRoomBookings(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodPost:
		var req protocol.RoomBooking
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, "예약 요청 형식이 올바르지 않습니다: "+err.Error())
			return
		}
		req.TeacherID = actor.ID
		req.TeacherName = actor.Name
		if strings.TrimSpace(req.Department) == "" {
			req.Department = actor.Subject
		}
		created, err := a.RoomBooking.CreateBooking(req)
		if err != nil {
			writeError(w, http.StatusConflict, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, created)
	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeError(w, http.StatusBadRequest, "취소할 예약 ID가 필요합니다")
			return
		}
		if err := a.RoomBooking.CancelBooking(id, actor); err != nil {
			writeError(w, http.StatusForbidden, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "예약이 취소되었습니다", "id": id})
	default:
		writeError(w, http.StatusMethodNotAllowed, "POST 또는 DELETE 요청만 허용됩니다")
	}
}

// handleReviewRoomBooking은 특별실 담당교사 또는 관리자가 승인 대기 예약을 승인/거절합니다.
func (a *ServerApp) handleReviewRoomBooking(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	var body struct {
		ID      string `json:"id"`
		Approve bool   `json:"approve"`
		Note    string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.ID) == "" {
		writeError(w, http.StatusBadRequest, "검토할 예약 ID가 필요합니다")
		return
	}
	updated, err := a.RoomBooking.ReviewBooking(body.ID, body.Approve, body.Note, actor)
	if err != nil {
		writeError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}
