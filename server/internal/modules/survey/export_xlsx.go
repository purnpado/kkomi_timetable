package survey

import (
	"bytes"
	"fmt"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

// ExportSurveyXLSX는 설문 통계 요약 시트와(기명 시) 응답자별 원자료 시트를 포함한 .xlsx 파일을 생성합니다.
func (s *Service) ExportSurveyXLSX(actor protocol.Teacher, surveyID string, teachers []protocol.Teacher) ([]byte, string, error) {
	rep, err := s.GetStats(actor, surveyID, teachers)
	if err != nil {
		return nil, "", err
	}
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	sumSheet := "통계요약"
	f.SetSheetName("Sheet1", sumSheet)
	_ = f.SetCellValue(sumSheet, "A1", "설문 제목")
	_ = f.SetCellValue(sumSheet, "B1", rep.Survey.Title)
	_ = f.SetCellValue(sumSheet, "A2", "작성자 / 방식")
	modeLabel := "기명"
	if rep.Survey.Anonymous {
		modeLabel = "익명 (응답자 비식별)"
	}
	_ = f.SetCellValue(sumSheet, "B2", fmt.Sprintf("%s / %s", rep.Survey.CreatorName, modeLabel))
	_ = f.SetCellValue(sumSheet, "A3", "응답 현황")
	_ = f.SetCellValue(sumSheet, "B3", fmt.Sprintf("%d / %d명 (%.1f%%)", rep.ResponseCount, rep.TargetCount, rep.ResponseRatePct))

	row := 5
	for idx, q := range rep.Questions {
		_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), fmt.Sprintf("Q%d. %s", idx+1, q.Title))
		_ = f.SetCellValue(sumSheet, fmt.Sprintf("B%d", row), fmt.Sprintf("응답 %d건", q.Answered))
		row++
		switch q.Type {
		case "SINGLE", "MULTI", "DROPDOWN":
			_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), "선택지")
			_ = f.SetCellValue(sumSheet, fmt.Sprintf("B%d", row), "득표수")
			_ = f.SetCellValue(sumSheet, fmt.Sprintf("C%d", row), "비율(%)")
			row++
			for _, opt := range q.Options {
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), opt.Label)
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("B%d", row), opt.Count)
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("C%d", row), opt.Pct)
				row++
			}
		case "SCALE":
			_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), "평균 점수")
			_ = f.SetCellValue(sumSheet, fmt.Sprintf("B%d", row), q.ScaleAvg)
			row++
			for _, d := range q.ScaleDist {
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), d.Label)
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("B%d", row), d.Count)
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("C%d", row), d.Pct)
				row++
			}
		case "GRID":
			_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), "항목")
			for cIdx, col := range q.GridCols {
				cell, _ := excelize.CoordinatesToCellName(cIdx+2, row)
				_ = f.SetCellValue(sumSheet, cell, col)
			}
			row++
			for _, gr := range q.GridRows {
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), gr.Row)
				for cIdx, col := range q.GridCols {
					cell, _ := excelize.CoordinatesToCellName(cIdx+2, row)
					_ = f.SetCellValue(sumSheet, cell, gr.Counts[col])
				}
				row++
			}
		case "SHORT", "LONG":
			for _, txt := range q.Texts {
				_ = f.SetCellValue(sumSheet, fmt.Sprintf("A%d", row), txt)
				row++
			}
		}
		row++
	}

	if !rep.Survey.Anonymous && len(rep.NamedRows) > 0 {
		rawSheet := "응답원자료"
		_, _ = f.NewSheet(rawSheet)
		_ = f.SetCellValue(rawSheet, "A1", "성명")
		_ = f.SetCellValue(rawSheet, "B1", "부서")
		_ = f.SetCellValue(rawSheet, "C1", "제출시각")
		for qIdx, q := range rep.Survey.Questions {
			cell, _ := excelize.CoordinatesToCellName(qIdx+4, 1)
			_ = f.SetCellValue(rawSheet, cell, fmt.Sprintf("Q%d. %s", qIdx+1, q.Title))
		}
		for rIdx, nr := range rep.NamedRows {
			rn := rIdx + 2
			_ = f.SetCellValue(rawSheet, fmt.Sprintf("A%d", rn), nr.RespondentName)
			_ = f.SetCellValue(rawSheet, fmt.Sprintf("B%d", rn), nr.RespondentDept)
			_ = f.SetCellValue(rawSheet, fmt.Sprintf("C%d", rn), nr.SubmittedAt)
			for qIdx, q := range rep.Survey.Questions {
				cell, _ := excelize.CoordinatesToCellName(qIdx+4, rn)
				_ = f.SetCellValue(rawSheet, cell, nr.Values[q.ID])
			}
		}
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, "", err
	}
	safeTitle := strings.NewReplacer("/", "_", "\\", "_", ":", "_", " ", "_").Replace(rep.Survey.Title)
	return buf.Bytes(), fmt.Sprintf("설문통계_%s.xlsx", safeTitle), nil
}
