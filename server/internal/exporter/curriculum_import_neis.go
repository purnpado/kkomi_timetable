package exporter

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

var (
	neisGradeSemRe  = regexp.MustCompile(`([1-3])\s*학년\s*([12])\s*학기`)
	neisSchoolNmRe  = regexp.MustCompile(`[가-힣A-Za-z0-9]+(?:중학교|고등학교|여중|여고|특수학교)`)
	neisLeadDotTrim = regexp.MustCompile(`^[.\s·•]+`)
)

// isNEISCurriculumReport는 나이스(NEIS) 「학교교육과정 편제 및 시간배당 관리 보고서」 표준 엑셀/표 형식인지 판별합니다.
func isNEISCurriculumReport(rows [][]string) bool {
	hasTitle := false
	hasHeaders := false
	limit := min(12, len(rows))
	for r := 0; r < limit; r++ {
		joined := strings.Join(rows[r], " ")
		if strings.Contains(joined, "학교교육과정 편제 및 시간배당 관리 보고서") || strings.Contains(joined, "편제 및 시간배당") {
			hasTitle = true
		}
		if strings.Contains(joined, "편제명") && strings.Contains(joined, "과목명") && strings.Contains(joined, "성적처리유형") {
			hasHeaders = true
		}
	}
	return hasTitle || hasHeaders
}

type neisReportCols struct {
	planCol   int
	planHrCol int
	subjCol   int
	gradeType int
	subjHrCol int
	freeCol   int
	autoCol   int
}

func detectNEISHeaderCols(row []string) (neisReportCols, bool) {
	cols := neisReportCols{
		planCol: -1, planHrCol: -1, subjCol: -1, gradeType: -1, subjHrCol: -1, freeCol: -1, autoCol: -1,
	}
	for c, raw := range row {
		txt := strings.ReplaceAll(cleanCellText(raw), " ", "")
		switch {
		case txt == "편제명":
			cols.planCol = c
		case txt == "과목명":
			cols.subjCol = c
		case strings.Contains(txt, "성적처리유형"):
			cols.gradeType = c
		case strings.Contains(txt, "자유학기"):
			cols.freeCol = c
		case strings.Contains(txt, "학교자율"):
			cols.autoCol = c
		case txt == "시수":
			if cols.planHrCol < 0 {
				cols.planHrCol = c
			} else if cols.subjHrCol < 0 {
				cols.subjHrCol = c
			}
		}
	}
	if cols.subjHrCol < 0 {
		cols.subjHrCol = cols.planHrCol
	}
	ok := cols.planCol >= 0 && cols.subjCol >= 0 && cols.subjHrCol >= 0
	return cols, ok
}

func cellAt(row []string, idx int) string {
	if idx < 0 || idx >= len(row) {
		return ""
	}
	return cleanCellText(row[idx])
}

func normalizeNEISGroup(raw string) string {
	s := strings.TrimSpace(neisLeadDotTrim.ReplaceAllString(raw, ""))
	switch {
	case strings.Contains(s, "사회") || strings.Contains(s, "역사") || strings.Contains(s, "도덕"):
		return "사회/역사/도덕"
	case strings.Contains(s, "과학") || strings.Contains(s, "기술") || strings.Contains(s, "정보"):
		return "과학/기술·가정/정보"
	case strings.Contains(s, "예술") || strings.Contains(s, "음악") || strings.Contains(s, "미술"):
		return "예술"
	case strings.Contains(s, "체육"):
		return "체육"
	case strings.Contains(s, "국어"):
		return "국어"
	case strings.Contains(s, "수학"):
		return "수학"
	case strings.Contains(s, "영어"):
		return "영어"
	case strings.Contains(s, "선택") || strings.Contains(s, "교양"):
		return "선택"
	case strings.Contains(s, "자유학기"):
		return "자유학기"
	case strings.Contains(s, "창의적"):
		return "창체"
	default:
		if s == "" {
			return "기타"
		}
		return s
	}
}

func deriveCurriculumShortName(name string) string {
	clean := strings.TrimSpace(name)
	if idx := strings.Index(clean, "("); idx > 0 {
		clean = strings.TrimSpace(clean[:idx])
	}
	clean = strings.ReplaceAll(clean, "·", "")
	clean = strings.ReplaceAll(clean, " ", "")
	runes := []rune(clean)
	if len(runes) <= 2 {
		return clean
	}
	return string(runes[:2])
}

