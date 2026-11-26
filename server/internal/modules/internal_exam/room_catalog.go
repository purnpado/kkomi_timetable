package internal_exam

import (
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ElectiveRoomItem은 고교학점제 선택과목 분반 또는 교과교실 기반 시험 고사실 항목입니다.
type ElectiveRoomItem struct {
	Label     string `json:"label"`
	Subject   string `json:"subject"`
	Grade     int    `json:"grade"`
	GroupName string `json:"groupName"`
}

// ExamRoomCatalog는 학급 고사실, 교과교실, 고교선택과목 고사실, 분리·자습실 및 학년별 지필평가 과목 목록입니다.
type ExamRoomCatalog struct {
	GradeClassRooms     map[int][]string   `json:"gradeClassRooms"`
	ExamSubjectsByGrade map[int][]string   `json:"examSubjectsByGrade"`
	SpecialRooms        []string           `json:"specialRooms"`
	ElectiveRooms       []ElectiveRoomItem `json:"electiveRooms"`
	IsolatedRooms       []string           `json:"isolatedRooms"`
	StudyHallRooms      []string           `json:"studyHallRooms"`
}

// BuildRoomCatalog는 학교 기본설정·편제표·시수표·시간표에서 지필평가 대상 과목과 정규반·선택과목·분리·자습실 목록을 수집합니다.
func (s *Service) BuildRoomCatalog() ExamRoomCatalog {
	cat := ExamRoomCatalog{
		GradeClassRooms:     map[int][]string{},
		ExamSubjectsByGrade: map[int][]string{1: {}, 2: {}, 3: {}},
		IsolatedRooms: []string{
			"별도고사실 1실(감염병)",
			"별도고사실 2실(감염병)",
			"별도고사실 3실(감염병)",
			"별도고사실(독감·감염병)",
			"특수학급고사실",
		},
		StudyHallRooms: []string{"도서실(공강자습)", "시청각실(공강자습)", "자습실1(공강자습)"},
	}
	cfgs, _ := database.LoadCollection[protocol.SchoolConfig](s.store, "school_configs")
	specialSet := make(map[string]bool)
	classSets := map[int]map[string]bool{1: {}, 2: {}, 3: {}}
	examSubjSets := map[int]map[string]bool{1: {}, 2: {}, 3: {}}
	currDefinedByGrade := map[int]map[string]bool{1: {}, 2: {}, 3: {}}
	nonGradedNames := make(map[string]bool)

	for _, sc := range cfgs {
		for g, cnt := range sc.GradeClassCounts {
			if classSets[g] == nil {
				classSets[g] = map[string]bool{}
			}
			for i := 1; i <= cnt; i++ {
				classSets[g][fmt.Sprintf("%d-%d", g, i)] = true
			}
		}
		for _, rm := range sc.SpecialRooms {
			if rm.Name != "" {
				specialSet[rm.Name] = true
			}
		}
		for _, cs := range sc.CurriculumSubjects {
			subj := strings.TrimSpace(cs.Subject)
			if subj == "" {
				continue
			}
			if protocol.IsNonGradedSubject(cs.Group, subj, cs.IsNonGraded) {
				nonGradedNames[subj] = true
				if cs.ShortSubject != "" {
					nonGradedNames[strings.TrimSpace(cs.ShortSubject)] = true
				}
				continue
			}
			for g := 1; g <= 3; g++ {
				if cs.GradeHours[g] <= 0 {
					continue
				}
				eligible := !cs.IsFreeSemester[g] && cs.GradeHasExam[g]
				currDefinedByGrade[g][subj] = eligible
				if cs.ShortSubject != "" {
					currDefinedByGrade[g][strings.TrimSpace(cs.ShortSubject)] = eligible
				}
				if eligible {
					examSubjSets[g][subj] = true
				}
			}
		}
	}

	// isWrittenExamSubject는 성적 미산출(창체·자유학기·학교자율시간) 및 수행100%(지필 미실시) 과목을 선택과목 고사실에서 제외합니다.
	isWrittenExamSubject := func(grade int, rawSubj string) bool {
		subj := strings.TrimSpace(rawSubj)
		if subj == "" || protocol.IsNonGradedSubject("", subj, false) || nonGradedNames[subj] {
			return false
		}
		if grade >= 1 && grade <= 3 {
			if eligible, defined := currDefinedByGrade[grade][subj]; defined {
				return eligible
			}
		}
		return true
	}

	electiveSeen := make(map[string]bool)
	cells, _ := database.LoadCollection[protocol.TimetableCell](s.store, "timetable_cells")
	for _, c := range cells {
		if c.Grade >= 1 && c.Grade <= 3 && c.ClassName != "" {
			classSets[c.Grade][c.ClassName] = true
		}
		if c.Room != "" && c.Room != c.ClassName+"교실" {
			specialSet[c.Room] = true
		}
		if (c.ElectiveGroup != "" || (c.Room != "" && c.Room != c.ClassName+"교실")) && isWrittenExamSubject(c.Grade, c.Subject) {
			roomHost := c.Room
			if roomHost == "" {
				roomHost = c.ClassName
			}
			label := fmt.Sprintf("%s(%s)", roomHost, c.Subject)
			if !electiveSeen[label] {
				electiveSeen[label] = true
				cat.ElectiveRooms = append(cat.ElectiveRooms, ElectiveRoomItem{
					Label: label, Subject: c.Subject, Grade: c.Grade, GroupName: c.ElectiveGroup,
				})
			}
		}
	}

	loads, _ := database.LoadCollection[protocol.TeachingLoad](s.store, "teaching_loads")
	for _, ld := range loads {
		if ld.DedicatedRoom != "" {
			specialSet[ld.DedicatedRoom] = true
		}
		if (ld.SimultaneousGroup != "" || ld.DedicatedRoom != "") && isWrittenExamSubject(ld.Grade, ld.Subject) {
			host := ld.DedicatedRoom
			if host == "" {
				host = fmt.Sprintf("%d학년분반", ld.Grade)
			}
			label := fmt.Sprintf("%s(%s)", host, ld.Subject)
			if !electiveSeen[label] {
				electiveSeen[label] = true
				cat.ElectiveRooms = append(cat.ElectiveRooms, ElectiveRoomItem{
					Label: label, Subject: ld.Subject, Grade: ld.Grade, GroupName: ld.SimultaneousGroup,
				})
			}
		}
	}

	for g := 1; g <= 3; g++ {
		for cls := range classSets[g] {
			cat.GradeClassRooms[g] = append(cat.GradeClassRooms[g], cls)
		}
		sort.Strings(cat.GradeClassRooms[g])
		for subj := range examSubjSets[g] {
			cat.ExamSubjectsByGrade[g] = append(cat.ExamSubjectsByGrade[g], subj)
		}
		sort.Strings(cat.ExamSubjectsByGrade[g])
	}
	for rm := range specialSet {
		cat.SpecialRooms = append(cat.SpecialRooms, rm)
	}
	sort.Strings(cat.SpecialRooms)
	sort.Slice(cat.ElectiveRooms, func(i, j int) bool {
		if cat.ElectiveRooms[i].Grade != cat.ElectiveRooms[j].Grade {
			return cat.ElectiveRooms[i].Grade < cat.ElectiveRooms[j].Grade
		}
		return cat.ElectiveRooms[i].Label < cat.ElectiveRooms[j].Label
	})
	return cat
}
