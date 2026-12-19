package api

import (
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/exporter"
	"kkomi-timetable/server/internal/modules/auth"
)

func (a *ServerApp) handleExportHWPX(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	isExamAdmin := auth.HasRole(actor, protocol.RoleInternalExamAdmin)
	cfg, _ := a.Timetable.GetSchoolConfig()
	schoolName := cfg.SchoolName
	if schoolName == "" {
		schoolName = "꼬미중·고등학교"
	}
	kind := r.URL.Query().Get("kind")
	var data exporter.HWPXDocumentData
	fileName := "꼬미시간_보고서.hwpx"

	switch kind {
	case "timetable":
		reqs, _ := a.Timetable.ListRequests()
		var rows [][]string
		for i, rq := range reqs {
			rows = append(rows, []string{
				fmt.Sprintf("%d", i+1), rq.TargetDate, rq.SourceCell.ClassName,
				fmt.Sprintf("%d교시 %s(%s)", rq.SourceCell.Period, rq.SourceCell.Subject, rq.RequesterName),
				fmt.Sprintf("%s (%s)", rq.Reason, exporter.StatusLabel(rq.Status)),
			})
		}
		data = exporter.HWPXDocumentData{
			SchoolName: schoolName, DocTitle: "일일 결보강 및 수업교환 대장",
			PeriodText: "교무실 공식 기록", Headers: []string{"순번", "적용일", "학급", "수업내역", "사유 및 상태"}, Rows: rows,
		}
		fileName = "결보강_수업교환_대장.hwpx"
	case "settlement":
		report, rErr := a.buildPeriodReportFromReq(r)
		if rErr != nil {
			writeError(w, http.StatusInternalServerError, rErr.Error())
			return
		}
		data = exporter.BuildSettlementHWPXData(report)
		fileName = "교무업무_통합정산_보고서.hwpx"
	case "substitution-cert":
		report, rErr := a.buildPeriodReportFromReq(r)
		if rErr != nil {
			writeError(w, http.StatusInternalServerError, rErr.Error())
			return
		}
		data = exporter.BuildSubstitutionCertHWPXData(report, r.URL.Query().Get("teacherId"))
		fileName = "결보강_수업교환_확인서.hwpx"
	case "internal-exam":
		slots, examCfg, sErr := a.InternalExam.ListSlotsForViewer(isExamAdmin)
		if sErr != nil {
			writeError(w, http.StatusInternalServerError, sErr.Error())
			return
		}
		data = exporter.BuildInternalExamHWPXData(schoolName, examCfg, slots)
		fileName = "교내시험감독_배정표.hwpx"
	case "external":
		noticeID := r.URL.Query().Get("noticeId")
		cands, notice, cErr := a.ExternalExam.CalculateCandidates(noticeID)
		if cErr != nil {
			writeError(w, http.StatusBadRequest, cErr.Error())
			return
		}
		data = exporter.BuildExternalExamHWPXData(schoolName, *notice, cands)
		fileName = "외부시험감독_파견명단.hwpx"
	case "teachers":
		teachers, _ := a.Auth.ListTeachers()
		data = exporter.BuildTeachersHWPXData(schoolName, teachers)
		fileName = "교사명렬표_업무분장.hwpx"
	case "class-timetable":
		weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
		cls := strings.TrimSpace(r.URL.Query().Get("className"))
		cells, _ := a.Timetable.ListWeekCells(weekStart)
		teachers, _ := a.Auth.ListTeachers()
		periodLabel := "정규 기본 시간표"
		if weekStart != "" {
			periodLabel = fmt.Sprintf("%s 주간", weekStart)
		}
		data = exporter.BuildClassTimetableHWPXData(schoolName, periodLabel, cls, cells, teachers)
		fileName = fmt.Sprintf("%s반_시간표.hwpx", cls)
	case "teacher-timetable":
		weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
		tid := strings.TrimSpace(r.URL.Query().Get("teacherId"))
		if tid == "" {
			tid = actor.ID
		}
		cells, _ := a.Timetable.ListWeekCells(weekStart)
		teachers, _ := a.Auth.ListTeachers()
		periodLabel := "정규 기본 시간표"
		if weekStart != "" {
			periodLabel = fmt.Sprintf("%s 주간", weekStart)
		}
		data = exporter.BuildTeacherTimetableHWPXData(schoolName, periodLabel, tid, cells, teachers)
		fileName = "교사개인_시간표.hwpx"
	default:
		events, _ := a.Calendar.ListEvents()
		scope := strings.TrimSpace(r.URL.Query().Get("scope"))
		layout := strings.TrimSpace(r.URL.Query().Get("layout"))
		switch scope {
		case "week":
			baseDate := strings.TrimSpace(r.URL.Query().Get("date"))
			if layout == "dept" {
				data, fileName = exporter.BuildWeeklyDeptHWPXData(schoolName, baseDate, events, cfg.Departments)
			} else {
				data, fileName = exporter.BuildWeeklyDayHWPXData(schoolName, baseDate, events)
			}
		case "month":
			baseMonth := strings.TrimSpace(r.URL.Query().Get("month"))
			data, fileName = exporter.BuildMonthlyHWPXData(schoolName, baseMonth, events)
		default:
			filtered := exporter.FilterPublicScheduleEvents(events, "", "")
			var rows [][]string
			for i, ev := range filtered {
				rows = append(rows, []string{
					fmt.Sprintf("%d", i+1), ev.EventDate, ev.Department, ev.Title, exporter.EventLinkTypeLabel(ev.LinkType),
				})
			}
			data = exporter.HWPXDocumentData{
				SchoolName: schoolName, DocTitle: "주중·월중 학사일정 및 행사표",
				PeriodText: "전체 확정 및 취합 일정 (근무상황 제외)", Headers: []string{"순번", "행사일", "부서", "행사명", "연동속성"}, Rows: rows,
			}
			fileName = "주중월중_학사일정표.hwpx"
		}
	}

	raw, err := exporter.BuildHWPXBytes(data)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/hwp+zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(fileName)))
	_, _ = w.Write(raw)
}

