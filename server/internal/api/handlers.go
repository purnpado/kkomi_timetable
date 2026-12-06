package api

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/timetable"
	"kkomi-timetable/server/internal/ws"
)

func isPublicDemoMode() bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv("KKOMI_PUBLIC_DEMO")))
	return v == "1" || v == "true"
}

func (a *ServerApp) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":         "ok",
		"version":        ws.ServerVersion,
		"bootId":         serverBootID,
		"serverIp":       ws.LocalIPAddress(),
		"databaseMode":   a.Store.ModeLabel(),
		"connectedUsers": a.Hub.ConnectedCount(),
		"isDemoMode":     a.Auth.IsDemoMode(),
		"publicDemo":     isPublicDemoMode(),
		"time":           time.Now().Format("2006-01-02 15:04:05"),
	})
}

func (a *ServerApp) handleAuthDirectory(w http.ResponseWriter, r *http.Request) {
	dir, err := a.Auth.ListPublicDirectory()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if isPublicDemoMode() {
		n := 0
		for _, entry := range dir {
			u := strings.ToLower(strings.TrimSpace(entry.Username))
			if u == "admin" || u == "purnpadosori" || strings.TrimSpace(entry.Subject) == "시스템" {
				continue
			}
			dir[n] = entry
			n++
		}
		dir = dir[:n]
	}
	writeJSON(w, http.StatusOK, dir)
}

func (a *ServerApp) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	var body struct {
		Username string `json:"username"`
		Name     string `json:"name"`
		Subject  string `json:"subject"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "잘못된 로그인 요청 형식입니다")
		return
	}
	if allowed, msg := a.loginLimiter.CheckRequest(r, body.Username, body.Name, body.Subject); !allowed {
		writeError(w, http.StatusTooManyRequests, msg)
		return
	}
	t, tok, err := a.Auth.LoginWithToken(body.Username, body.Name, body.Subject, body.Password)
	if err != nil {
		a.loginLimiter.RecordRequestFailure(r, body.Username, body.Name, body.Subject)
		writeError(w, http.StatusUnauthorized, err.Error())
		return
	}
	a.loginLimiter.ResetRequest(r, body.Username, body.Name, body.Subject)
	t.MustChangePassword = mustEnforcePasswordChange(t)
	writeJSON(w, http.StatusOK, struct {
		protocol.Teacher
		Token string `json:"token"`
	}{Teacher: *t, Token: tok})
}

func (a *ServerApp) handleLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if tok := extractBearerToken(r); tok != "" {
		a.Auth.LogoutToken(tok)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "안전하게 로그아웃되었습니다"})
}

func (a *ServerApp) handleTeachers(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		teachers, err := a.Auth.ListTeachers()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		for i := range teachers {
			teachers[i].PasswordHash = ""
		}
		writeJSON(w, http.StatusOK, teachers)
		return
	case http.MethodPost:
		actor, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin)
		if !ok {
			return
		}
		var body struct {
			Teacher  protocol.Teacher `json:"teacher"`
			Password string           `json:"password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		saved, err := a.Auth.SaveTeacherByActor(actor, body.Teacher, body.Password)
		if err != nil {
			status := http.StatusBadRequest
			if strings.Contains(err.Error(), "최고관리자(MASTER)") {
				status = http.StatusForbidden
			}
			writeError(w, status, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, saved)
		return
	case http.MethodDelete:
		actor, ok := a.requireRole(w, r, protocol.RoleMaster)
		if !ok {
			return
		}
		if tid := strings.TrimSpace(r.URL.Query().Get("id")); tid != "" {
			if err := a.Auth.DeleteTeacher(tid); err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]interface{}{"deleted": tid, "deletedCount": 1})
			return
		}
		var body struct {
			IDs []string `json:"ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.IDs) == 0 {
			writeError(w, http.StatusBadRequest, "삭제할 교사 ID 목록이 필요합니다")
			return
		}
		deleted := make([]string, 0, len(body.IDs))
		for _, id := range body.IDs {
			clean := strings.TrimSpace(id)
			if clean == "" || clean == actor.ID {
				continue
			}
			if err := a.Auth.DeleteTeacher(clean); err == nil {
				deleted = append(deleted, clean)
			}
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"deletedIds": deleted, "deletedCount": len(deleted)})
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
}

func (a *ServerApp) handleTeachersBatch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body struct {
		Teachers []protocol.Teacher `json:"teachers"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, err := a.Auth.SaveTeachersBatchByActor(actor, body.Teachers)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"savedCount": len(saved),
		"teachers":   saved,
	})
}

func (a *ServerApp) handleUpdateRoles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleMaster); !ok {
		return
	}
	var body struct {
		TeacherID string          `json:"teacherId"`
		Roles     []protocol.Role `json:"roles"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := a.Auth.UpdateRoles(body.TeacherID, body.Roles)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (a *ServerApp) handleRoleHandover(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleMaster); !ok {
		return
	}
	var body struct {
		FromTeacherID string        `json:"fromTeacherId"`
		ToTeacherID   string        `json:"toTeacherId"`
		Role          protocol.Role `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := a.Auth.TransferRoleHandover(body.FromTeacherID, body.ToTeacherID, body.Role); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "업무분장 인계 완료"})
}

