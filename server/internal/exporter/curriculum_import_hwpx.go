package exporter

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
)

type hwpxExtractedTable struct {
	ContextTitle string
	Grid         [][]string
}

type hwpxCellPlacement struct {
	row     int
	col     int
	rowSpan int
	colSpan int
	hasAddr bool
	textBuf strings.Builder
}

type hwpxTableBuilder struct {
	contextTitle string
	curRow       int
	maxRow       int
	maxCol       int
	occupied     map[[2]int]bool
	cells        map[[2]int]string
}

func newHWPXTableBuilder(contextTitle string) *hwpxTableBuilder {
	return &hwpxTableBuilder{
		contextTitle: contextTitle,
		curRow:       -1,
		occupied:     make(map[[2]int]bool),
		cells:        make(map[[2]int]string),
	}
}

func (b *hwpxTableBuilder) placeCell(cp *hwpxCellPlacement) {
	rs := max(1, cp.rowSpan)
	cs := max(1, cp.colSpan)
	r := cp.row
	c := cp.col
	if !cp.hasAddr {
		r = max(0, b.curRow)
		c = 0
		for b.occupied[[2]int{r, c}] {
			c++
		}
	}
	for dr := 0; dr < rs; dr++ {
		for dc := 0; dc < cs; dc++ {
			b.occupied[[2]int{r + dr, c + dc}] = true
		}
	}
	if r+rs > b.maxRow {
		b.maxRow = r + rs
	}
	if c+cs > b.maxCol {
		b.maxCol = c + cs
	}
	txt := cleanCellText(cp.textBuf.String())
	if txt != "" {
		b.cells[[2]int{r, c}] = txt
	}
}

func (b *hwpxTableBuilder) toGrid() [][]string {
	if b.maxRow <= 0 || b.maxCol <= 0 {
		return nil
	}
	grid := make([][]string, b.maxRow)
	for r := 0; r < b.maxRow; r++ {
		row := make([]string, b.maxCol)
		for c := 0; c < b.maxCol; c++ {
			row[c] = b.cells[[2]int{r, c}]
		}
		grid[r] = row
	}
	return grid
}

func xmlAttrInt(attrs []xml.Attr, localName string) (int, bool) {
	for _, a := range attrs {
		if a.Name.Local == localName {
			v, err := strconv.Atoi(strings.TrimSpace(a.Value))
			if err == nil {
				return v, true
			}
		}
	}
	return 0, false
}

// extractHWPXStructuredTables는 OWPML section*.xml에서 병합 셀(<cellAddr>, <cellSpan>) 좌표를 반영한
// 정밀 2차원 표 목록과 본문 문단 텍스트 목록을 함께 추출합니다.
func extractHWPXStructuredTables(xmlBytes []byte) ([]hwpxExtractedTable, []string) {
	dec := xml.NewDecoder(bytes.NewReader(xmlBytes))
	var tables []hwpxExtractedTable
	var paragraphs []string

	var tblStack []*hwpxTableBuilder
	var cellStack []*hwpxCellPlacement
	var paraBuf strings.Builder
	var lastHeading string
	inPara := false
	inText := false

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "tbl":
				// 표가 문단(<hp:p>) 내부 런에 포함된 경우 직전까지 누적된 문단 제목을 문맥으로 전달
				ctx := lastHeading
				if len(cellStack) == 0 {
					if curP := cleanCellText(paraBuf.String()); curP != "" {
						ctx = curP
					}
				}
				tblStack = append(tblStack, newHWPXTableBuilder(ctx))
			case "tr":
				if len(tblStack) > 0 {
					tblStack[len(tblStack)-1].curRow++
				}
			case "tc":
				if len(tblStack) > 0 {
					cellStack = append(cellStack, &hwpxCellPlacement{rowSpan: 1, colSpan: 1})
				}
			case "cellAddr":
				if len(cellStack) > 0 {
					cur := cellStack[len(cellStack)-1]
					cAddr, okC := xmlAttrInt(t.Attr, "colAddr")
					rAddr, okR := xmlAttrInt(t.Attr, "rowAddr")
					if okC && okR && cAddr >= 0 && rAddr >= 0 {
						cur.col = cAddr
						cur.row = rAddr
						cur.hasAddr = true
					}
				}
			case "cellSpan":
				if len(cellStack) > 0 {
					cur := cellStack[len(cellStack)-1]
					if cs, ok := xmlAttrInt(t.Attr, "colSpan"); ok && cs >= 1 {
						cur.colSpan = cs
					}
					if rs, ok := xmlAttrInt(t.Attr, "rowSpan"); ok && rs >= 1 {
						cur.rowSpan = rs
					}
				}
			case "p":
				if len(cellStack) == 0 {
					inPara = true
					paraBuf.Reset()
				}
			case "t":
				inText = true
			case "lineBreak", "tab", "fwSpace":
				if len(cellStack) > 0 {
					cellStack[len(cellStack)-1].textBuf.WriteString(" ")
				} else if inPara {
					paraBuf.WriteString(" ")
				}
			}
		case xml.CharData:
			if inText {
				s := string(t)
				if len(cellStack) > 0 {
					cellStack[len(cellStack)-1].textBuf.WriteString(s)
				} else if inPara {
					paraBuf.WriteString(s)
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inText = false
			case "p":
				if len(cellStack) > 0 {
					cellStack[len(cellStack)-1].textBuf.WriteString(" ")
				} else if inPara {
					if s := cleanCellText(paraBuf.String()); s != "" {
						paragraphs = append(paragraphs, s)
						lastHeading = s
					}
					inPara = false
				}
			case "tc":
				if len(cellStack) > 0 && len(tblStack) > 0 {
					cp := cellStack[len(cellStack)-1]
					cellStack = cellStack[:len(cellStack)-1]
					tblStack[len(tblStack)-1].placeCell(cp)
				}
			case "tbl":
				if len(tblStack) > 0 {
					tb := tblStack[len(tblStack)-1]
					tblStack = tblStack[:len(tblStack)-1]
					if grid := tb.toGrid(); len(grid) >= 3 {
						tables = append(tables, hwpxExtractedTable{
							ContextTitle: tb.contextTitle,
							Grid:         grid,
						})
					}
				}
			}
		}
	}
	return tables, paragraphs
}

