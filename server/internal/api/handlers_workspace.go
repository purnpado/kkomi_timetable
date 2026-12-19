package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/duty"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/external_exam"
	"kkomi-timetable/server/internal/modules/internal_exam"
	"kkomi-timetable/server/internal/modules/neis"
	"kkomi-timetable/server/internal/modules/room_booking"
	"kkomi-timetable/server/internal/modules/stats"
	"kkomi-timetable/server/internal/modules/timetable"
)

// newDraftServerApp은 운영 데이터를 전혀 건드리지 않고 kv_records_draft 테이블만 읽고 쓰는
// 다음 학년도 준비실(병행 작업 공간) 전용 ServerApp을 생성합니다.
func newDraftServerApp(live *ServerApp) *ServerApp {
	draftStore := live.Store.DraftView()
	draftBus := eventbus.New()
	draft := &ServerApp{
		Store:        draftStore,
		Bus:          draftBus,
		Hub:          live.Hub,
		Auth:         auth.NewService(draftStore, draftBus),
		sessionAuth:  live.Auth,
		Timetable:    timetable.NewService(draftStore, draftBus),
		InternalExam: internal_exam.NewService(draftStore, draftBus),
		ExternalExam: external_exam.NewService(draftStore, draftBus),
		Calendar:     event_calendar.NewService(draftStore, draftBus),
		RoomBooking:  room_booking.NewService(draftStore, draftBus),
		Duty:         duty.NewService(draftStore, draftBus),
		Neis:         neis.NewService(),
		Stats:        stats.NewService(draftStore),
		loginLimiter: live.loginLimiter,
	}
	draft.Stats.HoldSource = draft.Timetable.RequestHoldIndex
	return draft
}

func isDraftWorkspaceRequest(r *http.Request) bool {
	if strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Workspace")), "draft") {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("workspace")), "draft")
}

func isDraftRoutablePath(path string) bool {
	if !strings.HasPrefix(path, "/api/") {
		return false
	}
	for _, excluded := range []string{
		"/api/auth/",
		"/api/system/",
		"/api/workspace/",
		"/api/public/",
		"/api/health",
		"/api/demo-feedback",
	} {
		if strings.HasPrefix(path, excluded) {
			return false
		}
	}
	return true
}

func hasDraftWorkspaceRole(actor *protocol.Teacher) bool {
	return auth.HasRole(
		actor,
		protocol.RoleMaster,
		protocol.RoleTimetableAdmin,
		protocol.RoleEventAdmin,
		protocol.RoleInternalExamAdmin,
		protocol.RoleExternalExamAdmin,
	)
}

// handleDraftWorkspace는 현재 다음 학년도 준비실 활성화 상태와 메타 정보를 반환합니다.
func (a *ServerApp) handleDraftWorkspace(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	meta := a.Store.GetDraftMeta()
	liveYear := 0
	if cfg, err := a.Timetable.GetSchoolConfig(); err == nil {
		liveYear = cfg.AcademicYear
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"active":       meta.Active,
		"academicYear": meta.AcademicYear,
		"semester":     meta.Semester,
		"createdAt":    meta.CreatedAt,
		"createdBy":    meta.CreatedBy,
		"liveYear":     liveYear,
	})
}

// handleCreateDraftWorkspace는 운영 데이터를 그대로 유지한 채 다음 학년도 1학기 준비실을 생성합니다.
func (a *ServerApp) handleCreateDraftWorkspace(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body struct {
		AcademicYear int `json:"academicYear"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if body.AcademicYear < 2020 || body.AcademicYear > 2040 {
		if cfg, err := a.Timetable.GetSchoolConfig(); err == nil && cfg.AcademicYear >= 2020 {
			body.AcademicYear = cfg.AcademicYear + 1
		} else {
			body.AcademicYear = 2027
		}
	}
	meta, err := a.Store.CreateDraftWorkspace(body.AcademicYear, actor.Name)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status": fmt.Sprintf("%d학년도 1학기 준비실이 생성되었습니다", meta.AcademicYear),
		"meta":   meta,
	})
}

// handlePromoteDraftWorkspace는 운영 데이터를 자동 암호화 백업한 뒤 준비실을 공식 운영으로 승격합니다.
func (a *ServerApp) handlePromoteDraftWorkspace(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		writeError(w, http.StatusForbidden, "공개 체험 서버에서는 시스템 절대관리자(admin) 계정만 공식 승격을 실행할 수 있습니다")
		return
	}
	meta := a.Store.GetDraftMeta()
	preBackup, cnt, err := a.Store.PromoteDraftWorkspace()
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	a.Bus.Publish(protocol.DomainEvent{
		Type:      protocol.EventSystemRestored,
		Title:     fmt.Sprintf("🚀 %d학년도 1학기 공식 전환 완료", meta.AcademicYear),
		Message:   fmt.Sprintf("준비실 데이터 %d건이 공식 운영으로 반영되었습니다 (이전 자료 백업: %s).", cnt, preBackup),
		Urgent:    true,
		ActorID:   actor.ID,
		ActorName: actor.Name,
	})
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":        fmt.Sprintf("%d학년도 1학기 공식 전환이 완료되었습니다", meta.AcademicYear),
		"promotedCount": cnt,
		"preBackupFile": preBackup,
	})
}

// handleDiscardDraftWorkspace는 다음 학년도 준비실 데이터만 안전하게 폐기합니다.
func (a *ServerApp) handleDiscardDraftWorkspace(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodDelete {
		writeError(w, http.StatusMethodNotAllowed, "POST 또는 DELETE 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin); !ok {
		return
	}
	if err := a.Store.DiscardDraftWorkspace(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status": "다음 학년도 준비실이 정리되었습니다",
	})
}

var _ = database.DraftWorkspaceMeta{}
