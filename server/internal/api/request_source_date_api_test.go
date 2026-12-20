package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
)

// 일회성 대강의 원수업·대상 날짜 일치 회귀 테스트입니다(substitution_source_guard.go).
// 원수업(sourceCell)이 월요일 수업인데 대상 날짜를 화요일로 적으면, 동의 대상·반영은 화요일 같은 학급·교시의 다른 수업으로 정해지고
// 기록에는 월요일 수업(ID·과목·요일)이 남아 다른 교사 수업이 조용히 바뀌는 잘못된 기록이 생겼습니다.
// 정규 요일을 단순 비교하지 않으므로 일회성 이동으로 옮겨진 수업·요일 대체(DAY_SWAP) 수업 대강은 그대로 허용해야 합니다.

const partMonday = "2026-12-21" // partDate(화요일) 주의 월요일

// seedMondayLesson은 9-9 월요일 1교시에 강국어(t06) 국어 수업을 넣습니다(화요일 1교시는 한과학·오역사 과학 pc-src).
func seedMondayLesson(t *testing.T, app *api.ServerApp) {
	t.Helper()
	mon := protocol.TimetableCell{ID: "pc-mon", DayOfWeek: 1, Period: 1, ClassName: "9-9", Grade: 3, Subject: "국어", TeacherID: "t06"}
	if err := app.Store.SaveRecord("timetable_cells", mon.ID, mon); err != nil {
		t.Fatalf("월요일 수업 저장 실패: %v", err)
	}
}

func srcDateSubBody(date string, src map[string]interface{}, extra map[string]interface{}) map[string]interface{} {
	body := map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": date, "targetDate": date,
		"partnerId": "t11", "partnerName": "대강", "sourceCell": src, "targetCell": src, "reason": "원수업 날짜 검증",
	}
	for k, v := range extra {
		body[k] = v
	}
	return body
}

func monCell(day, period int) map[string]interface{} {
	return map[string]interface{}{"id": "pc-mon", "className": "9-9", "dayOfWeek": day, "period": period, "subject": "국어", "teacherId": "t06"}
}

func assertSlotTeacher(t *testing.T, h http.Handler, tok string, period int, wantID, wantTeacher string) {
	t.Helper()
	slot := weekSlot(t, h, tok, "9-9", period)
	if slot.ID != wantID || slot.TeacherID != wantTeacher {
		t.Fatalf("9-9 화 %d교시가 기대와 다릅니다(want %s/%s): %+v", period, wantID, wantTeacher, slot)
	}
}

