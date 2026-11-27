package exporter

import (
	"bytes"
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode"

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

type pdfToken struct {
	X float64
	Y float64
	S string
}

type pdfVisualRow struct {
	Y      float64
	Tokens []pdfToken
}

func sanitizePDFGlyph(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '\uFFFD' || r == '\x00' {
			return -1
		}
		return r
	}, s)
}

// extractVisualRowsFromPage는 GetTextByRow()의 좌표 뭉개짐 버그를 우회하여
// 페이지 원시 글리프(Content().Text)의 실제 (X, Y) 좌표로부터 행·셀 토큰을 정밀 복원합니다.
func extractVisualRowsFromPage(pg pdf.Page) ([]pdfVisualRow, float64, float64) {
	rawGlyphs := pg.Content().Text
	if len(rawGlyphs) == 0 {
		return nil, 0, 0
	}
	minX, maxX := math.MaxFloat64, -math.MaxFloat64
	minY, maxY := math.MaxFloat64, -math.MaxFloat64

	// 1) 연속된 글리프 중 같은 줄·인접 X에 있는 낱자들을 먼저 단어 토큰으로 결합
	type rawPiece struct {
		x, lastX, y float64
		s           string
	}
	for _, g := range rawGlyphs {
		if g.X < minX {
			minX = g.X
		}
		if g.X > maxX {
			maxX = g.X
		}
		if g.Y < minY {
			minY = g.Y
		}
		if g.Y > maxY {
			maxY = g.Y
		}
	}
	xSpan := math.Max(100.0, maxX-minX)
	ySpan := math.Max(100.0, maxY-minY)
	yLineTol := math.Max(3.2, ySpan*0.0055)
	xWordGap := math.Max(12.0, xSpan*0.026)

	var pieces []rawPiece
	for _, g := range rawGlyphs {
		ch := sanitizePDFGlyph(g.S)
		if ch == "" {
			continue
		}
		if len(pieces) > 0 {
			prev := &pieces[len(pieces)-1]
			dy := math.Abs(g.Y - prev.y)
			dx := g.X - prev.lastX
			if dy <= yLineTol && dx >= -2.0 && dx <= xWordGap {
				prev.s += ch
				if g.X > prev.lastX {
					prev.lastX = g.X
				}
				continue
			}
		}
		pieces = append(pieces, rawPiece{x: g.X, lastX: g.X, y: g.Y, s: ch})
	}

	// 2) Y좌표 기준(위→아래)으로 시각적 행(Row) 클러스터링 후, 행 내부에서 X좌표 순 정렬·재병합
	var rows []pdfVisualRow
	for _, p := range pieces {
		txt := cleanCellText(p.s)
		if txt == "" {
			continue
		}
		placed := false
		for i := range rows {
			if math.Abs(p.y-rows[i].Y) <= yLineTol {
				rows[i].Tokens = append(rows[i].Tokens, pdfToken{X: p.x, Y: p.y, S: txt})
				placed = true
				break
			}
		}
		if !placed {
			rows = append(rows, pdfVisualRow{
				Y:      p.y,
				Tokens: []pdfToken{{X: p.x, Y: p.y, S: txt}},
			})
		}
	}

	sort.Slice(rows, func(i, j int) bool { return rows[i].Y > rows[j].Y })
	for i := range rows {
		toks := rows[i].Tokens
		sort.Slice(toks, func(a, b int) bool { return toks[a].X < toks[b].X })
		var merged []pdfToken
		for _, tk := range toks {
			if len(merged) > 0 && math.Abs(tk.X-merged[len(merged)-1].X) <= xWordGap*0.65 {
				merged[len(merged)-1].S = cleanCellText(merged[len(merged)-1].S + tk.S)
			} else {
				merged = append(merged, tk)
			}
		}
		rows[i].Tokens = merged
	}
	return rows, xSpan, ySpan
}

