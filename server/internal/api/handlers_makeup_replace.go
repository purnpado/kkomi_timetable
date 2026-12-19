package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"kkomi-timetable/server/internal/modules/timetable"
)

// handleMakeupReplaceCandidates는 수업 대체형 보강 후보(보강 교사 공강 × 대상 학급 실제 원수업)를 조회합니다.
// GET ?teacherId=&className=&subject=&from=YYYY-MM-DD&to=YYYY-MM-DD
//   - teacherId를 비우면 로그인한 교사 본인, from을 비우면 오늘, to를 비우면 from부터 4주입니다.
//   - 내어줄 과목의 여유 시수는 산정하지 않으며 추정값을 돌려주지 않습니다(surplusBasis=MANUAL).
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
