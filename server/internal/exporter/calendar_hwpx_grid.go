package exporter

import (
	"regexp"
	"strconv"
	"strings"
	"time"
)

// 달력형 학사일정표(2026-12-04 사용자 요청 "연간 학사일정이 3개만 인식됨").
// 머리줄이 "일 월 화 수 목 금 토"이고, 칸마다 "14과학의날행사"처럼 날짜 숫자 뒤에 행사명이 붙어 있는 표를 읽는다.
// 맨 앞 칸에는 가끔 달 표시("3 [출22]", "2028. 1.")가 있고, 날짜가 작아지면 다음 달로 넘어간 것으로 본다.

var (
	reGridMarker  = regexp.MustCompile(`^(?:(20\d{2})\s*[.년]\s*)?(\d{1,2})\s*[.월]?\s*(?:\[.*)?$`)
	reGridDay     = regexp.MustCompile(`^(\d{1,3})\s*(.*)$`)
	reGridGrades  = regexp.MustCompile(`([1-3](?:\s*[,·~]\s*[1-3])*)\s*학년`)
	gridWeekNames = []string{"일", "월", "화", "수", "목", "금", "토"}
)

// calendarGridEvent는 달력 칸 하나에서 읽은 하루치 행사입니다.
type calendarGridEvent struct {
	Date   time.Time
	Title  string
	Grades []int
}

// findGridHeader는 "일 월 화 수 목 금 토"가 이어진 머리줄이면 "일" 칸 위치를 돌려줍니다(아니면 -1).
func findGridHeader(row []string) int {
	for i := 0; i+7 <= len(row); i++ {
		ok := true
		for k, name := range gridWeekNames {
			if strings.TrimSpace(row[i+k]) != name {
				ok = false
				break
			}
		}
		if ok {
			return i
		}
	}
	return -1
}

// splitGridDay는 "173학년기말"처럼 숫자가 붙은 칸을 기대한 날짜(expect)에 맞춰 날짜와 행사명으로 나눕니다.
func splitGridDay(cell string, expect int) (int, string, bool) {
	m := reGridDay.FindStringSubmatch(strings.TrimSpace(cell))
	if m == nil {
		return 0, "", false
	}
	digits, rest := m[1], m[2]
	try := func(n int) (int, string, bool) {
		if n > len(digits) {
			return 0, "", false
		}
		d, _ := strconv.Atoi(digits[:n])
		if d < 1 || d > 31 {
			return 0, "", false
		}
		return d, strings.TrimSpace(digits[n:] + rest), true
	}
	if expect > 0 {
		for n := 1; n <= 2; n++ {
			if d, t, ok := try(n); ok && d == expect {
				return d, t, true
			}
		}
	}
	if d, t, ok := try(2); ok {
		return d, t, true
	}
	return try(1)
}

// parseGridGrades는 "3학년기말", "1,2학년 기말"에서 대상 학년을 읽습니다(없으면 1·2·3학년).
func parseGridGrades(title string) []int {
	m := reGridGrades.FindStringSubmatch(title)
	if m == nil {
		return []int{1, 2, 3}
	}
	var out []int
	for _, r := range m[1] {
		if r >= '1' && r <= '3' {
			g := int(r - '0')
			if len(out) == 0 || out[len(out)-1] != g {
				out = append(out, g)
			}
		}
	}
	if strings.ContainsAny(m[1], "~") && len(out) == 2 {
		out = nil
		for g := int(m[1][0] - '0'); g <= int(m[1][len(m[1])-1]-'0'); g++ {
			out = append(out, g)
		}
	}
	return out
}

// parseCalendarGridRows는 달력형 표를 읽어 하루치 행사 목록과, 표로 소비한 줄 번호를 돌려줍니다.
func parseCalendarGridRows(rows [][]string, acadYear int) ([]calendarGridEvent, map[int]bool) {
	used := map[int]bool{}
	var out []calendarGridEvent
	headerLen, dayStart := 0, -1
	year, month, lastDay := 0, 0, 0
	for ri, row := range rows {
		if h := findGridHeader(row); h >= 0 {
			headerLen, dayStart = len(row), h
			lastDay = 0
			used[ri] = true
			continue
		}
		if dayStart < 0 {
			continue
		}
		offset := len(row) - headerLen
		if offset != 0 && offset != 1 {
			continue
		}
		days := row[dayStart+offset : dayStart+offset+7]
		if offset == 1 {
			mk := reGridMarker.FindStringSubmatch(strings.TrimSpace(row[0]))
			if mk == nil {
				continue // 요일계·급식계 같은 합계 줄
			}
			mv, _ := strconv.Atoi(mk[2])
			if mv < 1 || mv > 12 {
				continue
			}
			first := 0
			for _, c := range days {
				if d, _, ok := splitGridDay(c, 0); ok {
					first = d
					break
				}
			}
			if first >= 20 { // "11월" 줄이 10월 31일부터 시작하는 경우
				mv--
				if mv == 0 {
					mv = 12
				}
			}
			if mk[1] != "" {
				y, _ := strconv.Atoi(mk[1])
				if mv == 12 && mk[2] == "1" {
					y--
				}
				year = y
			} else {
				year = calendarYearForMonth(acadYear, mv)
			}
			if mv != month || first <= lastDay || lastDay == 0 {
				lastDay = first - 1 // 첫 칸 "11개학식"을 1 + "1개학식"으로 잘못 나누지 않게
				if lastDay < 0 {
					lastDay = 0
				}
			}
			month = mv
		}
		if month == 0 {
			continue
		}
		consumed := false
		for _, c := range days {
			if strings.TrimSpace(c) == "" {
				continue
			}
			expect := lastDay + 1
			if lastDay >= daysIn(year, month) {
				expect = 1
			}
			d, title, ok := splitGridDay(c, expect)
			if !ok {
				continue
			}
			if lastDay > 0 && d < lastDay { // 다음 달로 넘어감
				month++
				if month == 13 {
					month, year = 1, year+1
				}
			}
			lastDay = d
			consumed = true
			title = cleanCalendarTitle(title)
			if title == "" {
				continue
			}
			dt := time.Date(year, time.Month(month), d, 0, 0, 0, 0, time.Local)
			if int(dt.Month()) != month {
				continue
			}
			out = append(out, calendarGridEvent{Date: dt, Title: title, Grades: parseGridGrades(title)})
		}
		if consumed {
			used[ri] = true
		}
	}
	return out, used
}

func daysIn(year, month int) int {
	if year < 2000 || month < 1 || month > 12 {
		return 31
	}
	return time.Date(year, time.Month(month)+1, 0, 0, 0, 0, 0, time.Local).Day()
}

// mergeGridEvents는 같은 이름이 이어지는 날(주말만 끼어 있어도)을 하나의 기간 행사로 묶습니다.
func mergeGridEvents(list []calendarGridEvent) [][2]calendarGridEvent {
	var out [][2]calendarGridEvent
	for _, ev := range list {
		if n := len(out); n > 0 {
			last := out[n-1][1]
			if last.Title == ev.Title && onlyWeekendBetween(last.Date, ev.Date) {
				out[n-1][1] = ev
				continue
			}
		}
		out = append(out, [2]calendarGridEvent{ev, ev})
	}
	return out
}

func onlyWeekendBetween(a, b time.Time) bool {
	if !b.After(a) {
		return false
	}
	for d := a.AddDate(0, 0, 1); d.Before(b); d = d.AddDate(0, 0, 1) {
		if wd := d.Weekday(); wd != time.Saturday && wd != time.Sunday {
			return false
		}
	}
	return b.Sub(a) <= 4*24*time.Hour
}