func normalizeNEISFreeActivityName(planName string) string {
	clean := strings.TrimSpace(neisLeadDotTrim.ReplaceAllString(planName, ""))
	clean = strings.TrimSuffix(clean, "활동")
	if clean == "" {
		return "자유학기활동"
	}
	return fmt.Sprintf("자유학기(%s)", clean)
}

func parseNEISCurriculumReportRows(rows [][]string) (CurriculumImportResult, error) {
	grade := 1
	fileSem := 1
	schoolName := ""
	var cols neisReportCols
	hasCols := false

	for _, row := range rows {
		for _, cell := range row {
			txt := cleanCellText(cell)
			if txt == "" {
				continue
			}
			if m := neisGradeSemRe.FindStringSubmatch(txt); len(m) == 3 {
				if g, err := strconv.Atoi(m[1]); err == nil && g >= 1 && g <= 3 {
					grade = g
				}
				if s, err := strconv.Atoi(m[2]); err == nil && (s == 1 || s == 2) {
					fileSem = s
				}
			}
			if schoolName == "" {
				if sm := neisSchoolNmRe.FindString(txt); sm != "" {
					schoolName = sm
				}
			}
		}
		if !hasCols {
			if c, ok := detectNEISHeaderCols(row); ok {
				cols = c
				hasCols = true
			}
		}
	}
	if !hasCols {
		return CurriculumImportResult{}, fmt.Errorf("나이스 편제 보고서 헤더(편제명·과목명·시수)를 찾지 못했습니다")
	}

	section := "" // "교과" | "창체" | "자유학기"
	currentGroup := "기타"
	hasFreeSemester := false
	creativeWeekly := 0
	var subjects []protocol.CurriculumSubject
	subjIdx := map[string]int{}

	addOrMerge := func(item protocol.CurriculumSubject) {
		key := item.Group + "|" + item.Subject
		if idx, exists := subjIdx[key]; exists {
			subjects[idx].GradeHours[grade] += item.GradeHours[grade]
			if item.GradeHasExam[grade] {
				subjects[idx].GradeHasExam[grade] = true
			}
			if item.IsFreeSemester[grade] {
				subjects[idx].IsFreeSemester[grade] = true
			}
			return
		}
		subjIdx[key] = len(subjects)
		subjects = append(subjects, item)
	}

	for _, row := range rows {
		joined := strings.Join(row, " ")
		if strings.Contains(joined, "학교교육과정 편제 및 시간배당 관리 보고서") ||
			(strings.Contains(joined, "편제명") && strings.Contains(joined, "과목명")) ||
			neisGradeSemRe.MatchString(joined) {
			continue
		}

		planRaw := cellAt(row, cols.planCol)
		planClean := strings.TrimSpace(neisLeadDotTrim.ReplaceAllString(planRaw, ""))
		subjName := cellAt(row, cols.subjCol)
		gradeType := cellAt(row, cols.gradeType)
		freeMark := cellAt(row, cols.freeCol)
		autoMark := cellAt(row, cols.autoCol)

		if planClean == "공통교육과정" || planClean == "선택중심교육과정" {
			continue
		}
		if planClean == "교과" {
			section = "교과"
			continue
		}
		if strings.Contains(planClean, "창의적체험활동") || planClean == "창체" {
			section = "창체"
			if v, ok := parseLeadingNumber(cellAt(row, cols.planHrCol)); ok && v > 0 {
				creativeWeekly = toWeeklyHours(v, true)
			}
			continue
		}
		if strings.Contains(planClean, "자유학기활동") && subjName == "" && freeMark == "" {
			section = "자유학기"
			hasFreeSemester = true
			continue
		}

		if section == "창체" && subjName == "" {
			// 창의적 체험활동 하위 항목(자율·동아리·봉사·진로)은 합계 시수(creativeWeekly)로 일괄 등록하여 반올림 오차 방지
			continue
		}

		if strings.Contains(freeMark, "자유학기") || section == "자유학기" {
			hasFreeSemester = true
			val, ok := parseLeadingNumber(cellAt(row, cols.subjHrCol))
			if !ok || val <= 0 {
				val, ok = parseLeadingNumber(cellAt(row, cols.planHrCol))
			}
			weekly := toWeeklyHours(val, true)
			if !ok || weekly <= 0 {
				continue
			}
			actName := subjName
			if actName == "" {
				actName = normalizeNEISFreeActivityName(planRaw)
			}
			addOrMerge(protocol.CurriculumSubject{
				ID:             fmt.Sprintf("neis-free-%d-%d", grade, len(subjects)+1),
				Group:          "자유학기",
				Subject:        actName,
				ShortSubject:   deriveCurriculumShortName(actName),
				GradeHours:     map[int]int{1: 0, 2: 0, 3: 0, grade: weekly},
				GradeHasExam:   map[int]bool{1: false, 2: false, 3: false},
				IsFreeSemester: map[int]bool{grade: true},
				IsNonGraded:    true,
				BlockHours:     1,
			})
			continue
		}

		if planClean != "" {
			currentGroup = normalizeNEISGroup(planClean)
		}
		if subjName == "" {
			continue
		}

		val, ok := parseLeadingNumber(cellAt(row, cols.subjHrCol))
		if !ok || val <= 0 {
			continue
		}
		weekly := toWeeklyHours(val, true)
		if weekly <= 0 {
			continue
		}

		grp := currentGroup
		if strings.Contains(autoMark, "학교자율") {
			grp = "학교자율시간"
		}
		nonGraded := strings.Contains(gradeType, "해당없음") || strings.EqualFold(strings.TrimSpace(gradeType), "P")
		hasExam := !nonGraded && !strings.Contains(gradeType, "3단계")

		addOrMerge(protocol.CurriculumSubject{
			ID:             fmt.Sprintf("neis-%d-%d", grade, len(subjects)+1),
			Group:          grp,
			Subject:        subjName,
			ShortSubject:   deriveCurriculumShortName(subjName),
			GradeHours:     map[int]int{1: 0, 2: 0, 3: 0, grade: weekly},
			GradeHasExam:   map[int]bool{1: false, 2: false, 3: false, grade: hasExam},
			IsFreeSemester: map[int]bool{},
			IsNonGraded:    nonGraded,
			BlockHours:     1,
		})
	}

	if creativeWeekly > 0 {
		addOrMerge(protocol.CurriculumSubject{
			ID:             fmt.Sprintf("neis-cre-%d", grade),
			Group:          "창체",
			Subject:        "창의적 체험활동",
			ShortSubject:   "창체",
			GradeHours:     map[int]int{1: 0, 2: 0, 3: 0, grade: creativeWeekly},
			GradeHasExam:   map[int]bool{1: false, 2: false, 3: false},
			IsFreeSemester: map[int]bool{},
			IsNonGraded:    true,
			BlockHours:     1,
		})
	}

	if hasFreeSemester {
		for i := range subjects {
			if subjects[i].IsFreeSemester == nil {
				subjects[i].IsFreeSemester = map[int]bool{}
			}
			subjects[i].IsFreeSemester[grade] = true
			if subjects[i].GradeHasExam != nil {
				subjects[i].GradeHasExam[grade] = false
			}
		}
	}

	totals := map[int]int{1: 0, 2: 0, 3: 0}
	for _, s := range subjects {
		totals[1] += s.GradeHours[1]
		totals[2] += s.GradeHours[2]
		totals[3] += s.GradeHours[3]
	}

	return CurriculumImportResult{
		SchoolName:     schoolName,
		DetectedFormat: fmt.Sprintf("나이스(NEIS) 학교교육과정 편제 보고서 (%d학년 %d학기)", grade, fileSem),
		Semester:       fileSem,
		GradeTotals:    totals,
		Subjects:       subjects,
	}, nil
}

