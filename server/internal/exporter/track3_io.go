package exporter

import (
	"bytes"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/internal_exam"
)

// BuildExternalExamHWPXData는 외부 시험감독 파견 명단을 한글(.hwpx) 공문용 데이터로 변환합니다.
func BuildExternalExamHWPXData(schoolName string, notice protocol.ExternalExamNotice, cands []protocol.ExternalExamCandidate) HWPXDocumentData {
	rows := make([][]string, 0, len(cands))
	for _, c := range cands {
		selectedText := "후보"
		if c.IsSelected {
			selectedText = "파견확정"
		} else if c.IsExempt {
			selectedText = "제외"
		}
		rows = append(rows, []string{
			fmt.Sprintf("%d", c.Rank),
			c.Teacher.Name,
			c.Teacher.Subject,
			c.Teacher.HomeroomClass,
			selectedText,
			c.ReasonBadge,
		})
	}
	return HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   fmt.Sprintf("외부 시험감독 파견 명단 (%s)", notice.Title),
		PeriodText: fmt.Sprintf("시험일: %s · 장소: %s · 차출 인원: %d명", notice.ExamDate, notice.Location, notice.RequiredCount),
		Headers:    []string{"순위", "성명", "교과", "담임", "상태", "산정 근거"},
		Rows:       rows,
	}
}

// BuildExternalExamPrintHTML은 외부 시험감독 파견 명단의 고대비 인쇄·PDF HTML을 생성합니다.
func BuildExternalExamPrintHTML(schoolName string, notice protocol.ExternalExamNotice, cands []protocol.ExternalExamCandidate) string {
	d := BuildExternalExamHWPXData(schoolName, notice, cands)
	return BuildHighContrastPrintHTML(fmt.Sprintf("[%s] %s (%s)", schoolName, d.DocTitle, notice.ExamDate), d.Headers, d.Rows)
}

// BuildTeachersHWPXData는 교사 명렬표 및 업무분장 현황을 한글(.hwpx) 공문용 데이터로 변환합니다.
func BuildTeachersHWPXData(schoolName string, teachers []protocol.Teacher) HWPXDocumentData {
	rows := make([][]string, 0, len(teachers))
	seq := 0
	for _, t := range teachers {
		if protocol.IsSystemAdminAccount(t) || t.IsParentHonorary {
			continue
		}
		seq++
		subJoined := strings.Join(t.SubSubjects, ", ")
		if subJoined == "" {
			subJoined = "-"
		}
		hr := t.HomeroomClass
		if hr == "" {
			hr = "-"
		}
		rows = append(rows, []string{
			fmt.Sprintf("%d", seq),
			t.Name,
			t.Subject,
			subJoined,
			hr,
			t.Position,
		})
	}
	return HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   "교원 명렬표 및 교과·담임 현황",
		PeriodText: fmt.Sprintf("등록 교원 총 %d명", seq),
		Headers:    []string{"순번", "성명", "주담당 교과", "겸임 과목", "담임 학급", "직위·보직"},
		Rows:       rows,
	}
}

// BuildTeachersPrintHTML은 교원 명렬표의 고대비 인쇄·PDF HTML을 생성합니다.
func BuildTeachersPrintHTML(schoolName string, teachers []protocol.Teacher) string {
	d := BuildTeachersHWPXData(schoolName, teachers)
	return BuildHighContrastPrintHTML(fmt.Sprintf("[%s] %s", schoolName, d.DocTitle), d.Headers, d.Rows)
}

