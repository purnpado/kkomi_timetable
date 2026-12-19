package exporter

import (
	"bytes"
	"fmt"
	"sort"
	"strings"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

// BuildNEISPackXLSX는 나이스(NEIS) 일괄 입력·검증에 바로 활용할 수 있는
// 3시트 통합 엑셀(학급별 시간표 · 교사별 시수 · 과목코드 일람)을 생성합니다.
func BuildNEISPackXLSX(schoolName string, cells []protocol.TimetableCell, teachers []protocol.Teacher) ([]byte, error) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()

	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}

	sorted := make([]protocol.TimetableCell, len(cells))
	copy(sorted, cells)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].Grade != sorted[j].Grade {
			return sorted[i].Grade < sorted[j].Grade
		}
		if sorted[i].ClassName != sorted[j].ClassName {
			return sorted[i].ClassName < sorted[j].ClassName
		}
		if sorted[i].DayOfWeek != sorted[j].DayOfWeek {
			return sorted[i].DayOfWeek < sorted[j].DayOfWeek
		}
		return sorted[i].Period < sorted[j].Period
	})

	// 시트 1: 나이스 학급별 시간표 (입력 순서 정렬)
	s1 := "나이스_학급별시간표"
	idx1, _ := f.NewSheet(s1)
	f.SetActiveSheet(idx1)
	_ = f.DeleteSheet("Sheet1")

	h1 := []string{"학교명", "학년", "학급", "요일", "교시", "과목명", "나이스과목코드", "담당교사", "교실", "비고"}
	writeHeaderRow(f, s1, h1)
	uncertainCount, notHeldCount := 0, 0
	for _, c := range sorted {
		if c.LessonUncertain {
			uncertainCount++
		}
		if c.LessonNotHeld {
			notHeldCount++
		}
	}
	switch {
	case uncertainCount > 0 && notHeldCount > 0:
		_ = f.SetCellValue(s1, "L1", fmt.Sprintf("입력 참고용: 실시 확인 필요 %d건·원수업 미실시 확인 %d건은 교사·과목 시수 합계에서 제외됩니다.", uncertainCount, notHeldCount))
	case uncertainCount > 0:
		_ = f.SetCellValue(s1, "L1", fmt.Sprintf("입력 참고용: 실시 확인 필요 %d건은 교사·과목 시수 합계에서 제외됩니다.", uncertainCount))
	case notHeldCount > 0:
		_ = f.SetCellValue(s1, "L1", fmt.Sprintf("입력 참고용: 원수업 미실시 확인 %d건은 교사·과목 시수 합계에서 제외됩니다.", notHeldCount))
	}
	for i, c := range sorted {
		row := []interface{}{
			schoolName, c.Grade, c.ClassName, dayLabel(c.DayOfWeek), c.Period,
			c.Subject, c.SubjectCode, tMap[c.TeacherID].Name, c.Room, uncertainLessonNote(c),
		}
		writeDataRow(f, s1, i+2, row)
	}

	// 시트 2: 교사별 주당 시수 및 담당학급
	s2 := "나이스_교사별시수"
	_, _ = f.NewSheet(s2)
	writeHeaderRow(f, s2, []string{"교사명", "담당과목", "직위", "주당시수", "담당학급"})
	tHours := make(map[string]int)
	tClasses := make(map[string]map[string]bool)
	for _, c := range sorted {
		for _, tid := range protocol.AllCellTeachers(c) {
			if protocol.CellCountsAsLesson(c) { // 실시 여부 미확정·미실시 확인 수업은 시수로 세지 않습니다
				tHours[tid]++
			}
			if tClasses[tid] == nil {
				tClasses[tid] = make(map[string]bool)
			}
			tClasses[tid][c.ClassName] = true
		}
	}
	var activeT []protocol.Teacher
	for _, t := range teachers {
		if tHours[t.ID] > 0 && !protocol.IsSystemAdminAccount(t) {
			activeT = append(activeT, t)
		}
	}
	sort.Slice(activeT, func(i, j int) bool {
		if activeT[i].Subject != activeT[j].Subject {
			return activeT[i].Subject < activeT[j].Subject
		}
		return activeT[i].Name < activeT[j].Name
	})
	for i, t := range activeT {
		clsList := make([]string, 0, len(tClasses[t.ID]))
		for cls := range tClasses[t.ID] {
			clsList = append(clsList, cls)
		}
		sort.Strings(clsList)
		writeDataRow(f, s2, i+2, []interface{}{t.Name, t.Subject, t.Position, tHours[t.ID], strings.Join(clsList, ", ")})
	}

	// 시트 3: 과목코드 일람
	s3 := "나이스_과목코드일람"
	_, _ = f.NewSheet(s3)
	writeHeaderRow(f, s3, []string{"학년", "과목명", "나이스과목코드", "주당 총 배정교시"})
	type codeKey struct {
		grade int
		subj  string
		code  string
	}
	codeCount := make(map[codeKey]int)
	for _, c := range sorted {
		if protocol.CellCountsAsLesson(c) {
			codeCount[codeKey{c.Grade, c.Subject, c.SubjectCode}]++
		}
	}
	keys := make([]codeKey, 0, len(codeCount))
	for k := range codeCount {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].grade != keys[j].grade {
			return keys[i].grade < keys[j].grade
		}
		return keys[i].subj < keys[j].subj
	})
	for i, k := range keys {
		writeDataRow(f, s3, i+2, []interface{}{k.grade, k.subj, k.code, codeCount[k]})
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// uncertainLessonNote는 실제 진행 여부가 미확정인 수업(미실시로 정정된 수업 대체 보강의 원수업 등)의 비고 문구입니다.
// 이런 수업은 출력에 남기되 시수 합계에는 넣지 않습니다.
func uncertainLessonNote(c protocol.TimetableCell) string {
	if c.LessonUncertain {
		return "실시 확인 필요(보강 미실시 정정) · 시수 미집계"
	}
	if c.LessonNotHeld {
		return "원수업 미실시 확인(보강 미실시 정정) · 시수 미집계"
	}
	return ""
}

// uncertainLessonSuffix는 시간표 칸 표시용 짧은 '실시 확인 필요' 꼬리표입니다.
func uncertainLessonSuffix(c protocol.TimetableCell) string {
	if c.LessonUncertain {
		return " (실시 확인 필요)"
	}
	if c.LessonNotHeld {
		return " (미실시 확인)"
	}
	return ""
}

func writeHeaderRow(f *excelize.File, sheet string, headers []string) {
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
	}
}

func writeDataRow(f *excelize.File, sheet string, rowIdx int, values []interface{}) {
	for i, v := range values {
		cell, _ := excelize.CoordinatesToCellName(i+1, rowIdx)
		_ = f.SetCellValue(sheet, cell, v)
	}
}
