package timetable

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ClassCurriculumStatus는 학급별 기준 시수와 시수표 배당 합계 일치 여부를 나타냅니다.
type ClassCurriculumStatus struct {
	Grade         int    `json:"grade"`
	ClassName     string `json:"className"`
	RequiredHours int    `json:"requiredHours"`
	AssignedHours int    `json:"assignedHours"`
	Status        string `json:"status"` // "MATCH", "SHORT", "OVER"
}

// CurriculumSummary는 시수표 검증 요약 결과입니다.
type CurriculumSummary struct {
	ClassStatuses         []ClassCurriculumStatus `json:"classStatuses"`
	TeacherTotals         map[string]int          `json:"teacherTotals"`
	TeacherSubjectTotals  map[string]int          `json:"teacherSubjectTotals"`
	TeacherCreativeTotals map[string]int          `json:"teacherCreativeTotals"`
	CellClassTotals       map[string]int          `json:"cellClassTotals"`
	UnsyncedCellCount     int                     `json:"unsyncedCellCount"`
	SourceMode            string                  `json:"sourceMode"` // "loads" | "cells"
	TotalRequired         int                     `json:"totalRequired"`
	TotalAssigned         int                     `json:"totalAssigned"`
}

// GetSchoolConfig는 학교 기본사항(학급수·요일별 시수·교과교실) 설정을 반환합니다.
func (s *Service) GetSchoolConfig() (protocol.SchoolConfig, error) {
	list, err := database.LoadCollection[protocol.SchoolConfig](s.store, "school_configs")
	if err == nil {
		for _, cfg := range list {
			if cfg.ID == "default" {
				return normalizeSchoolConfig(cfg), nil
			}
		}
	}
	return database.DefaultSchoolConfig(), nil
}

func loadSchoolConfigTx(tx *database.TxStore) protocol.SchoolConfig {
	loaded, err := database.LoadRecordTx[protocol.SchoolConfig](tx, "school_configs", "default")
	if err == nil && loaded != nil {
		return normalizeSchoolConfig(*loaded)
	}
	return database.DefaultSchoolConfig()
}

// SaveSchoolConfig는 학교 학급수, 요일별 시수 및 교과교실/특별실 목록을 저장합니다.
func (s *Service) SaveSchoolConfig(cfg protocol.SchoolConfig) (protocol.SchoolConfig, error) {
	cfg = normalizeSchoolConfig(cfg)
	// 타교과 대강 인정 설정이 바뀌어 기존 대강 판정이 소급 변동되면 저장하지 않음(ChangeCreditPolicy로 선택해야 함)
	if err := s.store.WithTx(func(tx *database.TxStore) error {
		if gErr := guardCreditPolicyChangeTx(tx, cfg); gErr != nil {
			return gErr
		}
		return tx.SaveRecord("school_configs", cfg.ID, cfg)
	}); err != nil {
		return cfg, err
	}
	if s.bus != nil {
		levelLabel := "고등학교"
		if cfg.SchoolLevel == "MIDDLE" {
			levelLabel = "중학교"
		}
		s.bus.Publish(protocol.DomainEvent{
			Type:    protocol.EventSchoolConfigUpdated,
			Title:   "학교 기본설정 저장 완료",
			Message: fmt.Sprintf("%s (%s · %d학년도 %d학기 · 편제 %d과목)", cfg.SchoolName, levelLabel, cfg.AcademicYear, cfg.Semester, len(cfg.CurriculumSubjects)),
			Payload: cfg,
		})
	}
	return cfg, nil
}

