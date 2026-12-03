package exporter

import (
	"bytes"
	"fmt"
	"html"
	"sort"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

var koreanWeekdays = []string{"일", "월", "화", "수", "목", "금", "토"}

// ResolveWeekRange는 기준일(YYYY-MM-DD)이 속한 주의 월요일~토요일 날짜 구간을 반환합니다.
func ResolveWeekRange(baseDate string) (time.Time, time.Time) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(baseDate))
	if err != nil {
		now := time.Now()
		t = time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	}
	wd := int(t.Weekday()) // 0=일, 1=월 ... 6=토
	offset := wd - 1
	if wd == 0 {
		offset = 6
	}
	mon := t.AddDate(0, 0, -offset)
	sat := mon.AddDate(0, 0, 5)
	return mon, sat
}

// ResolveMonthRange는 기준월(YYYY-MM)의 1일~말일 구간을 반환합니다.
func ResolveMonthRange(baseMonth string) (time.Time, time.Time) {
	t, err := time.Parse("2006-01", strings.TrimSpace(baseMonth))
	if err != nil {
		now := time.Now()
		t = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	}
	first := time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.Local)
	last := first.AddDate(0, 1, -1)
	return first, last
}

// FilterPublicScheduleEvents는 근무상황(교사 출장)과 반려 행사를 제외하고
// 지정 기간 [startYMD, endYMD]에 해당하는 순수 학교 행사만 필터·정렬합니다.
func FilterPublicScheduleEvents(events []protocol.SchoolEvent, startYMD, endYMD string) []protocol.SchoolEvent {
	var out []protocol.SchoolEvent
	for _, ev := range events {
		if ev.LinkType == protocol.EventLinkTeacherTrip {
			continue
		}
		if ev.Status == protocol.StatusRejected {
			continue
		}
		evStart := strings.TrimSpace(ev.EventDate)
		if evStart == "" {
			continue
		}
		evEnd := strings.TrimSpace(ev.EndDate)
		if evEnd == "" || evEnd < evStart {
			evEnd = evStart
		}
		if startYMD != "" && evEnd < startYMD {
			continue
		}
		if endYMD != "" && evStart > endYMD {
			continue
		}
		out = append(out, ev)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].EventDate != out[j].EventDate {
			return out[i].EventDate < out[j].EventDate
		}
		if out[i].StartPeriod != out[j].StartPeriod {
			return out[i].StartPeriod < out[j].StartPeriod
		}
		if out[i].Department != out[j].Department {
			return out[i].Department < out[j].Department
		}
		return out[i].Title < out[j].Title
	})
	return out
}

func eventOccursOnDate(ev protocol.SchoolEvent, ymd string) bool {
	s := strings.TrimSpace(ev.EventDate)
	e := strings.TrimSpace(ev.EndDate)
	if e == "" || e < s {
		e = s
	}
	return s <= ymd && ymd <= e
}

func formatEventPeriodText(ev protocol.SchoolEvent) string {
	if ev.StartPeriod <= 0 {
		return "종일"
	}
	if ev.EndPeriod > ev.StartPeriod {
		return fmt.Sprintf("%d~%d교시", ev.StartPeriod, ev.EndPeriod)
	}
	return fmt.Sprintf("%d교시", ev.StartPeriod)
}

func formatEventTargetText(ev protocol.SchoolEvent) string {
	var parts []string
	if len(ev.TargetGrades) > 0 {
		gs := make([]string, 0, len(ev.TargetGrades))
		for _, g := range ev.TargetGrades {
			gs = append(gs, fmt.Sprintf("%d학년", g))
		}
		parts = append(parts, strings.Join(gs, ","))
	}
	if len(ev.TargetClasses) > 0 {
		parts = append(parts, strings.Join(ev.TargetClasses, ","))
	}
	if len(parts) == 0 {
		return "전교생"
	}
	return strings.Join(parts, " / ")
}

func formatDateWithWeekday(t time.Time) string {
	return fmt.Sprintf("%02d/%02d(%s)", int(t.Month()), t.Day(), koreanWeekdays[t.Weekday()])
}

