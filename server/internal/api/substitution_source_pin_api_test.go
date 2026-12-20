package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 일회성 대강 원수업 ID 고정(substitution_source_guard.go)·기존 기록 반영 보존(multiweek.go findEffectiveSlotByReq)·
// 결근 대책 일괄 등록 원자 처리(absence_batch.go) 회귀 테스트입니다.

// seedSplitLessons는 9-9 화요일 6교시에 수학(t07)·영어(t08) 분반 수업을 넣습니다.
func seedSplitLessons(t *testing.T, app *api.ServerApp) {
	t.Helper()
	for _, c := range []protocol.TimetableCell{
		{ID: "pc-el-a", DayOfWeek: partDay, Period: 6, ClassName: "9-9", Grade: 3, Subject: "수학", TeacherID: "t07", ElectiveGroup: "A"},
		{ID: "pc-el-b", DayOfWeek: partDay, Period: 6, ClassName: "9-9", Grade: 3, Subject: "영어", TeacherID: "t08", ElectiveGroup: "A"},
	} {
		if err := app.Store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("분반 수업 저장 실패: %v", err)
		}
	}
}

// splitTeachers는 9-9 화요일 6교시 수업 ID별 교사입니다.
func splitTeachers(t *testing.T, h http.Handler, tok string) map[string]string {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/cells?weekStart="+partDate, tok, nil)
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
	return got
}

func loadReq(t *testing.T, app *api.ServerApp, id string) protocol.TimetableChangeRequest {
	t.Helper()
	rq, err := database.LoadRecord[protocol.TimetableChangeRequest](app.Store, "timetable_requests", id)
	if err != nil || rq == nil {
		t.Fatalf("요청(%s) 조회 실패: %v", id, err)
	}
	return *rq
}

func splitLegacyReq(id string, status protocol.ApprovalStatus) protocol.TimetableChangeRequest {
	rq := protocol.TimetableChangeRequest{
		ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", SourceDate: partDate, TargetDate: partDate,
		RequesterID: "t08", RequesterName: "윤영어", PartnerID: "t11", PartnerName: "대강",
		PartnerAgreed: true, PartnerAgreements: map[string]bool{"t07": true, "t11": true}, VerifiedParticipantIDs: []string{"t07"},
		SourceCell: protocol.TimetableCell{ID: "pc-el-b", ClassName: "9-9", DayOfWeek: partDay, Period: 6, Subject: "영어", TeacherID: "t07"},
		TargetCell: protocol.TimetableCell{ID: "pc-el-b", ClassName: "9-9", DayOfWeek: partDay, Period: 6, Subject: "영어", TeacherID: "t11"},
		Status:     status, CreatedAt: "2026-12-01 08:00:00", Reason: "기존 분반 대강",
	}
	if status == protocol.StatusApproved {
		rq.CommittedAt = "2026-12-01 09:00:00"
	}
	return rq
}

