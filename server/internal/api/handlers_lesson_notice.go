package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/auth"
)

const (
	colLessonNotices       = "lesson_notices"
	lessonNoticeRetainDays = 7
	lessonNoticeMaxAhead   = 14
)

// pruneExpiredLessonNotices는 7일 넘게 지난 수업 한줄 전달 기록을 정리합니다.
func pruneExpiredLessonNotices(store *database.Store, now time.Time) {
	if store == nil {
		return
	}
	cutoff := now.AddDate(0, 0, -lessonNoticeRetainDays).Format("2006-01-02")
	recs, err := database.LoadCollection[LessonNoticeRec](store, colLessonNotices)
	if err != nil || len(recs) == 0 {
		return
	}
	for _, r := range recs {
		endD := lessonNoticeEndDate(r)
		if endD != "" && endD < cutoff && r.ID != "" {
			_ = store.DeleteRecord(colLessonNotices, r.ID)
		}
	}
}

// LessonNoticeRec는 교과 교사가 오늘·내일 또는 지정 기간의 특정 학급·교시(또는 본인 수업 전체)에 등록하는 교실보드 한줄 전달입니다.
type LessonNoticeRec struct {
	ID          string `json:"id"`
	Date        string `json:"date"`
	EndDate     string `json:"endDate,omitempty"`    // 기간 지정 시 종료일(YYYY-MM-DD), 비어 있으면 Date와 동일
	ExpireTime  string `json:"expireTime,omitempty"` // 선택적 종료 시각(HH:MM), 비어 있으면 시종시간표 종료 시각 적용
	TeacherID   string `json:"teacherId"`
	TeacherName string `json:"teacherName"`
	Subject     string `json:"subject"`
	ClassName   string `json:"className"` // 빈 문자열이면 해당 기간 본인 수업 전체
	Period      int    `json:"period"`    // 0이면 해당 기간 본인 수업 전체
	Message     string `json:"message"`
	UpdatedAt   string `json:"updatedAt"`
}

func lessonNoticeEndDate(r LessonNoticeRec) string {
	endD := strings.TrimSpace(r.EndDate)
	if endD == "" || endD < r.Date {
		return strings.TrimSpace(r.Date)
	}
	return endD
}

// boardLesson은 학생용 교실보드의 교시별 수업 카드 데이터입니다.
type boardLesson struct {
	Period        int    `json:"period"`
	Time          string `json:"time"`
	Subject       string `json:"subject"`
	Teacher       string `json:"teacher"`
	Room          string `json:"room"`
	IsSpecialRoom bool   `json:"isSpecialRoom"`
	Changed       bool   `json:"changed"`
	ChangeNote    string `json:"changeNote,omitempty"`
	TeacherNotice string `json:"teacherNotice,omitempty"`
}

// teacherLessonSlot은 교사 대시보드에서 한줄 전달 대상을 원클릭으로 선택하기 위한 교시 슬롯입니다.
type teacherLessonSlot struct {
	ClassName string `json:"className"`
	Period    int    `json:"period"`
	Subject   string `json:"subject"`
	Time      string `json:"time"`
}

// nextSchoolDayInfo는 오늘 기준 다음 등교일(월~목은 내일, 금·토·일은 다음 월요일)의 날짜·요일·라벨을 반환합니다.
func nextSchoolDayInfo(now time.Time) (string, int, string) {
	dayNames := []string{"일", "월", "화", "수", "목", "금", "토"}
	addDays := 1
	switch now.Weekday() {
	case time.Friday:
		addDays = 3
	case time.Saturday:
		addDays = 2
	case time.Sunday:
		addDays = 1
	}
	next := now.AddDate(0, 0, addDays)
	wd := int(next.Weekday())
	prefix := "내일"
	if addDays > 1 {
		prefix = "다음 등교일"
	}
	label := fmt.Sprintf("%s %d/%d(%s)", prefix, int(next.Month()), next.Day(), dayNames[wd])
	return next.Format("2006-01-02"), wd, label
}