func normalizeSchoolConfig(cfg protocol.SchoolConfig) protocol.SchoolConfig {
	def := database.DefaultSchoolConfig()
	if cfg.ID == "" {
		cfg.ID = "default"
	}
	if strings.TrimSpace(cfg.SchoolName) == "" {
		cfg.SchoolName = def.SchoolName
	}
	if strings.ToUpper(strings.TrimSpace(cfg.SchoolLevel)) == "MIDDLE" {
		cfg.SchoolLevel = "MIDDLE"
	} else {
		cfg.SchoolLevel = "HIGH"
	}
	if cfg.AcademicYear == 0 {
		cfg.AcademicYear = def.AcademicYear
	}
	if cfg.Semester != 2 {
		cfg.Semester = 1
	}
	if len(cfg.GradeClassCounts) == 0 {
		cfg.GradeClassCounts = def.GradeClassCounts
	}
	if cfg.VirtualClassCounts == nil {
		cfg.VirtualClassCounts = map[int]int{}
	}
	if len(cfg.DailyPeriodLimits) == 0 {
		cfg.DailyPeriodLimits = def.DailyPeriodLimits
	}
	for i := range cfg.SpecialRooms {
		if cfg.SpecialRooms[i].MaxConcurrent <= 0 {
			cfg.SpecialRooms[i].MaxConcurrent = 1
		}
	}
	cfg.CurriculumSubjects = normalizeCurriculumSubjectList(cfg.CurriculumSubjects)
	if len(cfg.SemesterCurriculums) > 0 {
		nextSemMap := make(map[int][]protocol.CurriculumSubject, len(cfg.SemesterCurriculums))
		for sem, list := range cfg.SemesterCurriculums {
			if sem != 1 && sem != 2 {
				continue
			}
			nextSemMap[sem] = normalizeCurriculumSubjectList(list)
		}
		if cur, ok := nextSemMap[cfg.Semester]; ok && len(cur) > 0 {
			cfg.CurriculumSubjects = cur
		} else if len(cfg.CurriculumSubjects) > 0 {
			nextSemMap[cfg.Semester] = cfg.CurriculumSubjects
		}
		cfg.SemesterCurriculums = nextSemMap
	}
	return cfg
}

func normalizeCurriculumSubjectList(items []protocol.CurriculumSubject) []protocol.CurriculumSubject {
	if len(items) == 0 {
		return nil
	}
	cleaned := make([]protocol.CurriculumSubject, 0, len(items))
	for i, item := range items {
		item.Subject = strings.TrimSpace(item.Subject)
		if item.Subject == "" {
			continue
		}
		item.ID = strings.TrimSpace(item.ID)
		if item.ID == "" {
			item.ID = fmt.Sprintf("curr-%d", i+1)
		}
		item.Group = strings.TrimSpace(item.Group)
		item.DedicatedRoom = strings.TrimSpace(item.DedicatedRoom)
		item.ShortSubject = strings.TrimSpace(item.ShortSubject)
		if item.ShortSubject == "" {
			runes := []rune(item.Subject)
			if len(runes) > 2 {
				item.ShortSubject = string(runes[:2])
			} else {
				item.ShortSubject = item.Subject
			}
		}
		if item.GradeHours == nil {
			item.GradeHours = map[int]int{}
		}
		if protocol.IsNonGradedSubject(item.Group, item.Subject, item.IsNonGraded) {
			item.IsNonGraded = true
			item.GradeHasExam = map[int]bool{1: false, 2: false, 3: false}
		}
		if item.BlockHours <= 0 {
			item.BlockHours = 1
		}
		cleaned = append(cleaned, item)
	}
	return cleaned
}

// ListTeachingLoads는 등록된 교사별·과목별·학급별 시수표 목록을 반환합니다.
func (s *Service) ListTeachingLoads() ([]protocol.TeachingLoad, error) {
	loads, err := database.LoadCollection[protocol.TeachingLoad](s.store, "teaching_loads")
	if err != nil {
		return nil, err
	}
	sort.Slice(loads, func(i, j int) bool {
		if loads[i].Grade != loads[j].Grade {
			return loads[i].Grade < loads[j].Grade
		}
		if loads[i].TeacherName != loads[j].TeacherName {
			return loads[i].TeacherName < loads[j].TeacherName
		}
		return loads[i].Subject < loads[j].Subject
	})
	return loads, nil
}

