package timetable

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

type comciganSlotCol struct {
	colIdx int
	day    int
	period int
}

// detectComciganMatrixHeader는 컴시간 전체시간표.xlsx의 2단 병합 헤더
// (상단 행: 학년 | 반 | 월..금, 하단 행: 교시 번호 1..7)를 자동 감지합니다.
func detectComciganMatrixHeader(grid [][]string) (dayRowIdx, periodRowIdx, gradeCol, classCol int, slotCols []comciganSlotCol, ok bool) {
	maxScan := len(grid) - 1
	if maxScan > 10 {
		maxScan = 10
	}
	for r := 0; r < maxScan; r++ {
		row := grid[r]
		nextRow := grid[r+1]
		gCol, cCol := -1, -1
		daysFound := make(map[int]bool)
		var cols []comciganSlotCol
		for col := 0; col < len(row); col++ {
			hdr := strings.ReplaceAll(strings.TrimSpace(row[col]), " ", "")
			if hdr == "학년" && gCol < 0 {
				gCol = col
				continue
			}
			if (hdr == "반" || hdr == "학급") && cCol < 0 {
				cCol = col
				continue
			}
			d := parseDayOfWeek(hdr)
			if d >= 1 && d <= 5 {
				p := normalizePeriod(gridCell(nextRow, col))
				if p >= 1 && p <= 8 {
					daysFound[d] = true
					cols = append(cols, comciganSlotCol{colIdx: col, day: d, period: p})
				}
			}
		}
		if cCol >= 0 && len(daysFound) >= 3 && len(cols) >= 10 {
			return r, r + 1, gCol, cCol, cols, true
		}
	}
	return 0, 0, -1, -1, nil, false
}

// splitComciganCell은 컴시간 시간표 칸("국어\n홍길" 또는 "국어 홍길")에서 과목명과 교사명을 분리합니다.
func splitComciganCell(raw string) (subject, teacher string) {
	s := strings.TrimSpace(strings.ReplaceAll(raw, "\r\n", "\n"))
	if s == "" {
		return "", ""
	}
	lines := strings.Split(s, "\n")
	var clean []string
	for _, ln := range lines {
		if t := strings.TrimSpace(ln); t != "" {
			clean = append(clean, t)
		}
	}
	if len(clean) >= 2 {
		return clean[0], clean[len(clean)-1]
	}
	fields := strings.Fields(clean[0])
	if len(fields) >= 2 {
		return fields[0], fields[len(fields)-1]
	}
	return clean[0], ""
}

// resolveComciganSubjectName은 단축과목명(예: "기술")을 학교 편제표의 정식과목명(예: "기술·가정")으로 복원합니다.
func resolveComciganSubjectName(rawSubj string, cfg protocol.SchoolConfig, teachers []protocol.Teacher) string {
	s := strings.TrimSpace(rawSubj)
	if s == "" {
		return ""
	}
	for _, cs := range cfg.CurriculumSubjects {
		if strings.EqualFold(strings.TrimSpace(cs.Subject), s) {
			return strings.TrimSpace(cs.Subject)
		}
	}
	for _, cs := range cfg.CurriculumSubjects {
		if strings.TrimSpace(cs.ShortSubject) != "" && strings.EqualFold(strings.TrimSpace(cs.ShortSubject), s) {
			return strings.TrimSpace(cs.Subject)
		}
	}
	for _, t := range teachers {
		if strings.TrimSpace(t.ShortSubject) != "" && strings.EqualFold(strings.TrimSpace(t.ShortSubject), s) && strings.TrimSpace(t.Subject) != "" {
			return strings.TrimSpace(t.Subject)
		}
	}
	return s
}

