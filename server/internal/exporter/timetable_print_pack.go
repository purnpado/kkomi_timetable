package exporter

import (
	"fmt"
	"html"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

var printDayLabels = []string{"", "월", "화", "수", "목", "금"}

// BuildTimetablePrintPackHTML은 5종 일괄 인쇄용 고대비 HTML 문서를 생성합니다.
// kind: "all-classes" | "by-class" | "by-teacher" | "by-room" | "daily-changes"
func BuildTimetablePrintPackHTML(
	kind, schoolName, periodLabel string,
	cells []protocol.TimetableCell,
	teachers []protocol.Teacher,
	reqs []protocol.TimetableChangeRequest,
) string {
	if strings.TrimSpace(schoolName) == "" {
		schoolName = "꼬미중·고등학교"
	}
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	maxP := 6
	for _, c := range cells {
		if c.Period > maxP && c.Period <= 8 {
			maxP = c.Period
		}
	}

	var title, body string
	switch kind {
	case "by-class":
		title = fmt.Sprintf("[%s] 학급별 주간 시간표 일괄 인쇄 (%s)", schoolName, periodLabel)
		body = renderByClassPrintBody(cells, tMap, maxP)
	case "by-teacher":
		title = fmt.Sprintf("[%s] 교사별 주간 시간표 일괄 인쇄 (%s)", schoolName, periodLabel)
		body = renderByTeacherPrintBody(cells, teachers, maxP)
	case "by-room":
		title = fmt.Sprintf("[%s] 특별실·교과교실별 주간 시간표 (%s)", schoolName, periodLabel)
		body = renderByRoomPrintBody(cells, tMap, maxP)
	case "daily-changes":
		title = fmt.Sprintf("[%s] 일일·주간 결보강 및 수업교환 변동 현황판", schoolName)
		body = renderDailyChangesPrintBody(reqs)
	default:
		title = fmt.Sprintf("[%s] 전학급 전체 시간표 장판지 (%s)", schoolName, periodLabel)
		body = renderAllClassesBoardBody(cells, tMap, maxP)
	}

	return fmt.Sprintf(`<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>%s</title>
<style>
  @page { size: A4 landscape; margin: 8mm; }
  body { font-family: "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #111; margin: 12px; font-size: 11px; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding: 8px 12px; background: #f1f5f9; border-radius: 8px; }
  .toolbar button { padding: 6px 14px; font-weight: 700; background: #1e3a8a; color: #fff; border: 0; border-radius: 6px; cursor: pointer; }
  h1 { font-size: 16px; margin: 0 0 8px; border-bottom: 2px solid #111; padding-bottom: 4px; }
  h2 { font-size: 13.5px; margin: 0 0 6px; }
  table { width: 100%%; border-collapse: collapse; table-layout: fixed; margin-bottom: 12px; }
  th, td { border: 1px solid #222; padding: 3px 4px; text-align: center; vertical-align: middle; word-break: keep-all; }
  th { background: #e9ecef; font-weight: 700; }
  .sub { font-size: 9.5px; color: #444; display: block; }
  .board-table th, .board-table td { font-size: 9.5px; padding: 2px; }
  .page-block { page-break-after: always; break-after: page; margin-bottom: 14px; }
  .page-block:last-child { page-break-after: auto; break-after: auto; }
  .two-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media print { .no-print { display: none !important; } body { margin: 0; } }
</style>
</head>
<body>
<div class="toolbar no-print">
  <b>%s</b>
  <button type="button" onclick="window.print()">인쇄 / PDF 저장</button>
</div>
<h1>%s</h1>
%s
</body>
</html>`, html.EscapeString(title), html.EscapeString(title), html.EscapeString(title), body)
}

func renderAllClassesBoardBody(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, maxP int) string {
	classSet := make(map[string]bool)
	slotMap := make(map[string]protocol.TimetableCell)
	for _, c := range cells {
		classSet[c.ClassName] = true
		slotMap[fmt.Sprintf("%s-%d-%d", c.ClassName, c.DayOfWeek, c.Period)] = c
	}
	classes := make([]string, 0, len(classSet))
	for cls := range classSet {
		classes = append(classes, cls)
	}
	sort.Strings(classes)
	if len(classes) == 0 {
		return "<p>편성된 시간표 데이터가 없습니다.</p>"
	}

	var b strings.Builder
	b.WriteString(`<table class="board-table"><thead><tr><th style="width:44px">학급</th>`)
	for d := 1; d <= 5; d++ {
		b.WriteString(fmt.Sprintf(`<th colspan="%d">%s요일</th>`, maxP, printDayLabels[d]))
	}
	b.WriteString(`</tr><tr><th>반</th>`)
	for d := 1; d <= 5; d++ {
		for p := 1; p <= maxP; p++ {
			b.WriteString(fmt.Sprintf(`<th>%d</th>`, p))
		}
	}
	b.WriteString(`</tr></thead><tbody>`)
	for _, cls := range classes {
		b.WriteString(fmt.Sprintf(`<tr><th>%s</th>`, html.EscapeString(cls)))
		for d := 1; d <= 5; d++ {
			for p := 1; p <= maxP; p++ {
				if c, ok := slotMap[fmt.Sprintf("%s-%d-%d", cls, d, p)]; ok {
					tName := tMap[c.TeacherID].Name
					b.WriteString(fmt.Sprintf(`<td><b>%s</b><span class="sub">%s</span></td>`, html.EscapeString(shortSubj(c.Subject)), html.EscapeString(tName+uncertainLessonSuffix(c))))
				} else {
					b.WriteString(`<td></td>`)
				}
			}
		}
		b.WriteString(`</tr>`)
	}
	b.WriteString(`</tbody></table>`)
	return b.String()
}

func renderByClassPrintBody(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, maxP int) string {
	byClass := make(map[string]map[string]protocol.TimetableCell)
	for _, c := range cells {
		if byClass[c.ClassName] == nil {
			byClass[c.ClassName] = make(map[string]protocol.TimetableCell)
		}
		byClass[c.ClassName][fmt.Sprintf("%d-%d", c.DayOfWeek, c.Period)] = c
	}
	classes := make([]string, 0, len(byClass))
	for cls := range byClass {
		classes = append(classes, cls)
	}
	sort.Strings(classes)
	if len(classes) == 0 {
		return "<p>편성된 학급 시간표가 없습니다.</p>"
	}
	var b strings.Builder
	for i := 0; i < len(classes); i += 2 {
		b.WriteString(`<div class="page-block two-grid">`)
		for j := i; j < i+2 && j < len(classes); j++ {
			cls := classes[j]
			b.WriteString(fmt.Sprintf(`<div><h2>%s반 주간 시간표</h2><table><thead><tr><th style="width:46px">교시</th><th>월</th><th>화</th><th>수</th><th>목</th><th>금</th></tr></thead><tbody>`, html.EscapeString(cls)))
			for p := 1; p <= maxP; p++ {
				b.WriteString(fmt.Sprintf(`<tr><th>%d교시</th>`, p))
				for d := 1; d <= 5; d++ {
					if c, ok := byClass[cls][fmt.Sprintf("%d-%d", d, p)]; ok {
						b.WriteString(fmt.Sprintf(`<td><b>%s</b><span class="sub">%s</span></td>`, html.EscapeString(c.Subject), html.EscapeString(tMap[c.TeacherID].Name+uncertainLessonSuffix(c))))
					} else {
						b.WriteString(`<td></td>`)
					}
				}
				b.WriteString(`</tr>`)
			}
			b.WriteString(`</tbody></table></div>`)
		}
		b.WriteString(`</div>`)
	}
	return b.String()
}

func renderByTeacherPrintBody(cells []protocol.TimetableCell, teachers []protocol.Teacher, maxP int) string {
	byTeacher := make(map[string]map[string]protocol.TimetableCell)
	countMap := make(map[string]int)
	for _, c := range cells {
		for _, tid := range protocol.AllCellTeachers(c) {
			if byTeacher[tid] == nil {
				byTeacher[tid] = make(map[string]protocol.TimetableCell)
			}
			byTeacher[tid][fmt.Sprintf("%d-%d", c.DayOfWeek, c.Period)] = c
			if protocol.CellCountsAsLesson(c) { // 실시 여부 미확정·미실시 확인 수업은 주 시간 합계에서 뺍니다
				countMap[tid]++
			}
		}
	}
	var active []protocol.Teacher
	for _, t := range teachers {
		if _, has := byTeacher[t.ID]; has && !protocol.IsSystemAdminAccount(t) {
			active = append(active, t)
		}
	}
	sort.Slice(active, func(i, j int) bool {
		if active[i].Subject != active[j].Subject {
			return active[i].Subject < active[j].Subject
		}
		return active[i].Name < active[j].Name
	})
	if len(active) == 0 {
		return "<p>배정된 교사 시간표가 없습니다.</p>"
	}
	var b strings.Builder
	for i := 0; i < len(active); i += 2 {
		b.WriteString(`<div class="page-block two-grid">`)
		for j := i; j < i+2 && j < len(active); j++ {
			t := active[j]
			b.WriteString(fmt.Sprintf(`<div><h2>%s 선생님 (%s · 주 %d시간)</h2><table><thead><tr><th style="width:46px">교시</th><th>월</th><th>화</th><th>수</th><th>목</th><th>금</th></tr></thead><tbody>`,
				html.EscapeString(t.Name), html.EscapeString(t.Subject), countMap[t.ID]))
			for p := 1; p <= maxP; p++ {
				b.WriteString(fmt.Sprintf(`<tr><th>%d교시</th>`, p))
				for d := 1; d <= 5; d++ {
					if c, ok := byTeacher[t.ID][fmt.Sprintf("%d-%d", d, p)]; ok {
						b.WriteString(fmt.Sprintf(`<td><b>%s</b><span class="sub">%s반%s</span></td>`, html.EscapeString(c.Subject), html.EscapeString(c.ClassName), html.EscapeString(uncertainLessonSuffix(c))))
					} else {
						b.WriteString(`<td style="color:#aaa">공강</td>`)
					}
				}
				b.WriteString(`</tr>`)
			}
			b.WriteString(`</tbody></table></div>`)
		}
		b.WriteString(`</div>`)
	}
	return b.String()
}

func renderByRoomPrintBody(cells []protocol.TimetableCell, tMap map[string]protocol.Teacher, maxP int) string {
	byRoom := make(map[string]map[string][]protocol.TimetableCell)
	for _, c := range cells {
		rm := strings.TrimSpace(c.Room)
		if rm == "" || rm == c.ClassName+"교실" {
			continue
		}
		if byRoom[rm] == nil {
			byRoom[rm] = make(map[string][]protocol.TimetableCell)
		}
		k := fmt.Sprintf("%d-%d", c.DayOfWeek, c.Period)
		byRoom[rm][k] = append(byRoom[rm][k], c)
	}
	rooms := make([]string, 0, len(byRoom))
	for rm := range byRoom {
		rooms = append(rooms, rm)
	}
	sort.Strings(rooms)
	if len(rooms) == 0 {
		return "<p>특별실·교과교실로 배정된 수업이 없습니다. (일반 학급 교실 전용 운영 중)</p>"
	}
	var b strings.Builder
	for i := 0; i < len(rooms); i += 2 {
		b.WriteString(`<div class="page-block two-grid">`)
		for j := i; j < i+2 && j < len(rooms); j++ {
			rm := rooms[j]
			b.WriteString(fmt.Sprintf(`<div><h2>특별실 · %s 주간 사용 현황</h2><table><thead><tr><th style="width:46px">교시</th><th>월</th><th>화</th><th>수</th><th>목</th><th>금</th></tr></thead><tbody>`, html.EscapeString(rm)))
			for p := 1; p <= maxP; p++ {
				b.WriteString(fmt.Sprintf(`<tr><th>%d교시</th>`, p))
				for d := 1; d <= 5; d++ {
					list := byRoom[rm][fmt.Sprintf("%d-%d", d, p)]
					if len(list) == 0 {
						b.WriteString(`<td></td>`)
						continue
					}
					parts := make([]string, 0, len(list))
					for _, c := range list {
						parts = append(parts, fmt.Sprintf(`<b>%s</b><span class="sub">%s·%s</span>`, html.EscapeString(c.ClassName), html.EscapeString(c.Subject), html.EscapeString(tMap[c.TeacherID].Name+uncertainLessonSuffix(c))))
					}
					b.WriteString(`<td>` + strings.Join(parts, "<hr style='margin:2px 0;border:0;border-top:1px dashed #ccc'/>") + `</td>`)
				}
				b.WriteString(`</tr>`)
			}
			b.WriteString(`</tbody></table></div>`)
		}
		b.WriteString(`</div>`)
	}
	return b.String()
}

func renderDailyChangesPrintBody(reqs []protocol.TimetableChangeRequest) string {
	if len(reqs) == 0 {
		return "<p>등록된 결보강·수업교환 변동 내역이 없습니다.</p>"
	}
	var b strings.Builder
	b.WriteString(`<table><thead><tr><th style="width:40px">순번</th><th style="width:92px">적용일</th><th style="width:60px">학급</th><th style="width:150px">변경 전 수업</th><th style="width:150px">변경 후 수업</th><th>사유</th><th style="width:76px">상태</th></tr></thead><tbody>`)
	for i, rq := range reqs {
		srcTxt := fmt.Sprintf("%s %d교시 %s(%s)", dayLabel(rq.SourceCell.DayOfWeek), rq.SourceCell.Period, rq.SourceCell.Subject, rq.RequesterName)
		tgtTxt := "-"
		if rq.TargetCell.Period > 0 {
			tgtTxt = fmt.Sprintf("%s %d교시 %s", dayLabel(rq.TargetCell.DayOfWeek), rq.TargetCell.Period, rq.TargetCell.Subject)
		}
		b.WriteString(fmt.Sprintf(`<tr><td>%d</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td style="text-align:left">%s</td><td>%s</td></tr>`,
			i+1, html.EscapeString(rq.TargetDate), html.EscapeString(rq.SourceCell.ClassName),
			html.EscapeString(srcTxt), html.EscapeString(tgtTxt), html.EscapeString(rq.Reason), html.EscapeString(StatusLabel(rq.Status))))
	}
	b.WriteString(`</tbody></table>`)
	return b.String()
}

func shortSubj(s string) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > 4 {
		return string(r[:4])
	}
	return string(r)
}

func dayLabel(d int) string {
	if d >= 1 && d <= 5 {
		return printDayLabels[d]
	}
	return ""
}