// SaveTeachingLoad는 교사별 시수표 항목 1행을 생성 또는 수정합니다.
func (s *Service) SaveTeachingLoad(ld protocol.TeachingLoad) (protocol.TeachingLoad, error) {
	ld.TeacherID = strings.TrimSpace(ld.TeacherID)
	ld.Subject = strings.TrimSpace(ld.Subject)
	if ld.TeacherID == "" || ld.Subject == "" {
		return ld, errors.New("담당교사와 과목명은 필수입니다")
	}
	if ld.Grade < 1 || ld.Grade > 3 {
		ld.Grade = 1
	}
	if ld.BlockHours <= 0 {
		ld.BlockHours = 1
	}
	if ld.ShortSubject == "" {
		runes := []rune(ld.Subject)
		if len(runes) > 2 {
			ld.ShortSubject = string(runes[:2])
		} else {
			ld.ShortSubject = ld.Subject
		}
	}
	if ld.SubjectCode == "" {
		ld.SubjectCode = subjectToCode(ld.Subject, ld.Grade)
	}
	sum := 0
	cleanedHours := make(map[string]int, len(ld.ClassHours))
	for cls, hrs := range ld.ClassHours {
		if hrs > 0 {
			cleanedHours[strings.TrimSpace(cls)] = hrs
			sum += hrs
		}
	}
	ld.ClassHours = cleanedHours
	ld.TotalHours = sum

	cfg, _ := s.GetSchoolConfig()
	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}
	for _, tid := range protocol.AllLoadTeachers(ld) {
		if t, ok := tMap[tid]; ok {
			if protocol.IsSystemAdminAccount(t) || t.IsParentHonorary {
				return ld, fmt.Errorf("%s 계정은 교과 시수표에 배정할 수 없습니다", t.Name)
			}
		}
	}
	if mainT, ok := tMap[ld.TeacherID]; ok {
		ld.TeacherName = mainT.Name
		if ld.DedicatedRoom == "" && protocol.IsSubjectClassroomEnabled(cfg) && mainT.DefaultRoom != "" {
			ld.DedicatedRoom = mainT.DefaultRoom
		}
	}
	if ld.ID == "" {
		base := fmt.Sprintf("ld-%d-%s-%s", ld.Grade, ld.TeacherID, strings.ReplaceAll(ld.Subject, " ", ""))
		if ld.SimultaneousGroup != "" || ld.DedicatedRoom != "" {
			clean := func(s string) string {
				return strings.NewReplacer(" ", "", "/", "-", "\\", "-").Replace(strings.TrimSpace(s))
			}
			base = fmt.Sprintf("%s-%s-%s", base, clean(ld.SimultaneousGroup), clean(ld.DedicatedRoom))
		}
		ld.ID = base
	}
	if err := s.store.SaveRecord("teaching_loads", ld.ID, ld); err != nil {
		return ld, err
	}
	return ld, nil
}

// DeleteTeachingLoad는 교사별 시수표 항목을 삭제합니다.
func (s *Service) DeleteTeachingLoad(id string) error {
	if strings.TrimSpace(id) == "" {
		return errors.New("삭제할 시수표 ID가 필요합니다")
	}
	return s.store.DeleteRecord("teaching_loads", id)
}

