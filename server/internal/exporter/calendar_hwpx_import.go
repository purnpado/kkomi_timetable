package exporter

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// CalendarHWPXParseResult는 한글(.hwpx) 학사일정표 파싱 미리보기 결과입니다.
type CalendarHWPXParseResult struct {
	AcademicYear int                    `json:"academicYear"`
	Events       []protocol.SchoolEvent `json:"events"`
	Warnings     []string               `json:"warnings,omitempty"`
	SourceLabel  string                 `json:"sourceLabel,omitempty"` // 미리보기 창 제목에 쓸 원본 종류
}

var (
	reAcadYear   = regexp.MustCompile(`(20\d{2})\s*(?:학년도|년)`)
	reFullDate   = regexp.MustCompile(`(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*[일.]?(?:\s*[~\-–]\s*(?:(20\d{2})\s*[.\-/년]\s*)?(?:(\d{1,2})\s*[.\-/월]\s*)?(\d{1,2})\s*[일.]?)?`)
	reMonthDay   = regexp.MustCompile(`(\d{1,2})\s*(?:월|[./])\s*(\d{1,2})\s*일?(?:\s*[~\-–]\s*(?:(\d{1,2})\s*(?:월|[./])\s*)?(\d{1,2})\s*일?)?`)
	reMonthOnly  = regexp.MustCompile(`^(\d{1,2})\s*월$`)
	reDayRange   = regexp.MustCompile(`^(\d{1,2})\s*(?:\([월화수목금토일]\))?(?:\s*[~\-–]\s*(\d{1,2})\s*(?:\([월화수목금토일]\))?)?\s*일?$`)
	reWeekdayTag = regexp.MustCompile(`\([월화수목금토일]\)`)
)