func buildDayScheduleRows(events []protocol.SchoolEvent, start, end time.Time, includeEmptyWeekdays bool) [][]string {
	var rows [][]string
	for cur := start; !cur.After(end); cur = cur.AddDate(0, 0, 1) {
		ymd := cur.Format("2006-01-02")
		dayLabel := formatDateWithWeekday(cur)
		var dayEvents []protocol.SchoolEvent
		for _, ev := range events {
			if eventOccursOnDate(ev, ymd) {
				dayEvents = append(dayEvents, ev)
			}
		}
		if len(dayEvents) == 0 {
			if includeEmptyWeekdays && cur.Weekday() >= time.Monday && cur.Weekday() <= time.Friday {
				rows = append(rows, []string{dayLabel, "-", "예정 행사 없음", "-", "-", "-", "-"})
			}
			continue
		}
		for _, ev := range dayEvents {
			loc := strings.TrimSpace(ev.Location)
			if loc == "" {
				loc = "-"
			}
			dept := strings.TrimSpace(ev.Department)
			if dept == "" {
				dept = "-"
			}
			mgr := strings.TrimSpace(ev.ManagerName)
			if mgr == "" {
				mgr = "-"
			}
			rows = append(rows, []string{
				dayLabel,
				formatEventPeriodText(ev),
				ev.Title,
				formatEventTargetText(ev),
				loc,
				dept,
				mgr,
			})
		}
	}
	return rows
}

var scheduleDayHeaders = []string{"일자(요일)", "교시", "행사명", "대상", "장소", "주관부서", "담당자"}

// BuildWeeklyDayHWPXData는 표준 A(주중 요일별 행사표) 한글(.hwpx) 데이터를 생성합니다.
func BuildWeeklyDayHWPXData(schoolName, baseDate string, events []protocol.SchoolEvent) (HWPXDocumentData, string) {
	mon, sat := ResolveWeekRange(baseDate)
	filtered := FilterPublicScheduleEvents(events, mon.Format("2006-01-02"), sat.Format("2006-01-02"))
	periodText := fmt.Sprintf("%s ~ %s (근무상황 제외)", mon.Format("2006.01.02"), sat.Format("2006.01.02"))
	rows := buildDayScheduleRows(filtered, mon, sat, true)
	data := HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   "주중 행사표 (요일별)",
		PeriodText: periodText,
		Headers:    scheduleDayHeaders,
		Rows:       rows,
	}
	fileName := fmt.Sprintf("주중행사표_요일별_%s.hwpx", mon.Format("2006-01-02"))
	return data, fileName
}

// BuildWeeklyDayPrintHTML은 표준 A(주중 요일별 행사표) 인쇄/PDF용 HTML을 생성합니다.
func BuildWeeklyDayPrintHTML(schoolName, baseDate string, events []protocol.SchoolEvent) string {
	mon, sat := ResolveWeekRange(baseDate)
	filtered := FilterPublicScheduleEvents(events, mon.Format("2006-01-02"), sat.Format("2006-01-02"))
	rows := buildDayScheduleRows(filtered, mon, sat, true)
	title := fmt.Sprintf("[%s] 주중 행사표 (%s ~ %s)", schoolName, mon.Format("2006.01.02"), sat.Format("2006.01.02"))
	return BuildHighContrastPrintHTML(title, scheduleDayHeaders, rows)
}

// BuildWeeklyDayXLSX는 표준 A(주중 요일별 행사표) 엑셀(.xlsx) 바이트를 생성합니다.
func BuildWeeklyDayXLSX(schoolName, baseDate string, events []protocol.SchoolEvent) ([]byte, string, error) {
	mon, sat := ResolveWeekRange(baseDate)
	filtered := FilterPublicScheduleEvents(events, mon.Format("2006-01-02"), sat.Format("2006-01-02"))
	rows := buildDayScheduleRows(filtered, mon, sat, true)
	title := fmt.Sprintf("[%s] 주중 행사표 (%s ~ %s)", schoolName, mon.Format("2006.01.02"), sat.Format("2006.01.02"))
	raw, err := buildScheduleTableXLSX("주중행사표", title, scheduleDayHeaders, rows, []float64{13, 11, 28, 16, 16, 14, 12})
	fileName := fmt.Sprintf("주중행사표_요일별_%s.xlsx", mon.Format("2006-01-02"))
	return raw, fileName, err
}

