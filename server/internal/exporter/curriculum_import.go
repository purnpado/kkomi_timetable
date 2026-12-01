package exporter

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

// CurriculumImportResult는 업로드된 학교 교육과정 편제표(.xlsx/.hwpx/.pdf/.csv)의 파싱 결과입니다.
type CurriculumImportResult struct {
	SchoolName       string                               `json:"schoolName"`
	DetectedFormat   string                               `json:"detectedFormat"`
	Semester         int                                  `json:"semester"`
	GradeTotals      map[int]int                          `json:"gradeTotals"`
	Subjects         []protocol.CurriculumSubject         `json:"subjects"`
	SemesterSubjects map[int][]protocol.CurriculumSubject `json:"semesterSubjects,omitempty"` // 다중 파일에 1·2학기가 모두 포함된 경우 학기별 분리 결과
	Warnings         []string                             `json:"warnings,omitempty"`
}

var leadNumberRe = regexp.MustCompile(`^\s*(\d+(?:\.\d+)?)`)

func parseLeadingNumber(raw string) (float64, bool) {
	s := strings.ReplaceAll(strings.TrimSpace(raw), ",", "")
	m := leadNumberRe.FindStringSubmatch(s)
	if len(m) < 2 {
		return 0, false
	}
	v, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return 0, false
	}
	return v, true
}

// toWeeklyHours는 학기 총시수(17주 기준, 12 이상)를 주당 시수로 환산하고, 이미 주당 시수면 그대로 반환합니다.
func toWeeklyHours(rawVal float64, isSemesterTotal bool) int {
	if rawVal <= 0 {
		return 0
	}
	if isSemesterTotal || rawVal >= 12 {
		w := int(math.Round(rawVal / 17.0))
		if w == 0 && rawVal >= 8 {
			return 1
		}
		return w
	}
	return int(math.Round(rawVal))
}

func cleanCellText(s string) string {
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	return strings.Join(strings.Fields(s), " ")
}

// ParseCurriculumXLSX는 엑셀(.xlsx) 교육과정 편제표를 파싱해 학기별 1~3학년 주당 시수 편제표로 변환합니다.
func ParseCurriculumXLSX(raw []byte, semester int) (CurriculumImportResult, error) {
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		return CurriculumImportResult{}, fmt.Errorf("엑셀 파일 열기 실패: %w", err)
	}
	defer func() { _ = f.Close() }()
	sheets := f.GetSheetList()
	if len(sheets) == 0 {
		return CurriculumImportResult{}, fmt.Errorf("엑셀 시트가 비어 있습니다")
	}

	// '전학년' 시트를 최우선 선택하고, 없으면 '편제'가 포함된 시트 우선
	pickedSheet := sheets[0]
	for _, sh := range sheets {
		if strings.Contains(sh, "전학년") || strings.Contains(sh, "편제") {
			pickedSheet = sh
			break
		}
	}
	rows, err := f.GetRows(pickedSheet)
	if err != nil {
		return CurriculumImportResult{}, fmt.Errorf("엑셀 시트(%s) 읽기 실패: %w", pickedSheet, err)
	}
	return ParseCurriculumTableRows(rows, semester)
}

// ParseCurriculumCSV는 CSV 교육과정 편제표 파일을 파싱합니다.
func ParseCurriculumCSV(raw []byte, semester int) (CurriculumImportResult, error) {
	trimmed := bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	r := csv.NewReader(bytes.NewReader(trimmed))
	r.FieldsPerRecord = -1
	rows, err := r.ReadAll()
	if err != nil {
		return CurriculumImportResult{}, fmt.Errorf("CSV 파싱 실패: %w", err)
	}
	return ParseCurriculumTableRows(rows, semester)
}

type detectedCols struct {
	groupCol    int
	subjectCol  int
	gradeSemCol map[int]map[int]int
	gradeCol    map[int]int
	headerEnd   int
	formatName  string
}

