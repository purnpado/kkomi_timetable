package api_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
	"kkomi-timetable/server/internal/database"
)

// TestTeacherLessonNoticeTodayAndTomorrow는 교과 교사의 오늘·내일(다음 등교일) 교실보드 한줄 전달 등록·우선순위·삭제·권한 차단을 검증합니다.
func TestTeacherLessonNoticeTodayAndTomorrow(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")
	tokOther := loginForToken(t, h, "timetable", "1234")

	now := time.Now()
	todayStr := now.Format("2006-01-02")
	todayWD := int(now.Weekday())
	if todayWD == 0 || todayWD == 6 {
		todayWD = 1
	}

	// GET으로 서버가 계산한 tomorrowDate / todayDate 확보
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/teachers/lesson-notices", tokTeacher, nil)
	if code != http.StatusOK {
		t.Fatalf("GET /api/teachers/lesson-notices failed: %d %s", code, string(raw))
	}
	var initInfo struct {
		TodayDate    string `json:"todayDate"`
		TomorrowDate string `json:"tomorrowDate"`
	}
	if err := json.Unmarshal(raw, &initInfo); err != nil {
		t.Fatalf("unmarshal initInfo: %v", err)
	}
	nextDT, err := time.Parse("2006-01-02", initInfo.TomorrowDate)
	if err != nil {
		t.Fatalf("parse tomorrowDate: %v", err)
	}
	nextWD := int(nextDT.Weekday())

	// 현재 시각과 무관하게 오늘 1·2교시가 종료 전 상태가 되도록 시종시간표 세팅
	_ = app.Store.SaveRecord("bell_schedule", "period-1", protocol.BellPeriod{Period: 1, Label: "1교시", StartTime: "23:56", EndTime: "23:58"})
	_ = app.Store.SaveRecord("bell_schedule", "period-2", protocol.BellPeriod{Period: 2, Label: "2교시", StartTime: "23:58", EndTime: "23:59"})
	// 1-1반 오늘 1·2교시, 내일(다음 등교일) 3교시에 t06 수업 세팅
	_ = app.Store.SaveRecord("timetable_cells", "ln-cell-1", protocol.TimetableCell{
		ID: "ln-cell-1", DayOfWeek: todayWD, Period: 1,
		ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06",
	})
	_ = app.Store.SaveRecord("timetable_cells", "ln-cell-2", protocol.TimetableCell{
		ID: "ln-cell-2", DayOfWeek: todayWD, Period: 2,
		ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06",
	})
	_ = app.Store.SaveRecord("timetable_cells", "ln-cell-3", protocol.TimetableCell{
		ID: "ln-cell-3", DayOfWeek: nextWD, Period: 3,
		ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06",
	})

	// 1) 오늘 전체 전달 + 오늘 1교시 전용 전달 등록
	code, rawAll := doRecorderReq(t, h, http.MethodPost, "/api/teachers/lesson-notices", tokTeacher, map[string]interface{}{
		"date":    todayStr,
		"message": "교과서 꼭 챙겨오세요",
	})
	if code != http.StatusOK {
		t.Fatalf("POST 전체 전달 실패: %d %s", code, string(rawAll))
	}
	code, rawP1 := doRecorderReq(t, h, http.MethodPost, "/api/teachers/lesson-notices", tokTeacher, map[string]interface{}{
		"date":      todayStr,
		"className": "1-1",
		"period":    1,
		"message":   "1교시는 도서관에서 수업합니다",
	})
	if code != http.StatusOK {
		t.Fatalf("POST 1교시 전달 실패: %d %s", code, string(rawP1))
	}
	var savedP1 struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rawP1, &savedP1)

	// 2) 내일(다음 등교일) 3교시 예약 전달 등록
	code, rawTom := doRecorderReq(t, h, http.MethodPost, "/api/teachers/lesson-notices", tokTeacher, map[string]interface{}{
		"date":      initInfo.TomorrowDate,
		"className": "1-1",
		"period":    3,
		"message":   "내일 수행평가 프린트 지참",
	})
	if code != http.StatusOK {
		t.Fatalf("POST 내일 예약 전달 실패: %d %s", code, string(rawTom))
	}

	// 3) 공개 교실보드 API에서 오늘·내일 전달 반영 확인
	type boardLessonResp struct {
		Period        int    `json:"period"`
		TeacherNotice string `json:"teacherNotice"`
	}
	var board struct {
		TodayLessons    []boardLessonResp `json:"todayLessons"`
		TomorrowLessons []boardLessonResp `json:"tomorrowLessons"`
	}
	code, rawBoard := doRecorderReq(t, h, http.MethodGet, "/api/public/classroom?class=1-1", "", nil)
	if code != http.StatusOK {
		t.Fatalf("GET classroom-board 실패: %d %s", code, string(rawBoard))
	}
	_ = json.Unmarshal(rawBoard, &board)

	todayMap := make(map[int]string)
	for _, l := range board.TodayLessons {
		todayMap[l.Period] = l.TeacherNotice
	}
	if todayMap[1] != "1교시는 도서관에서 수업합니다" {
		t.Fatalf("오늘 1교시 특정 전달 우선 노출 실패: got %q", todayMap[1])
	}
	if todayMap[2] != "교과서 꼭 챙겨오세요" {
		t.Fatalf("오늘 2교시 전체 전달 폴백 노출 실패: got %q", todayMap[2])
	}

	tomMap := make(map[int]string)
	for _, l := range board.TomorrowLessons {
		tomMap[l.Period] = l.TeacherNotice
	}
	if tomMap[3] != "내일 수행평가 프린트 지참" {
		t.Fatalf("내일 3교시 예약 전달 노출 실패: got %q", tomMap[3])
	}

	// 4) 타 교사 삭제 시도는 403 차단, 본인 삭제는 성공
	delURL := "/api/teachers/lesson-notices?id=" + url.QueryEscape(savedP1.ID)
	if code, _ := doRecorderReq(t, h, http.MethodDelete, delURL, tokOther, nil); code != http.StatusForbidden {
		t.Fatalf("타 교사 삭제 차단 실패: want 403, got %d", code)
	}
	if code, rawDel := doRecorderReq(t, h, http.MethodDelete, delURL, tokTeacher, nil); code != http.StatusOK {
		t.Fatalf("본인 전달 삭제 실패: %d %s", code, string(rawDel))
	}
}

