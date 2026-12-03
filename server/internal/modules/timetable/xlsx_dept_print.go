package timetable

import (
	"fmt"
	"html"
	"strings"
	"time"
)

// BuildDeptLoadTemplatePrintHTML은 교과협의회에 인쇄해 배부할 수 있는 A4 가로 과목별 시수 배당 서식 HTML을 생성합니다.
func (s *Service) BuildDeptLoadTemplatePrintHTML(subjectFilter string) (string, error) {
	data, err := s.collectDeptTemplateData(subjectFilter)
	if err != nil {
		return "", err
	}
	var sb strings.Builder
	sb.WriteString(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>교과협의회 과목별 시수 배당표</title><style>
@page { size: A4 landscape; margin: 10mm; }
body { font-family: "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #000; background: #fff; margin: 0; padding: 14px; }
.dept-page { page-break-after: always; margin-bottom: 24px; }
.dept-page:last-child { page-break-after: auto; }
h2 { font-size: 17px; border-bottom: 2px solid #000; padding-bottom: 5px; margin: 0 0 6px; }
.meta { font-size: 11.5px; margin-bottom: 8px; display: flex; justify-content: space-between; }
table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
th, td { border: 1px solid #222; padding: 5px 4px; text-align: center; height: 24px; }
th { background: #e2e8f0; font-weight: 700; }
.sign-box { margin-top: 10px; border: 1px dashed #444; padding: 8px 10px; font-size: 12px; }
@media print { .no-print { display: none; } .dept-page { margin-bottom: 0; } }
</style></head><body>`)
	sb.WriteString(`<div class="no-print" style="margin-bottom:12px;"><button onclick="window.print()" style="padding:7px 14px;font-weight:700;cursor:pointer;">A4 가로 인쇄 / PDF 저장</button></div>`)

	for _, subj := range data.Subjects {
		rows, matchedTeachers := buildDeptRows(data, subj)
		curr, hasCurr := data.CurrBySubj[subj]
		sb.WriteString(`<section class="dept-page">`)
		sb.WriteString(fmt.Sprintf(`<h2>[%s] %s 교과협의회 교사별·학급별 시수 배당표</h2>`, html.EscapeString(data.SchoolName), html.EscapeString(subj)))
		extraNote := ""
		if extras := data.Config.DeptDistributedExtras[subj]; len(extras) > 0 {
			var parts []string
			for _, ex := range extras {
				parts = append(parts, fmt.Sprintf("%s(%d학년 %d시간)", ex.Title, ex.Grade, ex.Hours))
			}
			extraNote = fmt.Sprintf(` · 일과계 배정 비교과: <b>%s</b>`, html.EscapeString(strings.Join(parts, ", ")))
		}
		sb.WriteString(fmt.Sprintf(`<div class="meta"><span>학급현황: 1학년 %d반 · 2학년 %d반 · 3학년 %d반%s</span><span>출력일: %s</span></div>`,
			data.Config.GradeClassCounts[1], data.Config.GradeClassCounts[2], data.Config.GradeClassCounts[3], extraNote, time.Now().Format("2006-01-02")))
		sb.WriteString(`<table><thead><tr><th>학년</th><th>교사명</th><th>과목</th><th>특별실</th><th>연강</th>`)
		for _, cls := range data.ClassCols {
			sb.WriteString(fmt.Sprintf(`<th>%s</th>`, html.EscapeString(cls)))
		}
		sb.WriteString(`<th>계</th></tr></thead><tbody>`)
		for _, r := range rows {
			sum := 0
			sb.WriteString(fmt.Sprintf(`<tr><td>%d학년</td><td><b>%s</b></td><td>%s</td><td>%s</td><td>%d</td>`,
				r.Grade, html.EscapeString(r.TeacherName), html.EscapeString(r.Subject), html.EscapeString(r.Room), r.BlockHours))
			for _, cls := range data.ClassCols {
				if h := r.ClassHours[cls]; h > 0 {
					sum += h
					sb.WriteString(fmt.Sprintf(`<td>%d</td>`, h))
				} else {
					sb.WriteString(`<td></td>`)
				}
			}
			if sum > 0 {
				sb.WriteString(fmt.Sprintf(`<td><b>%d</b></td></tr>`, sum))
			} else {
				sb.WriteString(`<td></td></tr>`)
			}
		}
		sb.WriteString(`<tr><th colspan="5">[기준] 교육과정 반당 기준시수</th>`)
		for _, cls := range data.ClassCols {
			g := parseGrade(cls, 0)
			if hasCurr && g >= 1 && g <= 3 {
				sb.WriteString(fmt.Sprintf(`<th>%d</th>`, curr.GradeHours[g]))
			} else {
				sb.WriteString(`<th>-</th>`)
			}
		}
		sb.WriteString(`<th></th></tr></tbody></table>`)
		var signs []string
		for _, t := range matchedTeachers {
			signs = append(signs, fmt.Sprintf("%s: ________(인)", html.EscapeString(t.Name)))
		}
		if len(signs) == 0 {
			signs = append(signs, "교과대표: ________(인)")
		}
		sb.WriteString(fmt.Sprintf(`<div class="sign-box"><b>교과협의회 확인 서명:</b> &nbsp; %s</div></section>`, strings.Join(signs, " &nbsp;&nbsp;&nbsp; ")))
	}
	sb.WriteString(`</body></html>`)
	return sb.String(), nil
}