// ParseCalendarEventsHWPX는 한글(.hwpx) 학사일정표 문서의 표·문단에서 학사일정 목록을 추출합니다.
func ParseCalendarEventsHWPX(raw []byte, defaultYear int, proposerName string) (CalendarHWPXParseResult, error) {
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return CalendarHWPXParseResult{}, fmt.Errorf("HWPX 파일 열기 실패 (올바른 .hwpx 파일이 아닙니다): %w", err)
	}

	var sectionFiles []*zip.File
	for _, f := range zr.File {
		low := strings.ToLower(f.Name)
		if strings.HasPrefix(low, "contents/section") && strings.HasSuffix(low, ".xml") {
			sectionFiles = append(sectionFiles, f)
		}
	}
	if len(sectionFiles) == 0 {
		return CalendarHWPXParseResult{}, fmt.Errorf("HWPX 문서 본문(Contents/section*.xml)을 찾을 수 없습니다")
	}
	sort.Slice(sectionFiles, func(i, j int) bool { return sectionFiles[i].Name < sectionFiles[j].Name })

	var tableRows [][]string
	var paragraphs []string
	for _, sf := range sectionFiles {
		rc, openErr := sf.Open()
		if openErr != nil {
			continue
		}
		xmlBytes, readErr := io.ReadAll(io.LimitReader(rc, 32<<20))
		_ = rc.Close()
		if readErr != nil {
			continue
		}
		rows, paras := extractHWPXTableRowsAndParagraphs(xmlBytes)
		tableRows = append(tableRows, rows...)
		paragraphs = append(paragraphs, paras...)
	}

	year := defaultYear
	if year < 2000 || year > 2100 {
		year = time.Now().Year()
	}
	for _, line := range paragraphs {
		if m := reAcadYear.FindStringSubmatch(line); len(m) == 2 {
			if y, convErr := strconv.Atoi(m[1]); convErr == nil && y >= 2000 && y <= 2100 {
				year = y
				break
			}
		}
	}
	for _, row := range tableRows {
		if year != defaultYear && defaultYear == 0 {
			break
		}
		for _, cell := range row {
			if m := reAcadYear.FindStringSubmatch(cell); len(m) == 2 {
				if y, convErr := strconv.Atoi(m[1]); convErr == nil && y >= 2000 && y <= 2100 {
					year = y
					break
				}
			}
		}
	}

	seen := map[string]bool{}
	var events []protocol.SchoolEvent
	addEventGrades := func(startDate, endDate, title string, grades []int) {
		t := cleanCalendarTitle(title)
		if startDate == "" || t == "" || isCalendarHeaderNoise(t) {
			return
		}
		if endDate == startDate {
			endDate = ""
		}
		key := startDate + "|" + t
		if seen[key] {
			return
		}
		seen[key] = true
		events = append(events, protocol.SchoolEvent{
			Title:        t,
			EventDate:    startDate,
			EndDate:      endDate,
			Department:   "교무부",
			LinkType:     classifyCalendarLinkType(t),
			TargetGrades: grades,
			ProposedBy:   proposerName,
			Status:       protocol.StatusStaging,
		})
	}

	addEvent := func(startDate, endDate, title string) {
		addEventGrades(startDate, endDate, title, []int{1, 2, 3})
	}

	// 0) 달력형 표("일 월 화 수 목 금 토" 머리줄, 칸마다 "14과학의날행사")는 따로 읽는다.
	gridEvents, gridUsed := parseCalendarGridRows(tableRows, year)
	for _, pair := range mergeGridEvents(gridEvents) {
		addEventGrades(pair[0].Date.Format("2006-01-02"), pair[1].Date.Format("2006-01-02"), pair[0].Title, pair[0].Grades)
	}

	// 1) 표(Table) 행에서 월/일/행사명 추출 (병합된 월 셀 상태 유지)
	curMonth := 0
	for ri, row := range tableRows {
		if gridUsed[ri] {
			continue
		}
		cells := make([]string, 0, len(row))
		for _, c := range row {
			if s := cleanCellText(c); s != "" {
				cells = append(cells, s)
			}
		}
		if len(cells) == 0 {
			continue
		}
		if m := reMonthOnly.FindStringSubmatch(cells[0]); len(m) == 2 {
			if mv, _ := strconv.Atoi(m[1]); mv >= 1 && mv <= 12 {
				curMonth = mv
			}
			cells = cells[1:]
		}
		if len(cells) == 0 {
			continue
		}
		// (a) 첫 셀에 날짜(YYYY-MM-DD / M.D / M월 D일)가 있고 뒤 셀에 행사명이 있는 형태
		if sd, ed, rest := extractDateFromText(cells[0], year, curMonth); sd != "" {
			if len(cells) >= 2 {
				addEvent(sd, ed, strings.Join(cells[1:], " "))
			} else if rest != "" {
				addEvent(sd, ed, rest)
			}
			continue
		}
		// (b) 현재 월(curMonth)이 설정된 상태에서 첫 셀이 일자(15 / 15~17)이고 다음 셀이 행사명인 형태
		if curMonth >= 1 && curMonth <= 12 && len(cells) >= 2 {
			if m := reDayRange.FindStringSubmatch(cells[0]); len(m) >= 2 {
				d1, _ := strconv.Atoi(m[1])
				d2 := 0
				if len(m) >= 3 && m[2] != "" {
					d2, _ = strconv.Atoi(m[2])
				}
				y := calendarYearForMonth(year, curMonth)
				sd := formatValidDate(y, curMonth, d1)
				ed := ""
				if d2 >= d1 {
					ed = formatValidDate(y, curMonth, d2)
				}
				if sd != "" {
					addEvent(sd, ed, strings.Join(cells[1:], " "))
					continue
				}
			}
		}
		// (c) 한 셀 안에 "3.2 입학식", "4월 15일~17일 중간고사" 등이 같이 들어있는 경우
		for _, cell := range cells {
			if sd, ed, rest := extractDateFromText(cell, year, curMonth); sd != "" && rest != "" {
				addEvent(sd, ed, rest)
			}
		}
	}

	// 2) 표 밖 문단에서도 날짜+행사명 패턴 보조 추출
	for _, line := range paragraphs {
		if sd, ed, rest := extractDateFromText(line, year, curMonth); sd != "" && rest != "" {
			addEvent(sd, ed, rest)
		}
	}

	sort.Slice(events, func(i, j int) bool {
		if events[i].EventDate != events[j].EventDate {
			return events[i].EventDate < events[j].EventDate
		}
		return events[i].Title < events[j].Title
	})

	var warnings []string
	if len(events) == 0 {
		warnings = append(warnings, "문서에서 날짜·행사명 패턴을 찾지 못했습니다. 표에 '월/일/행사명' 또는 'YYYY-MM-DD 행사명' 형식이 포함되어 있는지 확인해 주세요.")
	}
	return CalendarHWPXParseResult{
		AcademicYear: year,
		Events:       events,
		Warnings:     warnings,
		SourceLabel:  "한글(.hwpx) 학사일정",
	}, nil
}

