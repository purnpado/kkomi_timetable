package timetable

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// AutoGenerateFromCurriculum은 등록된 교사별 시수표·요일별 기준시수·교과교실 제약을 모두 반영해
// 충돌 없는 정규 시간표를 자동 편성합니다.
func (s *Service) AutoGenerateFromCurriculum(clearExisting bool) ([]protocol.TimetableCell, error) {
	res, err := s.AutoGenerateFromCurriculumDetailed(clearExisting)
	return res.Cells, err
}

// AutoGenerateFromCurriculumDetailed는 자동 편성 결과와 함께 미배정 건수·FET 연쇄 복구 건수·원인 진단을 반환합니다.
func (s *Service) AutoGenerateFromCurriculumDetailed(clearExisting bool) (AutoGenerateResult, error) {
	if locked, wf := s.isWorkflowLocked(); locked {
		return AutoGenerateResult{}, fmt.Errorf("정규 시간표가 '%s'에 의해 최종 확정(잠금)되어 자동 편성할 수 없습니다", wf.LockedBy)
	}
	cfg, _ := s.GetSchoolConfig()
	loads, err := s.ListTeachingLoads()
	if err != nil {
		return AutoGenerateResult{}, err
	}
	if len(loads) == 0 {
		return AutoGenerateResult{}, errors.New("등록된 교사별 시수표가 없습니다. 시수표 등록부에서 먼저 교과별 시수를 입력해 주세요")
	}

	teachersList, err := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	if err != nil {
		return AutoGenerateResult{}, err
	}
	tMap := make(map[string]protocol.Teacher, len(teachersList))
	for _, t := range teachersList {
		tMap[t.ID] = t
	}

	constraints, _ := s.ListConstraints()
	existing, _ := s.ListCells()
	st := newSchedState(cfg, tMap, constraints)
	var deleteIDs []string
	var keptCells []protocol.TimetableCell
	keptHours := make(map[string]int)
	keptCreativeByClass := make(map[string]int)
	for _, c := range existing {
		if clearExisting && !c.IsLocked {
			deleteIDs = append(deleteIDs, c.ID)
			continue
		}
		keptCells = append(keptCells, c)
		st.mark(c, true)
		keptHours[fmt.Sprintf("%s|%s|%s", c.ClassName, c.Subject, c.TeacherID)]++
		if c.SubjectCode == "창체" || strings.HasPrefix(c.ElectiveGroup, "창체-") || isCreativeSubjectName(c.Subject) {
			keptCreativeByClass[c.ClassName]++
		}
	}

	validClass := make(map[string]bool)
	if len(cfg.GradeClassCounts) > 0 {
		for g, cnt := range cfg.GradeClassCounts {
			for c := 1; c <= cnt; c++ {
				validClass[fmt.Sprintf("%d-%d", g, c)] = true
			}
			for v := 1; v <= cfg.VirtualClassCounts[g]; v++ {
				validClass[fmt.Sprintf("%d-가상%d", g, v)] = true
			}
		}
	}

	var units []allocUnit
	for _, ld := range loads {
		if t, ok := tMap[ld.TeacherID]; ok && (protocol.IsSystemAdminAccount(t) || t.IsParentHonorary) {
			continue
		}
		clsKeys := make([]string, 0, len(ld.ClassHours))
		for cls := range ld.ClassHours {
			if len(validClass) > 0 && !validClass[cls] {
				continue
			}
			clsKeys = append(clsKeys, cls)
		}
		sort.Strings(clsKeys)
		for _, cls := range clsKeys {
			k := fmt.Sprintf("%s|%s|%s", cls, ld.Subject, ld.TeacherID)
			rem := ld.ClassHours[cls] - keptHours[k]
			if rem <= 0 {
				keptHours[k] = -rem
				continue
			}
			keptHours[k] = 0
			// 2단계 고정 창체 슬롯이 이미 해당 학급에 배치되어 있으면 1단계 창체 시수에서 차감해 이중 배정을 차단
			if isCreativeSubjectName(ld.Subject) && !strings.HasPrefix(ld.ID, "ld-ca-") && keptCreativeByClass[cls] > 0 {
				deduct := rem
				if keptCreativeByClass[cls] < deduct {
					deduct = keptCreativeByClass[cls]
				}
				rem -= deduct
				keptCreativeByClass[cls] -= deduct
				if rem <= 0 {
					continue
				}
			}
			if ld.BlockHours >= 2 {
				for rem >= ld.BlockHours {
					units = append(units, allocUnit{Load: ld, ClassName: cls, Hours: ld.BlockHours})
					rem -= ld.BlockHours
				}
			}
			for rem > 0 {
				units = append(units, allocUnit{Load: ld, ClassName: cls, Hours: 1})
				rem--
			}
		}
	}

	for _, c := range keptCells {
		for _, tid := range protocol.AllCellTeachers(c) {
			st.teacherTotalTarget[tid]++
		}
	}
	for _, u := range units {
		for _, tid := range protocol.AllLoadTeachers(u.Load) {
			st.teacherTotalTarget[tid] += u.Hours
		}
	}

	minItinerantDays := func(ld protocol.TeachingLoad) int {
		minDays := 0
		for _, tid := range protocol.AllLoadTeachers(ld) {
			if n := len(tMap[tid].ItinerantDays); n > 0 && n < 5 {
				if minDays == 0 || n < minDays {
					minDays = n
				}
			}
		}
		return minDays
	}

	sort.SliceStable(units, func(i, j int) bool {
		score := func(u allocUnit) int {
			p := 0
			if u.Load.SimultaneousGroup != "" {
				p += 120
			}
			// 순회교사(주교사·코티칭 포함) 최우선 배치: 출강 요일이 적을수록 더 높은 우선순위 부여
			if itDays := minItinerantDays(u.Load); itDays > 0 {
				p += 160 + (5-itDays)*30
			}
			if u.Hours >= 2 {
				p += 50
			}
			if u.Load.DedicatedRoom != "" {
				p += 30
			}
			// 시수가 많은 교사(제약이 큰 교사)를 우선 배치하여 후반 연강·쏠림 폭증을 방지
			p += st.teacherTotalTarget[u.Load.TeacherID]
			return p
		}
		if score(units[i]) != score(units[j]) {
			return score(units[i]) > score(units[j])
		}
		if units[i].ClassName != units[j].ClassName {
			return units[i].ClassName < units[j].ClassName
		}
		return units[i].Load.ID < units[j].Load.ID
	})

	var created []protocol.TimetableCell
	placeUnitInMem := func(u allocUnit, day, startP int) {
		roomName := effectiveRoomWithConfig(u.Load, tMap[u.Load.TeacherID], u.ClassName, cfg)
		blockID := ""
		if u.Hours >= 2 {
			blockID = fmt.Sprintf("blk-%s-%d-%d", u.ClassName, day, startP)
		}
		for offset := 0; offset < u.Hours; offset++ {
			curP := startP + offset
			cell := protocol.TimetableCell{
				ID:            fmt.Sprintf("c-%d-%d-%s", day, curP, u.ClassName),
				DayOfWeek:     day,
				Period:        curP,
				ClassName:     u.ClassName,
				Grade:         parseGrade(u.ClassName, u.Load.Grade),
				Subject:       u.Load.Subject,
				SubjectCode:   u.Load.SubjectCode,
				TeacherID:     u.Load.TeacherID,
				CoTeacherID:   u.Load.CoTeacherID,
				CoTeacherIDs:  append([]string(nil), u.Load.CoTeacherIDs...),
				Room:          roomName,
				ElectiveGroup: u.Load.SimultaneousGroup,
				BlockGroupID:  blockID,
			}
			st.mark(cell, true)
			created = append(created, cell)
		}
	}

	// 1. 동시수업 그룹: 멤버별 회차(1시간차, 2시간차...) 단위로 묶어 동일 교시 동시 배치
	simQueues := make(map[string]map[string][]allocUnit)
	var simOrder []string
	var normalUnits []allocUnit
	for _, u := range units {
		if g := strings.TrimSpace(u.Load.SimultaneousGroup); g != "" {
			if _, ok := simQueues[g]; !ok {
				simOrder = append(simOrder, g)
				simQueues[g] = make(map[string][]allocUnit)
			}
			mk := u.Load.ID + "|" + u.ClassName
			simQueues[g][mk] = append(simQueues[g][mk], u)
		} else {
			normalUnits = append(normalUnits, u)
		}
	}

	var warnings []string
	var unplaced []allocUnit
	for _, gKey := range simOrder {
		memberMap := simQueues[gKey]
		memberKeys := make([]string, 0, len(memberMap))
		maxRounds := 0
		for mk, q := range memberMap {
			memberKeys = append(memberKeys, mk)
			if len(q) > maxRounds {
				maxRounds = len(q)
			}
		}
		sort.Strings(memberKeys)

		for round := 0; round < maxRounds; round++ {
			var roundUnits []allocUnit
			for _, mk := range memberKeys {
				if round < len(memberMap[mk]) {
					roundUnits = append(roundUnits, memberMap[mk][round])
				}
			}
			if hasIntraGroupConflict(roundUnits, tMap, cfg) {
				warnings = append(warnings, fmt.Sprintf("동시수업 그룹 '%s' %d회차 내부 교사/학급/교실 중복으로 일반 배치 전환", gKey, round+1))
				normalUnits = append(normalUnits, roundUnits...)
				continue
			}
			placedGrp := false
			for _, allowSoft := range []bool{false, true} {
				if placedGrp {
					break
				}
				for _, allowDup := range []bool{false, true} {
					if placedGrp {
						break
					}
					if day, p, ok := st.bestGroupPlacement(roundUnits, allowDup, allowSoft); ok {
						for _, u := range roundUnits {
							placeUnitInMem(u, day, p)
							if allowSoft {
								warnings = append(warnings, st.softPlacementWarnings(u, day, p)...)
							}
						}
						placedGrp = true
					}
				}
			}
			if !placedGrp {
				for _, u := range roundUnits {
					for k := 0; k < u.Hours; k++ {
						unplaced = append(unplaced, allocUnit{Load: u.Load, ClassName: u.ClassName, Hours: 1})
					}
				}
			}
		}
	}

	// 2. 일반·연속·전용실 단위 배치 (품질 스코어링 기반: 비지정 연강 차단 · 주요교과 하루 몰림 방지 · 교사 연강 최소화)
	for _, u := range normalUnits {
		placed := false
		for _, allowSoft := range []bool{false, true} {
			if placed {
				break
			}
			for _, allowDup := range []bool{false, true} {
				if placed {
					break
				}
				if day, p, ok := st.bestPlacement(u, allowDup, allowSoft); ok {
					placeUnitInMem(u, day, p)
					if allowSoft {
						warnings = append(warnings, st.softPlacementWarnings(u, day, p)...)
					}
					placed = true
				}
			}
		}
		if !placed {
			for k := 0; k < u.Hours; k++ {
				unplaced = append(unplaced, allocUnit{Load: u.Load, ClassName: u.ClassName, Hours: 1})
			}
		}
	}

	// 3. FET 방식 다단계 재귀적 교환(Ejection Chain) 복구 + 불가능 시수 역추적 진단 (전체 3초 시간 상한 보장)
	// 순회교사(출강 요일 제한) 미배정 수업을 최우선 복구 대상으로 정렬
	sort.SliceStable(unplaced, func(i, j int) bool {
		di, dj := minItinerantDays(unplaced[i].Load), minItinerantDays(unplaced[j].Load)
		if (di > 0) != (dj > 0) {
			return di > 0
		}
		if di != dj {
			return di < dj
		}
		return st.teacherTotalTarget[unplaced[i].Load.TeacherID] > st.teacherTotalTarget[unplaced[j].Load.TeacherID]
	})
	fetDeadline := time.Now().Add(3 * time.Second)
	var remainingUnplaced []allocUnit
	ejectionRepairedCount := 0
	for _, u := range unplaced {
		if time.Now().After(fetDeadline) {
			remainingUnplaced = append(remainingUnplaced, u)
			continue
		}
		nextCreated, chainWarns, ok := repairUnplacedWithEjectionChain(u, st, created, cfg, tMap, 4, 350)
		if ok {
			created = nextCreated
			ejectionRepairedCount++
			warnings = append(warnings, fmt.Sprintf("[자동 연쇄 재배치] %s반 %s(%s) 다단계 재배치 성공", u.ClassName, u.Subject(), tMap[u.Load.TeacherID].Name))
			warnings = append(warnings, chainWarns...)
			continue
		}
		remainingUnplaced = append(remainingUnplaced, u)
	}

	// 3-B. 초기 배치 직후 잔여 교사 3·4연강 및 요일 편중을 1차 최적화 (일반 셀 + 선택 블록 통째 스왑)
	st.reduceTeacherThreeStreaks(created)
	st.optimizeElectiveGroupSlots(created)
	st.reduceTeacherThreeStreaks(created)

	// 3-C. 1차 후처리로 빈 공간·연강 여유가 생긴 뒤 미배정 잔여분을 2차 FET 복구 (남은 시간 예산 내에서만 수행)
	var finalUnplaced []allocUnit
	var diagnostics []protocol.UnplacedDiagnosis
	if len(remainingUnplaced) > 0 {
		st.relaxStreakLimit = true
		for _, u := range remainingUnplaced {
			if !time.Now().After(fetDeadline) {
				nextCreated, chainWarns, ok := repairUnplacedWithEjectionChain(u, st, created, cfg, tMap, 4, 350)
				if ok {
					created = nextCreated
					ejectionRepairedCount++
					warnings = append(warnings, fmt.Sprintf("[자동 연쇄 재배치] %s반 %s(%s) 2차 재배치 성공", u.ClassName, u.Subject(), tMap[u.Load.TeacherID].Name))
					warnings = append(warnings, chainWarns...)
					continue
				}
			}
			finalUnplaced = append(finalUnplaced, u)
			diag := diagnoseUnplacedUnit(u, st, tMap)
			diagnostics = append(diagnostics, diag)
			warnings = append(warnings, fmt.Sprintf("[미배정] %s반 %s(%s) — %s", u.ClassName, u.Subject(), tMap[u.Load.TeacherID].Name, diag.PrimaryCause))
		}
		st.relaxStreakLimit = false
		st.reduceTeacherThreeStreaks(created)
		st.optimizeElectiveGroupSlots(created)
		st.reduceTeacherThreeStreaks(created)
	}

	afterCells := make([]protocol.TimetableCell, 0, len(keptCells)+len(created))
	afterCells = append(afterCells, keptCells...)
	afterCells = append(afterCells, created...)
	if err := s.store.WithTx(func(tx *database.TxStore) error {
		if hErr := recordHistoryTx(tx, "시수표 기반 자동 편성", "시간표 담당", existing, afterCells); hErr != nil {
			return hErr
		}
		if dErr := tx.DeleteRecords("timetable_cells", deleteIDs); dErr != nil {
			return dErr
		}
		for _, c := range created {
			if sErr := tx.SaveRecord("timetable_cells", c.ID, c); sErr != nil {
				return sErr
			}
		}
		return nil
	}); err != nil {
		return AutoGenerateResult{}, err
	}

	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:    protocol.EventTimetableCellsUpdated,
			Title:   "시수표 기반 정규 시간표 자동 편성 완료",
			Message: fmt.Sprintf("총 %d교시 배정 (연쇄복구 %d건 · 미배정 %d건)", len(created), ejectionRepairedCount, len(finalUnplaced)),
			Payload: map[string]int{"createdCount": len(created), "repairedCount": ejectionRepairedCount, "unplacedCount": len(finalUnplaced)},
		})
	}
	return AutoGenerateResult{
		Cells:                 created,
		UnplacedCount:         len(finalUnplaced),
		EjectionRepairedCount: ejectionRepairedCount,
		Warnings:              warnings,
		Diagnostics:           diagnostics,
	}, nil
}

