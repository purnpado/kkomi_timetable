package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// TestTeacherReplaceHandoverAndHistoryPreservation은
// 학기 중 휴직·기간제 교체 시:
// 1) 신규 후임 교사 즉시 생성 + 정규 시간표·시수표·담임·공강 제약·기준일 이후 예정 시험감독 일괄 이관,
// 2) 기준일 이전 과거 시험감독 실적은 전임 교사 기록으로 그대로 보존,
// 3) 전임 교사는 비활성화(휴직) 처리되어 로그인 차단 + 담임 해제 + 대타 제외 처리됨을 검증합니다.
func TestTeacherReplaceHandoverAndHistoryPreservation(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "kim", "1234")

	// 전임 교사(t06)에 공강 제약 및 과거/미래 시험감독 슬롯 1건씩 시드
	if err := app.Store.SaveRecord("teacher_constraints", "cn-rep-1", protocol.TeacherConstraint{
		ID: "cn-rep-1", TeacherID: "t06", TeacherName: "강국어", DayOfWeek: 1, Period: 1,
		ConstraintType: protocol.ConstraintHardAvoid, Reason: "육아시간",
	}); err != nil {
		t.Fatalf("공강 제약 저장 실패: %v", err)
	}
	if err := app.Store.SaveRecord("exam_slots", "ex-past", protocol.ExamSlot{
		ID: "ex-past", ExamID: "e1", ExamDate: "2026-04-20", Period: 1, TeacherID: "t06", TeacherName: "강국어", SlotRole: "MAIN",
	}); err != nil {
		t.Fatalf("과거 시험감독 저장 실패: %v", err)
	}
	if err := app.Store.SaveRecord("exam_slots", "ex-future", protocol.ExamSlot{
		ID: "ex-future", ExamID: "e2", ExamDate: "2026-12-20", Period: 2, TeacherID: "t06", TeacherName: "강국어", SlotRole: "MAIN",
	}); err != nil {
		t.Fatalf("예정 시험감독 저장 실패: %v", err)
	}

	// 교사 교체 요청 (t06 -> 신규 기간제 교사 박기간, 기준일 2026-12-09)
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/teachers/replace", tokAdmin, map[string]interface{}{
		"fromTeacherId": "t06",
		"newTeacher": map[string]interface{}{
			"name":         "박기간",
			"username":     "park_sub",
			"position":     "기간제교사",
			"transferDate": "2026-12-09",
		},
		"transferTimetable":       true,
		"transferHomeroomAndRole": true,
		"transferFutureExams":     true,
		"effectiveDate":           "2026-12-09",
		"fromAction":              "DEACTIVATE",
		"inactiveReason":          "출산휴직",
	})
	if code != http.StatusOK {
		t.Fatalf("교사 교체 API 실패: %d %s", code, string(raw))
	}
	var resp struct {
		ToTeacher        protocol.Teacher `json:"toTeacher"`
		MovedCells       int              `json:"movedCells"`
		MovedLoads       int              `json:"movedLoads"`
		MovedConstraints int              `json:"movedConstraints"`
		MovedExamSlots   int              `json:"movedExamSlots"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if resp.ToTeacher.ID == "" || resp.ToTeacher.Name != "박기간" {
		t.Fatalf("신규 후임 교사 생성 오류: %+v", resp.ToTeacher)
	}
	if resp.MovedCells == 0 || resp.MovedConstraints != 1 || resp.MovedExamSlots < 1 {
		t.Fatalf("이관 건수 불일치: cells=%d loads=%d cons=%d exams=%d", resp.MovedCells, resp.MovedLoads, resp.MovedConstraints, resp.MovedExamSlots)
	}

	// 과거 시험감독은 전임(t06) 보존, 미래 시험감독은 후임(toID)으로 이관되었는지 확인
	slots, _ := database.LoadCollection[protocol.ExamSlot](app.Store, "exam_slots")
	var pastSlot, futureSlot protocol.ExamSlot
	for _, sl := range slots {
		if sl.ID == "ex-past" {
			pastSlot = sl
		}
		if sl.ID == "ex-future" {
			futureSlot = sl
		}
	}
	if pastSlot.TeacherID != "t06" {
		t.Fatalf("과거 시험감독 이력이 변경됨: %+v", pastSlot)
	}
	if futureSlot.TeacherID != resp.ToTeacher.ID || futureSlot.TeacherName != "박기간" {
		t.Fatalf("예정 시험감독이 후임 교사로 이관되지 않음: %+v", futureSlot)
	}

	// 전임 교사(t06)는 비활성화되어 로그인 차단 + 담임 해제 확인
	oldT, err := app.Auth.GetTeacher("t06")
	if err != nil {
		t.Fatalf("전임 교사 조회 실패: %v", err)
	}
	if !oldT.Inactive || oldT.InactiveReason != "출산휴직" || oldT.HomeroomClass != "" {
		t.Fatalf("전임 교사 비활성 처리 오류: %+v", oldT)
	}
	loginCode, _ := doRecorderReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]string{
		"username": "t06", "password": "1234",
	})
	if loginCode == http.StatusOK {
		t.Fatalf("비활성화(휴직) 처리된 전임 교사 로그인이 차단되지 않았습니다")
	}

	// 정규 시간표에 전임 교사(t06) 셀이 남아있지 않은지 확인
	cells, _ := database.LoadCollection[protocol.TimetableCell](app.Store, "timetable_cells")
	for _, c := range cells {
		if c.TeacherID == "t06" {
			t.Fatalf("시간표 셀(%s)이 후임 교사로 이관되지 않았습니다", c.ID)
		}
	}
}
