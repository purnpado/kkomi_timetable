package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// 원수업을 찾지 못한 대강(신청 자료 교사 값 폴백)의 동의 우회 회귀 테스트입니다(substitution_overlay_guard.go).
// 일회성 대강은 승인 뒤에도 주차 시간표를 그릴 때마다 학급·교시 칸에 다시 적용됩니다.
// 빈 칸을 본인 수업이라고 적어 대강 교사 동의만으로 승인받은 뒤 그 칸에 다른 교사 수업이 들어오면(정규 이동·교환 등),
// 그 교사가 동의하지 않았는데 대강 교사로 바뀌면 안 됩니다.

func weekSlot(t *testing.T, h http.Handler, tok string, className string, period int) protocol.TimetableCell {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/cells?weekStart="+partDate, tok, nil)
	if code != http.StatusOK {
		t.Fatalf("주차 시간표 조회 실패: %d %s", code, raw)
	}
	var cells []protocol.TimetableCell
	if err := json.Unmarshal(raw, &cells); err != nil {
		t.Fatalf("주차 시간표 해석 실패: %v", err)
	}
	for _, c := range cells {
		if c.LessonDate == partDate && c.ClassName == className && c.Period == period {
			return c
		}
	}
	t.Fatalf("%s %d교시 수업이 주차 시간표에 없습니다", className, period)
	return protocol.TimetableCell{}
}

func bindSubBody(period int, teacher, partner string) map[string]interface{} {
	subject := map[int]string{1: "과학", 2: "수학", 3: "영어"}[period] // seedParticipantCells의 실제 과목(원수업 과목 확인, substitution_source_guard.go)
	if subject == "" {
		subject = "국어"
	}
	src := map[string]interface{}{"className": "9-9", "dayOfWeek": partDay, "period": period, "subject": subject, "teacherId": teacher}
	return map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
		"partnerId": partner, "partnerName": "대강", "sourceCell": src, "targetCell": src, "reason": "빈 칸 위조 대강",
	}
}

// TestUnverifiedSubstituteCannotRetargetLaterLesson은 빈 칸(원수업 없음)에 본인 수업이라고 적은 대강이 승인된 뒤,
// 원수업 교사가 정규 이동으로 그 칸에 수업을 넣어도 동의 없이 대강 교사로 바뀌지 않는지 검증합니다.
func TestUnverifiedSubstituteCannotRetargetLaterLesson(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT09 := loginForToken(t, h, "t09", "1234")
	tokT10 := loginForToken(t, h, "t10", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 1. 9-9 화 5교시(빈 칸)를 본인(t06) 수업이라 적고 공모 교사(t11)에게 대강 신청 → 대강 교사 동의만 필요
	sub := submitForgeReq(t, h, tokT06, bindSubBody(5, "t06", "t11"))
	assertParticipants(t, "빈 칸 대강", sub, map[string]bool{"t11": false})
	if code := agreeAs(t, h, tokT11, sub.ID); code != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패: %d", code)
	}
	if code, res := commitForgeReq(t, h, tokAdmin, sub.ID, false, ""); code != http.StatusOK || res.ForceApproved {
		t.Fatalf("빈 칸 대강 승인 실패: %d %+v", code, res)
	}

	// 2. 원수업 교사(t09)가 협력 교사(t10) 동의를 받아 본인 수업을 정규 이동으로 화 5교시에 넣음(대강과 무관한 정상 변경)
	move := submitForgeReq(t, h, tokT09, map[string]interface{}{
		"requestType": "MOVE", "scope": "PERMANENT", "partnerId": "", "reason": "정규 이동",
		"sourceCell": partCell("pc-src", 1, "과학", "t09"),
		"targetCell": map[string]interface{}{"className": "9-9", "dayOfWeek": partDay, "period": 5},
	})
	if code := agreeAs(t, h, tokT10, move.ID); code != http.StatusOK {
		t.Fatalf("협력 교사 동의 실패: %d", code)
	}
	if code, res := commitForgeReq(t, h, tokAdmin, move.ID, false, ""); code != http.StatusOK {
		t.Fatalf("정규 이동 승인 실패: %d %+v", code, res)
	}

	// 3. 해당 날짜 5교시는 원래 교사(t09·t10) 그대로여야 하며, 동의하지 않은 교사가 대강 교사로 바뀌면 안 됨
	slot := weekSlot(t, h, tokAdmin, "9-9", 5)
	if slot.ID != "pc-src" {
		t.Fatalf("정규 이동이 반영되지 않았습니다: %+v", slot)
	}
	if slot.TeacherID != "t09" || slot.CoTeacherID != "t10" {
		t.Fatalf("동의하지 않은 원수업 교사의 수업이 대강 교사로 바뀌었습니다(동의 우회): %+v", slot)
	}
}

// TestVerifiedSubstituteStillApplies는 확인된 원수업 대강(본인 수업·동의 완료 대리 신청)은 그대로 적용되는지 검증합니다.
func TestVerifiedSubstituteStillApplies(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT07 := loginForToken(t, h, "t07", "1234")
	tokT09 := loginForToken(t, h, "t09", "1234")
	tokT10 := loginForToken(t, h, "t10", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 본인 수업(t06 국어 4교시) 대강
	own := submitForgeReq(t, h, tokT06, bindSubBody(4, "t06", "t11"))
	if code := agreeAs(t, h, tokT11, own.ID); code != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패: %d", code)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, own.ID, false, ""); code != http.StatusOK {
		t.Fatalf("본인 수업 대강 승인 실패: %d", code)
	}
	if slot := weekSlot(t, h, tokAdmin, "9-9", 4); slot.TeacherID != "t11" {
		t.Fatalf("본인 수업 대강이 적용되지 않았습니다: %+v", slot)
	}

	// 다른 교사(t09·t10 협력) 수업의 대리 대강: 원수업 교사 전원 동의 후 적용
	proxy := submitForgeReq(t, h, tokT06, bindSubBody(1, "t06", "t07"))
	for _, tok := range []string{tokT07, tokT09, tokT10} {
		if code := agreeAs(t, h, tok, proxy.ID); code != http.StatusOK {
			t.Fatalf("동의 실패: %d", code)
		}
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, proxy.ID, false, ""); code != http.StatusOK {
		t.Fatalf("대리 대강 승인 실패: %d", code)
	}
	if slot := weekSlot(t, h, tokAdmin, "9-9", 1); slot.TeacherID != "t07" {
		t.Fatalf("동의 완료 대리 대강이 적용되지 않았습니다: %+v", slot)
	}
}
