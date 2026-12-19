package timetable

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

type resolvedDebtRecord struct {
	ID       string `json:"id"`
	Resolved bool   `json:"resolved"`
}

// 학기 시수 원장 기준 설정 조회·저장은 ledger_config.go에 있습니다.

// SetMakeupDebtResolved는 makeup_slot.go에 있습니다(연결 보강과의 이중 집계 방지 검증 포함).

// CalculateSemesterLedger는 정규 시간표 기준 학기 목표 시수, 행사/결강 결손 시수,
// 보강/대강 누적 변동 및 미보충 부채 잔고를 산출합니다.
func (s *Service) CalculateSemesterLedger() (protocol.SemesterLedgerReport, error) {
	return s.calculateSemesterLedger("")
}

// calculateSemesterLedger는 원장을 계산합니다. srcModeOverride가 있으면 원수업 미실시 반영 방식만 그 값으로 바꿔 계산합니다(미리보기용).
func (s *Service) calculateSemesterLedger(srcModeOverride string) (protocol.SemesterLedgerReport, error) {
	cfg, _ := s.GetSemesterLedgerConfig()
	cells, err := s.ListCells()
	if err != nil {
		return protocol.SemesterLedgerReport{}, err
	}
	tMap, allReqs, events, err := s.weekInputs() // 교사·행사를 못 읽으면 막힌 칸·동의 대상 판정이 틀어지므로 오류로 돌려줌
	if err != nil {
		return protocol.SemesterLedgerReport{}, err
	}
	// 시간표에 반영되지 못한 일회성 대강·주차 교환(overlay_hold.go, 판정 기록 overlay_hold_history.go):
	// 대강은 결강·대강·결손·부채에서 빼고 보류로 표시. 판정 기록으로 확정된 보류는 보강 적용 판정에도 같은 기준으로 반영
	overlayHolds, frozen, err := s.loadOverlayHolds(cells, tMap, allReqs, events)
	if err != nil {
		return protocol.SemesterLedgerReport{}, err
	}
	if !cfg.IncludeCurrent {
		overlayHolds = map[string]protocol.OverlayHold{}
	}
	reqs, heldMakeups := s.ledgerRequests(cells, tMap, allReqs, events, frozen) // 적용 보류된 승인 보강은 집계에서 빼고 따로 표시(makeup_guard.go)
	resolvedList, _ := database.LoadCollection[resolvedDebtRecord](s.store, "semester_debt_resolved")
	resolvedMap := make(map[string]bool, len(resolvedList))
	for _, r := range resolvedList {
		if r.Resolved {
			resolvedMap[r.ID] = true
		}
	}

	type rowKey struct {
		className string
		subject   string
	}
	rowAcc := make(map[rowKey]*protocol.SemesterLedgerRow)
	for _, c := range cells {
		rk := rowKey{className: c.ClassName, subject: c.Subject}
		row, exists := rowAcc[rk]
		if !exists {
			row = &protocol.SemesterLedgerRow{
				ClassName:   c.ClassName,
				Grade:       parseGrade(c.ClassName, c.Grade),
				Subject:     c.Subject,
				TeacherID:   c.TeacherID,
				TeacherName: teacherName(c.TeacherID, tMap),
			}
			rowAcc[rk] = row
		}
		row.WeeklyHours++
	}
	for _, row := range rowAcc {
		row.TargetHours = row.WeeklyHours * cfg.EffectiveWeeks // 현재 학기 기준 주수(학기별 값 → 공통 값 → 17주)
	}

	balMap := make(map[string]*protocol.TeacherMakeupBalance)
	ensureBal := func(tid string) *protocol.TeacherMakeupBalance {
		if tid == "" {
			return nil
		}
		b, ok := balMap[tid]
		if !ok {
			b = &protocol.TeacherMakeupBalance{
				TeacherID:   tid,
				TeacherName: teacherName(tid, tMap),
			}
			balMap[tid] = b
		}
		return b
	}

	var debts []protocol.MakeupDebtItem

	// 1. 확정 학교 행사(CLASS_BLOCK), 공휴일/휴업일(HOLIDAY), 요일째 시간표 대체(DAY_SWAP) 처리
	holidayDeductedHours := 0
	daySwapCount := 0
	for _, ev := range events {
		if ev.Status != protocol.StatusApproved ||
			(ev.LinkType != protocol.EventLinkClassBlock && ev.LinkType != protocol.EventLinkHoliday && ev.LinkType != protocol.EventLinkDaySwap) {
			continue
		}
		dates := protocol.EventDates(ev)
		multiDay := len(dates) > 1
		for _, dateStr := range dates {
			parsed, pErr := time.Parse("2006-01-02", dateStr)
			if pErr != nil {
				continue
			}
			wd := int(parsed.Weekday())
			if wd < 1 || wd > 5 {
				continue
			}
			if ev.LinkType == protocol.EventLinkDaySwap {
				if ev.SubstituteWeekday >= 1 && ev.SubstituteWeekday <= 5 && ev.SubstituteWeekday != wd {
					daySwapCount++
					for _, c := range cells {
						if !matchesEventTarget(ev, c.Grade, c.ClassName) {
							continue
						}
						if c.DayOfWeek == wd {
							if row, ok := rowAcc[rowKey{c.ClassName, c.Subject}]; ok {
								row.BlockedHours++
							}
						}
						if c.DayOfWeek == ev.SubstituteWeekday {
							if row, ok := rowAcc[rowKey{c.ClassName, c.Subject}]; ok {
								row.AddedHours++
							}
						}
					}
				}
				continue
			}
			for _, c := range cells {
				if c.DayOfWeek != wd || !matchesEventTarget(ev, c.Grade, c.ClassName) {
					continue
				}
				if ev.StartPeriod != 0 && (c.Period < ev.StartPeriod || c.Period > ev.EndPeriod) {
					continue
				}
				rk := rowKey{className: c.ClassName, subject: c.Subject}
				if ev.LinkType == protocol.EventLinkHoliday {
					// 공휴일/재량휴업일은 학기 시수 원장에서 자동 차감하고 교사 미보충 부채는 생성하지 않음
					if row, ok := rowAcc[rk]; ok {
						row.BlockedHours++
					}
					holidayDeductedHours++
					continue
				}
				if ev.IsCountsAsClass() {
					// 교과수업 이수로 인정되는 학교 행사는 결손 시수 및 교사 미보충 부채를 생성하지 않음
					continue
				}
				debtID := fmt.Sprintf("debt-evt-%s-%s", ev.ID, c.ID)
				if multiDay {
					debtID = fmt.Sprintf("debt-evt-%s-%s-%s", ev.ID, dateStr, c.ID)
				}
				isResolved := resolvedMap[debtID]
				status := "UNRESOLVED"
				if isResolved {
					status = "RESOLVED"
				}
				debts = append(debts, protocol.MakeupDebtItem{
					ID:          debtID,
					CellID:      c.ID,
					Date:        dateStr,
					DayOfWeek:   c.DayOfWeek,
					Period:      c.Period,
					ClassName:   c.ClassName,
					Subject:     c.Subject,
					TeacherID:   c.TeacherID,
					TeacherName: teacherName(c.TeacherID, tMap),
					Reason:      fmt.Sprintf("[행사 결손] %s", ev.Title),
					Status:      status,
				})
				if row, ok := rowAcc[rk]; ok {
					row.BlockedHours++
					if isResolved {
						row.AddedHours++
					}
				}
				if !isResolved {
					if b := ensureBal(c.TeacherID); b != nil {
						b.PendingDebts++
					}
				}
			}
		}
	}

	// 2. 확정된 결보강·외부감독·인솔출장 및 개별 시수확보 보충(MAKEUP_CLASS) 내역 반영
	//    학교 설정(CrossSubjectSubCredit)에 따라 타교과 대강 시수 인정 여부를 선택 적용
	//    기본(false): 같은 교과 대강만 시수 인정, 타교과 대강은 시수 미인정(결손+부채 생성)
	//    일과계의 건별 판정(SameSubjectSub)이 있으면 학교 기본 정책보다 우선 적용
	crossSubjectCredit := false
	if sc, scErr := database.LoadRecord[protocol.SchoolConfig](s.store, "school_configs", "default"); scErr == nil && sc != nil {
		crossSubjectCredit = sc.CrossSubjectSubCredit
	}
	sameSubjectCreditedCount := 0
	diffSubjectUncreditedCount := 0
	creditOverrideCount := 0
	linkedMakeupSubs := approvedLinkedMakeupSubIDs(reqs)
	defaultDriftCount := 0 // 일반 기준 판정 후 학교 설정·교과 변경으로 인정 여부가 소급 변동된 대강 수(알림용, 처리 정책 미정)
	if cfg.IncludeCurrent {
		for _, rq := range reqs {
			if rq.Status != protocol.StatusApproved {
				continue
			}
			if rq.RequestType == "MAKEUP_CLASS" {
				cls := rq.TargetCell.ClassName
				if cls == "" {
					cls = rq.SourceCell.ClassName
				}
				subj := rq.TargetCell.Subject
				if subj == "" {
					subj = rq.SourceCell.Subject
				}
				if rAdd, ok := rowAcc[rowKey{cls, subj}]; ok {
					rAdd.AddedHours++
				}
				continue
			}
			if h, held := overlayHolds[rq.ID]; held && overlayHoldExcluded(h) && isSubstitutionType(rq.RequestType) { // 지난 날짜 확인 필요 건은 기존 집계 유지
				continue
			}
			if isSubstitutionType(rq.RequestType) {
				absentID, absentName := rq.SourceCell.TeacherID, rq.RequesterName
				if absentID == "" {
					absentID = rq.RequesterID
				} else if teacher, ok := tMap[absentID]; ok {
					absentName = teacher.Name
				} else if absentID != rq.RequesterID {
					absentName = ""
				}
				if b := ensureBal(absentID); b != nil {
					b.MissedHours++
				}
				if rq.PartnerID != "" {
					if b := ensureBal(rq.PartnerID); b != nil {
						b.CoveredHours++
					}
					credited := effectiveSubstitutionCredit(rq, tMap, crossSubjectCredit)
					if rq.SameSubjectSub != nil && credited != defaultSubstitutionCredit(rq, tMap, crossSubjectCredit) {
						creditOverrideCount++
					}
					if defaultCreditDrifted(rq, tMap, crossSubjectCredit) {
						defaultDriftCount++
					}
					if credited {
						sameSubjectCreditedCount++
						continue
					}
					// 시수 미인정 대강: 원 교과 시수 미인정 (결손 처리 + 미보충 부채 등록)
					diffSubjectUncreditedCount++
					debtID := fmt.Sprintf("debt-diffsub-%s", rq.ID)
					isResolved := resolvedMap[debtID]
					status := "UNRESOLVED"
					if isResolved {
						status = "RESOLVED"
					}
					debts = append(debts, protocol.MakeupDebtItem{
						ID:          debtID,
						CellID:      rq.SourceCell.ID,
						Date:        rq.TargetDate,
						DayOfWeek:   rq.SourceCell.DayOfWeek,
						Period:      rq.SourceCell.Period,
						ClassName:   rq.SourceCell.ClassName,
						Subject:     rq.SourceCell.Subject,
						TeacherID:   absentID,
						TeacherName: absentName,
						Reason:      substitutionDebtReason(rq, tMap),
						Status:      status,
					})
					if rOld, ok := rowAcc[rowKey{rq.SourceCell.ClassName, rq.SourceCell.Subject}]; ok {
						rOld.BlockedHours++
						if isResolved && !linkedMakeupSubs[rq.ID] { // 승인된 연결 보강이 있으면 그 보강 1건만 집계(이중 집계 방지)
							rOld.AddedHours++
						}
					}
					if !isResolved {
						if b := ensureBal(absentID); b != nil {
							b.PendingDebts++
						}
					}
					if rq.TargetCell.Subject != "" && rq.TargetCell.Subject != rq.SourceCell.Subject && rq.TargetCell.Subject != "자습" {
						rNew, exists := rowAcc[rowKey{rq.SourceCell.ClassName, rq.TargetCell.Subject}]
						if !exists {
							rNew = &protocol.SemesterLedgerRow{
								ClassName:   rq.SourceCell.ClassName,
								Grade:       parseGrade(rq.SourceCell.ClassName, rq.SourceCell.Grade),
								Subject:     rq.TargetCell.Subject,
								TeacherID:   rq.PartnerID,
								TeacherName: teacherName(rq.PartnerID, tMap),
							}
							rowAcc[rowKey{rq.SourceCell.ClassName, rq.TargetCell.Subject}] = rNew
						}
						rNew.AddedHours++
					}
				} else {
					debtID := fmt.Sprintf("debt-req-%s", rq.ID)
					isResolved := resolvedMap[debtID]
					status := "UNRESOLVED"
					if isResolved {
						status = "RESOLVED"
					}
					debts = append(debts, protocol.MakeupDebtItem{
						ID:          debtID,
						CellID:      rq.SourceCell.ID,
						Date:        rq.TargetDate,
						DayOfWeek:   rq.SourceCell.DayOfWeek,
						Period:      rq.SourceCell.Period,
						ClassName:   rq.SourceCell.ClassName,
						Subject:     rq.SourceCell.Subject,
						TeacherID:   rq.RequesterID,
						TeacherName: rq.RequesterName,
						Reason:      fmt.Sprintf("[미보강 결강] %s", rq.Reason),
						Status:      status,
					})
					if rOld, ok := rowAcc[rowKey{rq.SourceCell.ClassName, rq.SourceCell.Subject}]; ok {
						rOld.BlockedHours++
						if isResolved {
							rOld.AddedHours++
						}
					}
					if !isResolved {
						if b := ensureBal(rq.RequesterID); b != nil {
							b.PendingDebts++
						}
					}
				}
			}
		}
	}

	// 3. 원수업 미실시 확인: 일과계가 고른 반영 방식에 따라 실제 시수 차감·결손 항목 생성(ledger_source_not_held.go, 기본은 건수만)
	school, _ := s.GetSchoolConfig()
	srcMode := effectiveSourceNotHeldMode(cfg, srcModeOverride)
	srcCands := evalSourceNotHeld(sourceNotHeldInputs{cells: cells, tMap: tMap, reqs: allReqs, events: events, frozen: frozen, holds: overlayHolds, school: school}, cfg.IncludeCurrent)
	srcIDs, srcStats := applySourceNotHeldLedger(srcMode, srcCands, func(cls, subj string) *protocol.SemesterLedgerRow { return rowAcc[rowKey{cls, subj}] },
		resolvedMap, &debts, ensureBal, tMap)

	var rows []protocol.SemesterLedgerRow
	summary := map[string]int{
		"totalTargetHours":           0,
		"totalActualHours":           0,
		"totalDeficitHours":          0,
		"shortRowCount":              0,
		"unresolvedDebtCount":        0,
		"holidayDeductedHours":       holidayDeductedHours,
		"daySwapCount":               daySwapCount,
		"sameSubjectCreditedCount":   sameSubjectCreditedCount,
		"diffSubjectUncreditedCount": diffSubjectUncreditedCount,
		"creditOverrideCount":        creditOverrideCount,
		"defaultDriftCount":          defaultDriftCount,
	}
	for k, v := range srcStats {
		summary[k] = v
	}
	for _, r := range rowAcc {
		r.ActualHours = r.TargetHours - r.BlockedHours + r.AddedHours
		if r.ActualHours < 0 {
			r.ActualHours = 0
		}
		if r.TargetHours > 0 {
			r.DeficitHours = r.TargetHours - r.ActualHours
			if r.DeficitHours < 0 {
				r.DeficitHours = 0
			}
			r.AchievedPct = (r.ActualHours * 100) / r.TargetHours
		} else {
			r.AchievedPct = 100
		}
		switch {
		case r.TargetHours == 0 || r.AchievedPct >= 100:
			r.Status = "충족"
		case r.AchievedPct >= cfg.MinRatioPct:
			r.Status = "주의"
		default:
			r.Status = "미달"
			summary["shortRowCount"]++
		}
		summary["totalTargetHours"] += r.TargetHours
		summary["totalActualHours"] += r.ActualHours
		summary["totalDeficitHours"] += r.DeficitHours
		rows = append(rows, *r)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].AchievedPct != rows[j].AchievedPct {
			return rows[i].AchievedPct < rows[j].AchievedPct
		}
		if rows[i].ClassName != rows[j].ClassName {
			return rows[i].ClassName < rows[j].ClassName
		}
		return rows[i].Subject < rows[j].Subject
	})

	for _, d := range debts {
		if d.Status != "RESOLVED" {
			summary["unresolvedDebtCount"]++
		}
	}
	sort.Slice(debts, func(i, j int) bool {
		if debts[i].Status != debts[j].Status {
			return debts[i].Status > debts[j].Status // UNRESOLVED 우선
		}
		if debts[i].Date != debts[j].Date {
			return debts[i].Date < debts[j].Date
		}
		return debts[i].ClassName < debts[j].ClassName
	})

	var balances []protocol.TeacherMakeupBalance
	for _, b := range balMap {
		b.NetBalance = b.CoveredHours - b.MissedHours
		balances = append(balances, *b)
	}
	sort.Slice(balances, func(i, j int) bool {
		if balances[i].NetBalance != balances[j].NetBalance {
			return balances[i].NetBalance < balances[j].NetBalance
		}
		return balances[i].TeacherName < balances[j].TeacherName
	})

	annotateMakeupLinks(rows, debts, summary, reqs, tMap, crossSubjectCredit, cfg.IncludeCurrent, todayDate(), overlayHolds)
	annotateReplaceMakeups(rows, summary, reqs, cfg.IncludeCurrent, todayDate())
	heldIDs := annotateHeldMakeups(rows, summary, heldMakeups, cfg.IncludeCurrent)
	notHeldIDs := annotateNotHeldMakeupsLedger(rows, summary, reqs, cfg.IncludeCurrent) // 사후 미실시 정정 건수(makeup_not_held.go)
	heldSubIDs, holdList, heldLinkedIDs := annotateOverlayHolds(rows, summary, reqs, overlayHolds, cfg.IncludeCurrent)
	return protocol.SemesterLedgerReport{
		Config:                   cfg,
		Summary:                  summary,
		Rows:                     rows,
		Debts:                    debts,
		TeacherBalances:          balances,
		HeldMakeupIDs:            heldIDs,
		NotHeldMakeupIDs:         notHeldIDs,
		HeldSubstitutionIDs:      heldSubIDs,
		OverlayHolds:             holdList,
		HeldLinkedMakeupIDs:      heldLinkedIDs,
		SourceNotHeldLedgerMode:  srcMode,
		SourceNotHeldDeductedIDs: srcIDs,
	}, nil
}

