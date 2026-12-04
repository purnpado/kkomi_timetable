package exporter

import (
	"bytes"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

// 창의적 체험활동 운영계획 엑셀(2026-12-04 사용자 요청 "창체 운영계획이 주중계획에 들어가면 좋겠다, 학교마다 형태는 다를 수 있다").
// 머리줄에서 "날짜"·"내용" 칸 위치를 찾아 읽으므로 칸 순서가 학교마다 달라도 된다.
// 있으면 쓰는 칸: 월(병합 "3월"), 요일, 교시("7교시", "6~7교시", "1-3교시"), 학년별 시간 칸("1학년" 아래 자/동/봉/진).
// 시간 칸에 숫자가 있는 학년만 대상 학년으로 잡고, 학년 칸이 없으면 1·2·3학년 전체로 본다.

const activityDepartment = "창의적체험활동"

var (
	reActivityPeriod = regexp.MustCompile(`(\d{1,2})\s*(?:교시)?\s*(?:[~\-–]\s*(\d{1,2}))?\s*교시`)
	reActivityMonth  = regexp.MustCompile(`^(\d{1,2})\s*월?$`)
	reActivityGrade  = regexp.MustCompile(`^([1-3])\s*학년$`)
	reActivityTotal  = regexp.MustCompile(`(학기|학년도)\s*계$|^계$|^합계$|소계`)
	activityAreas    = map[string]string{"자": "자율", "동": "동아리", "봉": "봉사", "진": "진로"}
)

type activityColumns struct {
	month, day, weekday, period, content int
	grades                               map[int][2]int // 학년 → [시작 칸, 끝 칸]
	areaRow                              []string       // 자/동(스)/봉/진 줄
}

func findActivityColumns(rows [][]string) (activityColumns, int, bool) {
	for ri, row := range rows {
		cols := activityColumns{month: -1, day: -1, weekday: -1, period: -1, content: -1, grades: map[int][2]int{}}
		for ci, raw := range row {
			switch c := strings.ReplaceAll(strings.TrimSpace(raw), " ", ""); {
			case c == "월" && cols.month < 0:
				cols.month = ci
			case (c == "날짜" || c == "일자" || c == "일") && cols.day < 0:
				cols.day = ci
			case c == "요일":
				cols.weekday = ci
			case c == "교시" || c == "시간(교시)":
				cols.period = ci
			case (c == "내용" || c == "활동내용" || c == "행사내용" || c == "주제" || c == "활동명") && cols.content < 0:
				cols.content = ci
			}
		}
		if cols.day < 0 || cols.content < 0 {
			continue
		}
		// 머리줄 아래 몇 줄에서 "1학년" 칸과 영역 줄(자/동/봉/진)을 찾는다.
		dataStart := ri + 1
		var starts []int
		var startGrades []int
		for k := ri; k < len(rows) && k <= ri+5; k++ {
			found := false
			for ci, raw := range rows[k] {
				if m := reActivityGrade.FindStringSubmatch(strings.TrimSpace(raw)); m != nil && ci > cols.content {
					g, _ := strconv.Atoi(m[1])
					starts, startGrades, found = append(starts, ci), append(startGrades, g), true
				}
			}
			if found {
				dataStart = k + 1
				break
			}
		}
		for k := dataStart; k < len(rows) && k <= ri+6; k++ {
			if isActivityAreaRow(rows[k], cols.content) {
				cols.areaRow = rows[k]
				dataStart = k + 1
				break
			}
		}
		for i, s := range starts {
			end := s + 6
			if i+1 < len(starts) {
				end = starts[i+1] - 1
			} else if len(starts) >= 2 {
				end = s + (starts[1] - starts[0]) - 1
			}
			cols.grades[startGrades[i]] = [2]int{s, end}
		}
		return cols, dataStart, true
	}
	return activityColumns{}, 0, false
}

func isActivityAreaRow(row []string, after int) bool {
	hits := 0
	for ci, raw := range row {
		if ci <= after {
			continue
		}
		if len([]rune(strings.TrimSpace(raw))) > 5 { // "봉사: 자율/동아리/진로 연계" 같은 설명 줄은 아님
			continue
		}
		if _, ok := activityAreas[activityAreaKey(raw)]; ok {
			hits++
		}
	}
	return hits >= 3
}

func activityAreaKey(raw string) string {
	r := []rune(strings.TrimSpace(raw))
	if len(r) == 0 {
		return ""
	}
	return string(r[0])
}

func parseActivityPeriod(raw string) (int, int) {
	m := reActivityPeriod.FindStringSubmatch(strings.ReplaceAll(raw, " ", ""))
	if m == nil {
		return 0, 0
	}
	a, _ := strconv.Atoi(m[1])
	b := a
	if m[2] != "" {
		b, _ = strconv.Atoi(m[2])
	}
	if a < 1 || b < a || b > 10 {
		return 0, 0
	}
	return a, b
}

func actCell(row []string, i int) string {
	if i < 0 || i >= len(row) {
		return ""
	}
	return strings.TrimSpace(row[i])
}

// ParseActivityPlanXLSX는 창체 운영계획 엑셀의 모든 시트를 읽어 주중·월중 행사 미리보기 목록을 만듭니다.
func ParseActivityPlanXLSX(raw []byte, defaultYear int, proposerName string) (CalendarHWPXParseResult, error) {
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		return CalendarHWPXParseResult{}, fmt.Errorf("엑셀 파일 열기 실패: %w", err)
	}
	defer func() { _ = f.Close() }()
	year := defaultYear
	var events []protocol.SchoolEvent
	var warnings []string
	matchedSheets := 0
	for _, sheet := range f.GetSheetList() {
		rows, rErr := f.GetRows(sheet)
		if rErr != nil || len(rows) == 0 {
			continue
		}
		for _, row := range rows[:min(len(rows), 3)] {
			if m := reAcadYear.FindStringSubmatch(strings.Join(row, " ")); len(m) == 2 {
				year, _ = strconv.Atoi(m[1])
			}
		}
		cols, start, ok := findActivityColumns(rows)
		if !ok {
			continue
		}
		matchedSheets++
		month, day := 0, 0
		for _, row := range rows[start:] {
			labelMonth := 0
			if m := reActivityMonth.FindStringSubmatch(actCell(row, cols.month)); m != nil {
				labelMonth, _ = strconv.Atoi(m[1])
				month = labelMonth
			}
			dayCell := actCell(row, cols.day)
			if reActivityTotal.MatchString(strings.ReplaceAll(dayCell, " ", "")) {
				continue
			}
			title := cleanCellText(actCell(row, cols.content))
			if dayCell != "" {
				if sd, _, _ := extractDateFromText(dayCell, year, month); sd != "" {
					month, _ = strconv.Atoi(sd[5:7])
					day, _ = strconv.Atoi(sd[8:10])
				} else if d, convErr := strconv.Atoi(dayCell); convErr == nil && d >= 1 && d <= 31 {
					if labelMonth == 0 && month > 0 && d < day { // 병합된 "3월" 칸이 4월 2일 줄까지 덮지 못한 경우
						month = month%12 + 1
					}
					day = d
				}
			}
			if title == "" || month == 0 || day == 0 || reActivityTotal.MatchString(strings.ReplaceAll(title, " ", "")) {
				continue
			}
			date := formatValidDate(calendarYearForMonth(year, month), month, day)
			if date == "" {
				warnings = append(warnings, fmt.Sprintf("%s 시트 %d월 %d일 '%s': 날짜가 맞지 않아 뺐습니다", sheet, month, day, title))
				continue
			}
			sp, ep := parseActivityPeriod(actCell(row, cols.period))
			grades, areas := activityGradesAndAreas(row, cols)
			desc := "창체 운영계획에서 불러옴"
			if len(areas) > 0 {
				desc += " · " + strings.Join(areas, "·")
			}
			events = append(events, protocol.SchoolEvent{
				Title:        title,
				EventDate:    date,
				StartPeriod:  sp,
				EndPeriod:    ep,
				Department:   activityDepartment,
				LinkType:     protocol.EventLinkSimpleNotice,
				TargetGrades: grades,
				Description:  desc,
				ProposedBy:   proposerName,
				Status:       protocol.StatusStaging,
			})
		}
	}
	if matchedSheets == 0 {
		return CalendarHWPXParseResult{}, fmt.Errorf("창체 운영계획 표를 찾지 못했습니다 (머리줄에 '날짜'와 '내용' 칸이 있어야 합니다)")
	}
	if len(events) == 0 {
		warnings = append(warnings, "날짜와 내용이 함께 적힌 줄을 찾지 못했습니다.")
	}
	return CalendarHWPXParseResult{AcademicYear: year, Events: events, Warnings: warnings, SourceLabel: "창체 운영계획(.xlsx)"}, nil
}

// activityGradesAndAreas는 학년별 시간 칸에 숫자가 있는 학년과 영역(자율·동아리·봉사·진로)을 모읍니다.
func activityGradesAndAreas(row []string, cols activityColumns) ([]int, []string) {
	if len(cols.grades) == 0 {
		return []int{1, 2, 3}, nil
	}
	var grades []int
	var areas []string
	seenArea := map[string]bool{}
	for g := 1; g <= 3; g++ {
		span, ok := cols.grades[g]
		if !ok {
			continue
		}
		hit := false
		for ci := span[0]; ci <= span[1]; ci++ {
			v := actCell(row, ci)
			if n, err := strconv.ParseFloat(v, 64); err != nil || n <= 0 {
				continue
			}
			name, isArea := activityAreas[activityAreaKey(actCell(cols.areaRow, ci))]
			if cols.areaRow != nil && !isArea {
				continue // 소계 칸
			}
			hit = true
			if isArea && !seenArea[name] {
				seenArea[name] = true
				areas = append(areas, name)
			}
		}
		if hit {
			grades = append(grades, g)
		}
	}
	if len(grades) == 0 {
		return []int{1, 2, 3}, areas
	}
	return grades, areas
}