// BuildCalendarTemplateXLSX는 주중·월중 학사일정 일괄 업로드용 표준 엑셀(.xlsx) 양식을 생성합니다.
func BuildCalendarTemplateXLSX() ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := "학사일정_업로드"
	f.SetSheetName("Sheet1", sheet)

	headers := []string{"시작일(YYYY-MM-DD)", "종료일(선택)", "부서", "행사명", "연동속성", "대상학년(쉼표)", "장소", "상세설명"}
	for idx, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(idx+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
	}
	examples := [][]interface{}{
		{"2026-05-05", "2026-05-05", "교무기획부", "어린이날 (공휴일)", "공휴일/휴업일", "1,2,3", "", "법정 공휴일 시수 자동 차감"},
		{"2026-05-15", "2026-05-15", "학생생활안전부", "체육대회", "학년/전교 수업블록", "1,2,3", "운동장", "전교생 체육대회"},
		{"2026-05-22", "2026-05-22", "교무기획부", "학부모 공개수업(단축)", "시종시간 변경", "1,2,3", "각 교실", "40분 단축수업"},
	}
	for rIdx, row := range examples {
		for cIdx, val := range row {
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, rIdx+2)
			_ = f.SetCellValue(sheet, cell, val)
		}
	}
	_ = f.SetColWidth(sheet, "A", "B", 18)
	_ = f.SetColWidth(sheet, "C", "D", 22)
	_ = f.SetColWidth(sheet, "E", "G", 18)
	_ = f.SetColWidth(sheet, "H", "H", 32)

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ParseCalendarEventsXLSX는 업로드된 학사일정 엑셀(.xlsx)을 SchoolEvent 목록으로 파싱합니다.
func ParseCalendarEventsXLSX(raw []byte, proposedBy string) ([]protocol.SchoolEvent, error) {
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("엑셀 파일 열기 실패: %w", err)
	}
	defer func() { _ = f.Close() }()
	sheets := f.GetSheetList()
	if len(sheets) == 0 {
		return nil, fmt.Errorf("엑셀 시트가 비어 있습니다")
	}
	rows, err := f.GetRows(sheets[0])
	if err != nil {
		return nil, fmt.Errorf("엑셀 행 읽기 실패: %w", err)
	}
	var out []protocol.SchoolEvent
	for i, row := range rows {
		if i == 0 {
			continue
		}
		get := func(idx int) string {
			if idx < len(row) {
				return strings.TrimSpace(row[idx])
			}
			return ""
		}
		startDate := get(0)
		title := get(3)
		if startDate == "" || title == "" {
			continue
		}
		endDate := get(1)
		if endDate == "" {
			endDate = startDate
		}
		dept := get(2)
		if dept == "" {
			dept = "교무기획부"
		}
		linkType := parseEventLinkType(get(4))
		grades := parseGradeList(get(5))
		out = append(out, protocol.SchoolEvent{
			Title:        title,
			Department:   dept,
			EventDate:    startDate,
			EndDate:      endDate,
			TargetGrades: grades,
			LinkType:     linkType,
			Location:     get(6),
			Description:  get(7),
			ProposedBy:   proposedBy,
		})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("유효한 학사일정 행이 없습니다 (시작일과 행사명이 필수입니다)")
	}
	return out, nil
}

func parseEventLinkType(raw string) protocol.EventLinkType {
	s := strings.ToUpper(strings.TrimSpace(raw))
	switch {
	case strings.Contains(s, "HOLIDAY") || strings.Contains(s, "공휴일") || strings.Contains(s, "휴업"):
		return protocol.EventLinkHoliday
	case strings.Contains(s, "CLASS_BLOCK") || strings.Contains(s, "수업블록") || strings.Contains(s, "블록"):
		return protocol.EventLinkClassBlock
	case strings.Contains(s, "TEACHER_TRIP") || strings.Contains(s, "출장") || strings.Contains(s, "결보강"):
		return protocol.EventLinkTeacherTrip
	case strings.Contains(s, "BELL_CHANGE") || strings.Contains(s, "시종") || strings.Contains(s, "단축"):
		return protocol.EventLinkBellChange
	default:
		return protocol.EventLinkSimpleNotice
	}
}

func parseGradeList(raw string) []int {
	if strings.TrimSpace(raw) == "" {
		return []int{1, 2, 3}
	}
	var out []int
	for _, tok := range strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == ' ' || r == '/' }) {
		if g, err := strconv.Atoi(strings.TrimSpace(tok)); err == nil && g >= 1 && g <= 3 && !slices.Contains(out, g) {
			out = append(out, g)
		}
	}
	if len(out) == 0 {
		return []int{1, 2, 3}
	}
	return out
}