// TestSubstituteSourceWeekdayMismatchRejected는 다른 요일 원수업 + 다른 날짜 대강을 신청·즉시 반영·승인 어디서도 받지 않는지 검증합니다.
func TestSubstituteSourceWeekdayMismatchRejected(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedMondayLesson(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 1. 일반 교사: 월요일 본인 국어 수업을 화요일 날짜로 대강 신청 → 화요일 1교시(다른 교사 과학)와 다른 수업이라 409
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, monCell(1, 1), nil)); code != http.StatusConflict {
		t.Fatalf("요일이 다른 원수업 대강 신청이 거부되지 않았습니다: %d %s", code, raw)
	}
	// 2. 일과계 즉시 반영(원수업 교사 확인 갈음)도 같은 이유로 409, 화요일 과학 수업은 그대로
	admin := map[string]interface{}{"requesterId": "t06", "requesterName": "강국어", "partnerAgreed": true, "autoApprove": true}
	if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, srcDateSubBody(partDate, monCell(1, 1), admin)); code != http.StatusConflict {
		t.Fatalf("일과계 즉시 반영의 요일 불일치 대강이 거부되지 않았습니다: %d %s", code, raw)
	}
	assertSlotTeacher(t, h, tokAdmin, 1, "pc-src", "t09")
	// 3. 그 날짜에 반영될 칸이 없으면(빈 교시) 기존 설계대로 받아 두고 반영 때 보류(substitution_overlay_guard.go).
	//    단, 월요일 수업 ID·요일 + 화요일 날짜처럼 기록 자체가 어긋나면 빈 칸이어도 409(substitution_source_guard.go)
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, monCell(1, 6), nil)); code != http.StatusConflict {
		t.Fatalf("빈 칸이어도 요일이 다른 원수업 대강은 거부되어야 합니다: %d", code)
	}
	emptySlot := map[string]interface{}{"className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "국어", "teacherId": "t06"}
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, emptySlot, nil)); code != http.StatusOK {
		t.Fatalf("반영될 칸이 없는 대강은 기존처럼 접수되어야 합니다: %d", code)
	}
	// 4. ID 없는 자료도 적힌 요일이 대상 날짜와 다르면 409, 같으면 기존처럼 허용
	noID := map[string]interface{}{"className": "9-9", "dayOfWeek": 1, "period": 4, "subject": "국어", "teacherId": "t06"}
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, noID, nil)); code != http.StatusConflict {
		t.Fatalf("ID 없는 요일 불일치 대강이 거부되지 않았습니다: %d", code)
	}
	noID["dayOfWeek"] = partDay
	own := submitForgeReq(t, h, tokT06, srcDateSubBody(partDate, noID, nil))
	assertParticipants(t, "ID 없는 본인 수업 대강", own, map[string]bool{"t11": false})

	// 5. 이미 저장된 기존 대기 자료가 어긋나 있으면 승인(예외 확정 포함)도 409로 거부하고 시간표를 바꾸지 않음
	legacy := protocol.TimetableChangeRequest{
		ID: "treq-legacy-weekday", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", SourceDate: partDate, TargetDate: partDate,
		RequesterID: "t06", RequesterName: "강국어", PartnerID: "t11", PartnerName: "대강",
		PartnerAgreed: true, PartnerAgreements: map[string]bool{"t11": true},
		SourceCell: protocol.TimetableCell{ID: "pc-mon", ClassName: "9-9", DayOfWeek: 1, Period: 1, Subject: "국어", TeacherID: "t06"},
		TargetCell: protocol.TimetableCell{ID: "pc-mon", ClassName: "9-9", DayOfWeek: 1, Period: 1, Subject: "국어", TeacherID: "t11"},
		Status:     protocol.StatusStaging, CreatedAt: "2026-12-01 08:00:00", Reason: "기존 자료",
	}
	if err := app.Store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 자료 저장 실패: %v", err)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, legacy.ID, true, "예외 확정 시도"); code != http.StatusConflict {
		t.Fatalf("어긋난 기존 대기 자료의 승인이 거부되지 않았습니다: %d", code)
	}
	assertSlotTeacher(t, h, tokAdmin, 1, "pc-src", "t09")

	// 6. 정상 대강(같은 날짜 실제 수업)은 그대로 승인·반영
	if agreeAs(t, h, loginForToken(t, h, "t11", "1234"), own.ID) != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패")
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, own.ID, false, ""); code != http.StatusOK {
		t.Fatalf("정상 대강 승인 실패: %d", code)
	}
	assertSlotTeacher(t, h, tokAdmin, 4, "pc-own", "t11")
}

// TestSubstituteOnWeeklyMovedLessonAllowed는 일회성 이동으로 다른 요일·교시에 옮겨진 수업은 실제 주차 칸 기준으로 대강을 받고,
// 옮기기 전 정규 칸 값을 보내면 그 칸의 다른 수업이 바뀌지 않도록 거부하는지 검증합니다.
func TestSubstituteOnWeeklyMovedLessonAllowed(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedMondayLesson(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 이번 주만 월 1교시 국어를 화 5교시로 옮긴 승인된 일회성 이동
	move := protocol.TimetableChangeRequest{
		ID: "treq-weekly-move", RequestType: "MOVE", Scope: "DATE_ONLY", SourceDate: partMonday, TargetDate: partMonday,
		RequesterID: "t06", RequesterName: "강국어", PartnerAgreed: true,
		SourceCell: protocol.TimetableCell{ID: "pc-mon", ClassName: "9-9", DayOfWeek: 1, Period: 1, Subject: "국어", TeacherID: "t06"},
		TargetCell: protocol.TimetableCell{ClassName: "9-9", DayOfWeek: partDay, Period: 5},
		Status:     protocol.StatusApproved, CreatedAt: "2026-12-10 08:00:00", CommittedAt: "2026-12-10 08:05:00", Reason: "일회성 이동",
	}
	if err := app.Store.SaveRecord("timetable_requests", move.ID, move); err != nil {
		t.Fatalf("일회성 이동 저장 실패: %v", err)
	}
	assertSlotTeacher(t, h, tokAdmin, 5, "pc-mon", "t06")

	// 옮기기 전 정규 칸(월 1교시) 값 + 화요일 날짜: 화 1교시 과학과 다른 수업이라 거부
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, monCell(1, 1), nil)); code != http.StatusConflict {
		t.Fatalf("옮기기 전 정규 칸 값의 대강이 거부되지 않았습니다: %d", code)
	}
	// 실제 주차 칸(화 5교시, 같은 수업 ID): 요일이 정규와 달라도 허용·반영
	sub := submitForgeReq(t, h, tokT06, srcDateSubBody(partDate, monCell(partDay, 5), nil))
	assertParticipants(t, "옮겨진 수업 대강", sub, map[string]bool{"t11": false})
	if agreeAs(t, h, tokT11, sub.ID) != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패")
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, sub.ID, false, ""); code != http.StatusOK {
		t.Fatalf("옮겨진 수업 대강 승인 실패: %d", code)
	}
	assertSlotTeacher(t, h, tokAdmin, 5, "pc-mon", "t11")
	assertSlotTeacher(t, h, tokAdmin, 1, "pc-src", "t09")
}