func lessonNoticeKey(dateStr, teacherID, className string, period int) string {
	cls := strings.TrimSpace(className)
	if cls == "" || period <= 0 {
		return fmt.Sprintf("%s|%s|ALL|0", dateStr, teacherID)
	}
	return fmt.Sprintf("%s|%s|%s|%d", dateStr, teacherID, cls, period)
}

func loadLessonNoticesAll(store *database.Store) []LessonNoticeRec {
	recs, _ := database.LoadCollection[LessonNoticeRec](store, colLessonNotices)
	out := make([]LessonNoticeRec, 0, len(recs))
	for _, r := range recs {
		if strings.TrimSpace(r.Message) != "" {
			out = append(out, r)
		}
	}
	return out
}

// isLessonNoticeActiveForSlot은 특정 날짜·교시에서 해당 교과 전달이 유효(만료 전)한지 판별합니다.
// 오늘 수업은 시종시간표의 교시 종료 시각이 지나면 자동 숨김되며, 기간 지정 전달은 종료일·시각까지 유지됩니다.
func isLessonNoticeActiveForSlot(rec LessonNoticeRec, targetDate string, period int, bellEndMap map[int]string, now time.Time) bool {
	endD := lessonNoticeEndDate(rec)
	if targetDate < rec.Date || targetDate > endD {
		return false
	}
	todayStr := now.Format("2006-01-02")
	if targetDate != todayStr {
		return true
	}
	nowHHMM := now.Format("15:04")
	expTime := strings.TrimSpace(rec.ExpireTime)
	if expTime != "" && isValidHHMM(expTime) && targetDate == endD && nowHHMM >= expTime {
		return false
	}
	if bellEnd := strings.TrimSpace(bellEndMap[period]); bellEnd != "" && isValidHHMM(bellEnd) && nowHHMM >= bellEnd {
		return false
	}
	return true
}

func resolveLessonNotice(recs []LessonNoticeRec, dateStr, teacherID, className string, period int, bellEndMap map[int]string, now time.Time) string {
	if len(recs) == 0 || dateStr == "" || teacherID == "" {
		return ""
	}
	fallback := ""
	for _, rec := range recs {
		if rec.TeacherID != teacherID {
			continue
		}
		if !isLessonNoticeActiveForSlot(rec, dateStr, period, bellEndMap, now) {
			continue
		}
		if strings.TrimSpace(rec.ClassName) == className && rec.Period == period {
			return rec.Message
		}
		if strings.TrimSpace(rec.ClassName) == "" && rec.Period == 0 && fallback == "" {
			fallback = rec.Message
		}
	}
	return fallback
}

// buildBoardLessonsForDay는 특정 날짜·요일에 대한 학급 교실보드 수업 목록을 생성합니다.
func buildBoardLessonsForDay(
	cells []protocol.TimetableCell,
	className string,
	targetDate string,
	targetWD int,
	teacherMap map[string]protocol.Teacher,
	teacherNameMap map[string]string,
	bellMap map[int]string,
	bellEndMap map[int]string,
	changedCellKey map[string]string,
	notices []LessonNoticeRec,
	now time.Time,
) []boardLesson {
	lessons := make([]boardLesson, 0)
	for _, c := range cells {
		if strings.TrimSpace(c.ClassName) != className || c.DayOfWeek != targetWD {
			continue
		}
		tc := teacherMap[c.TeacherID]
		activeMoveRoom := tc.ActiveMoveRoom(targetDate)
		room := className + " 교실"
		isSpecial := false
		if activeMoveRoom != "" && !protocol.IsOwnClassroom(activeMoveRoom, className) {
			room = activeMoveRoom
			isSpecial = true
		}
		tName := teacherNameMap[c.TeacherID]
		if tName != "" {
			tName += "T"
		}
		chNote := ""
		if changedCellKey != nil {
			chNote = changedCellKey[fmt.Sprintf("%d|%d", c.DayOfWeek, c.Period)]
		}
		lessons = append(lessons, boardLesson{
			Period:        c.Period,
			Time:          bellMap[c.Period],
			Subject:       c.Subject,
			Teacher:       tName,
			Room:          room,
			IsSpecialRoom: isSpecial,
			Changed:       chNote != "",
			ChangeNote:    chNote,
			TeacherNotice: resolveLessonNotice(notices, targetDate, c.TeacherID, className, c.Period, bellEndMap, now),
		})
	}
	sort.Slice(lessons, func(i, j int) bool { return lessons[i].Period < lessons[j].Period })
	return lessons
}