func detectCurriculumColumns(rows [][]string) detectedCols {
	dc := detectedCols{
		groupCol:    -1,
		subjectCol:  -1,
		gradeSemCol: map[int]map[int]int{1: {}, 2: {}, 3: {}},
		gradeCol:    map[int]int{},
		headerEnd:   0,
		formatName:  "교육과정 편제표",
	}
	scanLimit := min(10, len(rows))
	headerScanEnd := scanLimit
	for r := 1; r < scanLimit; r++ {
		if rowHasCurriculumNumbers(rows[r]) {
			headerScanEnd = r
			break
		}
	}

	gradeStartCol := map[int]int{}
	metaCol := -1

	for r := 0; r < headerScanEnd; r++ {
		for c, raw := range rows[r] {
			txt := cleanCellText(raw)
			if txt == "" {
				continue
			}
			noSpace := strings.ReplaceAll(txt, " ", "")
			if (noSpace == "교과" || noSpace == "교과(군)") && dc.groupCol < 0 {
				dc.groupCol = c
				if r > dc.headerEnd {
					dc.headerEnd = r
				}
			}
			if (noSpace == "과목" || noSpace == "교과목" || noSpace == "과목명") && dc.subjectCol < 0 {
				dc.subjectCol = c
				if r > dc.headerEnd {
					dc.headerEnd = r
				}
			}
			if (strings.Contains(noSpace, "기준시수") || strings.Contains(noSpace, "기준단위")) && metaCol < 0 {
				metaCol = c
			}
			for g := 1; g <= 3; g++ {
				gTag := fmt.Sprintf("%d학년", g)
				if strings.Contains(noSpace, gTag) {
					if strings.Contains(noSpace, "1학기") {
						dc.gradeSemCol[g][1] = c
						if r > dc.headerEnd {
							dc.headerEnd = r
						}
					} else if strings.Contains(noSpace, "2학기") {
						dc.gradeSemCol[g][2] = c
						if r > dc.headerEnd {
							dc.headerEnd = r
						}
					} else if _, exists := gradeStartCol[g]; !exists && !strings.Contains(noSpace, "3개년") {
						gradeStartCol[g] = c
						if r > dc.headerEnd {
							dc.headerEnd = r
						}
					}
				}
			}
		}
	}

	// "1학년(2026)" 아래 행에 "1학기", "2학기"가 나란히 있는 교육청 표준 2단 헤더 매칭
	for g := 1; g <= 3; g++ {
		if len(dc.gradeSemCol[g]) == 2 {
			continue
		}
		startC, ok := gradeStartCol[g]
		if !ok {
			continue
		}
		foundSem := false
		for r := 0; r < headerScanEnd; r++ {
			if startC < len(rows[r]) && strings.Contains(strings.ReplaceAll(rows[r][startC], " ", ""), "1학기") {
				dc.gradeSemCol[g][1] = startC
				if startC+1 < len(rows[r]) && strings.Contains(strings.ReplaceAll(rows[r][startC+1], " ", ""), "2학기") {
					dc.gradeSemCol[g][2] = startC + 1
				}
				if r > dc.headerEnd {
					dc.headerEnd = r
				}
				foundSem = true
				break
			}
		}
		if !foundSem {
			dc.gradeCol[g] = startC
		}
	}

	if len(dc.gradeSemCol[1]) > 0 && len(dc.gradeSemCol[2]) > 0 {
		dc.formatName = "교육청 표준 편제표 (학년·학기별 6열 · 17주 자동 환산)"
	} else if len(dc.gradeCol) > 0 {
		dc.formatName = "학년별 주당 시수 편제표 (3열)"
	}

	if dc.subjectCol < 0 {
		firstRightCol := -1
		for _, cand := range []int{metaCol, dc.gradeSemCol[1][1], dc.gradeCol[1]} {
			if cand > 0 && (firstRightCol < 0 || cand < firstRightCol) {
				firstRightCol = cand
			}
		}
		if firstRightCol >= 3 {
			dc.subjectCol = firstRightCol - 1
			if dc.groupCol < 0 {
				dc.groupCol = firstRightCol - 2
			}
		} else if firstRightCol == 2 {
			dc.groupCol = 0
			dc.subjectCol = 1
		} else if dc.groupCol >= 0 {
			dc.subjectCol = dc.groupCol + 1
		} else {
			dc.subjectCol = 1
		}
	}
	return dc
}

