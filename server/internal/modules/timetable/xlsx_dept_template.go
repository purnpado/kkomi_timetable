package timetable

import (
	"bytes"
	"fmt"
	"sort"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

type deptTemplateData struct {
	SchoolName string
	Config     protocol.SchoolConfig
	Teachers   []protocol.Teacher
	Loads      []protocol.TeachingLoad
	ClassCols  []string
	Subjects   []string
	CurrBySubj map[string]protocol.CurriculumSubject
}

func (s *Service) collectDeptTemplateData(subjectFilter string) (deptTemplateData, error) {
	cfg, _ := s.GetSchoolConfig()
	schoolName := strings.TrimSpace(cfg.SchoolName)
	if schoolName == "" {
		schoolName = "꼬미중·고등학교"
	}
	loads, err := s.ListTeachingLoads()
	if err != nil {
		return deptTemplateData{}, err
	}
	rawTeachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	var teachers []protocol.Teacher
	for _, t := range rawTeachers {
		if t.IsParentHonorary || protocol.IsSystemAdminAccount(t) {
			continue
		}
		protocol.PopulateTeacherDefaults(&t)
		if !protocol.HasRegularClasses(t) {
			continue
		}
		teachers = append(teachers, t)
	}
	sort.Slice(teachers, func(i, j int) bool {
		if teachers[i].Subject != teachers[j].Subject {
			return teachers[i].Subject < teachers[j].Subject
		}
		return teachers[i].Name < teachers[j].Name
	})

	currBySubj := make(map[string]protocol.CurriculumSubject)
	var subjects []string
	seen := make(map[string]bool)
	addSubj := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" || seen[trimmed] {
			return
		}
		seen[trimmed] = true
		subjects = append(subjects, trimmed)
	}
	for _, cs := range cfg.CurriculumSubjects {
		name := strings.TrimSpace(cs.Subject)
		if name == "" {
			continue
		}
		currBySubj[name] = cs
		if cs.GradeHours[1]+cs.GradeHours[2]+cs.GradeHours[3] > 0 {
			addSubj(name)
		}
	}
	for _, ld := range loads {
		addSubj(ld.Subject)
	}
	for _, t := range teachers {
		addSubj(t.Subject)
	}
	filter := strings.TrimSpace(subjectFilter)
	if filter != "" {
		subjects = []string{filter}
	} else if len(subjects) == 0 {
		subjects = []string{"국어", "수학", "영어"}
	}

	return deptTemplateData{
		SchoolName: schoolName,
		Config:     cfg,
		Teachers:   teachers,
		Loads:      loads,
		ClassCols:  collectOrderedClasses(cfg, loads),
		Subjects:   subjects,
		CurrBySubj: currBySubj,
	}, nil
}

func teacherMatchesSubject(t protocol.Teacher, subj string) bool {
	if strings.EqualFold(strings.TrimSpace(t.Subject), subj) {
		return true
	}
	for _, sub := range t.SubSubjects {
		if strings.EqualFold(strings.TrimSpace(sub), subj) {
			return true
		}
	}
	return false
}

type deptRowSeed struct {
	Grade       int
	Subject     string
	Short       string
	TeacherName string
	Room        string
	BlockHours  int
	SimGroup    string
	ClassHours  map[string]int
}

