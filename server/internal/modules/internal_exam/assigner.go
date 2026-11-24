package internal_exam

import (
	"fmt"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// ExamPeriodSpec은 지필고사 일자·교시별 시험 과목, 과목별 시험시간 및 고사실·공강자습실 정의입니다.
type ExamPeriodSpec struct {
	ExamDate         string   `json:"examDate,omitempty"`         // 다중일 시험 시 해당 교시의 시험 일자 (YYYY-MM-DD)
	Period           int      `json:"period"`
	Grade            int      `json:"grade"`
	Subject          string   `json:"subject"`
	SessionMode      string   `json:"sessionMode,omitempty"`      // "EXAM"(기본) | "SELF_STUDY"(자유학기·무시험 자습감독) | "REGULAR_CLASS"(정규수업 유지)
	StartTime        string   `json:"startTime"`                  // 예: "08:50"
	EndTime          string   `json:"endTime"`                    // 예: "09:35"
	DurationMinutes  int      `json:"durationMinutes"`            // 예: 45
	ClassRooms       []string `json:"classRooms"`                 // 예: ["1-1", "1-2"]
	AuthorTeacherIDs []string `json:"authorTeacherIds,omitempty"`
	StudyHallRooms   []string `json:"studyHallRooms,omitempty"`   // 고교학점제 공강 학생 자습실
}

type roleLoad struct {
	Main      int
	Sub       int
	Corridor  int
	SelfStudy int
	StudyHall int
	Total     int
	Fatigue   float64
}

func (l *roleLoad) add(role string, delta int) {
	switch role {
	case "MAIN":
		l.Main += delta
	case "SUB":
		l.Sub += delta
	case "CORRIDOR":
		l.Corridor += delta
	case "SELF_STUDY":
		l.SelfStudy += delta
	case "STUDY_HALL":
		l.StudyHall += delta
	}
	l.Total = l.Main + l.Sub + l.Corridor + l.SelfStudy + l.StudyHall
}

func (l *roleLoad) addFatigue(delta float64) {
	l.Fatigue += delta
	if l.Fatigue < 0 {
		l.Fatigue = 0
	}
}

func extractRoomBaseClass(roomLabel string) string {
	s := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(roomLabel), " 고사장"))
	if idx := strings.Index(s, "("); idx >= 0 {
		s = strings.TrimSpace(s[:idx])
	}
	return s
}

func effectiveRoomSubjects(roomLabel, specSubject string) []string {
	if !isIsolatedExamRoom(roomLabel) {
		if start := strings.Index(roomLabel, "("); start >= 0 {
			if end := strings.LastIndex(roomLabel, ")"); end > start {
				if inner := splitSubjectTokens(roomLabel[start+1 : end]); len(inner) > 0 {
					return inner
				}
			}
		}
	}
	return splitSubjectTokens(specSubject)
}

func roomOrSpecMatchesTeacherSubject(roomLabel, specSubject, teacherSubject string) bool {
	ts := strings.TrimSpace(teacherSubject)
	if ts == "" {
		return false
	}
	tokens := effectiveRoomSubjects(roomLabel, specSubject)
	for _, tok := range tokens {
		if strings.EqualFold(tok, ts) || (len([]rune(ts)) >= 2 && strings.Contains(tok, ts)) {
			return true
		}
	}
	return false
}

