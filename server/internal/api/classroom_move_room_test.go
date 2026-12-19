package api_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// TestIsOwnClassroomNormalization은 학급 교실 이름의 띄어쓰기·접미사 정규화 판별을 검증합니다.
func TestIsOwnClassroomNormalization(t *testing.T) {
	cases := []struct {
		room  string
		cls   string
		eigen bool
	}{
		{"1-1교실", "1-1", true},
		{"1-1 교실", "1-1", true},
		{"1-1반", "1-1", true},
		{"1-1", "1-1", true},
		{"", "1-1", true},
		{"3-1", "1-1", false},
		{"3-1반", "1-1", false},
		{"과학실1", "1-1", false},
	}
	for _, tc := range cases {
		if got := protocol.IsOwnClassroom(tc.room, tc.cls); got != tc.eigen {
			t.Errorf("IsOwnClassroom(%q, %q) = %v, want %v", tc.room, tc.cls, got, tc.eigen)
		}
	}
}

// TestTeacherMoveRoomAndClassroomBoard는 평상시 학급 교실 우선 표시, 교사 본인 이동수업 스위치 ON/OFF,
// 오늘만 적용 만료 자동 해제가 교실보드 API에 정확히 반영되는지 검증합니다.
func TestTeacherMoveRoomAndClassroomBoard(t *testing.T) {
	app, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")

	todayWD := int(time.Now().Weekday())
	if todayWD == 0 || todayWD == 6 {
		todayWD = 1
	}

	// 1-1반 오늘 수업에 과거 오기입(3-1) 및 띄어쓰기 없는 일반교실(1-1교실) 데이터 세팅
	_ = app.Store.SaveRecord("timetable_cells", "cell-move-test-1", protocol.TimetableCell{
		ID: "cell-move-test-1", DayOfWeek: todayWD, Period: 1,
		ClassName: "1-1", Grade: 1, Subject: "수학", TeacherID: "t06", Room: "3-1",
	})
	_ = app.Store.SaveRecord("timetable_cells", "cell-move-test-2", protocol.TimetableCell{
		ID: "cell-move-test-2", DayOfWeek: todayWD, Period: 2,
		ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t02", Room: "1-1교실",
	})

	type boardResp struct {
		TodayLessons []struct {
			Period        int    `json:"period"`
			Subject       string `json:"subject"`
			Room          string `json:"room"`
			IsSpecialRoom bool   `json:"isSpecialRoom"`
		} `json:"todayLessons"`
	}
	fetchBoard := func() boardResp {
		t.Helper()
		code, raw := doRecorderReq(t, h, http.MethodGet, "/api/public/classroom?class=1-1", "", nil)
		if code != http.StatusOK {
			t.Fatalf("교실보드 조회 실패: status=%d, body=%s", code, string(raw))
		}
		var out boardResp
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("교실보드 응답 파싱 실패: %v", err)
		}
		return out
	}

	// 1) 평상시(이동수업 스위치 OFF): 3-1이나 1-1교실이 들어있어도 모두 학급 교실 수업 우선 표시
	b1 := fetchBoard()
	for _, l := range b1.TodayLessons {
		if l.Period == 1 || l.Period == 2 {
			if l.IsSpecialRoom || l.Room != "1-1 교실" {
				t.Fatalf("기본 상태에서 %d교시(%s)가 학급 교실 우선으로 표시되지 않았습니다: room=%q, isSpecial=%v", l.Period, l.Subject, l.Room, l.IsSpecialRoom)
			}
		}
	}

	// 2) 장소 없이 이동수업 켜기 시도는 400 거부
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/teachers/move-room", tokTeacher, map[string]interface{}{
		"enabled": true, "roomName": "   ", "scope": "today",
	}); code != http.StatusBadRequest {
		t.Fatalf("빈 장소 이동수업 요청은 400이어야 합니다: got=%d", code)
	}

	// 3) 수학 교사(t02) 본인이 '수학전용실' 오늘만 적용 ON
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/teachers/move-room", tokTeacher, map[string]interface{}{
		"enabled": true, "roomName": "수학전용실", "scope": "today",
	})
	if code != http.StatusOK {
		t.Fatalf("이동수업 ON 실패: status=%d, body=%s", code, string(raw))
	}

	b2 := fetchBoard()
	for _, l := range b2.TodayLessons {
		if l.Period == 1 {
			if !l.IsSpecialRoom || l.Room != "수학전용실" {
				t.Fatalf("이동수업 ON 후 수학 수업이 반영되지 않았습니다: room=%q, isSpecial=%v", l.Room, l.IsSpecialRoom)
			}
		}
		if l.Period == 2 {
			if l.IsSpecialRoom || l.Room != "1-1 교실" {
				t.Fatalf("다른 교사(국어) 수업은 학급 교실 유지여야 합니다: room=%q, isSpecial=%v", l.Room, l.IsSpecialRoom)
			}
		}
	}

	// 4) '오늘만 적용' 날짜가 어제로 지난 경우 자동 비활성화 검증
	tc, _ := database.LoadRecord[protocol.Teacher](app.Store, "teachers", "t06")
	tc.MoveRoomDate = "2020-01-01"
	_ = app.Store.SaveRecord("teachers", tc.ID, *tc)

	b3 := fetchBoard()
	for _, l := range b3.TodayLessons {
		if l.Period == 1 && (l.IsSpecialRoom || l.Room != "1-1 교실") {
			t.Fatalf("만료된 오늘만 이동수업이 자동 해제되지 않았습니다: room=%q, isSpecial=%v", l.Room, l.IsSpecialRoom)
		}
	}

	// 5) 이동수업 OFF 시 즉시 학급 교실 복귀
	code, _ = doRecorderReq(t, h, http.MethodPost, "/api/teachers/move-room", tokTeacher, map[string]interface{}{
		"enabled": false, "roomName": "수학전용실", "scope": "always",
	})
	if code != http.StatusOK {
		t.Fatalf("이동수업 OFF 실패: status=%d", code)
	}
	b4 := fetchBoard()
	for _, l := range b4.TodayLessons {
		if l.Period == 1 && (l.IsSpecialRoom || l.Room != "1-1 교실") {
			t.Fatalf("이동수업 OFF 후 학급 교실 복귀 실패: room=%q, isSpecial=%v", l.Room, l.IsSpecialRoom)
		}
	}
}

