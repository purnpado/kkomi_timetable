package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/neis"
)

const colClassroomNotices = "classroom_notices"

type classroomNoticeRec struct {
	ClassName string `json:"className"`
	Message   string `json:"message"`
	UpdatedBy string `json:"updatedBy"`
	UpdatedAt string `json:"updatedAt"`
}

func isClassroomBoardEnabled(sc *protocol.SchoolConfig) bool {
	if sc == nil || sc.EnableClassroomBoard == nil {
		return true
	}
	return *sc.EnableClassroomBoard
}

// handlePublicClassroomBoard는 교실 전자칠판·태블릿·스마트폰용 로그인 없는 읽기 전용 학급 공개 보드 API입니다.
// 보안: 해당 학급 시간표·변경 내역·공개 행사·급식·담임 알림장만 화이트리스트로 반환하며 교사 개인정보/결보강 사유/시험감독은 노출하지 않습니다.
func (a *ServerApp) handlePublicClassroomBoard(w http.ResponseWriter, r *http.Request) {
	sc, _ := database.LoadRecord[protocol.SchoolConfig](a.Store, "school_configs", "default")
	if !isClassroomBoardEnabled(sc) {
		writeError(w, http.StatusForbidden, "이 학교는 학생용 교실보드 기능이 비활성화되어 있습니다")
		return
	}

	teachers, _ := database.LoadCollection[protocol.Teacher](a.Store, "teachers")
	teacherMap := make(map[string]protocol.Teacher, len(teachers))
	teacherNameMap := make(map[string]string, len(teachers))
	homeroomMap := make(map[string]string)
	for _, tc := range teachers {
		teacherMap[tc.ID] = tc
		teacherNameMap[tc.ID] = tc.Name
		if hr := strings.TrimSpace(tc.HomeroomClass); hr != "" {
			homeroomMap[hr] = tc.Name
		}
	}

	// 전체 학급 목록 수집 (학교 설정 학급수 + 실제 시간표 학급)
	classSet := make(map[string]bool)
	if sc != nil {
		for g := 1; g <= 3; g++ {
			cnt := sc.GradeClassCounts[g]
			for c := 1; c <= cnt; c++ {
				classSet[fmt.Sprintf("%d-%d", g, c)] = true
			}
		}
	}
	cells, _ := database.LoadCollection[protocol.TimetableCell](a.Store, "timetable_cells")
	for _, cell := range cells {
		cn := strings.TrimSpace(cell.ClassName)
		if cn != "" && !strings.Contains(cn, "선택") && !strings.Contains(cn, "가상") {
			classSet[cn] = true
		}
	}
	classes := make([]string, 0, len(classSet))
	for cn := range classSet {
		classes = append(classes, cn)
	}
	sort.Strings(classes)

	className := strings.TrimSpace(r.URL.Query().Get("class"))
	if className == "" && len(classes) > 0 {
		className = classes[0]
	}

	now := time.Now()
	todayStr := now.Format("2006-01-02")
	tomorrowStr := now.AddDate(0, 0, 1).Format("2006-01-02")
	todayWD := int(now.Weekday()) // 0=일, 1=월 ... 5=금, 6=토
	if todayWD == 0 || todayWD == 6 {
		todayWD = 1 // 주말에는 월요일 시간표 미리보기 기준
	}
	dayNames := []string{"일", "월", "화", "수", "목", "금", "토"}
	dateLabel := fmt.Sprintf("%d년 %d월 %d일 (%s)", now.Year(), int(now.Month()), now.Day(), dayNames[int(now.Weekday())])

	bells, _ := database.LoadCollection[protocol.BellPeriod](a.Store, "bell_schedule")
	sort.Slice(bells, func(i, j int) bool { return bells[i].Period < bells[j].Period })
	bellMap := make(map[int]string)
	for _, b := range bells {
		if b.Period > 0 {
			bellMap[b.Period] = fmt.Sprintf("%s~%s", b.StartTime, b.EndTime)
		}
	}

	// 이번 주 월~금 날짜 범위 계산
	wdOffset := int(now.Weekday()) - 1
	if wdOffset < 0 {
		wdOffset = 6
	}
	weekMon := now.AddDate(0, 0, -wdOffset)
	weekStart := weekMon.Format("2006-01-02")
	weekEnd := weekMon.AddDate(0, 0, 4).Format("2006-01-02")

	// 승인된 이번 주 수업 변경·보강 요청 (해당 학급만)
	reqs, _ := database.LoadCollection[protocol.TimetableChangeRequest](a.Store, "timetable_requests")
	type changeBadge struct {
		Day     string `json:"day"`
		From    string `json:"from"`
		To      string `json:"to"`
		Teacher string `json:"teacher"`
		Room    string `json:"room"`
		Tag     string `json:"tag"`
	}
	weeklyChanges := make([]changeBadge, 0)
	changedCellKey := make(map[string]string) // "dayOfWeek|period" -> note
	for _, rq := range reqs {
		if rq.Status != protocol.StatusApproved {
			continue
		}
		targetDate := strings.TrimSpace(rq.TargetDate)
		if targetDate == "" {
			targetDate = strings.TrimSpace(rq.SourceDate)
		}
		if targetDate < weekStart || targetDate > weekEnd {
			continue
		}
		rqClass := strings.TrimSpace(rq.SourceCell.ClassName)
		if rqClass == "" {
			rqClass = strings.TrimSpace(rq.TargetCell.ClassName)
		}
		if rqClass != className {
			continue
		}
		dt, err := time.Parse("2006-01-02", targetDate)
		dayPrefix := targetDate
		wd := rq.SourceCell.DayOfWeek
		if err == nil {
			wd = int(dt.Weekday())
			switch targetDate {
			case todayStr:
				dayPrefix = fmt.Sprintf("오늘(%s)", dayNames[wd])
			case tomorrowStr:
				dayPrefix = fmt.Sprintf("내일(%s)", dayNames[wd])
			default:
				dayPrefix = fmt.Sprintf("%d/%d(%s)", int(dt.Month()), dt.Day(), dayNames[wd])
			}
		}
		period := rq.SourceCell.Period
		if period == 0 {
			period = rq.TargetCell.Period
		}
		fromSubj := strings.TrimSpace(rq.SourceCell.Subject)
		toSubj := strings.TrimSpace(rq.TargetCell.Subject)
		if toSubj == "" {
			toSubj = "보강/자습"
		}
		tag := "변경"
		switch rq.RequestType {
		case "SUBSTITUTE", "ABSENCE_SUBSTITUTE":
			tag = "보강"
		case "SWAP", "TRIANGLE", "QUAD", "CROSS_WEEK_SWAP":
			tag = "교체"
		}
		tName := strings.TrimSpace(rq.PartnerName)
		if tName == "" {
			tName = teacherNameMap[rq.PartnerID]
		}
		if tName == "" {
			tName = strings.TrimSpace(rq.RequesterName)
		}
		if tName != "" {
			tName += "T"
		}
		weeklyChanges = append(weeklyChanges, changeBadge{
			Day:     fmt.Sprintf("%s %d교시", dayPrefix, period),
			From:    fromSubj,
			To:      toSubj,
			Teacher: tName,
			Room:    className + " 교실",
			Tag:     tag,
		})
		if wd >= 1 && wd <= 5 && period > 0 {
			changedCellKey[fmt.Sprintf("%d|%d", wd, period)] = fmt.Sprintf("%s→%s %s", fromSubj, toSubj, tag)
		}
	}

	// 해당 학급 시간표 정리 (오늘 + 주간 5열)
	type boardLesson struct {
		Period        int    `json:"period"`
		Time          string `json:"time"`
		Subject       string `json:"subject"`
		Teacher       string `json:"teacher"`
		Room          string `json:"room"`
		IsSpecialRoom bool   `json:"isSpecialRoom"`
		Changed       bool   `json:"changed"`
		ChangeNote    string `json:"changeNote,omitempty"`
	}
	todayLessons := make([]boardLesson, 0)
	maxPeriod := 6
	gridCells := make(map[string]map[string]interface{})
	for _, c := range cells {
		if strings.TrimSpace(c.ClassName) != className {
			continue
		}
		if c.Period > maxPeriod {
			maxPeriod = c.Period
		}
		// 평상시에는 학급 교실 수업 우선, 교과 교사가 이동수업 안내 스위치를 켠 경우에만 이동 장소로 표시
		tc := teacherMap[c.TeacherID]
		activeMoveRoom := tc.ActiveMoveRoom(todayStr)
		room := className + " 교실"
		isSpecialToday := false
		isSpecialGrid := false
		if activeMoveRoom != "" && !protocol.IsOwnClassroom(activeMoveRoom, className) {
			if c.DayOfWeek == todayWD {
				room = activeMoveRoom
				isSpecialToday = true
				isSpecialGrid = true
			} else if strings.TrimSpace(tc.MoveRoomDate) == "" {
				// "계속 유지" 모드인 경우 주간 시간표의 다른 요일에도 이동 표시
				isSpecialGrid = true
			}
		}
		tName := teacherNameMap[c.TeacherID]
		if tName != "" {
			tName += "T"
		}
		key := fmt.Sprintf("%d|%d", c.DayOfWeek, c.Period)
		chNote := changedCellKey[key]
		gridCells[key] = map[string]interface{}{
			"s":  c.Subject,
			"sp": isSpecialGrid,
			"ch": chNote != "",
		}
		if c.DayOfWeek == todayWD {
			todayLessons = append(todayLessons, boardLesson{
				Period:        c.Period,
				Time:          bellMap[c.Period],
				Subject:       c.Subject,
				Teacher:       tName,
				Room:          room,
				IsSpecialRoom: isSpecialToday,
				Changed:       chNote != "",
				ChangeNote:    chNote,
			})
		}
	}
	sort.Slice(todayLessons, func(i, j int) bool { return todayLessons[i].Period < todayLessons[j].Period })

	weeklyRows := make([][]map[string]interface{}, 0, maxPeriod)
	for p := 1; p <= maxPeriod; p++ {
		row := make([]map[string]interface{}, 5)
		for wd := 1; wd <= 5; wd++ {
			if v, ok := gridCells[fmt.Sprintf("%d|%d", wd, p)]; ok {
				row[wd-1] = v
			} else {
				row[wd-1] = map[string]interface{}{"s": "-"}
			}
		}
		weeklyRows = append(weeklyRows, row)
	}

	// 공개 학사일정 (이번 주 월~토 확정·학생공개 행사 전체, 다일 행사 포함) + 다가오는 D-Day
	allEvents, _ := database.LoadCollection[protocol.SchoolEvent](a.Store, "school_events")
	publicEvents := make([]map[string]string, 0)
	ddays := make([]map[string]string, 0)
	weekSat := weekMon.AddDate(0, 0, 5).Format("2006-01-02")
	sort.Slice(allEvents, func(i, j int) bool {
		if allEvents[i].EventDate != allEvents[j].EventDate {
			return allEvents[i].EventDate < allEvents[j].EventDate
		}
		return allEvents[i].StartPeriod < allEvents[j].StartPeriod
	})
	for _, ev := range allEvents {
		if ev.Status != protocol.StatusApproved || !ev.IsStudentVisible() || !eventAppliesToClass(ev, className) {
			continue
		}
		evEnd := strings.TrimSpace(ev.EndDate)
		if evEnd == "" || evEnd < ev.EventDate {
			evEnd = ev.EventDate
		}
		if evEnd >= weekStart && ev.EventDate <= weekSat && len(publicEvents) < 12 {
			isToday := ev.EventDate <= todayStr && todayStr <= evEnd
			isPast := evEnd < todayStr
			badge := "예정"
			tone := "gray"
			if isToday {
				badge = "오늘 행사"
				tone = "blue"
			} else if isPast {
				badge = "완료"
				tone = "muted"
			}
			dateDisp := ev.EventDate
			if dt, err := time.Parse("2006-01-02", ev.EventDate); err == nil {
				dateDisp = fmt.Sprintf("%d/%d(%s)", int(dt.Month()), dt.Day(), dayNames[int(dt.Weekday())])
				if evEnd > ev.EventDate {
					if dt2, err2 := time.Parse("2006-01-02", evEnd); err2 == nil {
						dateDisp += fmt.Sprintf("~%d/%d(%s)", int(dt2.Month()), dt2.Day(), dayNames[int(dt2.Weekday())])
					}
				}
			}
			periodTxt := "종일"
			if ev.StartPeriod > 0 {
				if ev.EndPeriod > ev.StartPeriod {
					periodTxt = fmt.Sprintf("%d~%d교시", ev.StartPeriod, ev.EndPeriod)
				} else {
					periodTxt = fmt.Sprintf("%d교시", ev.StartPeriod)
				}
			}
			publicEvents = append(publicEvents, map[string]string{
				"title":    ev.Title,
				"date":     dateDisp,
				"period":   periodTxt,
				"location": strings.TrimSpace(ev.Location),
				"badge":    badge,
				"tone":     tone,
			})
		}
		if ev.EventDate > todayStr && len(ddays) < 2 {
			if strings.Contains(ev.Title, "고사") || strings.Contains(ev.Title, "시험") || strings.Contains(ev.Title, "방학") || strings.Contains(ev.Title, "체험") || strings.Contains(ev.Title, "축제") {
				if dt, err := time.Parse("2006-01-02", ev.EventDate); err == nil {
					diff := int(dt.Sub(time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)).Hours() / 24)
					if diff > 0 {
						ddays = append(ddays, map[string]string{
							"label": ev.Title,
							"dday":  fmt.Sprintf("D-%d", diff),
						})
					}
				}
			}
		}
	}

	// 급식 식단: 나이스 학교 코드가 등록되어 있으면 교사용 대시보드 위젯 토글과 무관하게 교실보드에 자동 표시
	todayMeals := []neis.MealItem{}
	tomorrowMeals := []neis.MealItem{}
	mealConfigured := sc != nil && strings.TrimSpace(sc.NeisOfficeCode) != "" && strings.TrimSpace(sc.NeisSchoolCode) != ""
	if mealConfigured {
		if m1, err := a.Neis.GetDailyMeals(sc.NeisOfficeCode, sc.NeisSchoolCode, todayStr, sc.NeisApiKey); err == nil {
			todayMeals = m1
		}
		if m2, err := a.Neis.GetDailyMeals(sc.NeisOfficeCode, sc.NeisSchoolCode, tomorrowStr, sc.NeisApiKey); err == nil {
			tomorrowMeals = m2
		}
	}

	// 담임 한 줄 알림장
	homeroomNotice := ""
	if nr, err := database.LoadRecord[classroomNoticeRec](a.Store, colClassroomNotices, className); err == nil && nr != nil {
		homeroomNotice = nr.Message
	}

	schoolName := "꼬미학교"
	if sc != nil && strings.TrimSpace(sc.SchoolName) != "" {
		schoolName = sc.SchoolName
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"schoolName":      schoolName,
		"classes":         classes,
		"className":       className,
		"homeroomTeacher": homeroomMap[className],
		"dateLabel":       dateLabel,
		"todayDate":       todayStr,
		"tomorrowDate":    tomorrowStr,
		"todayWeekday":    todayWD,
		"bellSchedule":    bells,
		"todayLessons":    todayLessons,
		"weeklyGrid": map[string]interface{}{
			"days":        []string{"월", "화", "수", "목", "금"},
			"todayDayIdx": todayWD - 1,
			"rows":        weeklyRows,
		},
		"weeklyChanges":  weeklyChanges,
		"mealEnabled":    mealConfigured,
		"todayMeals":     todayMeals,
		"tomorrowMeals":  tomorrowMeals,
		"events":         publicEvents,
		"ddays":          ddays,
		"homeroomNotice": homeroomNotice,
	})
}

