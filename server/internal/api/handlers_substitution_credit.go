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

// creditInputOrNil은 시수 인정 방식이 비어 있으면 nil(현재 판정 유지)을 돌려줍니다.
func creditInputOrNil(in protocol.SubstitutionCreditInput) *protocol.SubstitutionCreditInput {
	if strings.TrimSpace(in.Mode) == "" {
		return nil
	}
	return &in
}

// handleSubstitutionCredit은 대강 건별 시수 인정 판정·이력 조회(GET ?id=)와 승인 후 사후 변경(POST)을 처리합니다.
// 조회는 일과계 담당자·원수업 교사·대강 교사, 변경은 일과계 담당자만 가능합니다.
func (a *ServerApp) handleSubstitutionCredit(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		reqID := strings.TrimSpace(r.URL.Query().Get("id"))
		if reqID == "" {
			writeError(w, http.StatusBadRequest, "조회할 신청 ID(id)가 필요합니다")
			return
		}
		view, err := a.Timetable.GetSubstitutionCredit(reqID, actor.ID, auth.HasRole(actor, protocol.RoleTimetableAdmin))
		if err != nil {
			writeSubstitutionCreditError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, view)
	case http.MethodPost:
		actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
		if !ok {
			return
		}
		var body struct {
			RequestID string `json:"requestId"`
			protocol.SubstitutionCreditChangeInput
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		updated, mres, err := a.Timetable.ChangeSubstitutionCreditWithMakeups(body.RequestID, actor.ID, actor.Name, body.SubstitutionCreditChangeInput)
		if err != nil {
			writeSubstitutionCreditError(w, err)
			return
		}
		// 응답은 기존과 같은 대강 요청 객체에 연결 보강 처리 결과(makeupLinkResult)를 더한 형태
		writeJSON(w, http.StatusOK, struct {
			protocol.TimetableChangeRequest
			MakeupLinkResult protocol.MakeupLinkResult `json:"makeupLinkResult"`
		}{*updated, mres})
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

// handleSubstitutionCreditPolicy는 타교과 대강 인정 설정 변경의 영향 미리보기(GET)와 건별 보존·소급 적용 선택을 함께 기록하는 변경(POST)을 처리합니다.
// GET ?crossSubjectSubCredit=true|false (생략 시 현재 설정의 반대 값). 일과계 담당자만 사용할 수 있습니다.
func (a *ServerApp) handleSubstitutionCreditPolicy(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin); !ok {
			return
		}
		var next bool
		switch v := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("crossSubjectSubCredit"))); v {
		case "true", "1":
			next = true
		case "false", "0":
			next = false
		case "":
			cfg, err := a.Timetable.GetSchoolConfig()
			if err != nil {
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			next = !cfg.CrossSubjectSubCredit
		default:
			writeError(w, http.StatusBadRequest, "crossSubjectSubCredit는 true 또는 false여야 합니다")
			return
		}
		imp, err := a.Timetable.PreviewCreditPolicyChange(next)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, imp)
	case http.MethodPost:
		actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
		if !ok {
			return
		}
		var body protocol.SubstitutionCreditPolicyChangeInput
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		res, err := a.Timetable.ChangeCreditPolicy(body, actor.ID, actor.Name)
		if err != nil {
			writeSubstitutionCreditError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func writeSubstitutionCreditError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, timetable.ErrSubstitutionCreditForbidden):
		writeError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, timetable.ErrSubstitutionCreditMakeupConflict),
		errors.Is(err, timetable.ErrMakeupDecisionRequired),
		errors.Is(err, timetable.ErrMakeupCancelConflict), // 연결 보강 CANCEL의 시간표 정합성 위반

		errors.Is(err, timetable.ErrCreditPolicyImpactStale),
		errors.Is(err, timetable.ErrCreditPolicyChoiceRequired):
		writeError(w, http.StatusConflict, err.Error())
	case strings.Contains(err.Error(), "찾을 수 없습니다"):
		writeError(w, http.StatusNotFound, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
