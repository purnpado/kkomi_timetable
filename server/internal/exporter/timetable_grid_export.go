package exporter

import (
	"bytes"
	"fmt"
	"sort"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

func sanitizeSheetName(name string) string {
	replacer := strings.NewReplacer(":", "", "\\", "", "/", "-", "?", "", "*", "", "[", "(", "]", ")")
	s := strings.TrimSpace(replacer.Replace(name))
	if s == "" {
		return "시간표"
	}
	r := []rune(s)
	if len(r) > 28 {
		return string(r[:28])
	}
	return s
}

func teacherNameMap(teachers []protocol.Teacher) map[string]string {
	m := make(map[string]string, len(teachers))
	for _, t := range teachers {
		m[t.ID] = t.Name
	}
	return m
}

func maxPeriodInCells(cells []protocol.TimetableCell) int {
	maxP := 6
	for _, c := range cells {
		if c.Period > maxP && c.Period <= 8 {
			maxP = c.Period
		}
	}
	return maxP
}

func writeGridSheet(f *excelize.File, sheet, title, subtitle string, maxP int, grid map[int]map[int]string, hStyle, bStyle int) {
	_ = f.SetCellValue(sheet, "A1", title)
	_ = f.SetCellValue(sheet, "A2", subtitle)
	headers := []string{"교시", "월", "화", "수", "목", "금"}
	for idx, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(idx+1, 3)
		_ = f.SetCellValue(sheet, cell, h)
		_ = f.SetCellStyle(sheet, cell, cell, hStyle)
	}
	for p := 1; p <= maxP; p++ {
		row := p + 3
		c0, _ := excelize.CoordinatesToCellName(1, row)
		_ = f.SetCellValue(sheet, c0, fmt.Sprintf("%d교시", p))
		_ = f.SetCellStyle(sheet, c0, c0, hStyle)
		for d := 1; d <= 5; d++ {
			cell, _ := excelize.CoordinatesToCellName(d+1, row)
			val := ""
			if grid[d] != nil {
				val = grid[d][p]
			}
			_ = f.SetCellValue(sheet, cell, val)
			_ = f.SetCellStyle(sheet, cell, cell, bStyle)
		}
		_ = f.SetRowHeight(sheet, row, 28)
	}
	applyColumnWidths(f, sheet, []float64{9, 18, 18, 18, 18, 18})
}