// handleClassroomNotice는 담임 교사 또는 관리자가 교실보드 한 줄 알림장을 조회·저장하는 API입니다.
func (a *ServerApp) handleClassroomNotice(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		if _, ok := a.requireAuth(w, r); !ok {
			return
		}
		cn := strings.TrimSpace(r.URL.Query().Get("class"))
		rec, _ := database.LoadRecord[classroomNoticeRec](a.Store, colClassroomNotices, cn)
		if rec == nil {
			writeJSON(w, http.StatusOK, classroomNoticeRec{ClassName: cn})
			return
		}
		writeJSON(w, http.StatusOK, rec)
	case http.MethodPost:
		actor, ok := a.requireAuth(w, r)
		if !ok {
			return
		}
		var body struct {
			ClassName string `json:"className"`
			Message   string `json:"message"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		cn := strings.TrimSpace(body.ClassName)
		if cn == "" {
			cn = strings.TrimSpace(actor.HomeroomClass)
		}
		if cn == "" {
			writeError(w, http.StatusBadRequest, "대상 학급이 지정되지 않았습니다")
			return
		}
		if strings.TrimSpace(actor.HomeroomClass) != cn && !auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			writeError(w, http.StatusForbidden, "해당 학급의 담임 교사 또는 관리자만 알림장을 수정할 수 있습니다")
			return
		}
		rec := classroomNoticeRec{
			ClassName: cn,
			Message:   strings.TrimSpace(body.Message),
			UpdatedBy: actor.Name,
			UpdatedAt: time.Now().Format(time.RFC3339),
		}
		if err := a.Store.SaveRecord(colClassroomNotices, cn, rec); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, rec)
	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

// eventAppliesToClass는 학사일정(SchoolEvent)이 특정 학급(예: "1-1")의 교실보드에 표시되어야 하는지 판별합니다.
// TargetClasses/TargetGrades가 모두 비어 있으면 전교 행사로 간주해 모든 학급에 표시합니다.
func eventAppliesToClass(ev protocol.SchoolEvent, className string) bool {
	cls := strings.TrimSpace(className)
	if cls == "" {
		return true
	}
	hasTargetClasses := false
	for _, tc := range ev.TargetClasses {
		t := strings.TrimSpace(tc)
		if t == "" {
			continue
		}
		hasTargetClasses = true
		if t == cls || strings.TrimSuffix(t, "반") == strings.TrimSuffix(cls, "반") {
			return true
		}
	}
	if hasTargetClasses {
		return false
	}
	if len(ev.TargetGrades) == 0 {
		return true
	}
	grade := 0
	if parts := strings.Split(cls, "-"); len(parts) > 0 {
		for _, ch := range parts[0] {
			if ch >= '0' && ch <= '9' {
				grade = grade*10 + int(ch-'0')
			}
		}
	}
	if grade == 0 {
		return true
	}
	for _, g := range ev.TargetGrades {
		if g == 0 || g == grade {
			return true
		}
	}
	return false
}