func splitSubjectTokens(raw string) []string {
	f := func(r rune) bool { return r == ',' || r == '/' || r == ':' || r == ';' }
	var out []string
	for _, part := range strings.FieldsFunc(raw, f) {
		p := strings.TrimSpace(part)
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

// EffectiveBaseCounts는 교사의 1년 기실시(이전 시험 완료) 역할별 감독 횟수를 반환합니다.
func EffectiveBaseCounts(t protocol.Teacher) (mainCnt, subCnt, corrCnt, totalCnt int) {
	sum := t.AnnualMainCount + t.AnnualSubCount + t.AnnualCorridorCount
	if sum > 0 {
		return t.AnnualMainCount, t.AnnualSubCount, t.AnnualCorridorCount, sum
	}
	if t.InternalExamCount > 0 {
		m := t.InternalExamCount/2 + t.InternalExamCount%2
		s := t.InternalExamCount - m
		return m, s, 0, t.InternalExamCount
	}
	return 0, 0, 0, 0
}

// AssignSlots는 핵심 배제 규칙(담임 자기반 제외, 시험과목 고사장 제외, 특수반·관리자 제외)을 준수하면서
// 1년 동안 전교원의 감독 시수가 균등하도록 배정표를 생성합니다.
func AssignSlots(cfg protocol.ExamConfig, specs []ExamPeriodSpec, teachers []protocol.Teacher) []protocol.ExamSlot {
	return AssignSlotsWithUnavailable(cfg, specs, teachers, nil)
}

// AssignSlotsWithUnavailable은 당일 부재 교사(순회 비출강·외부감독·행사출장)까지 제외하고 감독 배정표를 생성합니다.
func AssignSlotsWithUnavailable(
	cfg protocol.ExamConfig,
	specs []ExamPeriodSpec,
	teachers []protocol.Teacher,
	unavailable map[string]string,
) []protocol.ExamSlot {
	var unavailByDate map[string]map[string]string
	if len(unavailable) > 0 {
		unavailByDate = make(map[string]map[string]string)
		dates := collectExamDates(cfg, specs)
		if len(dates) == 0 {
			dates = []string{""}
		}
		for _, d := range dates {
			unavailByDate[d] = unavailable
		}
	}
	return AssignSlotsMultiDay(cfg, specs, teachers, unavailByDate)
}

// AssignSlotsMultiDay는 다중일(3~5일) 지필고사를 통합 편성하면서 일자별 부재 교사,
// 연속 교시(연강) 감독 방지 및 1일 최대 감독 상한·연간 균등화를 동시 보장합니다.
func AssignSlotsMultiDay(
	cfg protocol.ExamConfig,
	specs []ExamPeriodSpec,
	teachers []protocol.Teacher,
	unavailByDate map[string]map[string]string,
) []protocol.ExamSlot {
	return AssignSlotsMultiDayWithContext(cfg, specs, teachers, unavailByDate, nil)
}

// AssignSlotsMultiDayWithContext는 학년별 교과 담당 교사 정보를 포함해 시험감독 배정표를 생성합니다.
func AssignSlotsMultiDayWithContext(
	cfg protocol.ExamConfig,
	specs []ExamPeriodSpec,
	teachers []protocol.Teacher,
	unavailByDate map[string]map[string]string,
	gradeSubjectTeachers map[string]map[string]bool,
) []protocol.ExamSlot {
	return AssignSlotsFull(cfg, specs, teachers, unavailByDate, gradeSubjectTeachers, nil)
}

// AssignSlotsFull은 시각 구간 겹침 차단, 자유학기·무시험 학년 자습감독, 정규수업 유지 학년 교사 자동 배제,
// 그리고 피로도 지수 균등화까지 모두 반영해 교내 시험감독 배정표를 생성합니다.
func AssignSlotsFull(
	cfg protocol.ExamConfig,
	specs []ExamPeriodSpec,
	teachers []protocol.Teacher,
	unavailByDate map[string]map[string]string,
	gradeSubjectTeachers map[string]map[string]bool,
	regularClassBusy map[string]map[string][]regularClassBusyWindow,
) []protocol.ExamSlot {
	sortedSpecs := append([]ExamPeriodSpec(nil), specs...)
	sort.SliceStable(sortedSpecs, func(i, j int) bool {
		di, dj := effectiveSpecDate(cfg, sortedSpecs[i]), effectiveSpecDate(cfg, sortedSpecs[j])
		if di != dj {
			return di < dj
		}
		ri, rj := SpecTimeRange(sortedSpecs[i]), SpecTimeRange(sortedSpecs[j])
		if ri.Valid && rj.Valid && ri.StartMin != rj.StartMin {
			return ri.StartMin < rj.StartMin
		}
		if sortedSpecs[i].Period != sortedSpecs[j].Period {
			return sortedSpecs[i].Period < sortedSpecs[j].Period
		}
		return sortedSpecs[i].Grade < sortedSpecs[j].Grade
	})

	allDates := collectExamDates(cfg, sortedSpecs)
	if len(allDates) == 0 {
		allDates = []string{""}
	}

	var slots []protocol.ExamSlot
	load := make(map[string]*roleLoad, len(teachers))
	weights := EffectiveFatigueWeights(cfg)
	var regularTeachers, specialTeachers, honoraryParents []protocol.Teacher

	for _, t := range teachers {
		if t.IsParentHonorary {
			honoraryParents = append(honoraryParents, t)
			continue
		}
		if protocol.IsSystemAdminAccount(t) {
			continue
		}
		if len(unavailByDate) > 0 {
			availAny := false
			for _, d := range allDates {
				if !isUnavailableOnDate(unavailByDate, d, t.ID) {
					availAny = true
					break
				}
			}
			if !availAny {
				continue
			}
		}
		m, s, c, tot := EffectiveBaseCounts(t)
		baseFatigue := float64(m)*weights["MAIN"] + float64(s)*weights["SUB"] + float64(c)*weights["CORRIDOR"]
		load[t.ID] = &roleLoad{Main: m, Sub: s, Corridor: c, Total: tot, Fatigue: baseFatigue}
		if exempt, _ := IsEffectiveExamExempt(t); !exempt {
			regularTeachers = append(regularTeachers, t)
		} else if isSpecialClassSupervisor(t) {
			specialTeachers = append(specialTeachers, t)
		}
	}

	balanceMode := cfg.BalanceMode
	if balanceMode == "" {
		balanceMode = "TOTAL_AND_ROLE"
	}

	usage := newSlotUsageMaps()
	recordAssigned := func(sl protocol.ExamSlot, tr TimeRange) {
		usage.markSpan(sl.TeacherID, sl.ExamDate, sl.Period, tr, sl.RoomName, sl.SlotRole, true)
		if l := load[sl.TeacherID]; l != nil {
			l.add(sl.SlotRole, 1)
			l.addFatigue(SlotFatiguePoints(sl, weights))
		}
		slots = append(slots, sl)
	}

	for _, spec := range sortedSpecs {
		sessionMode := resolveSpecSessionMode(cfg, spec)
		if sessionMode == "REGULAR_CLASS" {
			// 정규수업 유지 학년은 시험감독 슬롯을 만들지 않고, 해당 학년 수업 교사만 regularClassBusy로 보호
			continue
		}
		examDate := effectiveSpecDate(cfg, spec)
		specRange := SpecTimeRange(spec)
		ctx := rolePickCtx{
			examDate:             examDate,
			period:               spec.Period,
			grade:                spec.Grade,
			timeRange:            specRange,
			bufferMin:            cfg.TransitionBufferMinutes,
			balanceMode:          balanceMode,
			fatigueBalanceOn:     cfg.FatigueBalanceOn,
			homeroomFirst:        cfg.SelfStudyHomeroomFirst,
			avoidConsec:          cfg.AvoidConsecutive,
			preventSameRoom:      cfg.PreventSameRoomRepeat,
			maxDaily:             cfg.MaxDailyPerTeacher,
			subjectExcludeMode:   cfg.SubjectExcludeMode,
			authorIDs:            spec.AuthorTeacherIDs,
			gradeSubjectTeachers: gradeSubjectTeachers,
			unavailByDate:        unavailByDate,
			regularClassBusy:     regularClassBusy,
			usage:                usage,
		}

		if sessionMode == "SELF_STUDY" {
			// 자유학기제·무시험 학년 자습감독: 복도/부감독 없이 학급별 1인 자습감독 배정
			for _, room := range spec.ClassRooms {
				room = strings.TrimSpace(room)
				if room == "" {
					continue
				}
				if st := pickBestTeacherForRole(regularTeachers, load, room, "", true, "SELF_STUDY", ctx); st != nil {
					sl := buildExamSlot(cfg, spec, "SELF_STUDY", room+" 자습실", *st, "자유학기·무시험 학년 자습감독")
					sl.SessionMode = "SELF_STUDY"
					recordAssigned(sl, specRange)
				}
			}
			continue
		}

		// 1단계: 해당 교시 시험 과목 담당교사를 해당 학년 층 복도감독으로 최우선 배치
		corridorAssigned := false
		if cfg.SubjectTeacherPolicy == "" || cfg.SubjectTeacherPolicy == protocol.SubjectModeCorridorFirst {
			var subjCands []protocol.Teacher
			for _, t := range regularTeachers {
				if usage.hasTimeConflict(t.ID, examDate, spec.Period, specRange, cfg.TransitionBufferMinutes) || isUnavailableOnDate(unavailByDate, examDate, t.ID) {
					continue
				}
				if busy, _ := isBusyByRegularClass(regularClassBusy, examDate, t.ID, spec.Period, specRange, cfg.TransitionBufferMinutes); busy {
					continue
				}
				if t.ExamNoConsecutive && usage.hasConsecutiveSpan(t.ID, examDate, spec.Period, specRange) {
					continue
				}
				if t.ExamMaxCount > 0 && usage.currentCount[t.ID] >= t.ExamMaxCount {
					continue
				}
				if shouldExcludeForSubject(cfg.SubjectExcludeMode, spec.Grade, "", spec.Subject, spec.AuthorTeacherIDs, t, gradeSubjectTeachers) ||
					teacherMatchesSubjectAll("", spec.Subject, t) {
					subjCands = append(subjCands, t)
				}
			}
			sort.Slice(subjCands, func(i, j int) bool {
				ci := ctx.penalty(subjCands[i].ID, "", subjCands[i])
				cj := ctx.penalty(subjCands[j].ID, "", subjCands[j])
				if ci != cj {
					return ci < cj
				}
				li, lj := load[subjCands[i].ID], load[subjCands[j].ID]
				if cfg.FatigueBalanceOn || balanceMode == "FATIGUE" {
					fi, fj := li.Fatigue+float64(subjCands[i].ExamReductionWeight), lj.Fatigue+float64(subjCands[j].ExamReductionWeight)
					if fi != fj {
						return fi < fj
					}
				}
				ei, ej := li.Total+subjCands[i].ExamReductionWeight, lj.Total+subjCands[j].ExamReductionWeight
				if ei != ej {
					return ei < ej
				}
				if li.Corridor != lj.Corridor {
					return li.Corridor < lj.Corridor
				}
				di, dj := usage.dailyCount[examDate][subjCands[i].ID], usage.dailyCount[examDate][subjCands[j].ID]
				if di != dj {
					return di < dj
				}
				return subjCands[i].ID < subjCands[j].ID
			})
			if len(subjCands) > 0 {
				t := subjCands[0]
				sl := buildExamSlot(cfg, spec, "CORRIDOR", fmt.Sprintf("%d학년 층 복도감독 (%s 과목 질의응답)", spec.Grade, spec.Subject), t, "담당과목 시험 교시 복도감독 우선배치")
				recordAssigned(sl, specRange)
				corridorAssigned = true
			}
		}
		if !corridorAssigned {
			if cand := pickBestTeacherForRole(regularTeachers, load, "", spec.Subject, true, "CORRIDOR", ctx); cand != nil {
				sl := buildExamSlot(cfg, spec, "CORRIDOR", fmt.Sprintf("%d학년 층 복도감독", spec.Grade), *cand, "복도감독 배치")
				recordAssigned(sl, specRange)
			}
		}

		// 2단계: 모든 고사장의 정감독(MAIN)을 우선 일괄 선발 (특수학급고사실은 특수교사 최우선 전담)
		for _, room := range spec.ClassRooms {
			if isSpecialClassExamRoom(room) {
				if specT := pickSpecialTeacherForRoom(specialTeachers, load, ctx); specT != nil {
					sl := buildExamSlot(cfg, spec, "MAIN", room+" 고사장", *specT, "특수학급고사실 특수교사 전담 배정")
					recordAssigned(sl, specRange)
					continue
				}
				if fbT := pickBestTeacherForRole(regularTeachers, load, room, spec.Subject, false, "MAIN", ctx); fbT != nil {
					sl := buildExamSlot(cfg, spec, "MAIN", room+" 고사장", *fbT, "특수교사 부재/미등록으로 일반교사 대체 배정")
					recordAssigned(sl, specRange)
				}
				continue
			}
			if mainT := pickBestTeacherForRole(regularTeachers, load, room, spec.Subject, false, "MAIN", ctx); mainT != nil {
				note := ""
				if isIsolatedExamRoom(room) {
					note = "분리고사실 일반교사 1인 순환감독"
				}
				sl := buildExamSlot(cfg, spec, "MAIN", room+" 고사장", *mainT, note)
				recordAssigned(sl, specRange)
			}
		}

		// 3단계: 학부모 명예감독 또는 부감독(SUB) 배정 (단, 별도/특수학급고사실은 1인 정감독만 배정)
		for _, room := range spec.ClassRooms {
			if isIsolatedExamRoom(room) {
				continue
			}
			if cfg.HonoraryParentOn {
				usedParent := make(map[string]bool)
				for _, p := range honoraryParents {
					if usage.hasTimeConflict(p.ID, examDate, spec.Period, specRange, cfg.TransitionBufferMinutes) {
						usedParent[p.ID] = true
					}
				}
				if parent := pickHonoraryParent(honoraryParents, usedParent, unavailByDate, examDate, room, spec.Grade); parent != nil {
					sl := buildExamSlot(cfg, spec, "HONORARY", room+" 고사장", *parent, "학부모 명예감독 (자녀 학년/반 자동 배제)")
					usage.markSpan(parent.ID, examDate, spec.Period, specRange, room, "HONORARY", true)
					slots = append(slots, sl)
					continue
				}
			}
			if cfg.DeputyMode {
				if subT := pickBestTeacherForRole(regularTeachers, load, room, spec.Subject, false, "SUB", ctx); subT != nil {
					sl := buildExamSlot(cfg, spec, "SUB", room+" 고사장", *subT, "")
					recordAssigned(sl, specRange)
				}
			}
		}

		// 3-B단계: 고교학점제 공강 학생 자습실 감독 배정
		for _, sRoom := range spec.StudyHallRooms {
			sRoom = strings.TrimSpace(sRoom)
			if sRoom == "" {
				continue
			}
			if st := pickBestTeacherForRole(regularTeachers, load, "", spec.Subject, true, "STUDY_HALL", ctx); st != nil {
				sl := buildExamSlot(cfg, spec, "STUDY_HALL", sRoom, *st, "고교학점제 공강 자습실 감독")
				recordAssigned(sl, specRange)
			}
		}
	}

	// 4단계: 연간 총 감독횟수·감면 가중치·정/부감독·피로도 지수 편차 평탄화 (시·분 구간 겹침·연강 금지 준수)
	equalizeAnnualLoadsWithConstraints(slots, regularTeachers, load, cfg, unavailByDate, regularClassBusy)
	// 5단계: 연강 감독 방지 옵션 시 잔여 연강 쌍 해소
	if cfg.AvoidConsecutive {
		resolveConsecutivePairs(slots, regularTeachers, load, unavailByDate, cfg.MaxDailyPerTeacher, cfg.TransitionBufferMinutes, regularClassBusy)
	}
	sortSlotsOrder(slots)
	return slots
}

func buildExamSlot(cfg protocol.ExamConfig, spec ExamPeriodSpec, role, roomName string, t protocol.Teacher, note string) protocol.ExamSlot {
	suffix := strings.ToLower(role)
	examDate := effectiveSpecDate(cfg, spec)
	dateSeg := examDate
	if dateSeg == "" {
		dateSeg = "d0"
	}
	if role == "CORRIDOR" {
		return protocol.ExamSlot{
			ID:     fmt.Sprintf("slot-%s-%s-p%d-g%d-corr-%s", cfg.ID, dateSeg, spec.Period, spec.Grade, t.ID),
			ExamID: cfg.ID, ExamDate: examDate, Period: spec.Period, StartTime: spec.StartTime,
			EndTime: spec.EndTime, DurationMinutes: spec.DurationMinutes, Grade: spec.Grade, Subject: spec.Subject,
			SlotRole: role, RoomName: roomName, TeacherID: t.ID, TeacherName: t.Name, Note: note,
		}
	}
	roomCode := strings.TrimSuffix(roomName, " 고사장")
	return protocol.ExamSlot{
		ID:     fmt.Sprintf("slot-%s-%s-p%d-g%d-%s-%s", cfg.ID, dateSeg, spec.Period, spec.Grade, roomCode, suffix),
		ExamID: cfg.ID, ExamDate: examDate, Period: spec.Period, StartTime: spec.StartTime,
		EndTime: spec.EndTime, DurationMinutes: spec.DurationMinutes, Grade: spec.Grade, Subject: spec.Subject,
		SlotRole: role, RoomName: roomName, TeacherID: t.ID, TeacherName: t.Name, Note: note,
	}
}
