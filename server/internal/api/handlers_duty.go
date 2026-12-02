package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/duty"
)

func (a *ServerApp) handleDutyConfig(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		cfg, err := a.Duty.GetConfig()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, cfg)
	case http.MethodPost:
		if _, ok := a.requireRole(w, r, protocol.RoleDutyAdmin); !ok {
			return
		}
		var cfg protocol.DutyConfig
		if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		saved, err := a.Duty.SaveConfig(cfg)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, saved)
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleDutyAssignments(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		month := strings.TrimSpace(r.URL.Query().Get("month"))
		list, err := a.Duty.ListAssignments(month)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)
	case http.MethodPost, http.MethodPut:
		if _, ok := a.requireRole(w, r, protocol.RoleDutyAdmin); !ok {
			return
		}
		var rec protocol.DutyAssignment
		if err := json.NewDecoder(r.Body).Decode(&rec); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		saved, err := a.Duty.UpsertAssignment(rec)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, saved)
	case http.MethodDelete:
		if _, ok := a.requireRole(w, r, protocol.RoleDutyAdmin); !ok {
			return
		}
		month := strings.TrimSpace(r.URL.Query().Get("month"))
		if month != "" {
			typeID := strings.TrimSpace(r.URL.Query().Get("typeId"))
			deleted, err := a.Duty.ClearAssignments(month, typeID)
			if err != nil {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]interface{}{"status": "초기화되었습니다", "deleted": deleted})
			return
		}
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if err := a.Duty.DeleteAssignment(id); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "삭제되었습니다"})
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleDutyAutoAssign(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleDutyAdmin); !ok {
		return
	}
	var body struct {
		StartDate string   `json:"startDate"`
		EndDate   string   `json:"endDate"`
		TypeIDs   []string `json:"typeIds"`
		Overwrite bool     `json:"overwrite"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	created, err := a.Duty.AutoAssign(body.StartDate, body.EndDate, body.TypeIDs, body.Overwrite)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"count":       len(created),
		"assignments": created,
	})
}

func (a *ServerApp) handleDutySwaps(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		list, err := a.Duty.ListSwapRequests()
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)
	case http.MethodPost:
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		var body struct {
			AssignmentID       string `json:"assignmentId"`
			TargetAssignmentID string `json:"targetAssignmentId"`
			ToTeacherID        string `json:"toTeacherId"`
			Reason             string `json:"reason"`
			VerbalConfirmed    bool   `json:"verbalConfirmed"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		req, err := a.Duty.CreateSwapWithOptions(duty.SwapRequestInput{
			AssignmentID:       body.AssignmentID,
			TargetAssignmentID: body.TargetAssignmentID,
			FromTeacherID:      actor.ID,
			ToTeacherID:        body.ToTeacherID,
			Reason:             body.Reason,
			VerbalConfirmed:    body.VerbalConfirmed,
		})
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, req)
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleDutySwapResolve(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	var body struct {
		SwapID  string `json:"swapId"`
		Approve bool   `json:"approve"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// 생활지도 담당교사(또는 최고관리자) 또는 교대 요청을 받은 상대 교사만 승인/반려 가능
	if !auth.HasRole(actor, protocol.RoleDutyAdmin) {
		list, _ := a.Duty.ListSwapRequests()
		allowed := false
		for _, sw := range list {
			if sw.ID == body.SwapID && sw.ToTeacherID == actor.ID {
				allowed = true
				break
			}
		}
		if !allowed {
			writeError(w, http.StatusForbidden, "생활지도 담당교사 또는 교대 대상 교사만 승인·반려할 수 있습니다")
			return
		}
	}
	res, err := a.Duty.ResolveSwapRequest(body.SwapID, body.Approve)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *ServerApp) handleDutyConfigReset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireRole(w, r, protocol.RoleDutyAdmin); !ok {
		return
	}
	cfg, err := a.Duty.ResetConfig()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (a *ServerApp) handleDutyMyAlerts(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	today := strings.TrimSpace(r.URL.Query().Get("today"))
	res, err := a.Duty.MyAlerts(actor.ID, today)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (a *ServerApp) handleDutyExport(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	month := strings.TrimSpace(r.URL.Query().Get("month"))
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	list, err := a.Duty.ListAssignments(month)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if format == "print" {
		var sb strings.Builder
		sb.WriteString("<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><title>생활·안전지도 당번표</title>")
		sb.WriteString("<style>body{font-family:'Malgun Gothic',sans-serif;padding:20px;}table{border-collapse:collapse;width:100%;font-size:13px;}th,td{border:1px solid #333;padding:6px 8px;text-align:center;}th{background:#f1f5f9;}</style></head><body>")
		sb.WriteString(fmt.Sprintf("<h2>생활·안전지도 당번표 (%s)</h2><table><thead><tr><th>일자</th><th>지도 유형</th><th>시간대</th><th>구역</th><th>담당 교사</th><th>비고</th></tr></thead><tbody>", html.EscapeString(month)))
		for _, it := range list {
			note := it.Note
			if it.IsSwapped && note == "" {
				note = "교대"
			}
			sb.WriteString(fmt.Sprintf("<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td><b>%s</b></td><td>%s</td></tr>",
				html.EscapeString(it.Date), html.EscapeString(it.TypeName), html.EscapeString(it.TimeRange),
				html.EscapeString(it.Zone), html.EscapeString(it.TeacherName), html.EscapeString(note)))
		}
		sb.WriteString("</tbody></table><script>window.onload=()=>window.print()</script></body></html>")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(sb.String()))
		return
	}

	f := excelize.NewFile()
	sheet := "생활안전지도"
	f.SetSheetName("Sheet1", sheet)
	headers := []string{"일자", "지도 유형", "시간대", "구역", "담당 교사", "비고"}
	for idx, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(idx+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
	}
	for rIdx, it := range list {
		row := rIdx + 2
		note := it.Note
		if it.IsSwapped && note == "" {
			note = "교대"
		}
		vals := []interface{}{it.Date, it.TypeName, it.TimeRange, it.Zone, it.TeacherName, note}
		for cIdx, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, row)
			_ = f.SetCellValue(sheet, cell, v)
		}
	}
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"duty_schedule_%s.xlsx\"", month))
	_, _ = w.Write(buf.Bytes())
}