func buildDeptWeekMatrix(events []protocol.SchoolEvent, mon, sat time.Time, schoolDepts []string) ([]string, [][]string) {
	headers := []string{"주관부서"}
	days := make([]time.Time, 0, 6)
	for cur := mon; !cur.After(sat); cur = cur.AddDate(0, 0, 1) {
		days = append(days, cur)
		headers = append(headers, formatDateWithWeekday(cur))
	}

	deptOrder := make([]string, 0, len(schoolDepts)+4)
	seen := map[string]bool{}
	for _, d := range schoolDepts {
		d = strings.TrimSpace(d)
		if d != "" && !seen[d] {
			seen[d] = true
			deptOrder = append(deptOrder, d)
		}
	}
	for _, ev := range events {
		d := strings.TrimSpace(ev.Department)
		if d == "" {
			d = "기타"
		}
		if !seen[d] {
			seen[d] = true
			deptOrder = append(deptOrder, d)
		}
	}

	var rows [][]string
	for _, dept := range deptOrder {
		row := make([]string, len(days)+1)
		row[0] = dept
		hasAny := false
		for idx, day := range days {
			ymd := day.Format("2006-01-02")
			var items []string
			for _, ev := range events {
				evDept := strings.TrimSpace(ev.Department)
				if evDept == "" {
					evDept = "기타"
				}
				if evDept == dept && eventOccursOnDate(ev, ymd) {
					hasAny = true
					p := formatEventPeriodText(ev)
					item := fmt.Sprintf("[%s] %s", p, ev.Title)
					if loc := strings.TrimSpace(ev.Location); loc != "" {
						item += fmt.Sprintf(" (%s)", loc)
					}
					items = append(items, item)
				}
			}
			row[idx+1] = strings.Join(items, "\n")
		}
		if hasAny {
			rows = append(rows, row)
		}
	}
	if len(rows) == 0 {
		empty := make([]string, len(days)+1)
		empty[0] = "예정 행사 없음"
		for i := 1; i < len(empty); i++ {
			empty[i] = "-"
		}
		rows = append(rows, empty)
	}
	return headers, rows
}

// BuildWeeklyDeptHWPXData는 표준 B(주중 부서×요일 매트릭스 행사표) 한글(.hwpx) 데이터를 생성합니다.
func BuildWeeklyDeptHWPXData(schoolName, baseDate string, events []protocol.SchoolEvent, schoolDepts []string) (HWPXDocumentData, string) {
	mon, sat := ResolveWeekRange(baseDate)
	filtered := FilterPublicScheduleEvents(events, mon.Format("2006-01-02"), sat.Format("2006-01-02"))
	headers, rows := buildDeptWeekMatrix(filtered, mon, sat, schoolDepts)
	data := HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   "주중 행사표 (부서별×요일별)",
		PeriodText: fmt.Sprintf("%s ~ %s (근무상황 제외)", mon.Format("2006.01.02"), sat.Format("2006.01.02")),
		Headers:    headers,
		Rows:       rows,
	}
	fileName := fmt.Sprintf("주중행사표_부서별_%s.hwpx", mon.Format("2006-01-02"))
	return data, fileName
}