func buildDeptRows(data deptTemplateData, subj string) ([]deptRowSeed, []protocol.Teacher) {
	var matchedTeachers []protocol.Teacher
	for _, t := range data.Teachers {
		if teacherMatchesSubject(t, subj) {
			matchedTeachers = append(matchedTeachers, t)
		}
	}

	var rows []deptRowSeed
	covered := make(map[string]bool)
	for _, ld := range data.Loads {
		if !strings.EqualFold(strings.TrimSpace(ld.Subject), subj) {
			continue
		}
		covered[fmt.Sprintf("%d|%s", ld.Grade, ld.TeacherID)] = true
		blk := ld.BlockHours
		if blk <= 0 {
			blk = 1
		}
		rows = append(rows, deptRowSeed{
			Grade:       ld.Grade,
			Subject:     ld.Subject,
			Short:       ld.ShortSubject,
			TeacherName: ld.TeacherName,
			Room:        ld.DedicatedRoom,
			BlockHours:  blk,
			SimGroup:    ld.SimultaneousGroup,
			ClassHours:  ld.ClassHours,
		})
	}

	curr, hasCurr := data.CurrBySubj[subj]
	var candidateGrades []int
	for g := 1; g <= 3; g++ {
		if data.Config.GradeClassCounts[g] <= 0 {
			continue
		}
		if !hasCurr || curr.GradeHours[g] > 0 {
			candidateGrades = append(candidateGrades, g)
		}
	}
	if len(candidateGrades) == 0 {
		for g := 1; g <= 3; g++ {
			if data.Config.GradeClassCounts[g] > 0 {
				candidateGrades = append(candidateGrades, g)
			}
		}
	}

	defShort := curr.ShortSubject
	if defShort == "" {
		runes := []rune(subj)
		if len(runes) > 2 {
			defShort = string(runes[:2])
		} else {
			defShort = subj
		}
	}
	defBlk := curr.BlockHours
	if defBlk <= 0 {
		defBlk = 1
	}

	for _, t := range matchedTeachers {
		short := defShort
		if strings.EqualFold(strings.TrimSpace(t.Subject), subj) && strings.TrimSpace(t.ShortSubject) != "" {
			short = t.ShortSubject
		}
		room := strings.TrimSpace(curr.DedicatedRoom)
		if room == "" {
			room = strings.TrimSpace(t.DefaultRoom)
		}
		for _, g := range candidateGrades {
			key := fmt.Sprintf("%d|%s", g, t.ID)
			if covered[key] {
				continue
			}
			rows = append(rows, deptRowSeed{
				Grade:       g,
				Subject:     subj,
				Short:       short,
				TeacherName: t.Name,
				Room:        room,
				BlockHours:  defBlk,
			})
		}
	}

	spareGrade := 1
	if len(candidateGrades) > 0 {
		spareGrade = candidateGrades[0]
	}
	for i := 0; i < 2; i++ {
		rows = append(rows, deptRowSeed{
			Grade:      spareGrade,
			Subject:    subj,
			Short:      defShort,
			BlockHours: defBlk,
		})
	}
	// 일과계가 부족 교과에 먼저 배정한 비교과(창체·자유학기 등) 시수 입력 행 자동 추가
	for _, ex := range data.Config.DeptDistributedExtras[subj] {
		title := strings.TrimSpace(ex.Title)
		if title == "" || ex.Hours <= 0 {
			continue
		}
		exGrade := ex.Grade
		if exGrade < 1 || exGrade > 3 {
			exGrade = spareGrade
		}
		exShort := title
		if runes := []rune(title); len(runes) > 3 {
			exShort = string(runes[:3])
		}
		rows = append(rows, deptRowSeed{
			Grade:      exGrade,
			Subject:    title,
			Short:      exShort,
			BlockHours: 1,
			SimGroup:   fmt.Sprintf("비교과 배정(%dh)", ex.Hours),
		})
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if (rows[i].TeacherName == "") != (rows[j].TeacherName == "") {
			return rows[i].TeacherName != ""
		}
		if rows[i].Grade != rows[j].Grade {
			return rows[i].Grade < rows[j].Grade
		}
		return rows[i].TeacherName < rows[j].TeacherName
	})
	return rows, matchedTeachers
}

// ExportDeptLoadTemplateXLSX는 교과협의회 배포용 과목별 시수 배당 양식(.xlsx)을 생성합니다.
func (s *Service) ExportDeptLoadTemplateXLSX(subjectFilter string) ([]byte, error) {
	data, err := s.collectDeptTemplateData(subjectFilter)
	if err != nil {
		return nil, err
	}
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	if strings.TrimSpace(subjectFilter) == "" {
		writeDeptGuideSheet(f, data)
	}
	usedNames := map[string]bool{"00_작성안내": strings.TrimSpace(subjectFilter) == ""}
	for idx, subj := range data.Subjects {
		sheetName := uniqueDeptSheetName(subj, usedNames)
		usedNames[sheetName] = true
		sIdx, _ := f.NewSheet(sheetName)
		if idx == 0 && strings.TrimSpace(subjectFilter) != "" {
			f.SetActiveSheet(sIdx)
		}
		writeDeptSubjectSheet(f, sheetName, data, subj)
	}
	_ = f.DeleteSheet("Sheet1")
	if strings.TrimSpace(subjectFilter) == "" {
		f.SetActiveSheet(0)
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func uniqueDeptSheetName(subj string, used map[string]bool) string {
	rep := strings.NewReplacer("[", "(", "]", ")", ":", "-", "*", "", "?", "", "/", "-", "\\", "-", " ", "")
	base := rep.Replace(strings.TrimSpace(subj))
	if !strings.HasSuffix(base, "과") {
		base += "과"
	}
	runes := []rune(base)
	if len(runes) > 27 {
		base = string(runes[:27])
	}
	if base == "" {
		base = "교과시트"
	}
	cand := base
	for n := 2; used[cand]; n++ {
		cand = fmt.Sprintf("%s_%d", base, n)
	}
	return cand
}

func writeDeptGuideSheet(f *excelize.File, data deptTemplateData) {
	sheet := "00_작성안내"
	idx, _ := f.NewSheet(sheet)
	f.SetActiveSheet(idx)
	lines := []string{
		fmt.Sprintf("[%s] 교과협의회 교사별·학급별 시수 배당표 작성 및 제출 안내", data.SchoolName),
		"1. 아래 과목별 시트(예: 국어과, 수학과 등)에서 담당 교사명과 학급(1반, 2반...) 교차 칸에 주당 수업 시수를 숫자로 입력해 주세요.",
		"2. 다른 과목 선생님이 수업(예: 스포츠클럽, 자유학기 주제선택)에 들어오시면 하단 빈 행에 교사명을 직접 적어 추가할 수 있습니다.",
		"3. 각 시트 하단 [검증] 합계 행이 [기준] 교육과정 반당 시수 행과 일치하는지 확인해 주세요.",
		"4. 작성이 끝난 엑셀 파일은 꼬미시간 [시수 배정] 화면에서 '작성된 시수표 엑셀 올리기' 버튼으로 바로 일괄 반영(또는 제출)됩니다.",
	}
	titleStyle, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Size: 13, Color: "#1E3A8A"}})
	for i, txt := range lines {
		cell, _ := excelize.CoordinatesToCellName(1, i+1)
		_ = f.SetCellValue(sheet, cell, txt)
		if i == 0 {
			_ = f.SetCellStyle(sheet, cell, cell, titleStyle)
		}
	}
	_ = f.SetColWidth(sheet, "A", "A", 96)
}