// TestTeacherLessonNoticeRetentionAndMaxAhead는 7일 넘게 지난 기록 자동 삭제와 14일 초과 미래 날짜 거부를 검증합니다.
func TestTeacherLessonNoticeRetentionAndMaxAhead(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")

	now := time.Now()
	oldDate := now.AddDate(0, 0, -8).Format("2006-01-02")
	recentPastDate := now.AddDate(0, 0, -3).Format("2006-01-02")
	todayStr := now.Format("2006-01-02")
	farFutureDate := now.AddDate(0, 0, 15).Format("2006-01-02")
	limitDate := now.AddDate(0, 0, 14).Format("2006-01-02")

	oldID := oldDate + "|t06|ALL|0"
	recentID := recentPastDate + "|t06|ALL|0"
	_ = app.Store.SaveRecord("lesson_notices", oldID, api.LessonNoticeRec{
		ID: oldID, Date: oldDate, TeacherID: "t06", Message: "8일 전 오래된 전달",
	})
	_ = app.Store.SaveRecord("lesson_notices", recentID, api.LessonNoticeRec{
		ID: recentID, Date: recentPastDate, TeacherID: "t06", Message: "3일 전 최근 전달",
	})

	// 1) 15일 뒤 먼 미래 날짜는 400 거부되어야 함
	code, rawFar := doRecorderReq(t, h, http.MethodPost, "/api/teachers/lesson-notices", tokTeacher, map[string]interface{}{
		"date":    farFutureDate,
		"message": "먼 미래 예약 시도",
	})
	if code != http.StatusBadRequest {
		t.Fatalf("14일 초과 미래 날짜가 거부되어야 합니다: got=%d body=%s", code, string(rawFar))
	}

	// 2) 14일 뒤 경계 날짜는 정상 등록되어야 하며, 저장 시 8일 전 기록은 삭제되고 3일 전 기록은 유지되어야 함
	code, rawLimit := doRecorderReq(t, h, http.MethodPost, "/api/teachers/lesson-notices", tokTeacher, map[string]interface{}{
		"date":    limitDate,
		"message": "14일 뒤 경계 예약",
	})
	if code != http.StatusOK {
		t.Fatalf("14일 뒤 경계 날짜 등록 실패: got=%d body=%s", code, string(rawLimit))
	}
	_ = todayStr

	if rec, _ := database.LoadRecord[api.LessonNoticeRec](app.Store, "lesson_notices", oldID); rec != nil {
		t.Fatalf("7일 넘게 지난 기록(%s)이 자동 삭제되지 않았습니다: %+v", oldID, rec)
	}
	if rec, _ := database.LoadRecord[api.LessonNoticeRec](app.Store, "lesson_notices", recentID); rec == nil {
		t.Fatalf("7일 이내 기록(%s)이 잘못 삭제되었습니다", recentID)
	}
}