// ParseCurriculumHWPX는 한글(.hwpx) 교육과정 편제표 문서에서 병합 셀이 복원된 표를 추출해
// 학기별 1~3학년 주당 시수 편제표로 변환합니다.
func ParseCurriculumHWPX(raw []byte, semester int) (CurriculumImportResult, error) {
	// 구형 바이너리 한글(.hwp, OLE Compound File) 업로드 시 친절한 변환 안내 반환
	if bytes.HasPrefix(raw, []byte{0xD0, 0xCF, 0x11, 0xE0}) {
		return CurriculumImportResult{}, fmt.Errorf("구형 한글(.hwp) 파일은 직접 읽을 수 없습니다. 한글 프로그램에서 [다른 이름으로 저장 → 한글 표준 문서(.hwpx) 또는 PDF(.pdf)]로 저장한 뒤 업로드해 주세요")
	}

	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return CurriculumImportResult{}, fmt.Errorf("HWPX 파일 열기 실패 (올바른 .hwpx 파일이 아닙니다): %w", err)
	}

	var sectionFiles []*zip.File
	for _, f := range zr.File {
		low := strings.ToLower(f.Name)
		if strings.HasPrefix(low, "contents/section") && strings.HasSuffix(low, ".xml") {
			sectionFiles = append(sectionFiles, f)
		}
	}
	if len(sectionFiles) == 0 {
		return CurriculumImportResult{}, fmt.Errorf("HWPX 문서 본문(Contents/section*.xml)을 찾을 수 없습니다")
	}
	sort.Slice(sectionFiles, func(i, j int) bool { return sectionFiles[i].Name < sectionFiles[j].Name })

	var allTables []hwpxExtractedTable
	var allParas []string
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
		tbls, paras := extractHWPXStructuredTables(xmlBytes)
		allTables = append(allTables, tbls...)
		allParas = append(allParas, paras...)
	}
	if len(allTables) == 0 {
		return CurriculumImportResult{}, fmt.Errorf("HWPX 문서 내부에서 교육과정 편제표(<hp:tbl>)를 찾지 못했습니다")
	}

	docSchoolName := extractSchoolNameFromTexts(allParas)

	// '전학년' 제목이 붙은 총괄 편제표를 최우선으로 탐색하고, 나머지는 순서대로 시도
	var order []int
	for idx, tb := range allTables {
		if len(tb.Grid) < 3 || len(tb.Grid[0]) < 4 {
			continue
		}
		topPreview := tb.ContextTitle + " "
		for r := 0; r < min(4, len(tb.Grid)); r++ {
			topPreview += strings.Join(tb.Grid[r], " ") + " "
		}
		if strings.Contains(topPreview, "전학년") {
			order = append([]int{idx}, order...)
		} else {
			order = append(order, idx)
		}
	}
	if len(order) == 0 {
		return CurriculumImportResult{}, fmt.Errorf("HWPX 문서에서 1~3학년 시수 열이 포함된 편제표를 찾지 못했습니다")
	}

	var lastErr error
	for _, idx := range order {
		rows := allTables[idx].Grid
		if docSchoolName != "" {
			rows = append([][]string{{docSchoolName}}, rows...)
		}
		res, pErr := ParseCurriculumTableRows(rows, semester)
		if pErr == nil && len(res.Subjects) > 0 {
			if res.SchoolName == "" {
				res.SchoolName = docSchoolName
			}
			res.DetectedFormat = "한글(.hwpx) 교육과정 편제표 (병합 셀 정밀 복원 · 17주 환산)"
			return res, nil
		}
		lastErr = pErr
	}
	if lastErr != nil {
		return CurriculumImportResult{}, lastErr
	}
	return CurriculumImportResult{}, fmt.Errorf("HWPX 문서에서 편제 과목을 추출하지 못했습니다")
}