// detectSixSemesterColumns는 헤더 밴드(2줄 헤더 '1학기(자유학기)' 포함) 및 합계 행에서
// 1학년 1학기 ~ 3학년 2학기(총 6열)의 X좌표 중심을 탐지합니다.
func detectSixSemesterColumns(rows []pdfVisualRow, xSpan, ySpan float64) []float64 {
	var semCandidates []pdfToken
	for _, r := range rows {
		for _, tk := range r.Tokens {
			noSpace := strings.ReplaceAll(tk.S, " ", "")
			if strings.Contains(noSpace, "1학기") || strings.Contains(noSpace, "2학기") {
				semCandidates = append(semCandidates, tk)
			}
		}
	}
	// 같은 헤더 밴드(Y 차이 <= ySpan*0.045 — '1학기(자유학기)' 2줄 높이차 흡수) 안에서 6개 열 클러스터 추출
	bandTol := math.Max(14.0, ySpan*0.045)
	colMergeX := math.Max(15.0, xSpan*0.035)
	for _, anchor := range semCandidates {
		var xs []float64
		for _, cand := range semCandidates {
			if math.Abs(cand.Y-anchor.Y) <= bandTol {
				xs = append(xs, cand.X)
			}
		}
		sort.Float64s(xs)
		var uniqueXs []float64
		for _, x := range xs {
			if len(uniqueXs) == 0 || math.Abs(x-uniqueXs[len(uniqueXs)-1]) > colMergeX {
				uniqueXs = append(uniqueXs, x)
			}
		}
		if len(uniqueXs) == 6 {
			return uniqueXs
		}
		// 3학년 3개년 자유학기 세부표처럼 열이 더 많은 경우 우측이 아닌 학기 기본 6열 선택 보조
		if len(uniqueXs) > 6 {
			return uniqueXs[:6]
		}
	}

	// 보조: '교과 소계' 또는 '합계(교과+창체' 행의 연속된 6개 학기 총시수(300~700 범위) X좌표로 역추적
	for _, r := range rows {
		rowText := ""
		for _, tk := range r.Tokens {
			rowText += tk.S + " "
		}
		if !strings.Contains(rowText, "교과 소계") && !strings.Contains(rowText, "합계(") {
			continue
		}
		var numXs []float64
		for _, tk := range r.Tokens {
			if v, ok := parseLeadingNumber(tk.S); ok && v >= 300 && v <= 800 {
				numXs = append(numXs, tk.X)
			}
		}
		if len(numXs) == 6 {
			sort.Float64s(numXs)
			return numXs
		}
	}
	return nil
}

func isPureNumericNoise(s string) bool {
	cleaned := strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(s, ",", ""), "-", ""))
	if cleaned == "" {
		return true
	}
	for _, r := range cleaned {
		if !unicode.IsDigit(r) && r != '.' && r != '(' && r != ')' {
			return false
		}
	}
	return true
}

