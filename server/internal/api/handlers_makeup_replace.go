package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// handleMakeupReplaceCandidates는 수업 대체형 보강 후보(보강 교사 공강 × 대상 학급 실제 원수업)를 조회합니다.
// GET ?teacherId=&className=&subject=&from=YYYY-MM-DD&to=YYYY-MM-DD
//   - teacherId를 비우면 로그인한 교사 본인, from을 비우면 오늘, to를 비우면 from부터 4주입니다.
//   - 조회 기간이 한 학기 안이고 편제·학기 기간이 있으면 예상·기준·여유 시수를 돌려줍니다(surplusBasis=PROJECTED,
//     기준 주수는 그 학기 값). 계산할 수 없으면 값 없이 surplusBasis=MANUAL(일과계 수동 확인)입니다.
func (a *ServerApp) handleMakeupReplaceCandidates(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	teacherID := strings.TrimSpace(q.Get("teacherId"))
	if teacherID == "" {
		teacherID = actor.ID
	}
	from := strings.TrimSpace(q.Get("from"))
	if from == "" {
		from = time.Now().Format("2006-01-02")
	}
	to := strings.TrimSpace(q.Get("to"))
	if to == "" {
		if d, err := time.Parse("2006-01-02", from); err == nil {
			to = d.AddDate(0, 0, 27).Format("2006-01-02")
		}
	}
	cands, err := a.Timetable.FindMakeupReplaceCandidates(teacherID, q.Get("className"), q.Get("subject"), from, to)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cands)
}

// makeupCommitErrorStatus는 승인(반영) 오류의 HTTP 상태입니다. 실제 수업 충돌·추가 확인 필요는 409입니다.
func makeupCommitErrorStatus(err error) int {
	switch {
	case errors.Is(err, timetable.ErrMakeupSlotConflict), errors.Is(err, timetable.ErrMakeupSurplusConfirmRequired),
		errors.Is(err, timetable.ErrMakeupRescheduleConflict),   // 재편성: 기존 보강 상태 변화·당일 미실시 확인 누락·대체 정합성
		errors.Is(err, timetable.ErrLessonParticipantMismatch),  // 바꿀 수업 교사가 동의 대상과 다름(substitution_overlay_guard.go·overlay_hold.go)
		errors.Is(err, timetable.ErrSubstitutionSourceMismatch): // 일회성 대강 원수업이 대상 날짜 수업과 다름(substitution_source_guard.go)
		return http.StatusConflict
	default:
		return http.StatusBadRequest
	}
}

// handleMakeupReplaceRecheck는 승인된 수업 대체형 보강을 최신 확정 자료로 다시 확인한 결과를 돌려줍니다(일과계 전용, 읽기 전용).
// GET → MakeupSurplusRecheckReport. 상태: OK·SHORTAGE(학기 말 여유 부족)·HELD(일정 변경으로 적용 보류)·MANUAL(자동 계산 불가).
// 승인 상태·시간표·원장 계산은 바꾸지 않습니다.
func (a *ServerApp) handleMakeupReplaceRecheck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin); !ok {
		return
	}
	report, err := a.Timetable.RecheckApprovedMakeupSurplus(time.Now().Format("2006-01-02"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// handleMakeupNotHeld는 승인된 보강의 사후 미실시 정정과 그 되돌리기를 처리합니다(일과계 전용).
// POST {requestId, action: "NOT_HELD"(기본)|"RESTORE", reason(필수)} → MakeupNotHeldResult
//   - NOT_HELD: 날짜가 지난(당일 제외) 승인 보강만. 상태가 NOT_HELD가 되어 원장·시간표 승인 보강 집계에서 빠집니다.
//   - RESTORE: NOT_HELD 보강을 승인 상태로 복원(승인 때와 같은 충돌·대강 연결 검증, 실패 시 409).
//
// 오류: 사유·입력 누락 400, 권한 없음 403, 없는 신청 404, 상태·날짜·충돌 409.
func (a *ServerApp) handleMakeupNotHeld(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body protocol.MakeupNotHeldInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.CorrectMakeupNotHeld(body, actor.ID, actor.Name)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, timetable.ErrMakeupNotHeldConflict), errors.Is(err, timetable.ErrMakeupSlotConflict), errors.Is(err, timetable.ErrMakeupLinkInvalid):
		writeError(w, http.StatusConflict, err.Error())
	case strings.Contains(err.Error(), "찾을 수 없습니다"):
		writeError(w, http.StatusNotFound, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}

// handleMakeupSourceLesson은 미실시로 정정된 수업 대체 보강의 원수업 실제 진행 여부 확인을 처리합니다(일과계 전용).
// GET  ?pending=1 → []SourceLessonReviewItem (확인 대상 목록, pending=1이면 확인 전 건만)
// POST {requestId, result: "HELD"|"NOT_HELD"|"CLEAR", reason(필수)} → SourceLessonConfirmResult
//
// 오류: 사유·입력 누락 400, 권한 없음 403, 없는 신청 404, 상태·같은 결과·취소할 기록 없음 409.
func (a *ServerApp) handleMakeupSourceLesson(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "GET 또는 POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		items, err := a.Timetable.ListMakeupSourceLessonReviews(r.URL.Query().Get("pending") == "1")
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, items)
		return
	}
	var body protocol.SourceLessonConfirmInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.ConfirmMakeupSourceLesson(body, actor.ID, actor.Name)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, timetable.ErrSourceLessonConflict):
		writeError(w, http.StatusConflict, err.Error())
	case strings.Contains(err.Error(), "찾을 수 없습니다"):
		writeError(w, http.StatusNotFound, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