// TestLessonNoticeBellExpiryAndRange는 시종시간표 종료 시각 경과 시 오늘 교시 전달 자동 숨김 및 기간 지정 전달 유지를 검증합니다.
func TestLessonNoticeBellExpiryAndRange(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")

	now := time.Now()
	todayStr := now.Format("2006-01-02")
	todayWD := int(now.Weekday())
	if todayWD == 0 || todayWD == 6 {
		todayWD = 1
	}

	// 1교시는 이미 지난 시각(00:01~00:02), 2교시는 아직 끝나지 않은 시각(23:58~23:59)으로 세팅
	_ = app.Store.SaveRecord("bell_schedule", "period-1", protocol.BellPeriod{Period: 1, Label: "1교시", StartTime: "00:01", EndTime: "00:02"})
	_ = app.Store.SaveRecord("bell_schedule", "period-2", protocol.BellPeriod{Period: 2, Label: "2교시", StartTime: "23:58", EndTime: "23:59"})
	_ = app.Store.SaveRecord("timetable_cells", "exp-cell-1", protocol.TimetableCell{ID: "exp-cell-1", DayOfWeek: todayWD, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06"})
	_ = app.Store.SaveRecord("timetable_cells", "exp-cell-2", protocol.TimetableCell{ID: "exp-cell-2", DayOfWeek: todayWD, Period: 2, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06"})

	endDate := now.AddDate(0, 0, 3).Format("2006-01-02")
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/teachers/lesson-notices", tokTeacher, map[string]interface{}{
		"date":    todayStr,
		"endDate": endDate,
		"message": "3일간 국어 도서관 이동",
	})
	if code != http.StatusOK {
		t.Fatalf("기간 지정 전달 등록 실패: %d %s", code, string(raw))
	}

	var board struct {
		TodayLessons []struct {
			Period        int    `json:"period"`
			TeacherNotice string `json:"teacherNotice"`
		} `json:"todayLessons"`
	}
	code, rawBoard := doRecorderReq(t, h, http.MethodGet, "/api/public/classroom?class=1-1", "", nil)
	if code != http.StatusOK {
		t.Fatalf("교실보드 조회 실패: %d %s", code, string(rawBoard))
	}
	_ = json.Unmarshal(rawBoard, &board)
	m := make(map[int]string)
	for _, l := range board.TodayLessons {
		m[l.Period] = l.TeacherNotice
	}
	if m[1] != "" {
		t.Fatalf("종료된 1교시(00:02 종료)의 전달이 자동 숨김되지 않았습니다: got=%q", m[1])
	}
	if m[2] != "3일간 국어 도서관 이동" {
		t.Fatalf("아직 종료 전인 2교시(23:59 종료)의 기간 지정 전달이 노출되어야 합니다: got=%q", m[2])
	}
}

// TestHomeroomNoticeItemsExpiryAndPinning은 담임 전달 항목의 만료 시각 자동 숨김, 계속 고정, 7일 자동 정리를 검증합니다.
func TestHomeroomNoticeItemsExpiryAndPinning(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "kim", "1234")

	now := time.Now()
	todayStr := now.Format("2006-01-02")
	oldDate := now.AddDate(0, 0, -8).Format("2006-01-02")
	tomorrowStr := now.AddDate(0, 0, 1).Format("2006-01-02")

	// 만료된 항목(어제) + 8일 전 정리 대상 항목 사전 주입
	_ = app.Store.SaveRecord("homeroom_notice_items", "hn-expired", api.HomeroomNoticeItem{
		ID: "hn-expired", ClassName: "1-1", Message: "어제 만료된 공지", ExpireDate: now.AddDate(0, 0, -1).Format("2006-01-02"), ExpireTime: "16:30",
	})
	_ = app.Store.SaveRecord("homeroom_notice_items", "hn-old", api.HomeroomNoticeItem{
		ID: "hn-old", ClassName: "1-1", Message: "8일 전 오래된 공지", ExpireDate: oldDate, ExpireTime: "16:30",
	})

	// 1) 계속 고정(중요) + 내일 16:30 만료 항목 등록
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/classroom/notice-items", tokAdmin, map[string]interface{}{
		"className": "1-1", "message": "학급 상시 규칙", "important": true, "expireDate": "",
	}); code != http.StatusOK {
		t.Fatalf("계속 고정 담임 전달 등록 실패: %d %s", code, string(raw))
	}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/classroom/notice-items", tokAdmin, map[string]interface{}{
		"className": "1-1", "message": "내일 가정통신문 제출", "expireDate": tomorrowStr, "expireTime": "16:30",
	}); code != http.StatusOK {
		t.Fatalf("내일 만료 담임 전달 등록 실패: %d %s", code, string(raw))
	}
	_ = todayStr

	// 2) 8일 전 항목 자동 정리 확인
	if rec, _ := database.LoadRecord[api.HomeroomNoticeItem](app.Store, "homeroom_notice_items", "hn-old"); rec != nil {
		t.Fatalf("7일 넘게 지난 담임 전달(%s)이 자동 삭제되지 않았습니다", "hn-old")
	}

	// 3) 교실보드에서 활성 2건만(중요 상단) 노출되고 만료 항목은 숨김 확인
	var board struct {
		HomeroomNoticeItems []api.HomeroomNoticeItem `json:"homeroomNoticeItems"`
	}
	code, rawBoard := doRecorderReq(t, h, http.MethodGet, "/api/public/classroom?class=1-1", "", nil)
	if code != http.StatusOK {
		t.Fatalf("교실보드 조회 실패: %d %s", code, string(rawBoard))
	}
	_ = json.Unmarshal(rawBoard, &board)
	if len(board.HomeroomNoticeItems) != 2 {
		t.Fatalf("활성 담임 전달 건수가 2여야 합니다: got=%d (%+v)", len(board.HomeroomNoticeItems), board.HomeroomNoticeItems)
	}
	if !board.HomeroomNoticeItems[0].Important || board.HomeroomNoticeItems[0].Message != "학급 상시 규칙" {
		t.Fatalf("중요 담임 전달이 최상단에 와야 합니다: got=%+v", board.HomeroomNoticeItems[0])
	}
}
