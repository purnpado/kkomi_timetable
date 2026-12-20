package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// handleAutoTripReviews는 원천 행사·외부 감독 공고가 삭제·변경되어 더는 대상이 아닌 승인 출장 대강 확인 목록을 돌려줍니다(일과계 전용).
// 승인된 출장 대강은 자동으로 취소·삭제하지 않으며, 일과계가 이 목록을 보고 명시 취소(/cancel) 등 필요한 조치를 직접 합니다.
// GET → []AutoTripReviewView{requestId, origin, reason(SOURCE_REMOVED|NOT_TARGET), sourceTitle, requestStatus, detectedAt,
// executionState(FUTURE|SAME_DAY|PAST), replacements[{requestId,date,cellId,status}], doubleApplied, linkedMakeups}
// doubleApplied=true: 같은 원천·교사의 새 날짜 건도 승인되어 옛 날짜와 새 날짜가 모두 원장·시간표에 반영 중(옛 건 정리 필요).
func (a *ServerApp) handleAutoTripReviews(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin); !ok {
		return
	}
	list, err := a.Timetable.ListAutoTripReviewViews(timetable.TodayDate()) // 취소·재발행과 같은 서버 기준일(자정 경계 일치)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// handleAutoTripCancel은 대상에서 빠진 승인 자동 출장 대강의 일과계 명시 취소·정정입니다(timetable/auto_trip_cancel.go).
// POST {requestId, reason(필수), expectedStatus(선택), confirmSameDayNotHeld(오늘 건 필수), confirmPastNotHeld(지난 건 필수)} → AutoTripCancelResult
// 오류: 입력 누락 400, 권한 없음 403, 없는 요청 404, 상태·대상 여부·날짜 확인값·연결 보강·후속 변경·동시 처리 409.
func (a *ServerApp) handleAutoTripCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body protocol.AutoTripCancelInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.CancelStaleAutoTrip(body, actor.ID, actor.Name)
	writeAutoTripResult(w, res, err, timetable.ErrAutoTripCancelConflict)
}

// handleAutoTripWithdrawals는 철회된 자동 출장 대기 건 기록 목록입니다(일과계 전용). GET → []AutoTripWithdrawal
func (a *ServerApp) handleAutoTripWithdrawals(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin); !ok {
		return
	}
	list, err := a.Timetable.ListAutoTripWithdrawals()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []protocol.AutoTripWithdrawal{}
	}
	writeJSON(w, http.StatusOK, list)
}

// handleAutoTripReissue는 철회된 자동 출장 발생분을 새 ID 대기 건으로 다시 만듭니다(일과계 전용, 동의는 새로 받음).
// POST {requestId(철회 기록), reason(필수), confirmPastReissue(지난 날짜 발생분 필수)} → TimetableChangeRequest.
// 날짜는 서버 시각 기준으로 판정합니다. 오류: 입력 누락 400, 권한 없음 403, 없는 기록 404,
// 이미 재발행·원천이 더는 대상 아님·지난 날짜인데 사후 등록 확인 없음·동시 처리 409.
func (a *ServerApp) handleAutoTripReissue(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body protocol.AutoTripReissueInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.ReissueAutoTrip(body, actor.ID, actor.Name)
	writeAutoTripResult(w, res, err, timetable.ErrAutoTripReissueConflict)
}

func writeAutoTripResult(w http.ResponseWriter, res any, err, conflict error) {
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, conflict):
		writeError(w, http.StatusConflict, err.Error())
	case strings.Contains(err.Error(), "찾을 수 없습니다"):
		writeError(w, http.StatusNotFound, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