// TestSubstituteOnDaySwapLessonAllowed는 요일 대체(화요일에 월요일 시간표 운영) 날짜에 그날 실제로 열리는 월요일 시간표 수업 대강은 허용하고,
// 그날 열리지 않는 화요일 정규 수업 대강은 거부하는지 검증합니다.
func TestSubstituteOnDaySwapLessonAllowed(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedMondayLesson(t, app)
	ev := protocol.SchoolEvent{ID: "ev-dayswap-src", Title: "월요일 시간표 운영", EventDate: partDate, LinkType: protocol.EventLinkDaySwap,
		SubstituteWeekday: 1, TargetClasses: []string{"9-9"}, Status: protocol.StatusApproved}
	if err := app.Store.SaveRecord("school_events", ev.ID, ev); err != nil {
		t.Fatalf("요일 대체 행사 저장 실패: %v", err)
	}
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	assertSlotTeacher(t, h, tokAdmin, 1, "dayswap-"+partDate+"-pc-mon", "t06")

	// 그날 열리지 않는 화요일 정규 수업(pc-src)의 대강은 거부
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06,
		srcDateSubBody(partDate, partCell("pc-src", 1, "과학", "t09"), nil)); code != http.StatusConflict {
		t.Fatalf("요일 대체로 열리지 않는 수업의 대강이 거부되지 않았습니다: %d", code)
	}
	// 월요일 정규 칸 값(요일 1)을 보내도 그날 요일 대체 칸과 같은 수업이면 허용·반영
	sub := submitForgeReq(t, h, tokT06, srcDateSubBody(partDate, monCell(1, 1), nil))
	assertParticipants(t, "요일 대체 수업 대강", sub, map[string]bool{"t11": false})
	if agreeAs(t, h, tokT11, sub.ID) != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패")
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, sub.ID, false, ""); code != http.StatusOK {
		t.Fatalf("요일 대체 수업 대강 승인 실패: %d", code)
	}
	assertSlotTeacher(t, h, tokAdmin, 1, "dayswap-"+partDate+"-pc-mon", "t11")
}

// TestSubstituteSplitClassPicksSourceLesson은 같은 학급·교시에 분반 수업이 둘 있을 때 대강이 원수업 ID 수업에만 반영되고
// 같은 칸의 다른 분반 수업 교사가 바뀌지 않는지 검증합니다(findEffectiveSlotByReq).
func TestSubstituteSplitClassPicksSourceLesson(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	for _, c := range []protocol.TimetableCell{
		{ID: "pc-el-a", DayOfWeek: partDay, Period: 6, ClassName: "9-9", Grade: 3, Subject: "수학", TeacherID: "t07", ElectiveGroup: "A"},
		{ID: "pc-el-b", DayOfWeek: partDay, Period: 6, ClassName: "9-9", Grade: 3, Subject: "영어", TeacherID: "t08", ElectiveGroup: "A"},
	} {
		if err := app.Store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("분반 수업 저장 실패: %v", err)
		}
	}
	tokT08 := loginForToken(t, h, "t08", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	src := map[string]interface{}{"id": "pc-el-b", "className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "영어", "teacherId": "t08"}
	sub := submitForgeReq(t, h, tokT08, srcDateSubBody(partDate, src, nil))
	assertParticipants(t, "분반 본인 수업 대강", sub, map[string]bool{"t11": false})
	if agreeAs(t, h, tokT11, sub.ID) != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패")
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, sub.ID, false, ""); code != http.StatusOK {
		t.Fatalf("분반 수업 대강 승인 실패: %d", code)
	}
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/cells?weekStart="+partDate, tokAdmin, nil)
	var cells []protocol.TimetableCell
	if code != http.StatusOK || json.Unmarshal(raw, &cells) != nil {
		t.Fatalf("주차 시간표 조회 실패: %d", code)
	}
	got := map[string]string{}
	for _, c := range cells {
		if c.LessonDate == partDate && c.Period == 6 && c.ClassName == "9-9" {
			got[c.ID] = c.TeacherID
		}
	}
	if got["pc-el-b"] != "t11" || got["pc-el-a"] != "t07" {
		t.Fatalf("대강은 원수업(영어 분반)에만 반영되어야 합니다: %v", got)
	}
}