// autoSameSubjectSubstitution은 대강 교사가 원 수업과 같은 교과(또는 겸임 교과)인지 과목 비교로 판별합니다.
// 같은 교과 대강이면 true, 타교과 대강이면 false를 반환합니다(건별 판정 SameSubjectSub는 보지 않음).
func autoSameSubjectSubstitution(rq protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher) bool {
	srcSubj := strings.TrimSpace(rq.SourceCell.Subject)
	if srcSubj == "" {
		return true
	}
	tgtSubj := strings.TrimSpace(rq.TargetCell.Subject)
	if tgtSubj != "" && tgtSubj != srcSubj {
		return false
	}
	partner, ok := tMap[rq.PartnerID]
	if !ok {
		return tgtSubj == "" || tgtSubj == srcSubj
	}
	candidates := append([]string{partner.Subject}, partner.SubSubjects...)
	for _, cand := range candidates {
		c := strings.TrimSpace(cand)
		if c != "" && (c == srcSubj || strings.Contains(c, srcSubj) || strings.Contains(srcSubj, c)) {
			return true
		}
	}
	return false
}

// substitutionDebtReason은 시수 미인정 대강의 원장 미보충 항목 사유 문구를 만듭니다.
func substitutionDebtReason(rq protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher) string {
	label := "타교과 대강·시수 미인정"
	if autoSameSubjectSubstitution(rq, tMap) {
		label = "대강·시수 미인정"
	}
	text := fmt.Sprintf("[%s] %s(%s)", label, rq.PartnerName, rq.Reason)
	if rq.SameSubjectSub != nil {
		text += " · 건별 판정"
		if rq.CreditDecision != nil && rq.CreditDecision.Reason != "" {
			text += ": " + rq.CreditDecision.Reason
		}
	}
	return text
}