// MergeCurriculumImports는 여러 파일(예: 나이스 1~3학년 1·2학기 보고서)의 파싱 결과를
// 요청된 학기(targetSemester) 기준으로 1~3학년 통합 편제표로 병합합니다.
func MergeCurriculumImports(results []CurriculumImportResult, targetSemester int) CurriculumImportResult {
	if len(results) == 0 {
		return CurriculumImportResult{Semester: targetSemester, GradeTotals: map[int]int{1: 0, 2: 0, 3: 0}}
	}
	if len(results) == 1 {
		return results[0]
	}

	semSet := map[int]bool{}
	for _, r := range results {
		if r.Semester == 1 || r.Semester == 2 {
			semSet[r.Semester] = true
		}
	}
	filtered := make([]CurriculumImportResult, 0, len(results))
	for _, r := range results {
		if r.Semester == targetSemester {
			filtered = append(filtered, r)
		}
	}
	usedSem := targetSemester
	var warnings []string
	if len(filtered) == 0 {
		filtered = results
		if results[0].Semester == 1 || results[0].Semester == 2 {
			usedSem = results[0].Semester
		}
		warnings = append(warnings, fmt.Sprintf("선택한 %d학기 보고서가 없어 업로드된 %d학기 파일 기준으로 병합했습니다.", targetSemester, usedSem))
	}

	merged := mergeSingleSemesterResults(filtered, usedSem, warnings)
	if semSet[1] && semSet[2] {
		var s1, s2 []CurriculumImportResult
		for _, r := range results {
			if r.Semester == 1 {
				s1 = append(s1, r)
			} else if r.Semester == 2 {
				s2 = append(s2, r)
			}
		}
		m1 := mergeSingleSemesterResults(s1, 1, nil)
		m2 := mergeSingleSemesterResults(s2, 2, nil)
		merged.SemesterSubjects = map[int][]protocol.CurriculumSubject{
			1: m1.Subjects,
			2: m2.Subjects,
		}
		merged.DetectedFormat = fmt.Sprintf("나이스(NEIS) 편제 보고서 %d개 병합 (1·2학기 동시 분리 인식)", len(results))
	}
	return merged
}