// ValidateCurriculum은 학급별 요일기준 시수와 교사별 시수표 배당 합계의 일치성을 검증합니다.
// 시수표가 비어 있고 수동으로 작성된 시간표(timetable_cells)만 있는 경우 실제 시간표 기준으로 집계해 오탐 부족을 방지합니다.
func (s *Service) ValidateCurriculum() (CurriculumSummary, error) {
	cfg, _ := s.GetSchoolConfig()
	loads, err := s.ListTeachingLoads()
	if err != nil {
		return CurriculumSummary{}, err
	}
	cells, _ := s.ListCells()

	classAssigned := make(map[string]int)
	teacherTotals := make(map[string]int)
	teacherSubjectTotals := make(map[string]int)
	teacherCreativeTotals := make(map[string]int)

	for _, ld := range loads {
		rowSum := 0
		for cls, hrs := range ld.ClassHours {
			if hrs > 0 {
				classAssigned[cls] += hrs
				rowSum += hrs
			}
		}
		if rowSum <= 0 {
			continue
		}
		isCA := strings.HasPrefix(ld.ID, "ld-ca-") || isCreativeSubjectName(ld.Subject)
		for _, tid := range protocol.AllLoadTeachers(ld) {
			teacherTotals[tid] += rowSum
			if isCA {
				teacherCreativeTotals[tid] += rowSum
			} else {
				teacherSubjectTotals[tid] += rowSum
			}
		}
	}

	cellClassTotals := make(map[string]int)
	cellTeacherTotals := make(map[string]int)
	cellTeacherSubj := make(map[string]int)
	cellTeacherCA := make(map[string]int)
	for _, c := range cells {
		cls := strings.TrimSpace(c.ClassName)
		if cls == "" {
			continue
		}
		cellClassTotals[cls]++
		isCA := strings.HasPrefix(c.ElectiveGroup, "창체-") || c.SubjectCode == "창체" || isCreativeSubjectName(c.Subject)
		for _, tid := range protocol.AllCellTeachers(c) {
			cellTeacherTotals[tid]++
			if isCA {
				cellTeacherCA[tid]++
			} else {
				cellTeacherSubj[tid]++
			}
		}
	}

	sourceMode := "loads"
	if len(loads) == 0 && len(cells) > 0 {
		sourceMode = "cells"
		classAssigned = cellClassTotals
		teacherTotals = cellTeacherTotals
		teacherSubjectTotals = cellTeacherSubj
		teacherCreativeTotals = cellTeacherCA
	}

	unsyncedDiff := 0
	if len(cells) > 0 {
		if len(loads) == 0 {
			unsyncedDiff = len(cells)
		} else {
			seenCls := make(map[string]bool)
			for cls := range classAssigned {
				seenCls[cls] = true
			}
			for cls := range cellClassTotals {
				seenCls[cls] = true
			}
			for cls := range seenCls {
				diff := cellClassTotals[cls] - classAssigned[cls]
				if diff < 0 {
					diff = -diff
				}
				unsyncedDiff += diff
			}
		}
	}

	var statuses []ClassCurriculumStatus
	totalReq, totalAsg := 0, 0
	for g := 1; g <= 3; g++ {
		cnt := cfg.GradeClassCounts[g]
		req := 0
		for d := 1; d <= 5; d++ {
			req += cfg.DailyPeriodLimits[g][d]
		}
		for c := 1; c <= cnt; c++ {
			cls := fmt.Sprintf("%d-%d", g, c)
			asg := classAssigned[cls]
			st := "MATCH"
			if asg < req {
				st = "SHORT"
			} else if asg > req {
				st = "OVER"
			}
			statuses = append(statuses, ClassCurriculumStatus{
				Grade: g, ClassName: cls, RequiredHours: req, AssignedHours: asg, Status: st,
			})
			totalReq += req
			totalAsg += asg
		}
	}

	return CurriculumSummary{
		ClassStatuses:         statuses,
		TeacherTotals:         teacherTotals,
		TeacherSubjectTotals:  teacherSubjectTotals,
		TeacherCreativeTotals: teacherCreativeTotals,
		CellClassTotals:       cellClassTotals,
		UnsyncedCellCount:     unsyncedDiff,
		SourceMode:            sourceMode,
		TotalRequired:         totalReq,
		TotalAssigned:         totalAsg,
	}, nil
}