// ClearBaseTimetableCells는 시수표(teaching_loads)는 100% 보존한 채
// 배치된 정규 시간표 셀(timetable_cells)만 일괄 삭제합니다.
// keepLocked가 true이면 잠긴 고정 셀(창체 등)은 유지하고 일반 셀만 비웁니다.
func (s *Service) ClearBaseTimetableCells(keepLocked bool, actorName string) (deletedCount int, keptCount int, err error) {
	if locked, wf := s.isWorkflowLocked(); locked {
		return 0, 0, fmt.Errorf("정규 시간표가 '%s'에 의해 최종 확정(잠금)되어 시간표를 비울 수 없습니다", wf.LockedBy)
	}
	existing, err := database.LoadCollection[protocol.TimetableCell](s.store, "timetable_cells")
	if err != nil {
		return 0, 0, err
	}
	var keptCells []protocol.TimetableCell
	var deleteIDs []string
	for _, c := range existing {
		if keepLocked && c.IsLocked {
			keptCells = append(keptCells, c)
		} else {
			deleteIDs = append(deleteIDs, c.ID)
		}
	}
	if len(deleteIDs) == 0 {
		return 0, len(keptCells), nil
	}
	who := strings.TrimSpace(actorName)
	if who == "" {
		who = "시간표 담당"
	}
	label := "정규 시간표 전체 비우기"
	if keepLocked {
		label = "정규 시간표 비우기 (고정 교시 유지)"
	}
	if err := s.store.WithTx(func(tx *database.TxStore) error {
		if hErr := recordHistoryTx(tx, label, who, existing, keptCells); hErr != nil {
			return hErr
		}
		return tx.DeleteRecords("timetable_cells", deleteIDs)
	}); err != nil {
		return 0, 0, err
	}
	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:    protocol.EventTimetableCellsUpdated,
			Title:   label,
			Message: fmt.Sprintf("%d교시 삭제 · %d교시 유지 (시수표 보존)", len(deleteIDs), len(keptCells)),
		})
	}
	return len(deleteIDs), len(keptCells), nil
}