func extractHWPXTableRowsAndParagraphs(xmlBytes []byte) ([][]string, []string) {
	dec := xml.NewDecoder(bytes.NewReader(xmlBytes))
	var rows [][]string
	var paragraphs []string

	var inTable int
	var inRow bool
	var inCell bool
	var inPara bool
	var inText bool
	var curRow []string
	var cellBuf strings.Builder
	var paraBuf strings.Builder

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "tbl":
				inTable++
			case "tr":
				if inTable > 0 {
					inRow = true
					curRow = nil
				}
			case "tc":
				if inRow {
					inCell = true
					cellBuf.Reset()
				}
			case "p":
				inPara = true
				if !inCell {
					paraBuf.Reset()
				}
			case "t":
				inText = true
			}
		case xml.CharData:
			if inText {
				txt := string(t)
				if inCell {
					cellBuf.WriteString(txt)
				} else if inPara {
					paraBuf.WriteString(txt)
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inText = false
			case "p":
				if inCell {
					cellBuf.WriteString(" ")
				} else if inPara {
					if s := cleanCellText(paraBuf.String()); s != "" {
						paragraphs = append(paragraphs, s)
					}
				}
				inPara = false
			case "tc":
				if inCell {
					curRow = append(curRow, cleanCellText(cellBuf.String()))
					inCell = false
				}
			case "tr":
				if inRow {
					if len(curRow) > 0 {
						rows = append(rows, curRow)
					}
					inRow = false
				}
			case "tbl":
				if inTable > 0 {
					inTable--
				}
			}
		}
	}
	return rows, paragraphs
}

func calendarYearForMonth(acadYear, month int) int {
	if month == 1 || month == 2 {
		return acadYear + 1
	}
	return acadYear
}

func formatValidDate(y, m, d int) string {
	if y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31 {
		return ""
	}
	dt := time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.Local)
	if int(dt.Month()) != m || dt.Day() != d {
		return ""
	}
	return dt.Format("2006-01-02")
}

func extractDateFromText(raw string, acadYear, fallbackMonth int) (startDate, endDate, rest string) {
	s := cleanCellText(reWeekdayTag.ReplaceAllString(raw, ""))
	if m := reFullDate.FindStringSubmatchIndex(s); m != nil {
		sub := reFullDate.FindStringSubmatch(s)
		y1, _ := strconv.Atoi(sub[1])
		mo1, _ := strconv.Atoi(sub[2])
		d1, _ := strconv.Atoi(sub[3])
		startDate = formatValidDate(y1, mo1, d1)
		if sub[6] != "" {
			y2 := y1
			if sub[4] != "" {
				y2, _ = strconv.Atoi(sub[4])
			}
			mo2 := mo1
			if sub[5] != "" {
				mo2, _ = strconv.Atoi(sub[5])
			}
			d2, _ := strconv.Atoi(sub[6])
			endDate = formatValidDate(y2, mo2, d2)
		}
		rest = cleanCellText(s[:m[0]] + " " + s[m[1]:])
		return startDate, endDate, rest
	}
	if m := reMonthDay.FindStringSubmatchIndex(s); m != nil {
		sub := reMonthDay.FindStringSubmatch(s)
		mo1, _ := strconv.Atoi(sub[1])
		d1, _ := strconv.Atoi(sub[2])
		if mo1 >= 1 && mo1 <= 12 && d1 >= 1 && d1 <= 31 {
			y1 := calendarYearForMonth(acadYear, mo1)
			startDate = formatValidDate(y1, mo1, d1)
			if sub[4] != "" {
				mo2 := mo1
				if sub[3] != "" {
					mo2, _ = strconv.Atoi(sub[3])
				}
				d2, _ := strconv.Atoi(sub[4])
				endDate = formatValidDate(calendarYearForMonth(acadYear, mo2), mo2, d2)
			}
			rest = cleanCellText(s[:m[0]] + " " + s[m[1]:])
			return startDate, endDate, rest
		}
	}
	_ = fallbackMonth
	return "", "", ""
}

func cleanCalendarTitle(raw string) string {
	s := reWeekdayTag.ReplaceAllString(raw, " ")
	s = strings.ReplaceAll(s, " : ", " ")
	s = strings.TrimLeft(s, ":-·•()[]~ ")
	s = cleanCellText(s)
	if len([]rune(s)) > 80 {
		s = string([]rune(s)[:80])
	}
	return s
}

func isCalendarHeaderNoise(title string) bool {
	for _, kw := range []string{"학사일정", "행사명", "주요행사", "비고", "월별", "일자"} {
		if title == kw {
			return true
		}
	}
	return len([]rune(title)) < 2
}

func classifyCalendarLinkType(title string) protocol.EventLinkType {
	for _, kw := range []string{"방학식", "개학식", "종업식"} { // "방학"이 들어가도 수업하는 날
		if strings.Contains(title, kw) {
			return protocol.EventLinkClassBlock
		}
	}
	for _, kw := range []string{"공휴일", "휴업일", "재량휴업", "개교기념일", "어린이날", "현충일", "광복절", "개천절", "한글날", "추석", "설날", "성탄절", "대체공휴일", "방학"} {
		if strings.Contains(title, kw) {
			return protocol.EventLinkHoliday
		}
	}
	for _, kw := range []string{"지필", "중간고사", "기말고사", "회고사", "수학여행", "수련", "체험학습", "체육대회", "축제", "입학식", "졸업식"} {
		if strings.Contains(title, kw) {
			return protocol.EventLinkClassBlock
		}
	}
	return protocol.EventLinkSimpleNotice
}