func (a *ServerApp) handleDashboard(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	teacherID := actor.ID
	homeroom := actor.HomeroomClass
	isExamAdmin := auth.HasRole(actor, protocol.RoleInternalExamAdmin)

	now := time.Now()
	today := now.Format("2006-01-02")
	wd := int(now.Weekday())
	if wd == 0 || wd == 6 {
		wd = 1 // 주말 시연 시 월요일 시간표 미리보기 제공
	}
	weekMon := timetable.NormalizeMonday(today)
	weekSun := timetable.DateForWeekday(weekMon, 7)

	cells, _ := a.Timetable.ListWeekCells(weekMon)
	var myLessons, homeroomLessons []protocol.TimetableCell
	for _, c := range cells {
		if c.DayOfWeek == wd && (c.TeacherID == teacherID || c.CoTeacherID == teacherID) {
			myLessons = append(myLessons, c)
		}
		if c.DayOfWeek == wd && homeroom != "" && c.ClassName == homeroom {
			homeroomLessons = append(homeroomLessons, c)
		}
	}

	events, _ := a.Calendar.ListEvents()
	var todayEvents, weekEvents, pendingEvents []protocol.SchoolEvent
	for _, ev := range events {
		if ev.Status == protocol.StatusStaging {
			pendingEvents = append(pendingEvents, ev)
			continue
		}
		if ev.Status == protocol.StatusApproved {
			if ev.EventDate == today {
				todayEvents = append(todayEvents, ev)
			}
			if ev.EventDate >= weekMon && ev.EventDate <= weekSun {
				weekEvents = append(weekEvents, ev)
			}
		}
	}

	slots, _, _ := a.InternalExam.ListSlotsForViewer(isExamAdmin)
	var myExamSlots []protocol.ExamSlot
	for _, sl := range slots {
		if sl.TeacherID == teacherID {
			myExamSlots = append(myExamSlots, sl)
		}
	}

	reqs, _ := a.Timetable.ListRequests()
	var pendingApprovals []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if rq.Status == protocol.StatusStaging {
			pendingApprovals = append(pendingApprovals, rq)
		}
	}

	extNotices, _ := a.ExternalExam.ListNotices()
	var openExternal []protocol.ExternalExamNotice
	for _, ex := range extNotices {
		if !ex.IsConfirmed {
			openExternal = append(openExternal, ex)
		}
	}
	bells, _ := a.Calendar.EffectiveBellSchedule(today)
	schoolCfg, _ := a.Timetable.GetSchoolConfig()
	loads, _ := a.Timetable.ListTeachingLoads()

	summary := protocol.DashboardSummary{
		ServerVersion:      ws.ServerVersion,
		ServerIP:           ws.LocalIPAddress(),
		DatabaseMode:       a.Store.ModeLabel(),
		TodayDate:          today,
		TodayWeekday:       wd,
		BellSchedule:       bells,
		MyTodayLessons:     myLessons,
		HomeroomLessons:    homeroomLessons,
		TodayEvents:        todayEvents,
		WeekEvents:         weekEvents,
		MyExamSlots:        myExamSlots,
		PendingApprovals:   pendingApprovals,
		PendingEvents:      pendingEvents,
		OpenExternalExams:  openExternal,
		SchoolConfig:       schoolCfg,
		TeachingLoadsCount: len(loads),
		AdminPendingCounts: map[string]int{
			"timetable": len(pendingApprovals),
			"events":    len(pendingEvents),
			"external":  len(openExternal),
		},
	}
	writeJSON(w, http.StatusOK, summary)
}

func (a *ServerApp) handleRecentEvents(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	logs, err := a.Store.ListAuditLogs(30)
	if err != nil {
		writeJSON(w, http.StatusOK, a.Bus.RecentEvents(30))
		return
	}
	writeJSON(w, http.StatusOK, logs)
}

func (a *ServerApp) handleEvaluateMove(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	var req protocol.EvaluateMoveRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := a.Timetable.EvaluateMove(req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *ServerApp) handleTimetableRequests(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		reqs, err := a.Timetable.ListRequests()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, reqs)
		return
	}
	if r.Method == http.MethodPost {
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		var req protocol.TimetableChangeRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if !auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			req.RequesterID = actor.ID
			req.RequesterName = actor.Name
			req.AutoApprove = false
		}
		saved, err := a.Timetable.SubmitRequest(req)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if req.AutoApprove && auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			committed, cErr := a.Timetable.CommitRequestWithOptions(saved.ID, actor.ID, actor.Name, true, "", req.ForceApproved, req.ForceApproveReason)
			if cErr != nil {
				_ = a.Store.DeleteRecord("timetable_requests", saved.ID)
				writeError(w, http.StatusBadRequest, cErr.Error())
				return
			}
			writeJSON(w, http.StatusOK, committed)
			return
		}
		writeJSON(w, http.StatusOK, saved)
		return
	}
	writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
}

func (a *ServerApp) handleAgreeTimetableRequest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	var body struct {
		RequestID string `json:"requestId"`
		Agreed    bool   `json:"agreed"`
		Decline   bool   `json:"decline"`
		Note      string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := a.Timetable.RespondAgreement(body.RequestID, actor.ID, actor.Name, body.Agreed, body.Decline, body.Note, auth.HasRole(actor, protocol.RoleTimetableAdmin))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (a *ServerApp) handleCommitTimetableRequest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var body struct {
		RequestID          string `json:"requestId"`
		Approve            bool   `json:"approve"`
		RejectReason       string `json:"rejectReason"`
		ForceApprove       bool   `json:"forceApprove"`
		ForceApproveReason string `json:"forceApproveReason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, err := a.Timetable.CommitRequestWithOptions(body.RequestID, actor.ID, actor.Name, body.Approve, body.RejectReason, body.ForceApprove, body.ForceApproveReason)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (a *ServerApp) handleNEISHelper(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	list, err := a.Timetable.NEISHelperList()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, list)
}
