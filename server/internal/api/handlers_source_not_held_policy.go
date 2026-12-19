package api

import (
	"encoding/json"
	"errors"
	"net/http"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// handleSourceNotHeldPolicy는 원수업 미실시 확인의 학기 원장 반영 방식을 미리보고(GET) 바꿉니다(POST). 일과계 전용입니다.
// GET  ?mode=REFERENCE|DEDUCT|DEDUCT_WITH_DEBT (생략 시 현재 방식) → SourceNotHeldPolicyImpact(영향 건·변화량·impactKey·이력)
// POST {mode, reason(필수), impactKey(미리보기 값)} → SourceNotHeldPolicyChangeResult
//
// 오류: 입력 400, 권한 403, 같은 방식·미리보기 뒤 자료 변경 409.
func (a *ServerApp) handleSourceNotHeldPolicy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "GET 또는 POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		imp, err := a.Timetable.PreviewSourceNotHeldPolicy(r.URL.Query().Get("mode"))
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, imp)
		return
	}
	var body protocol.SourceNotHeldPolicyChangeInput
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.ChangeSourceNotHeldPolicy(body, actor.ID, actor.Name)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, res)
	case errors.Is(err, timetable.ErrSourceNotHeldPolicyStale):
		writeError(w, http.StatusConflict, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