// TestSubstituteSplitAmbiguousSourceRejected는 분반 칸에서 원수업 ID가 없거나 알 수 없으면 첫 칸으로 오인하지 않고 409로 거부하고,
// 칸에 수업이 하나면 실제 칸 ID로 고정하되 과목이 다르면 거부하는지 검증합니다.
func TestSubstituteSplitAmbiguousSourceRejected(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT07 := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	for name, id := range map[string]string{"알 수 없는 ID": "old-b", "빈 ID": ""} {
		src := map[string]interface{}{"id": id, "className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "영어", "teacherId": "t08"}
		// 수학 교사(t07)가 영어 분반 대강을 신청: 예전에는 첫 칸(본인 수학)으로 해석되어 동의 없이 기록이 섞였음
		if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT07, srcDateSubBody(partDate, src, nil)); code != http.StatusConflict {
			t.Fatalf("%s 분반 대강이 거부되지 않았습니다: %d %s", name, code, raw)
		}
		admin := map[string]interface{}{"requesterId": "t08", "requesterName": "윤영어", "partnerAgreed": true, "autoApprove": true}
		if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, srcDateSubBody(partDate, src, admin)); code != http.StatusConflict {
			t.Fatalf("%s 분반 일과계 즉시 반영이 거부되지 않았습니다: %d", name, code)
		}
	}
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-a"] != "t07" || got["pc-el-b"] != "t08" {
		t.Fatalf("거부된 신청이 분반 수업을 바꿨습니다: %v", got)
	}

	// 수업이 하나인 칸: 알 수 없는 ID + 과목이 다르면 409, 맞으면 실제 칸 ID로 고정
	wrong := map[string]interface{}{"id": "old-own", "className": "9-9", "dayOfWeek": partDay, "period": 4, "subject": "수학", "teacherId": "t06"}
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, wrong, nil)); code != http.StatusConflict {
		t.Fatalf("과목이 다른 원수업 대강이 거부되지 않았습니다: %d", code)
	}
	wrong["subject"] = "국어"
	sub := submitForgeReq(t, h, tokT06, srcDateSubBody(partDate, wrong, nil))
	if sub.SourceCell.ID != "pc-own" || sub.SourceSlotRule != timetable.SourceSlotRuleExactID {
		t.Fatalf("원수업 ID가 실제 칸으로 고정되어야 합니다: id=%s rule=%s", sub.SourceCell.ID, sub.SourceSlotRule)
	}
	// 알려진 ID인데 적힌 과목이 실제와 다르면(과목·교사 혼합 기록) 409
	mixed := map[string]interface{}{"id": "pc-el-b", "className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "수학", "teacherId": "t07"}
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT07, srcDateSubBody(partDate, mixed, nil)); code != http.StatusConflict {
		t.Fatalf("ID와 과목이 다른 수업의 혼합 기록이 거부되지 않았습니다: %d", code)
	}
	// 클라이언트가 보낸 반영 칸 규칙 값은 무시하고 서버가 정함
	own := srcDateSubBody(partDate, partCell("pc-own", 4, "국어", "t06"), map[string]interface{}{"sourceSlotRule": "FORGED"})
	if got := submitForgeReq(t, h, tokT06, own); got.SourceSlotRule != timetable.SourceSlotRuleExactID {
		t.Fatalf("반영 칸 규칙은 서버가 정해야 합니다: %q", got.SourceSlotRule)
	}
}

// TestSubstituteLegacySplitRecordsKeepBehavior는 규칙 값이 없는 기존 승인 분반 대강은 예전처럼 첫 칸에 반영되어 과거·현재 결과가
// 소급해 바뀌지 않고, 기존 대기 건은 승인 때 원수업 ID 칸으로 고정되어 그 수업에만 반영되는지 검증합니다.
func TestSubstituteLegacySplitRecordsKeepBehavior(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	approved := splitLegacyReq("treq-legacy-split-ok", protocol.StatusApproved)
	if err := app.Store.SaveRecord("timetable_requests", approved.ID, approved); err != nil {
		t.Fatalf("기존 승인 자료 저장 실패: %v", err)
	}
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-a"] != "t11" || got["pc-el-b"] != "t08" {
		t.Fatalf("기존 승인 대강은 예전 반영(첫 칸)을 유지해야 합니다: %v", got)
	}
	if err := app.Store.DeleteRecord("timetable_requests", approved.ID); err != nil {
		t.Fatalf("기존 승인 자료 삭제 실패: %v", err)
	}

	pending := splitLegacyReq("treq-legacy-split-wait", protocol.StatusStaging)
	if err := app.Store.SaveRecord("timetable_requests", pending.ID, pending); err != nil {
		t.Fatalf("기존 대기 자료 저장 실패: %v", err)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, pending.ID, false, ""); code != http.StatusOK {
		t.Fatalf("기존 대기 분반 대강 승인 실패: %d", code)
	}
	if rq := loadReq(t, app, pending.ID); rq.SourceSlotRule != timetable.SourceSlotRuleExactID || rq.SourceCell.ID != "pc-el-b" || rq.SourceCell.TeacherID != "t08" {
		t.Fatalf("기존 대기 건은 승인 때 원수업 ID 칸으로 고정되어야 합니다: %+v", rq.SourceCell)
	}
	if got := splitTeachers(t, h, tokAdmin); got["pc-el-a"] != "t07" || got["pc-el-b"] != "t11" {
		t.Fatalf("고정된 대강은 원수업(영어 분반)에만 반영되어야 합니다: %v", got)
	}
}