// ParseCurriculumPDF는 교육청·학교 교육과정 편제표 PDF에서 원시 글리프 좌표를 복원하여
// 다중 페이지·2줄 자유학기 헤더·빈 칸이 있는 과목 행까지 정확한 학년·학기 열로 매핑합니다.
func ParseCurriculumPDF(raw []byte, semester int) (CurriculumImportResult, error) {
	reader, err := pdf.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return CurriculumImportResult{}, fmt.Errorf("PDF 열기 실패: %w", err)
	}
	numPages := reader.NumPage()
	if numPages == 0 {
		return CurriculumImportResult{}, fmt.Errorf("PDF 페이지가 비어 있습니다")
	}

	// '전학년' 요약 페이지를 최우선 탐색하고, 없으면 나머지 페이지 순회
	var pageOrder []int
	hasAnyText := false
	for p := 1; p <= numPages; p++ {
		rows, _, _ := extractVisualRowsFromPage(reader.Page(p))
		if len(rows) > 0 {
			hasAnyText = true
		}
		joined := ""
		for _, r := range rows[:min(12, len(rows))] {
			for _, tk := range r.Tokens {
				joined += tk.S + " "
			}
		}
		if strings.Contains(joined, "전학년") {
			pageOrder = append([]int{p}, pageOrder...)
		} else {
			pageOrder = append(pageOrder, p)
		}
	}
	if !hasAnyText {
		return CurriculumImportResult{}, fmt.Errorf("텍스트가 없는 스캔 이미지 PDF입니다. 엑셀(.xlsx) 또는 텍스트 PDF를 업로드해 주세요")
	}

	var lastErr error
	for _, p := range pageOrder {
		vRows, xSpan, ySpan := extractVisualRowsFromPage(reader.Page(p))
		if len(vRows) == 0 {
			continue
		}
		semXs := detectSixSemesterColumns(vRows, xSpan, ySpan)
		if len(semXs) < 6 {
			lastErr = fmt.Errorf("PDF에서 1~3학년 학기별 열 헤더(1학기/2학기)를 인식하지 못했습니다")
			continue
		}

		semStep := (semXs[5] - semXs[0]) / 5.0
		if semStep <= 0 {
			semStep = xSpan * 0.08
		}
		colTol := semStep * 0.46
		leftBoundX := semXs[0] - colTol
		subjColSplitX := leftBoundX - semStep*1.15

		table := [][]string{
			{"교과(군)", "과목", "1학년 1학기", "1학년 2학기", "2학년 1학기", "2학년 2학기", "3학년 1학기", "3학년 2학기"},
		}
		// 학교명 추출
		for _, vr := range vRows[:min(10, len(vRows))] {
			foundSchool := false
			for _, tk := range vr.Tokens {
				for _, word := range strings.Fields(tk.S) {
					if (strings.HasSuffix(word, "중학교") || strings.HasSuffix(word, "고등학교")) && len([]rune(word)) <= 16 {
						table = append([][]string{{word}}, table...)
						foundSchool = true
						break
					}
				}
				if foundSchool {
					break
				}
			}
			if foundSchool {
				break
			}
		}

		for _, vr := range vRows {
			var grpTexts []string
			var subjTexts []string
			rowCells := make([]string, 8)
			hasNum := false
			for _, tk := range vr.Tokens {
				if tk.X < leftBoundX {
					// 좌측 세로 병합 헤더('교과(군)', '창의적 체험 활동', '자유 학기 활동') 조각 제외
					if !isPureNumericNoise(tk.S) &&
						tk.S != "교" && tk.S != "과" && tk.S != "(군)" &&
						tk.S != "자유" && tk.S != "학기" && tk.S != "활동" && tk.S != "창의적" && tk.S != "체험" {
						if tk.X < subjColSplitX {
							grpTexts = append(grpTexts, tk.S)
						} else {
							subjTexts = append(subjTexts, tk.S)
						}
					}
					continue
				}
				bestCol := -1
				bestDist := colTol
				for idx, sx := range semXs {
					d := math.Abs(tk.X - sx)
					if d <= bestDist {
						bestDist = d
						bestCol = idx
					}
				}
				if bestCol >= 0 {
					if _, ok := parseLeadingNumber(tk.S); ok {
						rowCells[2+bestCol] = tk.S
						hasNum = true
					}
				}
			}
			if !hasNum || (len(grpTexts) == 0 && len(subjTexts) == 0) {
				continue
			}
			fullLeft := cleanCellText(strings.Join(append(append([]string{}, grpTexts...), subjTexts...), " "))
			if strings.Contains(fullLeft, "합계") || strings.Contains(fullLeft, "교과 소계") ||
				strings.Contains(fullLeft, "이수과목") || strings.Contains(fullLeft, "제외됨") {
				continue
			}
			if len(subjTexts) > 0 {
				rowCells[0] = cleanCellText(strings.Join(grpTexts, " "))
				rowCells[1] = cleanCellText(strings.Join(subjTexts, ""))
			} else {
				rowCells[1] = fullLeft
			}
			if rowCells[1] == "체육대체" {
				rowCells[0] = "체육"
				rowCells[1] = "체육대체(학교스포츠클럽)"
			}
			table = append(table, rowCells)
		}

		res, pErr := ParseCurriculumTableRows(table, semester)
		if pErr == nil && len(res.Subjects) > 0 {
			res.DetectedFormat = fmt.Sprintf("교육청 PDF 편제표 (%d페이지 정밀 좌표 복원 · 17주 환산)", p)
			return res, nil
		}
		lastErr = pErr
	}

	if lastErr != nil {
		return CurriculumImportResult{}, lastErr
	}
	return CurriculumImportResult{}, fmt.Errorf("PDF에서 편제 과목을 추출하지 못했습니다. 엑셀(.xlsx) 업로드를 권장합니다")
}
