package exporter

import (
	"bytes"
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/ledongthuc/pdf"
	"github.com/xuri/excelize/v2"
)

// BuildCurriculumTemplateXLSX는 학교별 교육과정 편제표 일괄 업로드용 표준 엑셀(.xlsx) 양식을 생성합니다.
func BuildCurriculumTemplateXLSX() ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := "전학년_교육과정_편제표"
	f.SetSheetName("Sheet1", sheet)

	_ = f.SetCellValue(sheet, "A1", "2026학년도 전학년 교육과정 편성 현황 (표준 업로드 양식)")
	headers := []string{"교과(군)", "과목", "1학년 1학기", "1학년 2학기", "2학년 1학기", "2학년 2학기", "3학년 1학기", "3학년 2학기"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 2)
		_ = f.SetCellValue(sheet, cell, h)
	}
	rows := [][]interface{}{
		{"국어", "국어", 51, 68, 68, 68, 68, 68},
		{"사회/역사/도덕", "사회", 51, 51, 0, 0, 34, 34},
		{"사회/역사/도덕", "역사", 0, 0, 51, 51, 34, 34},
		{"사회/역사/도덕", "도덕", 34, 34, 0, 0, 34, 34},
		{"수학", "수학", 51, 68, 68, 68, 68, 68},
		{"과학/기술·가정/정보", "과학", 34, 51, 68, 68, 68, 68},
		{"과학/기술·가정/정보", "기술·가정", 51, 51, 34, 34, 34, 34},
		{"과학/기술·가정/정보", "정보", 0, 0, 34, 0, 0, 0},
		{"학교자율시간", "인공지능과 미래사회", 0, 0, 0, 34, 0, 0},
		{"체육", "체육", 51, 51, 51, 51, 34, 34},
		{"예술", "음악", 34, 34, 34, 34, 17, 17},
		{"예술", "미술", 0, 0, 34, 34, 34, 34},
		{"영어", "영어", 34, 51, 68, 68, 68, 68},
		{"선택", "한문", 34, 34, 17, 17, 0, 0},
		{"선택", "진로와 직업", 0, 17, 0, 0, 17, 17},
		{"창체", "학교스포츠클럽", 17, 17, 17, 17, 17, 17},
		{"창체", "창체 소계", 51, 68, 51, 51, 51, 51},
		{"자유학기", "진로탐색 활동", 34, 0, 0, 0, 0, 0},
		{"자유학기", "주제선택 활동", 68, 0, 0, 0, 0, 0},
	}
	for rIdx, row := range rows {
		for cIdx, val := range row {
			cell, _ := excelize.CoordinatesToCellName(cIdx+1, rIdx+3)
			_ = f.SetCellValue(sheet, cell, val)
		}
	}
	_ = f.SetColWidth(sheet, "A", "B", 22)
	_ = f.SetColWidth(sheet, "C", "H", 13)
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

type pdfTextItem struct {
	X float64
	Y float64
	S string
}

