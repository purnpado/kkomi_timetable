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

// CurriculumImportResult는 업로드된 학교 교육과정 편제표(.xlsx/.csv/.pdf)의 파싱 결과입니다.
type CurriculumImportResult struct {
	SchoolName     string                       `json:"schoolName"`
	DetectedFormat string                       `json:"detectedFormat"`
	Semester       int                          `json:"semester"`
	GradeTotals    map[int]int                  `json:"gradeTotals"`
	Subjects       []protocol.CurriculumSubject `json:"subjects"`
	Warnings       []string                     `json:"warnings,omitempty"`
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

	// '전학년' 시트를 최우선 선택하고, 없으면 시트 내 제목에 '전학년'이 포함된 시트 우선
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
	// UTF-8 BOM 제거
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
	gradeSemCol map[int]map[int]int // grade(1..3) -> sem(1..2) -> colIdx
	gradeCol    map[int]int         // 3열 단순 주당시수 양식용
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
	gradeStartCol := map[int]int{}

	for r := 0; r < scanLimit; r++ {
		for c, raw := range rows[r] {
			txt := cleanCellText(raw)
			if txt == "" {
				continue
			}
			if (txt == "교과" || txt == "교과(군)") && dc.groupCol < 0 {
				dc.groupCol = c
				if r > dc.headerEnd {
					dc.headerEnd = r
				}
			}
			if (txt == "과목" || txt == "교과목" || txt == "과목명") && dc.subjectCol < 0 {
				dc.subjectCol = c
				if r > dc.headerEnd {
					dc.headerEnd = r
				}
			}
			for g := 1; g <= 3; g++ {
				gTag := fmt.Sprintf("%d학년", g)
				if strings.Contains(txt, gTag) {
					if strings.Contains(txt, "1학기") {
						dc.gradeSemCol[g][1] = c
						if r > dc.headerEnd {
							dc.headerEnd = r
						}
					} else if strings.Contains(txt, "2학기") {
						dc.gradeSemCol[g][2] = c
						if r > dc.headerEnd {
							dc.headerEnd = r
						}
					} else if _, exists := gradeStartCol[g]; !exists && !strings.Contains(txt, "3개년") {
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
		for r := 0; r < scanLimit; r++ {
			if startC < len(rows[r]) && strings.Contains(cleanCellText(rows[r][startC]), "1학기") {
				dc.gradeSemCol[g][1] = startC
				if startC+1 < len(rows[r]) && strings.Contains(cleanCellText(rows[r][startC+1]), "2학기") {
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
		if dc.groupCol >= 0 {
			dc.subjectCol = dc.groupCol + 1
		} else {
			dc.subjectCol = 1
		}
	}
	return dc
}

// ParseCurriculumTableRows는 2차원 문자열 표(엑셀/CSV/PDF 공통)에서 1~3학년 편제표를 추출합니다.
func ParseCurriculumTableRows(rows [][]string, semester int) (CurriculumImportResult, error) {
	if semester != 2 {
		semester = 1
	}
	if len(rows) < 2 {
		return CurriculumImportResult{}, fmt.Errorf("편제표 데이터가 비어 있습니다")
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

	// 학기 총시수(17주 기준) 표인지 판별
	isSemTotal := false
	for r := dc.headerEnd + 1; r < len(rows); r++ {
		for g := 1; g <= 3; g++ {
			c := colForGrade(g)
			if c >= 0 && c < len(rows[r]) {
				if v, ok := parseLeadingNumber(rows[r][c]); ok && v >= 17 {
					isSemTotal = true
					break
				}
			}
		}
		if isSemTotal {
			break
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
		if dc.groupCol >= 0 {
			if gTxt := get(dc.groupCol); gTxt != "" && !strings.Contains(gTxt, "소계") && !strings.Contains(gTxt, "합계") {
				curGroup = gTxt
			}
		}
		subj := strings.TrimLeft(get(dc.subjectCol), "/·•- ")
		if subj == "" {
			// 창체 소계·자유학기 행처럼 과목 열이 비고 앞선 열(교과/영역 열)에 이름이 있는 경우 역순 탐색
			for c := dc.subjectCol - 1; c >= 0; c-- {
				alt := get(c)
				if alt == "" {
					continue
				}
				if strings.Contains(alt, "창체") || strings.Contains(alt, "진로") || strings.Contains(alt, "주제선택") || strings.Contains(alt, "학교스포츠") || strings.Contains(alt, "자율") {
					subj = alt
					break
				}
			}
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
		fullRowLabel := get(dc.groupCol) + " " + subj
		if (strings.Contains(fullRowLabel, "자율") && strings.Contains(fullRowLabel, "활동")) ||
			strings.Contains(fullRowLabel, "자치활동") ||
			strings.Contains(fullRowLabel, "동아리활동") || strings.Contains(fullRowLabel, "봉사활동") || strings.Contains(fullRowLabel, "진로활동") {
			// 개별 창체 세부 행(25(2), 9(3) 등)은 창체 소계에서 통합 처리
			continue
		}
		if sumH == 0 {
			continue
		}
		if strings.Contains(subj, "학교스포츠클럽") && !strings.Contains(subj, "체육대체") {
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

	// 창체 소계에서 학교스포츠클럽 시수를 뺀 순수 창체 시수를 '창체(자율·동아리·진로)' 행으로 자동 추가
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

	// 자유학기 활동이 감지된 학년은 지필평가 미실시 + 자유학기 플래그 자동 반영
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
		return CurriculumImportResult{}, fmt.Errorf("추출된 과목이 없습니다. 표준 양식(.xlsx)을 확인하거나 학기를 바꿔 다시 시도해 주세요")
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

func classifyImportedSubject(rawGroup, subj string) (group string, isAutonomous bool, isFree bool, hasExam bool) {
	s := strings.TrimSpace(subj)
	g := strings.TrimSpace(rawGroup)
	if strings.Contains(s, "진로탐색") || strings.Contains(s, "진로 탐색") || strings.Contains(s, "주제선택") || strings.Contains(g, "자유학기") {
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
		// 두광중 '문제 해결과 프로그래밍', 신일중 '인공지능과 미래사회(중)', 울산중앙중 '회복적 생활' 등 학교자율시간 개설 과목 자동 감지
		return "학교자율시간", true, false, false
	}
	examCore := []string{"국어", "사회", "역사", "수학", "과학", "영어", "한국사", "물리", "화학", "생명", "지구", "문학", "대수"}
	for _, kw := range examCore {
		if strings.Contains(s, kw) {
			hasExam = true
			break
		}
	}
	if g == "" {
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
		return "스동"
	}
	if strings.Contains(s, "진로") && strings.Contains(s, "탐색") {
		return "진탐"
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
