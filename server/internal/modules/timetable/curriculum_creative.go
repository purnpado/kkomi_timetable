package timetable

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// isCreativeSubjectName은 과목명이 창체(창의적 체험활동·동아리·자율·자치·학교스포츠클럽 등) 계열인지 판별합니다.
func isCreativeSubjectName(subject string) bool {
	s := strings.TrimSpace(subject)
	for _, kw := range []string{"창체", "창의적", "동아리", "스포츠클럽", "자율", "자치", "범교과"} {
		if strings.Contains(s, kw) {
			return true
		}
	}
	return false
}

// ApplyCreativeActivities는 창체(자치·동아리·진로 등) 슬롯을 학년별 또는 전학년 동시·고정 교시로 일괄 편성합니다.
// AssignMode("FROM_LOADS" | "HOMEROOM_BALANCED" | "HOMEROOM" | "LOW_LOAD" | "CUSTOM")에 따라 동시간대 교사 중복을 차단해 배정합니다.
func (s *Service) ApplyCreativeActivities(slots []protocol.CreativeActivitySlot, actorName string) ([]protocol.TimetableCell, error) {
	if locked, wf := s.isWorkflowLocked(); locked {
		return nil, fmt.Errorf("정규 시간표가 '%s'에 의해 최종 확정(잠금)되어 창체 고정 편성을 변경할 수 없습니다", wf.LockedBy)
	}
	cfg, err := s.GetSchoolConfig()
	if err != nil {
		return nil, err
	}
	for i := range slots {
		if slots[i].DayOfWeek < 1 || slots[i].DayOfWeek > 5 || slots[i].Period < 1 || slots[i].Period > 8 {
			return nil, fmt.Errorf("창체 슬롯(%s)의 요일·교시 범위가 올바르지 않습니다", slots[i].Title)
		}
		if strings.TrimSpace(slots[i].Title) == "" {
			slots[i].Title = "창체"
		}
		if slots[i].ID == "" {
			slots[i].ID = fmt.Sprintf("ca-%d-%d-%d", slots[i].Grade, slots[i].DayOfWeek, slots[i].Period)
		}
	}
	cfg.CreativeActivities = slots

	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	constraints, _ := s.ListConstraints()
	existingLoads, _ := s.ListTeachingLoads()
	tMap := make(map[string]protocol.Teacher, len(teachers))
	homeroomMap := make(map[string]string)
	var activePool []protocol.Teacher
	for _, t := range teachers {
		tMap[t.ID] = t
		if protocol.IsSystemAdminAccount(t) || t.IsParentHonorary {
			continue
		}
		if protocol.HasRegularClasses(t) {
			activePool = append(activePool, t)
		}
		if t.HomeroomClass != "" {
			homeroomMap[strings.TrimSpace(t.HomeroomClass)] = t.ID
		}
	}
	if len(activePool) == 0 {
		return nil, errors.New("창체 담당 교사로 배정할 수 있는 활성 교사가 없습니다")
	}

	teacherHours := make(map[string]int, len(activePool))
	// 1단계 시수표에서 이미 교과별·반별로 배정해 둔 창체 담당 교사 큐(cls -> []teacherID)
	loadCreativeQueue := make(map[string][]string)
	for _, ld := range existingLoads {
		if strings.HasPrefix(ld.ID, "ld-ca-") {
			continue
		}
		for _, tid := range protocol.AllLoadTeachers(ld) {
			teacherHours[tid] += ld.TotalHours
		}
		if isCreativeSubjectName(ld.Subject) && ld.TeacherID != "" {
			for cls, hrs := range ld.ClassHours {
				for h := 0; h < hrs; h++ {
					loadCreativeQueue[cls] = append(loadCreativeQueue[cls], ld.TeacherID)
				}
			}
		}
	}

	beforeCells, _ := s.ListCells()
	cellMap := make(map[string]protocol.TimetableCell, len(beforeCells))
	caCellIDs := make(map[string]bool)
	for _, c := range beforeCells {
		cellMap[c.ID] = c
	}
	for _, slot := range slots {
		grades := []int{slot.Grade}
		if slot.Grade <= 0 {
			grades = []int{1, 2, 3}
		}
		for _, g := range grades {
			for cIdx := 1; cIdx <= cfg.GradeClassCounts[g]; cIdx++ {
				caCellIDs[fmt.Sprintf("c-%d-%d-%d-%d", slot.DayOfWeek, slot.Period, g, cIdx)] = true
			}
		}
	}
	busyAtSlot := make(map[string]bool)
	var staleCACellIDs []string
	for _, c := range beforeCells {
		if caCellIDs[c.ID] {
			continue
		}
		if strings.HasPrefix(c.ElectiveGroup, "창체-") || c.SubjectCode == "창체" {
			staleCACellIDs = append(staleCACellIDs, c.ID)
			delete(cellMap, c.ID)
			continue
		}
		for _, tid := range protocol.AllCellTeachers(c) {
			busyAtSlot[fmt.Sprintf("%d-%d-%s", c.DayOfWeek, c.Period, tid)] = true
		}
	}

	pickLowLoadTeacher := func(cls string, day, period int) string {
		bestID := ""
		bestScore := 1 << 30
		for _, cand := range activePool {
			if busyAtSlot[fmt.Sprintf("%d-%d-%s", day, period, cand.ID)] {
				continue
			}
			if len(cand.ItinerantDays) > 0 && !slices.Contains(cand.ItinerantDays, day) {
				continue
			}
			if hardConstraintReason(cand.ID, day, period, constraints, tMap) != "" {
				continue
			}
			score := teacherHours[cand.ID] * 10
			if cand.HomeroomClass != "" && cand.HomeroomClass != cls {
				score += 2
			}
			if bestID == "" || score < bestScore || (score == bestScore && cand.ID < bestID) {
				bestID = cand.ID
				bestScore = score
			}
		}
		if bestID != "" {
			return bestID
		}
		for _, cand := range activePool {
			if !busyAtSlot[fmt.Sprintf("%d-%d-%s", day, period, cand.ID)] {
				return cand.ID
			}
		}
		return activePool[0].ID
	}

	var applied []protocol.TimetableCell
	caLoadHours := make(map[string]map[string]int)
	caLoadMeta := make(map[string]protocol.TeachingLoad)
	totalBaseHours := 0
	for _, t := range activePool {
		totalBaseHours += teacherHours[t.ID]
	}
	schoolAvg := float64(totalBaseHours+len(caCellIDs)) / float64(len(activePool))

	for _, slot := range slots {
		grades := []int{slot.Grade}
		if slot.Grade <= 0 {
			grades = []int{1, 2, 3}
		}
		mode := strings.ToUpper(strings.TrimSpace(slot.AssignMode))
		syncLoads := slot.SyncToLoads == nil || *slot.SyncToLoads
		title := strings.TrimSpace(slot.Title)
		for _, g := range grades {
			for cIdx := 1; cIdx <= cfg.GradeClassCounts[g]; cIdx++ {
				cls := fmt.Sprintf("%d-%d", g, cIdx)
				tid := ""
				fromStep1Load := false
				if mode == "CUSTOM" && slot.ClassTeachers != nil {
					tid = strings.TrimSpace(slot.ClassTeachers[cls])
				} else if mode == "FROM_LOADS" {
					q := loadCreativeQueue[cls]
					for qi, candID := range q {
						if candID != "" && !busyAtSlot[fmt.Sprintf("%d-%d-%s", slot.DayOfWeek, slot.Period, candID)] &&
							hardConstraintReason(candID, slot.DayOfWeek, slot.Period, constraints, tMap) == "" {
							tid = candID
							fromStep1Load = true
							loadCreativeQueue[cls] = append(q[:qi], q[qi+1:]...)
							break
						}
					}
					if tid == "" {
						tid = pickLowLoadTeacher(cls, slot.DayOfWeek, slot.Period)
					}
				} else if mode == "LOW_LOAD" {
					tid = pickLowLoadTeacher(cls, slot.DayOfWeek, slot.Period)
				} else if mode == "HOMEROOM_BALANCED" {
					if hr := homeroomMap[cls]; hr != "" && !busyAtSlot[fmt.Sprintf("%d-%d-%s", slot.DayOfWeek, slot.Period, hr)] {
						// 담임이 학교 평균 시수 이하일 때만 담임에게 우선 배정, 초과 시 시수 적은 교사로 자동 이관
						if float64(teacherHours[hr]) <= schoolAvg {
							tid = hr
						}
					}
					if tid == "" {
						tid = pickLowLoadTeacher(cls, slot.DayOfWeek, slot.Period)
					}
				} else {
					if hr := homeroomMap[cls]; hr != "" && !busyAtSlot[fmt.Sprintf("%d-%d-%s", slot.DayOfWeek, slot.Period, hr)] {
						tid = hr
					}
					if tid == "" {
						tid = pickLowLoadTeacher(cls, slot.DayOfWeek, slot.Period)
					}
				}
				if tid == "" {
					tid = activePool[0].ID
				}
				busyAtSlot[fmt.Sprintf("%d-%d-%s", slot.DayOfWeek, slot.Period, tid)] = true
				if !fromStep1Load {
					teacherHours[tid]++
				}

				cid := fmt.Sprintf("c-%d-%d-%s", slot.DayOfWeek, slot.Period, cls)
				elGroup := ""
				if slot.Simultaneous {
					elGroup = fmt.Sprintf("창체-G%d-%d-%d", slot.Grade, slot.DayOfWeek, slot.Period)
				}
				cell := protocol.TimetableCell{
					ID:            cid,
					DayOfWeek:     slot.DayOfWeek,
					Period:        slot.Period,
					ClassName:     cls,
					Grade:         g,
					Subject:       title,
					SubjectCode:   "창체",
					TeacherID:     tid,
					Room:          cls + "교실",
					ElectiveGroup: elGroup,
					IsLocked:      slot.Locked,
				}
				cellMap[cid] = cell
				applied = append(applied, cell)

				if syncLoads && !fromStep1Load {
					lk := fmt.Sprintf("%d|%s|%s", g, tid, title)
					if caLoadHours[lk] == nil {
						caLoadHours[lk] = make(map[string]int)
						runes := []rune(title)
						short := title
						if len(runes) > 2 {
							short = string(runes[:2])
						}
						caLoadMeta[lk] = protocol.TeachingLoad{
							ID:           fmt.Sprintf("ld-ca-%d-%s-%s", g, tid, strings.NewReplacer(" ", "", "/", "-", "(", "", ")", "").Replace(title)),
							TeacherID:    tid,
							TeacherName:  tMap[tid].Name,
							Subject:      title,
							ShortSubject: short,
							SubjectCode:  "CRE101",
							Grade:        g,
							BlockHours:   1,
						}
					}
					caLoadHours[lk][cls]++
				}
			}
		}
	}

	afterCells := make([]protocol.TimetableCell, 0, len(cellMap))
	for _, c := range cellMap {
		afterCells = append(afterCells, c)
	}
	if err := s.store.WithTx(func(tx *database.TxStore) error {
		if hErr := recordHistoryTx(tx, "창체 동시·고정 편성 적용", actorName, beforeCells, afterCells); hErr != nil {
			return hErr
		}
		if sErr := tx.SaveRecord("school_configs", cfg.ID, cfg); sErr != nil {
			return sErr
		}
		for _, old := range existingLoads {
			if strings.HasPrefix(old.ID, "ld-ca-") {
				if dErr := tx.DeleteRecord("teaching_loads", old.ID); dErr != nil {
					return dErr
				}
			}
		}
		for lk, meta := range caLoadMeta {
			hrsMap := caLoadHours[lk]
			sum := 0
			for _, h := range hrsMap {
				sum += h
			}
			meta.ClassHours = hrsMap
			meta.TotalHours = sum
			if sErr := tx.SaveRecord("teaching_loads", meta.ID, meta); sErr != nil {
				return sErr
			}
		}
		for _, oldID := range staleCACellIDs {
			if dErr := tx.DeleteRecord("timetable_cells", oldID); dErr != nil {
				return dErr
			}
		}
		for _, c := range applied {
			if sErr := tx.SaveRecord("timetable_cells", c.ID, c); sErr != nil {
				return sErr
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}

	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventTimetableCellsUpdated,
			Title:     "창체 동시·고정 교시 편성 반영",
			Message:   fmt.Sprintf("창체 고정 슬롯 %d종(%d개 학급 셀)이 반영되었습니다.", len(slots), len(applied)),
			ActorName: actorName,
		})
	}
	return applied, nil
}