func (a *ServerApp) handleExportXLSX(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	isExamAdmin := auth.HasRole(actor, protocol.RoleInternalExamAdmin)
	kind := r.URL.Query().Get("kind")
	var raw []byte
	var err error
	fileName := "꼬미시간_출력.xlsx"

	switch kind {
	case "teachers":
		raw, err = a.Timetable.ExportTeachersXLSX()
		writeCurriculumXLSX(w, "교사명렬표.xlsx", raw, err)
		return
	case "loads":
		subj := strings.TrimSpace(r.URL.Query().Get("subject"))
		raw, err = a.Timetable.ExportTeachingLoadsXLSX(subj)
		name := "교사별시수표.xlsx"
		if subj != "" {
			name = fmt.Sprintf("%s_시수표.xlsx", subj)
		}
		writeCurriculumXLSX(w, name, raw, err)
		return
	case "loads-template":
		subj := strings.TrimSpace(r.URL.Query().Get("subject"))
		raw, err = a.Timetable.ExportDeptLoadTemplateXLSX(subj)
		name := "교과협의회_과목별시수배당양식.xlsx"
		if subj != "" {
			name = fmt.Sprintf("%s_시수배당양식.xlsx", subj)
		}
		writeCurriculumXLSX(w, name, raw, err)
		return
	case "base-template":
		writeBaseTemplateXLSX(w)
		return
	case "external":
		noticeID := r.URL.Query().Get("noticeId")
		cands, notice, cErr := a.ExternalExam.CalculateCandidates(noticeID)
		if cErr != nil {
			writeError(w, http.StatusBadRequest, cErr.Error())
			return
		}
		raw, err = exporter.BuildExternalExamDispatchXLSX(*notice, cands)
		fileName = "외부시험감독_파견명단.xlsx"
	case "settlement":
		report, rErr := a.buildPeriodReportFromReq(r)
		if rErr != nil {
			writeError(w, http.StatusInternalServerError, rErr.Error())
			return
		}
		raw, err = exporter.BuildSettlementReportXLSX(report)
		fileName = "교무업무_통합정산표.xlsx"
	case "internal-exam":
		slots, examCfg, sErr := a.InternalExam.ListSlotsForViewer(isExamAdmin)
		if sErr != nil {
			writeError(w, http.StatusInternalServerError, sErr.Error())
			return
		}
		fairness, _ := a.InternalExam.CalculateFairnessSummary()
		raw, err = exporter.BuildInternalExamScheduleXLSX(examCfg, slots, fairness)
		fileName = "교내시험감독_배정_시수표.xlsx"
	case "neis-pack":
		cfg, _ := a.Timetable.GetSchoolConfig()
		weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
		cells, _ := a.Timetable.ListWeekCells(weekStart)
		teachers, _ := a.Auth.ListTeachers()
		raw, err = exporter.BuildNEISPackXLSX(cfg.SchoolName, cells, teachers)
		fileName = "나이스_일괄시간표.xlsx"
	case "class-timetable":
		cfg, _ := a.Timetable.GetSchoolConfig()
		weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
		cls := strings.TrimSpace(r.URL.Query().Get("className"))
		cells, _ := a.Timetable.ListWeekCells(weekStart)
		teachers, _ := a.Auth.ListTeachers()
		periodLabel := "정규 기본 시간표"
		if weekStart != "" {
			periodLabel = fmt.Sprintf("%s 주간", weekStart)
		}
		raw, err = exporter.BuildClassTimetableXLSX(cfg.SchoolName, periodLabel, cls, cells, teachers)
		if cls != "" {
			fileName = fmt.Sprintf("%s반_시간표.xlsx", cls)
		} else {
			fileName = "학급별_전체시간표.xlsx"
		}
	case "teacher-timetable":
		cfg, _ := a.Timetable.GetSchoolConfig()
		weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
		tid := strings.TrimSpace(r.URL.Query().Get("teacherId"))
		cells, _ := a.Timetable.ListWeekCells(weekStart)
		teachers, _ := a.Auth.ListTeachers()
		periodLabel := "정규 기본 시간표"
		if weekStart != "" {
			periodLabel = fmt.Sprintf("%s 주간", weekStart)
		}
		raw, err = exporter.BuildTeacherTimetableXLSX(cfg.SchoolName, periodLabel, tid, cells, teachers)
		if tid != "" {
			fileName = "교사개인_시간표.xlsx"
		} else {
			fileName = "교사별_전체시간표.xlsx"
		}
	case "calendar":
		cfg, _ := a.Timetable.GetSchoolConfig()
		schoolName := cfg.SchoolName
		if schoolName == "" {
			schoolName = "꼬미중·고등학교"
		}
		events, _ := a.Calendar.ListEvents()
		scope := strings.TrimSpace(r.URL.Query().Get("scope"))
		switch scope {
		case "week":
			raw, fileName, err = exporter.BuildWeeklyDayXLSX(schoolName, r.URL.Query().Get("date"), events)
		case "month":
			raw, fileName, err = exporter.BuildMonthlyXLSX(schoolName, r.URL.Query().Get("month"), events)
		default:
			filtered := exporter.FilterPublicScheduleEvents(events, "", "")
			raw, err = exporter.BuildEventsXLSX(filtered)
			fileName = "주중월중_학사일정.xlsx"
		}
	case "calendar-template":
		raw, err = exporter.BuildCalendarTemplateXLSX()
		fileName = "학사일정_업로드양식.xlsx"
	case "internal-exam-template":
		raw, err = exporter.BuildInternalExamTemplateXLSX()
		fileName = "교내시험시간표_업로드양식.xlsx"
	case "curriculum-template":
		raw, err = exporter.BuildCurriculumTemplateXLSX()
		fileName = "교육과정_편제표_업로드양식.xlsx"
	default:
		reqs, lErr := a.Timetable.ListRequests()
		holdIdx, hErr := a.Timetable.RequestHoldIndex() // 승인됐지만 시간표에 반영되지 못한 건을 '미반영'으로 구분(나이스 도우미와 같은 기준)
		if lErr != nil || hErr != nil {
			log.Printf("[내보내기] 결보강대장 계산 실패: %v / %v", lErr, hErr)
			writeError(w, http.StatusInternalServerError, "결보강대장을 만들지 못했습니다(반영 보류 판정 실패). 잠시 후 다시 시도하세요")
			return
		}
		raw, err = exporter.BuildTimetableChangesXLSXWithHolds(reqs, holdIdx)
		fileName = "나이스_결보강대장.xlsx"
	}

	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", url.PathEscape(fileName)))
	_, _ = w.Write(raw)
}

