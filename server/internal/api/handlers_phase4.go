package api

import (
	"fmt"
	"log"
	"net/http"
	"strconv"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/exporter"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/timetable"
)

func parsePeriodQuery(r *http.Request) (mode string, year, month int, startDate, endDate string) {
	q := r.URL.Query()
	mode = q.Get("mode")
	year, _ = strconv.Atoi(q.Get("year"))
	month, _ = strconv.Atoi(q.Get("month"))
	startDate = q.Get("startDate")
	endDate = q.Get("endDate")
	return mode, year, month, startDate, endDate
}

func (a *ServerApp) buildPeriodReportFromReq(r *http.Request) (protocol.PeriodStatsReport, error) {
	mode, year, month, startDate, endDate := parsePeriodQuery(r)
	if cfg, err := a.Timetable.GetSchoolConfig(); err == nil {
		if mode == "SEMESTER_1" && cfg.Semester1Start != "" && cfg.Semester1End != "" {
			mode, startDate, endDate = "CUSTOM", cfg.Semester1Start, cfg.Semester1End
		} else if mode == "SEMESTER_2" && cfg.Semester2Start != "" && cfg.Semester2End != "" {
			mode, startDate, endDate = "CUSTOM", cfg.Semester2Start, cfg.Semester2End
		}
	}
	return a.Stats.BuildPeriodReport(mode, year, month, startDate, endDate)
}

func (a *ServerApp) handleStatsSummary(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "GET 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	report, err := a.buildPeriodReportFromReq(r)
	if err != nil {
		log.Printf("[기간 통계] 집계 실패: %v", err)
		writeError(w, http.StatusInternalServerError, "기간 통계를 집계하지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의하세요")
		return
	}
	// 실적·보류 변경 목록의 비공개 사유·처리자는 변경 목록(/api/timetable/requests)과 같은 기준으로 숨김
	isAdmin := auth.HasRole(actor, protocol.RoleTimetableAdmin)
	timetable.RedactSubstitutionCredit(report.ApprovedChanges, actor.ID, isAdmin)
	timetable.RedactSubstitutionCredit(report.HeldChanges, actor.ID, isAdmin)
	writeJSON(w, http.StatusOK, report)
}

func (a *ServerApp) buildSettlementPrintHTML(r *http.Request) string {
	report, _ := a.buildPeriodReportFromReq(r)
	var rows [][]string
	for i, st := range report.TeacherStats {
		rows = append(rows, []string{
			fmt.Sprintf("%d", i+1),
			fmt.Sprintf("%s (%s)", st.TeacherName, st.Subject),
			fmt.Sprintf("교환 %d / 보강 %d (요청 %d)", st.SwapCount, st.SubstituteGivenCount, st.SubstituteTakenCount),
			fmt.Sprintf("%d (정%d·부%d·복%d)", st.InternalTotal, st.InternalMainCount, st.InternalSubCount, st.InternalCorrCount),
			fmt.Sprintf("외부 %d / 행사 %d", st.ExternalExamCount, st.EventLeadCount),
			fmt.Sprintf("%d회", st.TotalActivity),
		})
	}
	return exporter.BuildHighContrastPrintHTML(
		fmt.Sprintf("[%s] 교무업무 통합 정산표 (%s)", report.SchoolName, report.PeriodLabel),
		[]string{"순번", "성명(교과)", "수업교환/보강", "교내감독", "외부/행사", "총실적"},
		rows,
	)
}

func (a *ServerApp) buildExamPrintHTML(schoolName string, isExamAdmin bool) string {
	slots, cfg, _ := a.InternalExam.ListSlotsForViewer(isExamAdmin)
	roleName := func(r string) string {
		switch r {
		case "MAIN":
			return "정감독"
		case "SUB":
			return "부감독"
		case "CORRIDOR":
			return "복도감독"
		case "HONORARY":
			return "학부모명예"
		case "STUDY_HALL":
			return "공강자습"
		default:
			return r
		}
	}
	var rows [][]string
	for i, sl := range slots {
		tInfo := fmt.Sprintf("%s %d교시", sl.ExamDate, sl.Period)
		if sl.StartTime != "" {
			tInfo = fmt.Sprintf("%s %d교시 (%s~%s)", sl.ExamDate, sl.Period, sl.StartTime, sl.EndTime)
		}
		rows = append(rows, []string{
			fmt.Sprintf("%d", i+1),
			tInfo,
			fmt.Sprintf("%d학년 %s", sl.Grade, sl.Subject),
			roleName(sl.SlotRole),
			sl.RoomName,
			sl.TeacherName,
		})
	}
	return exporter.BuildHighContrastPrintHTML(
		fmt.Sprintf("[%s] %s 감독 배정표", schoolName, cfg.Title),
		[]string{"순번", "시험일시", "학년·과목", "역할", "고사장/복도", "감독교사"},
		rows,
	)
}
