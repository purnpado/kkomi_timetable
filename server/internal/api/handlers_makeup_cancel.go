package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// handleMakeupCancel은 승인된 실시 전 보강의 개별 취소를 처리합니다(일과계 전용).
// POST {requestId, reason(필수), expectedStatus(선택, 화면이 본 상태), confirmSameDayNotHeld(당일 보강은 필수 true)} → MakeupCancelResult
//   - 승인 상태이고 날짜가 오늘 이후(당일 포함)인 보강만 CANCELLED로 바꿉니다(기록 보존, 관련 교사 알림).
//   - 취소하면 다른 승인 변경의 결과가 바뀌거나 되살아난 원수업의 교사가 다른 수업과 겹치면 거부합니다.
//
// 오류: 사유·입력 누락 400, 권한 없음 403, 없는 신청 404, 상태·날짜·후속 변경·동시 처리·당일 미실시 확인 누락 409.
func (a *ServerApp) handleMakeupCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body protocol.MakeupCancelInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.CancelApprovedMakeup(body, actor.ID, actor.Name)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, timetable.ErrMakeupCancelConflict):
		writeError(w, http.StatusConflict, err.Error())
	case strings.Contains(err.Error(), "찾을 수 없습니다"):
		writeError(w, http.StatusNotFound, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