func (a *ServerApp) handleExportPrint(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	isExamAdmin := auth.HasRole(actor, protocol.RoleInternalExamAdmin)
	cfg, _ := a.Timetable.GetSchoolConfig()
	titlePrefix := cfg.SchoolName
	if titlePrefix == "" {
		titlePrefix = "꼬미중·고등학교"
	}
	var htmlDoc string
	switch r.URL.Query().Get("kind") {
	case "dept-loads-template":
		subj := strings.TrimSpace(r.URL.Query().Get("subject"))
		doc, hErr := a.Timetable.BuildDeptLoadTemplatePrintHTML(subj)
		if hErr != nil {
			writeError(w, http.StatusInternalServerError, hErr.Error())
			return
		}
		htmlDoc = doc
	case "all-classes", "by-class", "by-teacher", "by-room", "daily-changes":
		weekStart := strings.TrimSpace(r.URL.Query().Get("weekStart"))
		className := strings.TrimSpace(r.URL.Query().Get("className"))
		teacherID := strings.TrimSpace(r.URL.Query().Get("teacherId"))
		cells, _ := a.Timetable.ListWeekCells(weekStart)
		teachers, _ := a.Auth.ListTeachers()
		reqs, _ := a.Timetable.ListRequests()
		if r.URL.Query().Get("kind") == "by-class" && className != "" {
			var filtered []protocol.TimetableCell
			for _, c := range cells {
				if c.ClassName == className {
					filtered = append(filtered, c)
				}
			}
			cells = filtered
		}
		if r.URL.Query().Get("kind") == "by-teacher" && teacherID != "" {
			var filteredCells []protocol.TimetableCell
			for _, c := range cells {
				for _, tid := range protocol.AllCellTeachers(c) {
					if tid == teacherID {
						filteredCells = append(filteredCells, c)
						break
					}
				}
			}
			var filteredTeachers []protocol.Teacher
			for _, t := range teachers {
				if t.ID == teacherID {
					filteredTeachers = append(filteredTeachers, t)
				}
			}
			cells = filteredCells
			teachers = filteredTeachers
		}
		periodLabel := "정규 기본 시간표"
		if weekStart != "" {
			periodLabel = fmt.Sprintf("%s 주간", weekStart)
		}
		htmlDoc = exporter.BuildTimetablePrintPackHTML(r.URL.Query().Get("kind"), titlePrefix, periodLabel, cells, teachers, reqs)
	case "settlement":
		htmlDoc = a.buildSettlementPrintHTML(r)
	case "internal-exam":
		htmlDoc = a.buildExamPrintHTML(titlePrefix, isExamAdmin)
	case "external":
		noticeID := r.URL.Query().Get("noticeId")
		cands, notice, cErr := a.ExternalExam.CalculateCandidates(noticeID)
		if cErr != nil {
			writeError(w, http.StatusBadRequest, cErr.Error())
			return
		}
		htmlDoc = exporter.BuildExternalExamPrintHTML(titlePrefix, *notice, cands)
	case "teachers":
		teachers, _ := a.Auth.ListTeachers()
		htmlDoc = exporter.BuildTeachersPrintHTML(titlePrefix, teachers)
	default:
		events, _ := a.Calendar.ListEvents()
		scope := strings.TrimSpace(r.URL.Query().Get("scope"))
		layout := strings.TrimSpace(r.URL.Query().Get("layout"))
		switch scope {
		case "week":
			baseDate := strings.TrimSpace(r.URL.Query().Get("date"))
			if layout == "dept" {
				htmlDoc = exporter.BuildWeeklyDeptPrintHTML(titlePrefix, baseDate, events, cfg.Departments)
			} else {
				htmlDoc = exporter.BuildWeeklyDayPrintHTML(titlePrefix, baseDate, events)
			}
		case "month":
			baseMonth := strings.TrimSpace(r.URL.Query().Get("month"))
			htmlDoc = exporter.BuildMonthlyCalendarPrintHTML(titlePrefix, baseMonth, events)
		default:
			filtered := exporter.FilterPublicScheduleEvents(events, "", "")
			var rows [][]string
			for i, ev := range filtered {
				rows = append(rows, []string{
					fmt.Sprintf("%d", i+1), ev.EventDate, ev.Department, ev.Title,
					exporter.EventLinkTypeLabel(ev.LinkType), exporter.StatusLabel(ev.Status),
				})
			}
			htmlDoc = exporter.BuildHighContrastPrintHTML(
				fmt.Sprintf("[%s] 교무실 대형 현황판 (주중·월중 행사 & 학사일정)", titlePrefix),
				[]string{"순번", "일자", "부서", "행사명", "연동속성", "상태"}, rows)
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte(htmlDoc))
}