// BuildClassTimetableXLSX는 학급별 시간표(단일 학급 또는 전 학급 시트별)를 엑셀(.xlsx)로 생성합니다.
func BuildClassTimetableXLSX(schoolName, periodLabel, targetClass string, cells []protocol.TimetableCell, teachers []protocol.Teacher) ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	hStyle := newHeaderCellStyle(f)
	bStyle := newBodyCellStyle(f)
	tNames := teacherNameMap(teachers)
	maxP := maxPeriodInCells(cells)

	classSet := make(map[string]bool)
	byClass := make(map[string]map[int]map[int]string)
	for _, c := range cells {
		if targetClass != "" && c.ClassName != targetClass {
			continue
		}
		classSet[c.ClassName] = true
		if byClass[c.ClassName] == nil {
			byClass[c.ClassName] = make(map[int]map[int]string)
		}
		if byClass[c.ClassName][c.DayOfWeek] == nil {
			byClass[c.ClassName][c.DayOfWeek] = make(map[int]string)
		}
		tName := tNames[c.TeacherID]
		label := c.Subject
		if tName != "" {
			label = fmt.Sprintf("%s (%s)", c.Subject, tName)
		}
		label += uncertainLessonSuffix(c)
		if c.Room != "" && c.Room != c.ClassName+"교실" {
			label += "\n" + c.Room
		}
		if prev := byClass[c.ClassName][c.DayOfWeek][c.Period]; prev != "" {
			byClass[c.ClassName][c.DayOfWeek][c.Period] = prev + " / " + label
		} else {
			byClass[c.ClassName][c.DayOfWeek][c.Period] = label
		}
	}
	if targetClass != "" && !classSet[targetClass] {
		classSet[targetClass] = true
	}
	classes := make([]string, 0, len(classSet))
	for cls := range classSet {
		classes = append(classes, cls)
	}
	sort.Strings(classes)
	if len(classes) == 0 {
		classes = []string{"시간표없음"}
	}

	for i, cls := range classes {
		sheet := sanitizeSheetName(cls + "반")
		if i == 0 {
			f.SetSheetName("Sheet1", sheet)
		} else {
			_, _ = f.NewSheet(sheet)
		}
		title := fmt.Sprintf("[%s] %s반 시간표", schoolName, cls)
		writeGridSheet(f, sheet, title, periodLabel, maxP, byClass[cls], hStyle, bStyle)
	}
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// BuildTeacherTimetableXLSX는 교사 개인별 시간표(단일 교사 또는 전 교사 시트별)를 엑셀(.xlsx)로 생성합니다.
func BuildTeacherTimetableXLSX(schoolName, periodLabel, targetTeacherID string, cells []protocol.TimetableCell, teachers []protocol.Teacher) ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	hStyle := newHeaderCellStyle(f)
	bStyle := newBodyCellStyle(f)
	maxP := maxPeriodInCells(cells)

	var targets []protocol.Teacher
	for _, t := range teachers {
		if protocol.IsSystemAdminAccount(t) || t.IsParentHonorary {
			continue
		}
		if targetTeacherID != "" && t.ID != targetTeacherID {
			continue
		}
		targets = append(targets, t)
	}
	sort.Slice(targets, func(i, j int) bool { return targets[i].Name < targets[j].Name })

	byTeacher := make(map[string]map[int]map[int]string)
	for _, c := range cells {
		for _, tid := range protocol.AllCellTeachers(c) {
			if targetTeacherID != "" && tid != targetTeacherID {
				continue
			}
			if byTeacher[tid] == nil {
				byTeacher[tid] = make(map[int]map[int]string)
			}
			if byTeacher[tid][c.DayOfWeek] == nil {
				byTeacher[tid][c.DayOfWeek] = make(map[int]string)
			}
			label := fmt.Sprintf("%s %s%s", c.ClassName, c.Subject, uncertainLessonSuffix(c))
			if c.Room != "" && c.Room != c.ClassName+"교실" {
				label += "\n" + c.Room
			}
			if prev := byTeacher[tid][c.DayOfWeek][c.Period]; prev != "" {
				byTeacher[tid][c.DayOfWeek][c.Period] = prev + " / " + label
			} else {
				byTeacher[tid][c.DayOfWeek][c.Period] = label
			}
		}
	}
	if len(targets) == 0 {
		targets = []protocol.Teacher{{ID: "", Name: "교사없음"}}
	}

	usedSheets := make(map[string]int)
	for i, t := range targets {
		base := sanitizeSheetName(t.Name)
		usedSheets[base]++
		sheet := base
		if usedSheets[base] > 1 {
			sheet = sanitizeSheetName(fmt.Sprintf("%s_%d", base, usedSheets[base]))
		}
		if i == 0 {
			f.SetSheetName("Sheet1", sheet)
		} else {
			_, _ = f.NewSheet(sheet)
		}
		title := fmt.Sprintf("[%s] %s 선생님 개인 시간표 (%s)", schoolName, t.Name, t.Subject)
		writeGridSheet(f, sheet, title, periodLabel, maxP, byTeacher[t.ID], hStyle, bStyle)
	}
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// BuildClassTimetableHWPXData는 단일 학급(또는 대표 학급) 시간표를 한글(.hwpx) 표 데이터로 생성합니다.
func BuildClassTimetableHWPXData(schoolName, periodLabel, targetClass string, cells []protocol.TimetableCell, teachers []protocol.Teacher) HWPXDocumentData {
	tNames := teacherNameMap(teachers)
	maxP := maxPeriodInCells(cells)
	if targetClass == "" {
		for _, c := range cells {
			if targetClass == "" || c.ClassName < targetClass {
				targetClass = c.ClassName
			}
		}
	}
	grid := make(map[int]map[int]string)
	for _, c := range cells {
		if c.ClassName != targetClass {
			continue
		}
		if grid[c.DayOfWeek] == nil {
			grid[c.DayOfWeek] = make(map[int]string)
		}
		entry := c.Subject
		if tn := tNames[c.TeacherID]; tn != "" {
			entry += "(" + tn + ")"
		}
		entry += uncertainLessonSuffix(c)
		if prev := grid[c.DayOfWeek][c.Period]; prev != "" {
			grid[c.DayOfWeek][c.Period] = prev + "/" + entry
		} else {
			grid[c.DayOfWeek][c.Period] = entry
		}
	}
	rows := make([][]string, 0, maxP)
	for p := 1; p <= maxP; p++ {
		row := []string{fmt.Sprintf("%d교시", p)}
		for d := 1; d <= 5; d++ {
			v := "-"
			if grid[d] != nil && grid[d][p] != "" {
				v = grid[d][p]
			}
			row = append(row, v)
		}
		rows = append(rows, row)
	}
	return HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   fmt.Sprintf("%s반 주간 시간표", targetClass),
		PeriodText: periodLabel,
		Headers:    []string{"교시", "월", "화", "수", "목", "금"},
		Rows:       rows,
	}
}

// BuildTeacherTimetableHWPXData는 교사 1명의 개인 시간표를 한글(.hwpx) 표 데이터로 생성합니다.
func BuildTeacherTimetableHWPXData(schoolName, periodLabel, targetTeacherID string, cells []protocol.TimetableCell, teachers []protocol.Teacher) HWPXDocumentData {
	maxP := maxPeriodInCells(cells)
	var target protocol.Teacher
	for _, t := range teachers {
		if t.ID == targetTeacherID {
			target = t
			break
		}
	}
	grid := make(map[int]map[int]string)
	totalHours := 0
	for _, c := range cells {
		matched := false
		for _, tid := range protocol.AllCellTeachers(c) {
			if tid == targetTeacherID {
				matched = true
				break
			}
		}
		if !matched {
			continue
		}
		if protocol.CellCountsAsLesson(c) { // 실시 여부 미확정·미실시 확인 수업은 합계에서 뺍니다
			totalHours++
		}
		if grid[c.DayOfWeek] == nil {
			grid[c.DayOfWeek] = make(map[int]string)
		}
		entry := fmt.Sprintf("%s %s%s", c.ClassName, c.Subject, uncertainLessonSuffix(c))
		if prev := grid[c.DayOfWeek][c.Period]; prev != "" {
			grid[c.DayOfWeek][c.Period] = prev + "/" + entry
		} else {
			grid[c.DayOfWeek][c.Period] = entry
		}
	}
	rows := make([][]string, 0, maxP)
	for p := 1; p <= maxP; p++ {
		row := []string{fmt.Sprintf("%d교시", p)}
		for d := 1; d <= 5; d++ {
			v := "-"
			if grid[d] != nil && grid[d][p] != "" {
				v = grid[d][p]
			}
			row = append(row, v)
		}
		rows = append(rows, row)
	}
	nameText := target.Name
	if nameText == "" {
		nameText = targetTeacherID
	}
	return HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   fmt.Sprintf("%s 선생님 개인 시간표 (%s · 주 %d시간)", nameText, target.Subject, totalHours),
		PeriodText: periodLabel,
		Headers:    []string{"교시", "월", "화", "수", "목", "금"},
		Rows:       rows,
	}
}