// TestSubstituteEmptySlotBoundary는 빈 칸 대강의 기존 보류 접수는 유지하되 날짜 형식 오류·알려진 수업 ID의 정규 요일 불일치는 거부하는지 검증합니다.
func TestSubstituteEmptySlotBoundary(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedMondayLesson(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")

	// 월요일 수업 ID에 요일만 화요일로 적은 빈 칸(화 6교시) 대강: 수업 ID의 정규 요일·교시와 맞지 않아 409
	forged := map[string]interface{}{"id": "pc-mon", "className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "국어", "teacherId": "t06"}
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, srcDateSubBody(partDate, forged, nil)); code != http.StatusConflict {
		t.Fatalf("수업 ID와 맞지 않는 빈 칸 대강이 거부되지 않았습니다: %d", code)
	}
	bad := srcDateSubBody("2026-13-40", partCell("pc-own", 4, "국어", "t06"), nil)
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokT06, bad); code != http.StatusConflict {
		t.Fatalf("날짜 형식이 틀린 일회성 대강이 거부되지 않았습니다: %d", code)
	}
	// ID 없는 같은 요일 빈 칸은 기존처럼 접수(반영 때 원수업 없음 보류)
	empty := map[string]interface{}{"className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "국어", "teacherId": "t06"}
	if got := submitForgeReq(t, h, tokT06, srcDateSubBody(partDate, empty, nil)); got.SourceSlotRule != timetable.SourceSlotRuleExactID {
		t.Fatalf("빈 칸 대강도 규칙을 고정해 나중에 들어온 다른 수업에 반영되지 않아야 합니다: %q", got.SourceSlotRule)
	}
}

// TestAbsenceApplyAtomic은 결근 대책 일괄 등록 중 한 항목이 실패하면 앞 항목도 저장·반영하지 않고(409), 같은 요청을 고쳐 다시 보내도
// 중복 신청이 생기지 않는지 검증합니다.
func TestAbsenceApplyAtomic(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	seedSplitLessons(t, app)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	countReqs := func() int {
		list, err := database.LoadCollection[protocol.TimetableChangeRequest](app.Store, "timetable_requests")
		if err != nil {
			t.Fatalf("신청 목록 조회 실패: %v", err)
		}
		return len(list)
	}
	item := func(src map[string]interface{}, partner string) map[string]interface{} {
		return map[string]interface{}{"mode": "SUBSTITUTE", "sourceDate": partDate, "targetDate": partDate, "partnerId": partner, "partnerName": "대강",
			"sourceCell": src, "targetCell": src, "reason": "결근 대강"}
	}
	good := item(partCell("pc-own", 4, "국어", "t06"), "t11")
	ambiguous := item(map[string]interface{}{"className": "9-9", "dayOfWeek": partDay, "period": 6, "subject": "영어", "teacherId": "t06"}, "t09")
	before := countReqs()
	for _, auto := range []bool{true, false} {
		code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/absence-apply", tokAdmin, map[string]interface{}{
			"requesterId": "t06", "requesterName": "강국어", "autoApprove": auto, "items": []interface{}{good, ambiguous},
		})
		if code != http.StatusConflict || !strings.Contains(string(raw), "2번째") || !strings.Contains(string(raw), "저장된 항목 없음") {
			t.Fatalf("일부 항목 실패는 전체 취소·409여야 합니다(auto=%v): %d %s", auto, code, raw)
		}
		if n := countReqs(); n != before {
			t.Fatalf("실패한 일괄 등록의 앞 항목이 저장되었습니다(auto=%v): %d → %d", auto, before, n)
		}
	}
	assertSlotTeacher(t, h, tokAdmin, 4, "pc-own", "t06")

	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/absence-apply", tokAdmin, map[string]interface{}{
		"requesterId": "t06", "requesterName": "강국어", "autoApprove": true, "items": []interface{}{good},
	})
	var res struct {
		AppliedCount int                               `json:"appliedCount"`
		Requests     []protocol.TimetableChangeRequest `json:"requests"`
	}
	if code != http.StatusOK || json.Unmarshal(raw, &res) != nil || res.AppliedCount != 1 || res.Requests[0].Status != protocol.StatusApproved {
		t.Fatalf("고친 일괄 등록 즉시 반영 실패: %d %s", code, raw)
	}
	if n := countReqs(); n != before+1 {
		t.Fatalf("다시 보낸 일괄 등록이 중복 저장되었습니다: %d → %d", before, n)
	}
	assertSlotTeacher(t, h, tokAdmin, 4, "pc-own", "t11")
}
