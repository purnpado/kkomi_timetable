package api

import (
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
	case errors.Is(err, timetable.ErrMakeupSlotConflict), errors.Is(err, timetable.ErrMakeupSurplusConfirmRequired):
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