// importComciganMatrixGrid는 컴시간 전체시간표.xlsx 가로 격자 표를 파싱해
// 정규 시간표를 원자적으로 교체(Ctrl+Z 실행취소 지원)하고 시수표까지 자동 동기화합니다.
func (s *Service) importComciganMatrixGrid(grid [][]string, periodRowIdx, gradeCol, classCol int, slotCols []comciganSlotCol) (int, []string, error) {
	cfg, _ := s.GetSchoolConfig()
	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	existingCells, _ := s.ListCells()

	var parsed []protocol.TimetableCell
	var warnings []string
	seenWarn := make(map[string]bool)
	lastGrade := 0
	for rIdx := periodRowIdx + 1; rIdx < len(grid); rIdx++ {
		row := grid[rIdx]
		rawClass := strings.TrimSpace(gridCell(row, classCol))
		rawGrade := strings.TrimSpace(gridCell(row, gradeCol))
		if rawClass == "" && rawGrade == "" {
			continue
		}
		grade := 0
		if rawGrade != "" {
			grade, _ = strconv.Atoi(strings.TrimSuffix(rawGrade, "학년"))
			if grade > 0 {
				lastGrade = grade
			}
		} else if lastGrade > 0 && !strings.Contains(rawClass, "-") {
			grade = lastGrade
		}
		className := normalizeClassName(rawClass, grade)
		if grade > 0 && !strings.Contains(className, "-") {
			if clsNum, err := strconv.Atoi(strings.TrimSuffix(strings.TrimSpace(rawClass), "반")); err == nil && clsNum > 0 {
				className = fmt.Sprintf("%d-%d", grade, clsNum)
			}
		}
		if className == "" {
			continue
		}
		if grade == 0 {
			grade = parseGrade(className, 1)
		}

		for _, sc := range slotCols {
			rawCell := gridCell(row, sc.colIdx)
			if strings.TrimSpace(rawCell) == "" {
				continue
			}
			rawSubj, rawTeacher := splitComciganCell(rawCell)
			if rawSubj == "" {
				continue
			}
			fullSubj := resolveComciganSubjectName(rawSubj, cfg, teachers)
			tid := ""
			if rawTeacher != "" {
				resolved, warn, rErr := resolveTeacherDetailed(teachers, rawTeacher, fullSubj, rawSubj)
				if rErr != nil {
					return 0, nil, fmt.Errorf("%d행(%s반 %d교시 %s) 오류: %w", rIdx+1, className, sc.period, rawSubj, rErr)
				}
				if warn != "" && !seenWarn[warn] {
					seenWarn[warn] = true
					warnings = append(warnings, warn)
				}
				tid = resolved
			}
			cell := protocol.TimetableCell{
				ID:          fmt.Sprintf("c-%d-%d-%s", sc.day, sc.period, className),
				DayOfWeek:   sc.day,
				Period:      sc.period,
				ClassName:   className,
				Grade:       grade,
				Subject:     fullSubj,
				SubjectCode: subjectToCode(fullSubj, grade),
				TeacherID:   tid,
				Room:        className + "교실",
			}
			parsed = append(parsed, cell)
		}
	}
	if len(parsed) == 0 {
		return 0, nil, errors.New("컴시간 전체시간표에서 반영할 유효한 수업 칸을 찾지 못했습니다")
	}

	if err := s.store.WithTx(func(tx *database.TxStore) error {
		if hErr := recordHistoryTx(tx, fmt.Sprintf("컴시간 전체시간표 일괄 반영 (%d교시)", len(parsed)), "시스템/관리자", existingCells, parsed); hErr != nil {
			return hErr
		}
		if err := tx.ClearCollections("timetable_cells"); err != nil {
			return err
		}
		for _, c := range parsed {
			if sErr := tx.SaveRecord("timetable_cells", c.ID, c); sErr != nil {
				return sErr
			}
		}
		return nil
	}); err != nil {
		return 0, nil, err
	}

	// 학기 중 이어서 운영할 수 있도록 1단계 시수표(teaching_loads)도 자동 동기화
	_, _ = s.SyncLoadsFromCells("컴시간 시간표 업로드")

	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:    protocol.EventTimetableCellsUpdated,
			Title:   "컴시간 전체시간표 일괄 반영 완료",
			Message: fmt.Sprintf("총 %d교시 수업이 반영되고 시수표가 자동 동기화되었습니다.", len(parsed)),
			Payload: map[string]int{"importedCount": len(parsed)},
		})
	}
	return len(parsed), warnings, nil
}