func mergeSingleSemesterResults(filtered []CurriculumImportResult, usedSem int, warnings []string) CurriculumImportResult {
	merged := CurriculumImportResult{
		Semester:    usedSem,
		GradeTotals: map[int]int{1: 0, 2: 0, 3: 0},
		Warnings:    warnings,
	}
	subjIdx := map[string]int{}
	for _, r := range filtered {
		if merged.SchoolName == "" && r.SchoolName != "" {
			merged.SchoolName = r.SchoolName
		}
		for _, s := range r.Subjects {
			key := s.Group + "|" + s.Subject
			if idx, ok := subjIdx[key]; ok {
				for _, g := range []int{1, 2, 3} {
					if s.GradeHours[g] > 0 {
						merged.Subjects[idx].GradeHours[g] = s.GradeHours[g]
					}
					if s.GradeHasExam != nil && s.GradeHasExam[g] {
						if merged.Subjects[idx].GradeHasExam == nil {
							merged.Subjects[idx].GradeHasExam = map[int]bool{}
						}
						merged.Subjects[idx].GradeHasExam[g] = true
					}
					if s.IsFreeSemester != nil && s.IsFreeSemester[g] {
						if merged.Subjects[idx].IsFreeSemester == nil {
							merged.Subjects[idx].IsFreeSemester = map[int]bool{}
						}
						merged.Subjects[idx].IsFreeSemester[g] = true
					}
				}
				continue
			}
			cp := s
			cp.ID = fmt.Sprintf("imp-neis-s%d-%d", usedSem, len(merged.Subjects)+1)
			cp.GradeHours = map[int]int{1: s.GradeHours[1], 2: s.GradeHours[2], 3: s.GradeHours[3]}
			cp.GradeHasExam = map[int]bool{1: s.GradeHasExam[1], 2: s.GradeHasExam[2], 3: s.GradeHasExam[3]}
			cp.IsFreeSemester = map[int]bool{1: s.IsFreeSemester[1], 2: s.IsFreeSemester[2], 3: s.IsFreeSemester[3]}
			subjIdx[key] = len(merged.Subjects)
			merged.Subjects = append(merged.Subjects, cp)
		}
	}

	for _, s := range merged.Subjects {
		merged.GradeTotals[1] += s.GradeHours[1]
		merged.GradeTotals[2] += s.GradeHours[2]
		merged.GradeTotals[3] += s.GradeHours[3]
	}
	merged.DetectedFormat = fmt.Sprintf("나이스(NEIS) 편제 보고서 %d개 병합 (%d학기 통합)", len(filtered), usedSem)
	return merged
}