// ParseCurriculumTableRows는 2차원 문자열 표(엑셀/CSV/PDF/HWPX 공통)에서 1~3학년 편제표를 추출합니다.
func ParseCurriculumTableRows(rows [][]string, semester int) (CurriculumImportResult, error) {
	if semester != 2 {
		semester = 1
	}
	if len(rows) < 2 {
		return CurriculumImportResult{}, fmt.Errorf("편제표 데이터가 비어 있습니다")
	}
	if isNEISCurriculumReport(rows) {
		return parseNEISCurriculumReportRows(rows)
	}

	schoolName := ""
	for r := 0; r < min(4, len(rows)); r++ {
		for _, cell := range rows[r] {
			txt := cleanCellText(cell)
			if (strings.HasSuffix(txt, "중학교") || strings.HasSuffix(txt, "고등학교")) && len([]rune(txt)) <= 16 {
				schoolName = txt
				break
			}
		}
		if schoolName != "" {
			break
		}
	}

	dc := detectCurriculumColumns(rows)
	colForGrade := func(g int) int {
		if c, ok := dc.gradeSemCol[g][semester]; ok {
			return c
		}
		if c, ok := dc.gradeSemCol[g][1]; ok {
			return c
		}
		if c, ok := dc.gradeCol[g]; ok {
			return c
		}
		return -1
	}
	if colForGrade(1) < 0 && colForGrade(2) < 0 && colForGrade(3) < 0 {
		return CurriculumImportResult{}, fmt.Errorf("1~3학년 시수 열을 찾을 수 없습니다 (헤더에 '1학년', '2학년', '3학년'이 필요합니다)")
	}

	isSemTotal := false
	hasCreativeSubtotalRow := false
	for r := dc.headerEnd + 1; r < len(rows); r++ {
		for _, cell := range rows[r] {
			noSp := strings.ReplaceAll(cell, " ", "")
			if strings.Contains(noSp, "창체소계") {
				hasCreativeSubtotalRow = true
			}
		}
		for g := 1; g <= 3; g++ {
			c := colForGrade(g)
			if c >= 0 && c < len(rows[r]) {
				if v, ok := parseLeadingNumber(rows[r][c]); ok && v >= 17 {
					isSemTotal = true
				}
			}
		}
	}

	var curGroup string
	var subjects []protocol.CurriculumSubject
	sportHours := map[int]int{1: 0, 2: 0, 3: 0}
	creativeTotal := map[int]int{1: 0, 2: 0, 3: 0}
	hasCreativeSubtotal := false
	freeSemGrade := map[int]bool{}

	for r := dc.headerEnd + 1; r < len(rows); r++ {
		row := rows[r]
		get := func(c int) string {
			if c >= 0 && c < len(row) {
				return cleanCellText(row[c])
			}
			return ""
		}

		subj := strings.TrimLeft(get(dc.subjectCol), "/·•- ")
		usedSubjCol := dc.subjectCol
		if subj == "" {
			for c := dc.subjectCol - 1; c >= 0; c-- {
				alt := strings.TrimLeft(get(c), "/·•- ")
				if alt == "" || isOuterSectionLabel(alt) {
					continue
				}
				subj = alt
				usedSubjCol = c
				break
			}
		}

		for c := dc.subjectCol - 1; c >= 0; c-- {
			if c == usedSubjCol {
				continue
			}
			gTxt := get(c)
			if gTxt == "" || strings.Contains(gTxt, "소계") || strings.Contains(gTxt, "합계") {
				continue
			}
			if c == 0 && (gTxt == "교과(군)" || gTxt == "교과") {
				continue
			}
			curGroup = gTxt
			break
		}

		if subj == "" || subj == "0" || subj == "-" {
			continue
		}
		if strings.Contains(subj, "교과 소계") || strings.Contains(subj, "합계") || strings.Contains(subj, "이수과목") || strings.Contains(subj, "제외됨") || strings.Contains(subj, "저작권") || subj == "소계" {
			continue
		}

		gh := map[int]int{1: 0, 2: 0, 3: 0}
		sumH := 0
		for g := 1; g <= 3; g++ {
			c := colForGrade(g)
			if v, ok := parseLeadingNumber(get(c)); ok {
				h := toWeeklyHours(v, isSemTotal)
				gh[g] = h
				sumH += h
			}
		}

		if strings.Contains(subj, "창체 소계") || strings.Contains(subj, "창체소계") {
			hasCreativeSubtotal = true
			for g := 1; g <= 3; g++ {
				creativeTotal[g] = gh[g]
			}
			continue
		}

		var curLeftParts []string
		for c := 0; c <= dc.subjectCol; c++ {
			if v := get(c); v != "" {
				curLeftParts = append(curLeftParts, v)
			}
		}
		fullRowLabel := strings.Join(curLeftParts, " ")
		if hasCreativeSubtotalRow &&
			!strings.Contains(subj, "스포츠클럽") &&
			!strings.Contains(subj, "탐색") &&
			!strings.Contains(subj, "주제선택") &&
			((strings.Contains(fullRowLabel, "자율") && strings.Contains(fullRowLabel, "활동")) ||
				strings.Contains(fullRowLabel, "자치활동") ||
				strings.Contains(fullRowLabel, "동아리활동") ||
				strings.Contains(fullRowLabel, "봉사활동") ||
				strings.Contains(fullRowLabel, "진로활동")) {
			continue
		}
		if sumH == 0 {
			continue
		}
		if strings.Contains(subj, "스포츠클럽") && !strings.Contains(subj, "체육대체") {
			for g := 1; g <= 3; g++ {
				sportHours[g] = gh[g]
			}
		}

		normGroup, isAutonomous, isFree, hasExam := classifyImportedSubject(curGroup, subj)
		if isFree {
			for g := 1; g <= 3; g++ {
				if gh[g] > 0 {
					freeSemGrade[g] = true
				}
			}
		}
		if isAutonomous {
			normGroup = "학교자율시간"
		}
		isNonGraded := protocol.IsNonGradedSubject(normGroup, subj, isFree || isAutonomous)
		examMap := map[int]bool{
			1: !isNonGraded && hasExam && gh[1] > 0,
			2: !isNonGraded && hasExam && gh[2] > 0,
			3: !isNonGraded && hasExam && gh[3] > 0,
		}
		subjects = append(subjects, protocol.CurriculumSubject{
			ID:           fmt.Sprintf("imp-%d", len(subjects)+1),
			Group:        normGroup,
			Subject:      subj,
			ShortSubject: shortSubjLabel(subj),
			GradeHours:   gh,
			GradeHasExam: examMap,
			IsNonGraded:  isNonGraded,
			BlockHours:   1,
		})
	}

	if hasCreativeSubtotal {
		creH := map[int]int{1: 0, 2: 0, 3: 0}
		creSum := 0
		for g := 1; g <= 3; g++ {
			rem := creativeTotal[g] - sportHours[g]
			if rem < 0 {
				rem = 0
			}
			creH[g] = rem
			creSum += rem
		}
		if creSum > 0 {
			subjects = append(subjects, protocol.CurriculumSubject{
				ID:           fmt.Sprintf("imp-cre-%d", len(subjects)+1),
				Group:        "창체",
				Subject:      "창체(자율·동아리·진로)",
				ShortSubject: "창체",
				GradeHours:   creH,
				GradeHasExam: map[int]bool{1: false, 2: false, 3: false},
				IsNonGraded:  true,
				BlockHours:   1,
			})
		}
	}

	for i := range subjects {
		if len(freeSemGrade) > 0 {
			subjects[i].IsFreeSemester = make(map[int]bool)
			for g, on := range freeSemGrade {
				if on {
					subjects[i].IsFreeSemester[g] = true
					subjects[i].GradeHasExam[g] = false
				}
			}
		}
	}

	if len(subjects) == 0 {
		return CurriculumImportResult{}, fmt.Errorf("추출된 과목이 없습니다. 표준 양식(.xlsx/.hwpx)을 확인하거나 학기를 바꿔 다시 시도해 주세요")
	}
	totals := map[int]int{1: 0, 2: 0, 3: 0}
	for _, s := range subjects {
		for g := 1; g <= 3; g++ {
			totals[g] += s.GradeHours[g]
		}
	}
	return CurriculumImportResult{
		SchoolName:     schoolName,
		DetectedFormat: dc.formatName,
		Semester:       semester,
		GradeTotals:    totals,
		Subjects:       subjects,
	}, nil
}