// BuildWeeklyDeptPrintHTML은 표준 B(주중 부서×요일 매트릭스 행사표) A4 가로 인쇄/PDF용 HTML을 생성합니다.
func BuildWeeklyDeptPrintHTML(schoolName, baseDate string, events []protocol.SchoolEvent, schoolDepts []string) string {
	mon, sat := ResolveWeekRange(baseDate)
	filtered := FilterPublicScheduleEvents(events, mon.Format("2006-01-02"), sat.Format("2006-01-02"))
	headers, rows := buildDeptWeekMatrix(filtered, mon, sat, schoolDepts)
	title := fmt.Sprintf("[%s] 주중 행사표 — 부서×요일 (%s ~ %s)", schoolName, mon.Format("2006.01.02"), sat.Format("2006.01.02"))
	var sb strings.Builder
	sb.WriteString(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>`)
	sb.WriteString(html.EscapeString(title))
	sb.WriteString(`</title><style>@page{size:A4 landscape;margin:10mm}body{font-family:"Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#000;background:#fff;margin:0;padding:14px}h1{font-size:19px;border-bottom:3px solid #000;padding-bottom:6px;margin:0 0 8px}.meta{font-size:12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center}.btn{font-size:12px;padding:5px 12px;border:1.5px solid #000;background:#000;color:#fff;border-radius:4px;cursor:pointer;font-weight:700}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11.5px}th,td{border:1.2px solid #000;padding:6px 7px;vertical-align:top;word-break:keep-all}th{background:#111;color:#fff;text-align:center;font-weight:700}td.dept{background:#f3f4f6;font-weight:700;text-align:center;vertical-align:middle;width:11%}.cell-item{margin-bottom:3px;line-height:1.35}@media print{.no-print{display:none!important}body{padding:0}}</style></head><body>`)
	sb.WriteString(fmt.Sprintf(`<h1>%s</h1>`, html.EscapeString(title)))
	sb.WriteString(fmt.Sprintf(`<div class="meta"><span>출력 일시: %s (근무상황 제외)</span><span>[담당] _______  [부장] _______  [교감] _______  [교장] _______</span><button class="btn no-print" onclick="window.print()">인쇄 / PDF 저장</button></div>`, time.Now().Format("2006-01-02 15:04")))
	sb.WriteString(`<table><thead><tr>`)
	for _, h := range headers {
		sb.WriteString(fmt.Sprintf(`<th>%s</th>`, html.EscapeString(h)))
	}
	sb.WriteString(`</tr></thead><tbody>`)
	for _, row := range rows {
		sb.WriteString(`<tr>`)
		for i, cell := range row {
			if i == 0 {
				sb.WriteString(fmt.Sprintf(`<td class="dept">%s</td>`, html.EscapeString(cell)))
				continue
			}
			if strings.TrimSpace(cell) == "" {
				sb.WriteString(`<td></td>`)
				continue
			}
			lines := strings.Split(cell, "\n")
			sb.WriteString(`<td>`)
			for _, ln := range lines {
				sb.WriteString(fmt.Sprintf(`<div class="cell-item">• %s</div>`, html.EscapeString(ln)))
			}
			sb.WriteString(`</td>`)
		}
		sb.WriteString(`</tr>`)
	}
	sb.WriteString(`</tbody></table></body></html>`)
	return sb.String()
}

// BuildMonthlyHWPXData는 표준 C(월중 행사표) 한글(.hwpx) 데이터를 생성합니다.
func BuildMonthlyHWPXData(schoolName, baseMonth string, events []protocol.SchoolEvent) (HWPXDocumentData, string) {
	first, last := ResolveMonthRange(baseMonth)
	filtered := FilterPublicScheduleEvents(events, first.Format("2006-01-02"), last.Format("2006-01-02"))
	rows := buildDayScheduleRows(filtered, first, last, false)
	if len(rows) == 0 {
		rows = [][]string{{"-", "-", "해당 월에 등록된 행사가 없습니다.", "-", "-", "-", "-"}}
	}
	ymLabel := fmt.Sprintf("%d년 %02d월", first.Year(), int(first.Month()))
	data := HWPXDocumentData{
		SchoolName: schoolName,
		DocTitle:   fmt.Sprintf("%s 월중 행사표", ymLabel),
		PeriodText: fmt.Sprintf("%s ~ %s (근무상황 제외)", first.Format("2006.01.02"), last.Format("2006.01.02")),
		Headers:    scheduleDayHeaders,
		Rows:       rows,
	}
	fileName := fmt.Sprintf("월중행사표_%s.hwpx", first.Format("2006-01"))
	return data, fileName
}

// BuildMonthlyXLSX는 표준 C(월중 행사표) 엑셀(.xlsx) 바이트를 생성합니다.
func BuildMonthlyXLSX(schoolName, baseMonth string, events []protocol.SchoolEvent) ([]byte, string, error) {
	first, last := ResolveMonthRange(baseMonth)
	filtered := FilterPublicScheduleEvents(events, first.Format("2006-01-02"), last.Format("2006-01-02"))
	rows := buildDayScheduleRows(filtered, first, last, false)
	title := fmt.Sprintf("[%s] %d년 %02d월 월중 행사표", schoolName, first.Year(), int(first.Month()))
	raw, err := buildScheduleTableXLSX("월중행사표", title, scheduleDayHeaders, rows, []float64{13, 11, 28, 16, 16, 14, 12})
	fileName := fmt.Sprintf("월중행사표_%s.xlsx", first.Format("2006-01"))
	return raw, fileName, err
}

// BuildMonthlyCalendarPrintHTML은 표준 C(월중 행사표 A4 가로 1장 달력형) 인쇄/PDF용 HTML을 생성합니다.
func BuildMonthlyCalendarPrintHTML(schoolName, baseMonth string, events []protocol.SchoolEvent) string {
	first, last := ResolveMonthRange(baseMonth)
	filtered := FilterPublicScheduleEvents(events, first.Format("2006-01-02"), last.Format("2006-01-02"))
	title := fmt.Sprintf("[%s] %d년 %02d월 월중 행사표", schoolName, first.Year(), int(first.Month()))

	startPad := int(first.Weekday())
	totalDays := last.Day()
	totalCells := startPad + totalDays
	weeks := (totalCells + 6) / 7

	var sb strings.Builder
	sb.WriteString(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>`)
	sb.WriteString(html.EscapeString(title))
	sb.WriteString(`</title><style>@page{size:A4 landscape;margin:8mm}body{font-family:"Malgun Gothic","Apple SD Gothic Neo",sans-serif;color:#111;background:#fff;margin:0;padding:12px}h1{font-size:18px;border-bottom:2.5px solid #111;padding-bottom:5px;margin:0 0 6px}.meta{font-size:11.5px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center}.btn{font-size:12px;padding:4px 12px;border:1.5px solid #111;background:#111;color:#fff;border-radius:4px;cursor:pointer;font-weight:700}table.cal{width:100%;border-collapse:collapse;table-layout:fixed}table.cal th{border:1.2px solid #222;background:#1e293b;color:#fff;font-size:12px;padding:5px;text-align:center}table.cal th.sun{background:#991b1b}table.cal th.sat{background:#1d4ed8}table.cal td{border:1px solid #334155;vertical-align:top;padding:4px 5px;height:102px}table.cal td.empty{background:#f8fafc}.day-num{font-size:12px;font-weight:800;margin-bottom:3px}.day-num.sun{color:#b91c1c}.day-num.sat{color:#1d4ed8}.ev{font-size:10.5px;line-height:1.3;margin-bottom:2px;padding:1px 3px;border-left:2.5px solid #334155;background:#f8fafc;word-break:keep-all}.ev.holiday{border-left-color:#dc2626;background:#fef2f2;color:#991b1b;font-weight:700}.ev .sub{color:#475569;font-size:9.5px}@media print{.no-print{display:none!important}body{padding:0}}</style></head><body>`)
	sb.WriteString(fmt.Sprintf(`<h1>%s</h1>`, html.EscapeString(title)))
	sb.WriteString(fmt.Sprintf(`<div class="meta"><span>기간: %s ~ %s (근무상황 제외)</span><span>[담당] _______  [부장] _______  [교감] _______  [교장] _______</span><button class="btn no-print" onclick="window.print()">인쇄 / PDF 저장</button></div>`, first.Format("2006.01.02"), last.Format("2006.01.02")))
	sb.WriteString(`<table class="cal"><thead><tr><th class="sun">일</th><th>월</th><th>화</th><th>수</th><th>목</th><th>금</th><th class="sat">토</th></tr></thead><tbody>`)

	for w := 0; w < weeks; w++ {
		sb.WriteString(`<tr>`)
		for col := 0; col < 7; col++ {
			cellIdx := w*7 + col
			dayNum := cellIdx - startPad + 1
			if dayNum < 1 || dayNum > totalDays {
				sb.WriteString(`<td class="empty"></td>`)
				continue
			}
			cur := time.Date(first.Year(), first.Month(), dayNum, 0, 0, 0, 0, time.Local)
			ymd := cur.Format("2006-01-02")
			numCls := "day-num"
			if col == 0 {
				numCls += " sun"
			} else if col == 6 {
				numCls += " sat"
			}
			sb.WriteString(fmt.Sprintf(`<td><div class="%s">%d</div>`, numCls, dayNum))
			for _, ev := range filtered {
				if !eventOccursOnDate(ev, ymd) {
					continue
				}
				evCls := "ev"
				if ev.LinkType == protocol.EventLinkHoliday {
					evCls += " holiday"
				}
				meta := ""
				if ev.StartPeriod > 0 {
					meta = formatEventPeriodText(ev) + " "
				}
				deptTag := ""
				if d := strings.TrimSpace(ev.Department); d != "" {
					deptTag = fmt.Sprintf(` <span class="sub">(%s)</span>`, html.EscapeString(d))
				}
				sb.WriteString(fmt.Sprintf(`<div class="%s">%s%s%s</div>`, evCls, html.EscapeString(meta), html.EscapeString(ev.Title), deptTag))
			}
			sb.WriteString(`</td>`)
		}
		sb.WriteString(`</tr>`)
	}
	sb.WriteString(`</tbody></table></body></html>`)
	return sb.String()
}

func buildScheduleTableXLSX(sheet, title string, headers []string, rows [][]string, widths []float64) ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	idx, err := f.NewSheet(sheet)
	if err != nil {
		return nil, err
	}
	f.SetActiveSheet(idx)
	_ = f.DeleteSheet("Sheet1")

	hStyle := newHeaderCellStyle(f)
	bStyle := newBodyCellStyle(f)
	_ = f.SetCellValue(sheet, "A1", title)
	for col, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(col+1, 2)
		_ = f.SetCellValue(sheet, cell, h)
		_ = f.SetCellStyle(sheet, cell, cell, hStyle)
	}
	applyColumnWidths(f, sheet, widths)

	for rIdx, row := range rows {
		excelRow := rIdx + 3
		for cIdx := range headers {
			val := ""
			if cIdx < len(row) {
				val = row[cIdx]
			}
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, excelRow)
			_ = f.SetCellValue(sheet, cell, val)
			_ = f.SetCellStyle(sheet, cell, cell, bStyle)
		}
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