func collectTeacherDaySlots(cells []protocol.TimetableCell, teacherID string, wd int, bellMap map[int]string) []teacherLessonSlot {
	slots := make([]teacherLessonSlot, 0)
	seen := make(map[string]bool)
	for _, c := range cells {
		if c.TeacherID != teacherID || c.DayOfWeek != wd || c.Period <= 0 {
			continue
		}
		cn := strings.TrimSpace(c.ClassName)
		if cn == "" {
			continue
		}
		k := fmt.Sprintf("%s|%d", cn, c.Period)
		if seen[k] {
			continue
		}
		seen[k] = true
		slots = append(slots, teacherLessonSlot{
			ClassName: cn,
			Period:    c.Period,
			Subject:   c.Subject,
			Time:      bellMap[c.Period],
		})
	}
	sort.Slice(slots, func(i, j int) bool {
		if slots[i].Period != slots[j].Period {
			return slots[i].Period < slots[j].Period
		}
		return slots[i].ClassName < slots[j].ClassName
	})
	return slots
}

// handleTeacherLessonNotices는 교과 교사가 오늘·내일(다음 등교일) 수업에 대한 교실보드 한줄 전달을 조회·등록·삭제하는 API입니다.
func (a *ServerApp) handleTeacherLessonNotices(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	now := time.Now()
	dayNames := []string{"일", "월", "화", "수", "목", "금", "토"}
	todayStr := now.Format("2006-01-02")
	todayWD := int(now.Weekday())
	todayLabel := fmt.Sprintf("오늘 %d/%d(%s)", int(now.Month()), now.Day(), dayNames[todayWD])
	nextStr, nextWD, nextLabel := nextSchoolDayInfo(now)

	switch r.Method {
	case http.MethodGet:
		cells, _ := database.LoadCollection[protocol.TimetableCell](a.Store, "timetable_cells")
		bells, _ := database.LoadCollection[protocol.BellPeriod](a.Store, "bell_schedule")
		bellMap := make(map[int]string, len(bells))
		for _, b := range bells {
			if b.Period > 0 {
				bellMap[b.Period] = fmt.Sprintf("%s~%s", b.StartTime, b.EndTime)
			}
		}
		all, _ := database.LoadCollection[LessonNoticeRec](a.Store, colLessonNotices)
		mine := make([]LessonNoticeRec, 0)
		for _, rec := range all {
			if rec.TeacherID != actor.ID {
				continue
			}
			if lessonNoticeEndDate(rec) < todayStr {
				continue
			}
			mine = append(mine, rec)
		}
		sort.Slice(mine, func(i, j int) bool {
			if mine[i].Date != mine[j].Date {
				return mine[i].Date < mine[j].Date
			}
			if mine[i].Period != mine[j].Period {
				return mine[i].Period < mine[j].Period
			}
			return mine[i].ClassName < mine[j].ClassName
		})
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"todayDate":     todayStr,
			"todayLabel":    todayLabel,
			"todaySlots":    collectTeacherDaySlots(cells, actor.ID, todayWD, bellMap),
			"tomorrowDate":  nextStr,
			"tomorrowLabel": nextLabel,
			"tomorrowSlots": collectTeacherDaySlots(cells, actor.ID, nextWD, bellMap),
			"notices":       mine,
		})

	case http.MethodPost:
		var body struct {
			Date       string `json:"date"`
			EndDate    string `json:"endDate"`
			ExpireTime string `json:"expireTime"`
			ClassName  string `json:"className"`
			Period     int    `json:"period"`
			Message    string `json:"message"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		dateStr := strings.TrimSpace(body.Date)
		if dateStr == "" {
			dateStr = todayStr
		}
		if _, err := time.Parse("2006-01-02", dateStr); err != nil {
			writeError(w, http.StatusBadRequest, "날짜 형식은 YYYY-MM-DD여야 합니다")
			return
		}
		if dateStr < todayStr {
			writeError(w, http.StatusBadRequest, "이미 지난 날짜에는 수업 전달을 등록할 수 없습니다")
			return
		}
		maxDate := now.AddDate(0, 0, lessonNoticeMaxAhead).Format("2006-01-02")
		if dateStr > maxDate {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("수업 한줄 전달은 오늘부터 최대 %d일 뒤(%s)까지만 등록할 수 있습니다", lessonNoticeMaxAhead, maxDate))
			return
		}
		endDateStr := strings.TrimSpace(body.EndDate)
		if endDateStr != "" {
			if _, err := time.Parse("2006-01-02", endDateStr); err != nil {
				writeError(w, http.StatusBadRequest, "종료 날짜 형식은 YYYY-MM-DD여야 합니다")
				return
			}
			if endDateStr < dateStr {
				writeError(w, http.StatusBadRequest, "종료 날짜는 시작 날짜보다 빠를 수 없습니다")
				return
			}
			if endDateStr > maxDate {
				writeError(w, http.StatusBadRequest, fmt.Sprintf("기간 지정 종료 날짜는 오늘부터 최대 %d일 뒤(%s)까지만 가능합니다", lessonNoticeMaxAhead, maxDate))
				return
			}
		}
		expTime := strings.TrimSpace(body.ExpireTime)
		if expTime != "" && !isValidHHMM(expTime) {
			writeError(w, http.StatusBadRequest, "종료 시각 형식은 HH:MM(예: 16:30)이어야 합니다")
			return
		}
		msg := strings.TrimSpace(body.Message)
		if msg == "" {
			writeError(w, http.StatusBadRequest, "전달할 내용을 입력해 주세요")
			return
		}
		if utf8.RuneCountInString(msg) > 120 {
			writeError(w, http.StatusBadRequest, "교실보드 한줄 전달은 최대 120자까지 입력할 수 있습니다")
			return
		}
		cls := strings.TrimSpace(body.ClassName)
		period := body.Period
		if cls == "" || period <= 0 {
			cls = ""
			period = 0
		}
		id := lessonNoticeKey(dateStr, actor.ID, cls, period)
		rec := LessonNoticeRec{
			ID:          id,
			Date:        dateStr,
			EndDate:     endDateStr,
			ExpireTime:  expTime,
			TeacherID:   actor.ID,
			TeacherName: actor.Name,
			Subject:     actor.Subject,
			ClassName:   cls,
			Period:      period,
			Message:     msg,
			UpdatedAt:   time.Now().Format(time.RFC3339),
		}
		if err := a.Store.SaveRecord(colLessonNotices, id, rec); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		pruneExpiredLessonNotices(a.Store, now)
		writeJSON(w, http.StatusOK, rec)

	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeError(w, http.StatusBadRequest, "삭제할 전달 ID가 필요합니다")
			return
		}
		rec, err := database.LoadRecord[LessonNoticeRec](a.Store, colLessonNotices, id)
		if err != nil || rec == nil {
			writeError(w, http.StatusNotFound, "해당 수업 전달을 찾을 수 없습니다")
			return
		}
		if rec.TeacherID != actor.ID && !auth.HasRole(actor, protocol.RoleMaster) {
			writeError(w, http.StatusForbidden, "본인이 등록한 수업 전달만 삭제할 수 있습니다")
			return
		}
		if err := a.Store.DeleteRecord(colLessonNotices, id); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"deleted": true, "id": id})

	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}
