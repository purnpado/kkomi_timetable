package internal_exam

import (
	"sort"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

func equalizeAnnualLoadsWithConstraints(
	slots []protocol.ExamSlot,
	regularTeachers []protocol.Teacher,
	load map[string]*roleLoad,
	cfg protocol.ExamConfig,
	unavailByDate map[string]map[string]string,
	regularClassBusy map[string]map[string][]regularClassBusyWindow,
) {
	if len(regularTeachers) < 2 || len(slots) == 0 {
		return
	}
	deputyMode := cfg.DeputyMode
	avoidConsecutive := cfg.AvoidConsecutive
	maxDaily := cfg.MaxDailyPerTeacher
	bufferMin := cfg.TransitionBufferMinutes
	weights := EffectiveFatigueWeights(cfg)

	tByID := make(map[string]protocol.Teacher, len(regularTeachers))
	for _, t := range regularTeachers {
		tByID[t.ID] = t
	}
	usage := buildSlotUsageMaps(slots)

	effTotal := func(t protocol.Teacher) int {
		return load[t.ID].Total + t.ExamReductionWeight
	}
	effFatigue := func(t protocol.Teacher) float64 {
		return load[t.ID].Fatigue + float64(t.ExamReductionWeight)
	}

	canAssignTo := func(t protocol.Teacher, sl protocol.ExamSlot, removeSlot *protocol.ExamSlot, allowSubjectCorridor bool) bool {
		if !canTeacherFitSlot(t, sl, allowSubjectCorridor, tByID, unavailByDate) {
			return false
		}
		tr := SlotTimeRange(sl)
		if busy, _ := isBusyByRegularClass(regularClassBusy, sl.ExamDate, t.ID, sl.Period, tr, bufferMin); busy {
			return false
		}
		if t.ExamMaxCount > 0 && removeSlot == nil && usage.currentCount[t.ID] >= t.ExamMaxCount {
			return false
		}
		if removeSlot == nil || removeSlot.ExamDate != sl.ExamDate {
			if maxDaily > 0 && usage.dailyCount[sl.ExamDate][t.ID] >= maxDaily {
				return false
			}
		}
		if removeSlot != nil && removeSlot.ExamDate == sl.ExamDate {
			rTr := SlotTimeRange(*removeSlot)
			usage.markSpan(t.ID, removeSlot.ExamDate, removeSlot.Period, rTr, "", "", false)
			conflict := usage.hasTimeConflict(t.ID, sl.ExamDate, sl.Period, tr, bufferMin)
			consec := (avoidConsecutive || t.ExamNoConsecutive) && usage.hasConsecutiveSpan(t.ID, sl.ExamDate, sl.Period, tr)
			usage.markSpan(t.ID, removeSlot.ExamDate, removeSlot.Period, rTr, removeSlot.RoomName, removeSlot.SlotRole, true)
			return !conflict && !consec
		}
		if usage.hasTimeConflict(t.ID, sl.ExamDate, sl.Period, tr, bufferMin) {
			return false
		}
		if (avoidConsecutive || t.ExamNoConsecutive) && usage.hasConsecutiveSpan(t.ID, sl.ExamDate, sl.Period, tr) {
			return false
		}
		return true
	}

	moveSlot := func(idx int, newT protocol.Teacher) {
		sl := slots[idx]
		oldID := sl.TeacherID
		role := sl.SlotRole
		tr := SlotTimeRange(sl)
		fp := SlotFatiguePoints(sl, weights)
		usage.markSpan(oldID, sl.ExamDate, sl.Period, tr, "", "", false)
		usage.markSpan(newT.ID, sl.ExamDate, sl.Period, tr, sl.RoomName, role, true)
		load[oldID].add(role, -1)
		load[oldID].addFatigue(-fp)
		load[newT.ID].add(role, 1)
		load[newT.ID].addFatigue(fp)
		slots[idx].TeacherID = newT.ID
		slots[idx].TeacherName = newT.Name
	}

	// 1단계: 연간 총 감독횟수(ProjectedTotal + 경감가중치) 최대-최소 편차를 1회 이하로 평탄화
	for iter := 0; iter < 120; iter++ {
		minTot, maxTot := 1<<30, -1
		for _, t := range regularTeachers {
			tot := effTotal(t)
			if tot < minTot {
				minTot = tot
			}
			if tot > maxTot {
				maxTot = tot
			}
		}
		if maxTot-minTot <= 1 {
			break
		}
		moved := false
		for i := range slots {
			oldID := slots[i].TeacherID
			oldT, ok := tByID[oldID]
			if !ok {
				continue
			}
			oldEff := effTotal(oldT)
			if oldEff < minTot+2 {
				continue
			}
			for _, cand := range regularTeachers {
				if effTotal(cand) > oldEff-2 {
					continue
				}
				if canAssignTo(cand, slots[i], nil, true) {
					moveSlot(i, cand)
					moved = true
					break
				}
			}
			if moved {
				break
			}
		}
		if moved {
			continue
		}
		for i := range slots {
			hID := slots[i].TeacherID
			hT, ok := tByID[hID]
			if !ok || effTotal(hT) < minTot+2 {
				continue
			}
			hEff := effTotal(hT)
			for j := range slots {
				mID := slots[j].TeacherID
				if i == j || mID == hID {
					continue
				}
				midT, ok := tByID[mID]
				if !ok || !canAssignTo(midT, slots[i], &slots[j], true) {
					continue
				}
				for _, lowT := range regularTeachers {
					if lowT.ID == hID || lowT.ID == mID || effTotal(lowT) > hEff-2 {
						continue
					}
					if canAssignTo(lowT, slots[j], nil, true) {
						moveSlot(j, lowT)
						moveSlot(i, midT)
						moved = true
						break
					}
				}
				if moved {
					break
				}
			}
			if moved {
				break
			}
		}
		if !moved {
			break
		}
	}

	// 2단계: 정·부감독 동시 운영 시 정감독(MAIN) 횟수도 균등하게 평탄화
	if deputyMode {
		for iter := 0; iter < 80; iter++ {
			minM, maxM, minTot := 1<<30, -1, 1<<30
			for _, t := range regularTeachers {
				if load[t.ID].Main < minM {
					minM = load[t.ID].Main
				}
				if load[t.ID].Main > maxM {
					maxM = load[t.ID].Main
				}
				if load[t.ID].Total < minTot {
					minTot = load[t.ID].Total
				}
			}
			if maxM-minM <= 1 {
				break
			}
			swapped := false
			for i := range slots {
				if slots[i].SlotRole != "MAIN" {
					continue
				}
				aID := slots[i].TeacherID
				aT, okA := tByID[aID]
				if !okA || load[aID].Main < minM+2 {
					continue
				}
				for j := range slots {
					if slots[j].SlotRole != "SUB" || slots[j].ExamDate != slots[i].ExamDate || slots[j].Period != slots[i].Period {
						continue
					}
					bID := slots[j].TeacherID
					bT, okB := tByID[bID]
					if !okB || bID == aID || load[bID].Main > load[aID].Main-2 {
						continue
					}
					if canTeacherFitSlot(aT, slots[j], false, tByID, unavailByDate) &&
						canTeacherFitSlot(bT, slots[i], false, tByID, unavailByDate) {
						fpI, fpJ := SlotFatiguePoints(slots[i], weights), SlotFatiguePoints(slots[j], weights)
						load[aID].add("MAIN", -1)
						load[aID].add("SUB", 1)
						load[aID].addFatigue(fpJ - fpI)
						load[bID].add("SUB", -1)
						load[bID].add("MAIN", 1)
						load[bID].addFatigue(fpI - fpJ)
						slots[i].TeacherID, slots[i].TeacherName = bT.ID, bT.Name
						slots[j].TeacherID, slots[j].TeacherName = aT.ID, aT.Name
						swapped = true
						break
					}
				}
				if swapped {
					break
				}
			}
			if swapped {
				continue
			}
			for i := range slots {
				if slots[i].SlotRole != "MAIN" {
					continue
				}
				aID := slots[i].TeacherID
				if _, ok := tByID[aID]; !ok || load[aID].Main < minM+2 {
					continue
				}
				for _, bT := range regularTeachers {
					if load[bT.ID].Main > load[aID].Main-2 || load[bT.ID].Total+1 > minTot+1 {
						continue
					}
					if canAssignTo(bT, slots[i], nil, false) {
						moveSlot(i, bT)
						swapped = true
						break
					}
				}
				if swapped {
					break
				}
			}
			if !swapped {
				break
			}
		}
	}

	// 3단계: 피로도 지수 평탄화 (총 시수 편차를 유지하며 고피로도 ↔ 저피로도 슬롯 맞교환)
	if cfg.FatigueBalanceOn || cfg.BalanceMode == "FATIGUE" {
		for iter := 0; iter < 60; iter++ {
			swapped := false
			for i := range slots {
				if slots[i].SlotRole == "HONORARY" {
					continue
				}
				aT, okA := tByID[slots[i].TeacherID]
				if !okA {
					continue
				}
				fpI := SlotFatiguePoints(slots[i], weights)
				for j := i + 1; j < len(slots); j++ {
					if slots[j].SlotRole == "HONORARY" || slots[j].TeacherID == aT.ID {
						continue
					}
					bT, okB := tByID[slots[j].TeacherID]
					if !okB {
						continue
					}
					fpJ := SlotFatiguePoints(slots[j], weights)
					if fpI == fpJ {
						continue
					}
					fA, fB := effFatigue(aT), effFatigue(bT)
					curGap := fA - fB
					if curGap < 0 {
						curGap = -curGap
					}
					newA, newB := fA-fpI+fpJ, fB-fpJ+fpI
					newGap := newA - newB
					if newGap < 0 {
						newGap = -newGap
					}
					if newGap+0.05 >= curGap {
						continue
					}
					if !canAssignTo(bT, slots[i], &slots[j], true) || !canAssignTo(aT, slots[j], &slots[i], true) {
						continue
					}
					trI, trJ := SlotTimeRange(slots[i]), SlotTimeRange(slots[j])
					usage.markSpan(aT.ID, slots[i].ExamDate, slots[i].Period, trI, "", "", false)
					usage.markSpan(bT.ID, slots[j].ExamDate, slots[j].Period, trJ, "", "", false)
					usage.markSpan(bT.ID, slots[i].ExamDate, slots[i].Period, trI, slots[i].RoomName, slots[i].SlotRole, true)
					usage.markSpan(aT.ID, slots[j].ExamDate, slots[j].Period, trJ, slots[j].RoomName, slots[j].SlotRole, true)
					load[aT.ID].add(slots[i].SlotRole, -1)
					load[aT.ID].add(slots[j].SlotRole, 1)
					load[aT.ID].addFatigue(fpJ - fpI)
					load[bT.ID].add(slots[j].SlotRole, -1)
					load[bT.ID].add(slots[i].SlotRole, 1)
					load[bT.ID].addFatigue(fpI - fpJ)
					slots[i].TeacherID, slots[i].TeacherName = bT.ID, bT.Name
					slots[j].TeacherID, slots[j].TeacherName = aT.ID, aT.Name
					swapped = true
					break
				}
				if swapped {
					break
				}
			}
			if !swapped {
				break
			}
		}
	}
}

// CalculateFairnessSummary는 1년간 전교원의 감독 시수(기실시 + 이번 시험 = 연간 합계)와
// 특수반·보건실 제외 현황, 최대-최소 편차 통계를 산출합니다.
func (s *Service) CalculateFairnessSummary() (protocol.ExamFairnessSummary, error) {
	cfg, _ := s.GetConfig()
	teachers, err := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	if err != nil {
		return protocol.ExamFairnessSummary{}, err
	}
	slots, _ := database.LoadCollection[protocol.ExamSlot](s.store, "exam_slots")

	curMap := make(map[string]*roleLoad)
	for _, sl := range slots {
		if curMap[sl.TeacherID] == nil {
			curMap[sl.TeacherID] = &roleLoad{}
		}
		curMap[sl.TeacherID].add(sl.SlotRole, 1)
	}

	exemptIDs := make(map[string]bool)
	for _, t := range teachers {
		if t.IsParentHonorary || protocol.IsSystemAdminAccount(t) {
			exemptIDs[t.ID] = true
			continue
		}
		if exempt, _ := IsEffectiveExamExempt(t); exempt {
			exemptIDs[t.ID] = true
		}
	}

	dayCount, _, maxDaily := computeMultiDayFairnessStats(slots, exemptIDs)
	fatigueMap, minutesMap, consecMap, overlapConflicts, selfStudyCount := ComputeFatigueMetrics(slots, cfg, exemptIDs)
	_, regExcludedCount := buildRegularClassBusyMap(s.store, cfg, s.ListSpecs())
	totalConsecPairs := 0
	for _, c := range consecMap {
		totalConsecPairs += c
	}
	balanceMode := cfg.BalanceMode
	if balanceMode == "" {
		balanceMode = "TOTAL_AND_ROLE"
	}
	summary := protocol.ExamFairnessSummary{
		DeputyMode:           cfg.DeputyMode,
		BalanceMode:          balanceMode,
		FatigueBalanceOn:     cfg.FatigueBalanceOn || balanceMode == "FATIGUE",
		ExamDayCount:         dayCount,
		ConsecutivePairCount: totalConsecPairs,
		MaxDailyAssigned:     maxDaily,
		MinTotal:             1 << 30,
		MinMain:              1 << 30,
		MinFatigue:           1e9,
		OverlapConflictCount: overlapConflicts,
		SelfStudySlotCount:   selfStudyCount,
		RegularClassExcluded: regExcludedCount,
	}

	for _, t := range teachers {
		if t.IsParentHonorary || protocol.IsSystemAdminAccount(t) {
			continue
		}
		exempt, reason := IsEffectiveExamExempt(t)
		bm, bs, bc, btot := EffectiveBaseCounts(t)
		cur := curMap[t.ID]
		cm, cs, cc, css, ctot := 0, 0, 0, 0, 0
		if cur != nil {
			cm, cs, cc, css, ctot = cur.Main, cur.Sub, cur.Corridor, cur.SelfStudy+cur.StudyHall, cur.Total
		}
		stat := protocol.ExamFairnessStat{
			TeacherID:           t.ID,
			TeacherName:         t.Name,
			Subject:             t.Subject,
			Position:            t.Position,
			HomeroomClass:       t.HomeroomClass,
			IsExempt:            exempt,
			ExemptReason:        reason,
			ExamMaxCount:        t.ExamMaxCount,
			ExamReductionWeight: t.ExamReductionWeight,
			ExamNoConsecutive:   t.ExamNoConsecutive,
			ExamReductionReason: t.ExamReductionReason,
			BaseMain:            bm,
			BaseSub:             bs,
			BaseCorridor:        bc,
			BaseTotal:           btot,
			CurrentMain:         cm,
			CurrentSub:          cs,
			CurrentCorridor:     cc,
			CurrentSelfStudy:    css,
			CurrentTotal:        ctot,
			CurrentMinutes:      minutesMap[t.ID],
			FatigueScore:        fatigueMap[t.ID],
			ConsecutiveCount:    consecMap[t.ID],
			ProjectedMain:       bm + cm,
			ProjectedSub:        bs + cs,
			ProjectedCorridor:   bc + cc,
			ProjectedTotal:      btot + ctot,
		}
		summary.Stats = append(summary.Stats, stat)
		if exempt {
			summary.ExemptCount++
			continue
		}
		summary.EligibleCount++
		if stat.ProjectedTotal < summary.MinTotal {
			summary.MinTotal = stat.ProjectedTotal
		}
		if stat.ProjectedTotal > summary.MaxTotal {
			summary.MaxTotal = stat.ProjectedTotal
		}
		if stat.ProjectedMain < summary.MinMain {
			summary.MinMain = stat.ProjectedMain
		}
		if stat.ProjectedMain > summary.MaxMain {
			summary.MaxMain = stat.ProjectedMain
		}
		if stat.FatigueScore < summary.MinFatigue {
			summary.MinFatigue = stat.FatigueScore
		}
		if stat.FatigueScore > summary.MaxFatigue {
			summary.MaxFatigue = stat.FatigueScore
		}
	}

	if summary.EligibleCount == 0 {
		summary.MinTotal, summary.MinMain, summary.MinFatigue = 0, 0, 0
	} else {
		summary.MaxGap = summary.MaxTotal - summary.MinTotal
		summary.MainGap = summary.MaxMain - summary.MinMain
		summary.FatigueGap = round2(summary.MaxFatigue - summary.MinFatigue)
	}

	sort.Slice(summary.Stats, func(i, j int) bool {
		if summary.Stats[i].IsExempt != summary.Stats[j].IsExempt {
			return !summary.Stats[i].IsExempt
		}
		if summary.Stats[i].ProjectedTotal != summary.Stats[j].ProjectedTotal {
			return summary.Stats[i].ProjectedTotal < summary.Stats[j].ProjectedTotal
		}
		return summary.Stats[i].TeacherName < summary.Stats[j].TeacherName
	})
	return summary, nil
}