func extractSchoolNameFromTexts(lines []string) string {
	for _, line := range lines {
		for _, rawWord := range strings.Fields(line) {
			w := strings.Trim(rawWord, "[]()<>「」『』,.:; ")
			if (strings.HasSuffix(w, "중학교") || strings.HasSuffix(w, "고등학교")) && len([]rune(w)) <= 16 {
				return w
			}
		}
	}
	return ""
}

func rowHasCurriculumNumbers(row []string) bool {
	cnt := 0
	for _, raw := range row {
		txt := cleanCellText(raw)
		if txt == "" || strings.Contains(txt, "학년") || strings.Contains(txt, "학기") ||
			strings.Contains(txt, "개년") || strings.Contains(txt, "년") {
			continue
		}
		if _, ok := parseLeadingNumber(txt); ok {
			cnt++
			if cnt >= 2 {
				return true
			}
		}
	}
	return false
}

func isOuterSectionLabel(s string) bool {
	noSpace := strings.ReplaceAll(s, " ", "")
	switch noSpace {
	case "구분", "교과", "교과(군)", "창의적체험활동", "자유학기활동":
		return true
	}
	return false
}

func classifyImportedSubject(rawGroup, subj string) (group string, isAutonomous bool, isFree bool, hasExam bool) {
	s := strings.TrimSpace(subj)
	g := strings.TrimSpace(rawGroup)
	if strings.Contains(s, "진로탐색") || strings.Contains(s, "진로 탐색") || strings.Contains(s, "주제선택") ||
		strings.Contains(s, "예술·체육") || strings.Contains(g, "자유학기") {
		return "자유학기", false, true, false
	}
	if strings.Contains(s, "스포츠") || strings.Contains(s, "창체") {
		return "창체", false, false, false
	}
	if strings.Contains(g, "학교자율") || strings.Contains(s, "학교자율") || strings.Contains(s, "자율시간") ||
		strings.Contains(s, "인공지능") || strings.Contains(s, "프로그래밍") || strings.Contains(s, "미래사회") {
		return "학교자율시간", true, false, false
	}
	standardNonAuto := []string{
		"국어", "사회", "역사", "도덕", "수학", "과학", "기술", "가정", "정보",
		"체육", "음악", "미술", "영어", "한문", "일본어", "중국어", "진로와 직업", "보건", "환경", "연극",
		"공통국어", "문학", "공통수학", "대수", "공통영어", "통합사회", "한국사", "통합과학", "물리", "화학", "생명", "지구",
	}
	matchedStd := false
	for _, kw := range standardNonAuto {
		if strings.Contains(s, kw) {
			matchedStd = true
			break
		}
	}
	if !matchedStd {
		return "학교자율시간", true, false, false
	}
	examCore := []string{"국어", "사회", "역사", "수학", "과학", "영어", "한국사", "물리", "화학", "생명", "지구", "문학", "대수"}
	for _, kw := range examCore {
		if strings.Contains(s, kw) {
			hasExam = true
			break
		}
	}
	if g == "" || g == "교과(군)" || g == "교과" {
		g = "기타"
	}
	return g, false, false, hasExam
}

func shortSubjLabel(subj string) string {
	s := strings.TrimSpace(subj)
	if strings.Contains(s, "기술") && strings.Contains(s, "가정") {
		return "기가"
	}
	if strings.Contains(s, "스포츠") {
		return "스포츠"
	}
	if strings.Contains(s, "동아리") {
		return "동아리"
	}
	if strings.Contains(s, "자율") || strings.Contains(s, "자치") {
		return "자율"
	}
	if strings.Contains(s, "진로") && strings.Contains(s, "탐색") {
		return "진탐"
	}
	if strings.Contains(s, "진로") {
		return "진로"
	}
	if strings.Contains(s, "주제선택") {
		return "주제"
	}
	r := []rune(s)
	if len(r) > 2 {
		return string(r[:2])
	}
	return s
}