// TestClassroomBoardEventGradeFilter는 교실보드 주간 행사가 해당 학년·학급 대상 행사만 표시하고
// 타 학년 전용 행사는 숨기는지 검증합니다.
func TestClassroomBoardEventGradeFilter(t *testing.T) {
	app, h := newTestServerApp(t)
	// 교실보드는 이번 주 월~토 행사만 보여 주므로(일요일은 지난 월요일 기준) 요일과 무관하게 그 주 월요일 날짜를 씁니다.
	now := time.Now()
	wdOffset := int(now.Weekday()) - 1
	if wdOffset < 0 {
		wdOffset = 6
	}
	today := now.AddDate(0, 0, -wdOffset).Format("2006-01-02")

	_ = app.Store.SaveRecord("school_events", "ev-grade1-only", protocol.SchoolEvent{
		ID: "ev-grade1-only", Title: "1학년 수련활동", EventDate: today,
		TargetGrades: []int{1}, Status: protocol.StatusApproved, StudentVisible: protocol.BoolPtr(true),
	})
	_ = app.Store.SaveRecord("school_events", "ev-all-school", protocol.SchoolEvent{
		ID: "ev-all-school", Title: "전교 체육대회", EventDate: today,
		TargetGrades: []int{1, 2, 3}, Status: protocol.StatusApproved, StudentVisible: protocol.BoolPtr(true),
	})
	_ = app.Store.SaveRecord("school_events", "ev-class21-only", protocol.SchoolEvent{
		ID: "ev-class21-only", Title: "2-1반 현장체험", EventDate: today,
		TargetClasses: []string{"2-1"}, Status: protocol.StatusApproved, StudentVisible: protocol.BoolPtr(true),
	})

	fetchTitles := func(cls string) map[string]bool {
		t.Helper()
		code, raw := doRecorderReq(t, h, http.MethodGet, "/api/public/classroom?class="+cls, "", nil)
		if code != http.StatusOK {
			t.Fatalf("교실보드 조회 실패(%s): status=%d", cls, code)
		}
		var out struct {
			Events []struct {
				Title string `json:"title"`
			} `json:"events"`
		}
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("응답 파싱 실패: %v", err)
		}
		m := make(map[string]bool)
		for _, e := range out.Events {
			m[e.Title] = true
		}
		return m
	}

	ev11 := fetchTitles("1-1")
	if !ev11["1학년 수련활동"] || !ev11["전교 체육대회"] || ev11["2-1반 현장체험"] {
		t.Fatalf("1-1반 행사 필터링 오류: %+v", ev11)
	}
	ev21 := fetchTitles("2-1")
	if ev21["1학년 수련활동"] || !ev21["전교 체육대회"] || !ev21["2-1반 현장체험"] {
		t.Fatalf("2-1반 행사 필터링 오류: %+v", ev21)
	}
}
