package timetable

import (
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// SyncLoadsFromCells는 현재 배치된 실제 시간표(timetable_cells, 수동 입력·창체 포함)를 집계해
// 교사별·학급별 시수표(teaching_loads)로 일괄 동기화합니다.
func (s *Service) SyncLoadsFromCells(actorName string) (int, error) {
	if locked, wf := s.isWorkflowLocked(); locked {
		return 0, fmt.Errorf("정규 시간표가 '%s'에 의해 확정(잠금)되어 시수표를 덮어쓸 수 없습니다", wf.LockedBy)
	}
	cells, err := s.ListCells()
	if err != nil {
		return 0, err
	}
	if len(cells) == 0 {
		return 0, fmt.Errorf("시수표로 반영할 시간표 수업이 없습니다")
	}

	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	tMap := make(map[string]protocol.Teacher, len(teachers))
	for _, t := range teachers {
		tMap[t.ID] = t
	}

	existingLoads, _ := s.ListTeachingLoads()
	metaByKey := make(map[string]protocol.TeachingLoad, len(existingLoads))
	for _, ld := range existingLoads {
		k := fmt.Sprintf("%d|%s|%s", ld.Grade, ld.TeacherID, strings.TrimSpace(ld.Subject))
		if _, exists := metaByKey[k]; !exists {
			metaByKey[k] = ld
		}
	}

	type aggRec struct {
		grade     int
		teacherID string
		subject   string
		subjCode  string
		room      string
		isCA      bool
		coIDs     []string
		hours     map[string]int
	}
	grouped := make(map[string]*aggRec)
	keys := make([]string, 0)
	for _, c := range cells {
		tid := strings.TrimSpace(c.TeacherID)
		subj := strings.TrimSpace(c.Subject)
		cls := strings.TrimSpace(c.ClassName)
		if tid == "" || subj == "" || cls == "" {
			continue
		}
		g := c.Grade
		if g <= 0 {
			g = parseGrade(cls, 1)
		}
		k := fmt.Sprintf("%d|%s|%s", g, tid, subj)
		rec, ok := grouped[k]
		if !ok {
			rec = &aggRec{
				grade:     g,
				teacherID: tid,
				subject:   subj,
				subjCode:  strings.TrimSpace(c.SubjectCode),
				isCA:      strings.HasPrefix(c.ElectiveGroup, "창체-") || c.SubjectCode == "창체" || isCreativeSubjectName(subj),
				hours:     make(map[string]int),
			}
			if !protocol.IsOwnClassroom(c.Room, cls) {
				rec.room = strings.TrimSpace(c.Room)
			}
			if len(c.CoTeacherIDs) > 0 {
				rec.coIDs = append([]string(nil), c.CoTeacherIDs...)
			} else if strings.TrimSpace(c.CoTeacherID) != "" {
				rec.coIDs = []string{strings.TrimSpace(c.CoTeacherID)}
			}
			grouped[k] = rec
			keys = append(keys, k)
		}
		rec.hours[cls]++
	}
	sort.Strings(keys)

	cleanID := strings.NewReplacer(" ", "", "/", "-", "(", "", ")", "", "·", "")
	newLoads := make([]protocol.TeachingLoad, 0, len(keys))
	for _, k := range keys {
		rec := grouped[k]
		sum := 0
		for _, h := range rec.hours {
			sum += h
		}
		if sum <= 0 {
			continue
		}
		prev := metaByKey[k]
		prefix := "ld-sync"
		if rec.isCA {
			prefix = "ld-ca"
		}
		id := prev.ID
		if id == "" {
			id = fmt.Sprintf("%s-%d-%s-%s", prefix, rec.grade, rec.teacherID, cleanID.Replace(rec.subject))
		}
		shortSubj := prev.ShortSubject
		if shortSubj == "" {
			runes := []rune(rec.subject)
			if len(runes) > 2 {
				shortSubj = string(runes[:2])
			} else {
				shortSubj = rec.subject
			}
		}
		subjCode := prev.SubjectCode
		if subjCode == "" {
			subjCode = rec.subjCode
		}
		if subjCode == "" && rec.isCA {
			subjCode = "CRE101"
		}
		room := prev.DedicatedRoom
		if room == "" {
			room = rec.room
		}
		blockH := prev.BlockHours
		if blockH <= 0 {
			blockH = 1
		}
		tName := tMap[rec.teacherID].Name
		if tName == "" {
			tName = prev.TeacherName
		}
		newLoads = append(newLoads, protocol.TeachingLoad{
			ID:                id,
			TeacherID:         rec.teacherID,
			TeacherName:       tName,
			CoTeacherIDs:      rec.coIDs,
			Subject:           rec.subject,
			ShortSubject:      shortSubj,
			SubjectCode:       subjCode,
			Grade:             rec.grade,
			ClassHours:        rec.hours,
			TotalHours:        sum,
			BlockHours:        blockH,
			DedicatedRoom:     room,
			SimultaneousGroup: prev.SimultaneousGroup,
		})
	}

	if err := s.store.WithTx(func(tx *database.TxStore) error {
		for _, old := range existingLoads {
			if err := tx.DeleteRecord("teaching_loads", old.ID); err != nil {
				return err
			}
		}
		for _, ld := range newLoads {
			if err := tx.SaveRecord("teaching_loads", ld.ID, ld); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return 0, err
	}

	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventTimetableCellsUpdated,
			Title:     "시간표 기준 시수표 동기화 완료",
			Message:   fmt.Sprintf("현재 배치된 시간표에서 총 %d건의 교사별·학급별 시수표가 동기화되었습니다.", len(newLoads)),
			ActorName: actorName,
		})
	}
	return len(newLoads), nil
}