func writeDeptSubjectSheet(f *excelize.File, sheet string, data deptTemplateData, subj string) {
	fixedHeaders := []string{"순", "학년", "정식과목명", "단축과목명", "교사명", "교과교실(특별실)", "연속시수", "동시그룹"}
	classCols := data.ClassCols
	totalCols := len(fixedHeaders) + len(classCols) + 1
	lastColAxis, _ := excelize.ColumnNumberToName(totalCols)

	_ = f.MergeCell(sheet, "A1", lastColAxis+"1")
	_ = f.MergeCell(sheet, "A2", lastColAxis+"2")
	_ = f.SetCellValue(sheet, "A1", fmt.Sprintf("[%s] %s 교과협의회 교사별·학급별 시수 배당표", data.SchoolName, subj))
	curr, hasCurr := data.CurrBySubj[subj]
	infoText := fmt.Sprintf("※ 학년별 학급수: 1학년 %d반 · 2학년 %d반 · 3학년 %d반", data.Config.GradeClassCounts[1], data.Config.GradeClassCounts[2], data.Config.GradeClassCounts[3])
	if hasCurr {
		infoText += fmt.Sprintf("  |  편제 반당 기준시수: 1학 %d시간 · 2학 %d시간 · 3학 %d시간", curr.GradeHours[1], curr.GradeHours[2], curr.GradeHours[3])
	}
	if extras := data.Config.DeptDistributedExtras[subj]; len(extras) > 0 {
		var exLabels []string
		for _, ex := range extras {
			exLabels = append(exLabels, fmt.Sprintf("%s(%d학 %dh)", ex.Title, ex.Grade, ex.Hours))
		}
		infoText += "  |  일과계 배정 비교과: " + strings.Join(exLabels, ", ")
	}
	_ = f.SetCellValue(sheet, "A2", infoText)

	headerStyle, _ := f.NewStyle(&excelize.Style{
		Font:      &excelize.Font{Bold: true, Color: "#0F172A"},
		Fill:      excelize.Fill{Type: "pattern", Color: []string{"#E2E8F0"}, Pattern: 1},
		Alignment: &excelize.Alignment{Horizontal: "center", Vertical: "center"},
		Border: []excelize.Border{
			{Type: "left", Color: "94A3B8", Style: 1}, {Type: "right", Color: "94A3B8", Style: 1},
			{Type: "top", Color: "94A3B8", Style: 1}, {Type: "bottom", Color: "94A3B8", Style: 1},
		},
	})
	for c, h := range fixedHeaders {
		colName, _ := excelize.ColumnNumberToName(c + 1)
		_ = f.SetCellValue(sheet, fmt.Sprintf("%s3", colName), h)
		_ = f.MergeCell(sheet, fmt.Sprintf("%s3", colName), fmt.Sprintf("%s4", colName))
		_ = f.SetCellStyle(sheet, fmt.Sprintf("%s3", colName), fmt.Sprintf("%s4", colName), headerStyle)
	}

	gradeStart := map[int]int{}
	gradeEnd := map[int]int{}
	for cIdx, cls := range classCols {
		colIdx := len(fixedHeaders) + cIdx + 1
		colName, _ := excelize.ColumnNumberToName(colIdx)
		g := parseGrade(cls, 0)
		if g >= 1 && g <= 3 {
			if gradeStart[g] == 0 {
				gradeStart[g] = colIdx
			}
			gradeEnd[g] = colIdx
			parts := strings.SplitN(cls, "-", 2)
			shortCls := cls
			if len(parts) == 2 {
				shortCls = parts[1] + "반"
			}
			_ = f.SetCellValue(sheet, colName+"4", shortCls)
		} else {
			_ = f.SetCellValue(sheet, colName+"3", "선택/기타")
			_ = f.SetCellValue(sheet, colName+"4", cls)
		}
		_ = f.SetCellStyle(sheet, colName+"3", colName+"4", headerStyle)
	}
	for g := 1; g <= 3; g++ {
		if gradeStart[g] > 0 {
			sCol, _ := excelize.ColumnNumberToName(gradeStart[g])
			eCol, _ := excelize.ColumnNumberToName(gradeEnd[g])
			_ = f.SetCellValue(sheet, sCol+"3", fmt.Sprintf("%d학년", g))
			if gradeEnd[g] > gradeStart[g] {
				_ = f.MergeCell(sheet, sCol+"3", eCol+"3")
			}
			_ = f.SetCellStyle(sheet, sCol+"3", eCol+"3", headerStyle)
		}
	}
	_ = f.SetCellValue(sheet, lastColAxis+"3", "계")
	_ = f.MergeCell(sheet, lastColAxis+"3", lastColAxis+"4")
	_ = f.SetCellStyle(sheet, lastColAxis+"3", lastColAxis+"4", headerStyle)

	rows, matchedTeachers := buildDeptRows(data, subj)
	firstDataRow := 5
	for i, r := range rows {
		rowNum := firstDataRow + i
		vals := []interface{}{i + 1, r.Grade, r.Subject, r.Short, r.TeacherName, r.Room, r.BlockHours, r.SimGroup}
		for c, v := range vals {
			cell, _ := excelize.CoordinatesToCellName(c+1, rowNum)
			_ = f.SetCellValue(sheet, cell, v)
		}
		for cIdx, cls := range classCols {
			if hrs := r.ClassHours[cls]; hrs > 0 {
				cell, _ := excelize.CoordinatesToCellName(len(fixedHeaders)+cIdx+1, rowNum)
				_ = f.SetCellValue(sheet, cell, hrs)
			}
		}
		if len(classCols) > 0 {
			sCell, _ := excelize.CoordinatesToCellName(len(fixedHeaders)+1, rowNum)
			eCell, _ := excelize.CoordinatesToCellName(len(fixedHeaders)+len(classCols), rowNum)
			_ = f.SetCellFormula(sheet, fmt.Sprintf("%s%d", lastColAxis, rowNum), fmt.Sprintf("SUM(%s:%s)", sCell, eCell))
		}
	}
	lastDataRow := firstDataRow + len(rows) - 1
	sumRow := lastDataRow + 1
	_ = f.SetCellValue(sheet, fmt.Sprintf("C%d", sumRow), "[검증] 학급별 배당 합계")
	_ = f.SetCellStyle(sheet, fmt.Sprintf("A%d", sumRow), fmt.Sprintf("%s%d", lastColAxis, sumRow), headerStyle)
	for cIdx := range classCols {
		colName, _ := excelize.ColumnNumberToName(len(fixedHeaders) + cIdx + 1)
		_ = f.SetCellFormula(sheet, fmt.Sprintf("%s%d", colName, sumRow), fmt.Sprintf("SUM(%s%d:%s%d)", colName, firstDataRow, colName, lastDataRow))
	}
	_ = f.SetCellFormula(sheet, fmt.Sprintf("%s%d", lastColAxis, sumRow), fmt.Sprintf("SUM(%s%d:%s%d)", lastColAxis, firstDataRow, lastColAxis, lastDataRow))

	reqRow := sumRow + 1
	_ = f.SetCellValue(sheet, fmt.Sprintf("C%d", reqRow), "[기준] 교육과정 반당 시수")
	for cIdx, cls := range classCols {
		g := parseGrade(cls, 0)
		if hasCurr && g >= 1 && g <= 3 {
			cell, _ := excelize.CoordinatesToCellName(len(fixedHeaders)+cIdx+1, reqRow)
			_ = f.SetCellValue(sheet, cell, curr.GradeHours[g])
		}
	}

	signRow := reqRow + 2
	var signs []string
	for _, t := range matchedTeachers {
		signs = append(signs, fmt.Sprintf("%s: ________(인)", t.Name))
	}
	if len(signs) == 0 {
		signs = append(signs, "교과대표: ________(인)")
	}
	_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", signRow), "교과협의회 확인 서명:  "+strings.Join(signs, "    "))

	orient := "landscape"
	fitW := 1
	_ = f.SetPageLayout(sheet, &excelize.PageLayoutOptions{Orientation: &orient, FitToWidth: &fitW})
}