// ParseCurriculumPDF는 교육청 표준 교육과정 편제표 PDF에서 텍스트와 X/Y 좌표를 추출해
// 빈 칸이 있는 과목 행도 정확한 학년·학기 열로 매핑하여 편제표로 변환합니다.
func ParseCurriculumPDF(raw []byte, semester int) (CurriculumImportResult, error) {
	reader, err := pdf.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return CurriculumImportResult{}, fmt.Errorf("PDF 열기 실패: %w", err)
	}
	numPages := reader.NumPage()
	if numPages == 0 {
		return CurriculumImportResult{}, fmt.Errorf("PDF 페이지가 비어 있습니다")
	}

	// '전학년' 요약 페이지가 있으면 최우선 선택 (예: 두광중학교 4페이지, 신일중학교 1페이지)
	pickedPage := 1
	var pageTexts []string
	for p := 1; p <= numPages; p++ {
		pg := reader.Page(p)
		txt, _ := pg.GetPlainText(nil)
		pageTexts = append(pageTexts, txt)
		if strings.Contains(txt, "전학년") {
			pickedPage = p
			break
		}
	}
	if strings.TrimSpace(strings.Join(pageTexts, "")) == "" {
		return CurriculumImportResult{}, fmt.Errorf("텍스트가 없는 스캔 이미지 PDF입니다. 엑셀(.xlsx) 또는 텍스트 PDF를 업로드해 주세요")
	}

	pg := reader.Page(pickedPage)
	pdfRows, err := pg.GetTextByRow()
	if err != nil || len(pdfRows) == 0 {
		return CurriculumImportResult{}, fmt.Errorf("PDF 표 텍스트를 추출할 수 없습니다")
	}

	// Y좌표 기준 정렬 (위→아래, PDF는 Y가 클수록 위쪽)
	type visualRow struct {
		y     float64
		items []pdfTextItem
	}
	var vRows []visualRow
	for _, r := range pdfRows {
		var items []pdfTextItem
		for _, w := range r.Content {
			s := cleanCellText(w.S)
			if s != "" {
				items = append(items, pdfTextItem{X: w.X, Y: float64(r.Position), S: s})
			}
		}
		if len(items) == 0 {
			continue
		}
		sort.Slice(items, func(i, j int) bool { return items[i].X < items[j].X })
		vRows = append(vRows, visualRow{y: float64(r.Position), items: items})
	}
	sort.Slice(vRows, func(i, j int) bool { return vRows[i].y > vRows[j].y })

	// 6개 학기 열의 X좌표 중심 탐지 ("1학기", "2학기" 헤더 기준)
	var semXs []float64
	for _, vr := range vRows {
		var rowSemXs []float64
		for _, it := range vr.items {
			if strings.Contains(it.S, "1학기") || strings.Contains(it.S, "2학기") {
				rowSemXs = append(rowSemXs, it.X)
			}
		}
		if len(rowSemXs) >= 6 {
			semXs = rowSemXs[:6]
			break
		}
	}
	if len(semXs) < 6 {
		return CurriculumImportResult{}, fmt.Errorf("PDF에서 1~3학년 학기별 열 헤더(1학기/2학기)를 인식하지 못했습니다. 엑셀(.xlsx) 업로드를 권장합니다")
	}
	sort.Float64s(semXs)
	firstDataX := semXs[0] - 22.0

	// 헤더를 가상 8열 표(["교과(군)", "과목", "1학년 1학기", ... "3학년 2학기"])로 변환해 공통 파서에 전달
	table := [][]string{
		{"교과(군)", "과목", "1학년 1학기", "1학년 2학기", "2학년 1학기", "2학년 2학기", "3학년 1학기", "3학년 2학기"},
	}
	// 학교명 행 추출
	for _, vr := range vRows[:min(6, len(vRows))] {
		for _, it := range vr.items {
			if strings.HasSuffix(it.S, "중학교") || strings.HasSuffix(it.S, "고등학교") {
				table = append([][]string{{it.S}}, table...)
				break
			}
		}
	}

	for _, vr := range vRows {
		var leftTexts []string
		rowCells := make([]string, 8)
		hasNum := false
		for _, it := range vr.items {
			if it.X < firstDataX {
				leftTexts = append(leftTexts, it.S)
				continue
			}
			// 가장 가까운 학기 열 X좌표에 배치
			bestCol := -1
			bestDist := 45.0
			for idx, sx := range semXs {
				d := math.Abs(it.X - sx)
				if d < bestDist {
					bestDist = d
					bestCol = idx
				}
			}
			if bestCol >= 0 {
				if _, ok := parseLeadingNumber(it.S); ok {
					rowCells[2+bestCol] = it.S
					hasNum = true
				}
			}
		}
		if !hasNum || len(leftTexts) == 0 {
			continue
		}
		subjName := strings.Join(leftTexts, " ")
		rowCells[1] = subjName
		table = append(table, rowCells)
	}

	res, err := ParseCurriculumTableRows(table, semester)
	if err != nil {
		return res, err
	}
	res.DetectedFormat = fmt.Sprintf("교육청 PDF 편제표 (%d페이지 좌표 매칭 · 17주 환산)", pickedPage)
	return res, nil
}