// BuildInternalExamTemplateXLSX는 교내 지필고사 다중일 시험시간표 일괄 업로드용 엑셀(.xlsx) 양식을 생성합니다.
func BuildInternalExamTemplateXLSX() ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := "시험시간표_업로드"
	f.SetSheetName("Sheet1", sheet)

	headers := []string{"시험일자(YYYY-MM-DD)", "교시", "학년", "운영모드(시험/자습감독/정규수업)", "과목", "시작(24h)", "종료(24h)", "시간(분)", "고사실(쉼표구분)"}
	for idx, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(idx+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
	}
	examples := [][]interface{}{
		{"2026-10-14", 1, 1, "자습감독", "자습", "08:50", "09:35", 45, "1-1,1-2,1-3"},
		{"2026-10-14", 1, 2, "시험", "국어", "08:50", "09:35", 45, "2-1,2-2,2-3"},
		{"2026-10-14", 2, 2, "시험", "수학", "09:50", "10:40", 50, "2-1,2-2,2-3"},
		{"2026-10-14", 2, 3, "시험", "영어", "09:50", "10:35", 45, "3-1,3-2,3-3"},
	}
	for rIdx, row := range examples {
		for cIdx, val := range row {
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, rIdx+2)
			_ = f.SetCellValue(sheet, cell, val)
		}
	}
	_ = f.SetColWidth(sheet, "A", "A", 20)
	_ = f.SetColWidth(sheet, "D", "E", 24)
	_ = f.SetColWidth(sheet, "I", "I", 30)

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ParseInternalExamSpecsXLSX는 업로드된 교내 시험시간표 엑셀(.xlsx)을 ExamPeriodSpec 슬라이스로 파싱합니다.
func ParseInternalExamSpecsXLSX(raw []byte) ([]internal_exam.ExamPeriodSpec, error) {
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("엑셀 파일 열기 실패: %w", err)
	}
	defer func() { _ = f.Close() }()
	sheets := f.GetSheetList()
	if len(sheets) == 0 {
		return nil, fmt.Errorf("엑셀 시트가 비어 있습니다")
	}
	rows, err := f.GetRows(sheets[0])
	if err != nil {
		return nil, fmt.Errorf("엑셀 행 읽기 실패: %w", err)
	}
	var out []internal_exam.ExamPeriodSpec
	for i, row := range rows {
		if i == 0 {
			continue
		}
		get := func(idx int) string {
			if idx < len(row) {
				return strings.TrimSpace(row[idx])
			}
			return ""
		}
		examDate := get(0)
		period, _ := strconv.Atoi(get(1))
		grade, _ := strconv.Atoi(get(2))
		if examDate == "" || period <= 0 || grade < 1 || grade > 3 {
			continue
		}
		modeRaw := strings.ToUpper(get(3))
		sessionMode := "EXAM"
		if strings.Contains(modeRaw, "자습") || modeRaw == "SELF_STUDY" {
			sessionMode = "SELF_STUDY"
		} else if strings.Contains(modeRaw, "정규") || modeRaw == "REGULAR_CLASS" {
			sessionMode = "REGULAR_CLASS"
		}
		subj := get(4)
		if subj == "" {
			subj = "자습"
		}
		startTime, endTime := get(5), get(6)
		dur, _ := strconv.Atoi(get(7))
		dur = internal_exam.EffectiveDurationMinutes(startTime, endTime, dur)
		var rooms []string
		for _, rm := range strings.Split(get(8), ",") {
			if t := strings.TrimSpace(rm); t != "" {
				rooms = append(rooms, t)
			}
		}
		out = append(out, internal_exam.ExamPeriodSpec{
			ExamDate:        examDate,
			Period:          period,
			Grade:           grade,
			SessionMode:     sessionMode,
			Subject:         subj,
			StartTime:       startTime,
			EndTime:         endTime,
			DurationMinutes: dur,
			ClassRooms:      rooms,
		})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("유효한 시험시간표 행이 없습니다 (시험일자·교시·학년이 필수입니다)")
	}
	return out, nil
}
