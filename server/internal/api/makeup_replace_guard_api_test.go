package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupReplaceGuardAPI는 수업 대체형 보강 검토 발견 사항을 API로 재현·회귀 검증합니다.
//   - 일반 교사가 기존 요청 ID와 승인 관련 값(상태·예외 확정·처리자·처리 시각·여유 확인)을 보내도 덮어쓰기·위조가 안 됨
//   - 일과계가 기존 ID로 신청하면 409이고, 즉시 반영 실패 정리 과정에서 원래 요청이 지워지지 않음
//   - 승인된 보강 자리를 덮는 일회성 대강의 즉시 반영은 409이며 신청이 남지 않고 보강은 그대로
//   - 원장 응답에 보류 보강 표시(heldMakeupIds·makeupHeldCount)가 있음
func TestMakeupReplaceGuardAPI(t *testing.T) {
	app, h := newTestServerApp(t)
	// 이 검증은 편제·학기 미입력 시 수동 확인 경로를 사용합니다.
	cfg, err := app.Timetable.GetSchoolConfig()
	if err != nil {
		t.Fatal(err)
	}
	cfg.Semester1Start, cfg.Semester1End, cfg.Semester2Start, cfg.Semester2End = "", "", "", ""
	if err := app.Store.SaveRecord("school_configs", "default", cfg); err != nil {
		t.Fatal(err)
	}
	tokMth := loginForToken(t, h, "t07", "1234")     // 보강 교사(조수학)
	tokDonor := loginForToken(t, h, "event", "1234") // 1-1반 월 2교시 사회 담당(정행사, t05)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	d := time.Now().AddDate(0, 0, 21)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	mon := d.Format("2006-01-02")
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokMth, map[string]interface{}{
		"requestType": "MAKEUP_CLASS", "makeupMode": "REPLACE_LESSON", "targetDate": mon, "reason": "수학 시수 확보",
		"targetCell": map[string]interface{}{"className": "1-1", "period": 2, "subject": "수학", "teacherId": "t07"},
	})
	var orig protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &orig)
	if code != http.StatusOK || orig.ID == "" {
		t.Fatalf("보강 신청 실패: %d %s", code, raw)
	}
	loadReq := func(id string) *protocol.TimetableChangeRequest {
		_, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokAdmin, nil)
		var all []protocol.TimetableChangeRequest
		_ = json.Unmarshal(raw, &all)
		for i := range all {
			if all[i].ID == id {
				return &all[i]
			}
		}
		return nil
	}

	// 1. 일반 교사가 기존 요청 ID + 승인 관련 허위 값을 보내도 새 ID로 대기 등록되고 원래 요청은 그대로
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokDonor, map[string]interface{}{
		"id": orig.ID, "requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": mon, "targetDate": mon, "reason": "연수",
		"status": "APPROVED", "forceApproved": true, "forceApproveReason": "가짜", "reviewedBy": "가짜 일과계", "reviewedById": "t02",
		"committedAt": "2020-01-01 00:00:00", "createdAt": "2000-01-01 00:00:00", "rejectReason": "가짜",
		"donorSurplus": map[string]interface{}{"basis": "MANUAL", "note": "가짜 확인"},
		"sourceCell":   map[string]interface{}{"className": "1-1", "period": 2, "dayOfWeek": 1, "subject": "사회", "teacherId": "t05"},
	})
	var forged protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &forged)
	if code != http.StatusOK || forged.ID == orig.ID || forged.Status != protocol.StatusStaging || forged.ForceApproved || forged.ForceApproveReason != "" ||
		forged.ReviewedBy != "" || forged.ReviewedByID != "" || forged.CommittedAt != "" || forged.RejectReason != "" ||
		strings.HasPrefix(forged.CreatedAt, "2000") || forged.DonorSurplus != nil || forged.RequesterID != "t05" {
		t.Fatalf("일반 교사 신청의 ID·승인 관련 값은 서버가 정해야 합니다: %d %s", code, raw)
	}
	if got := loadReq(orig.ID); got == nil || got.RequestType != "MAKEUP_CLASS" || got.MakeupMode != protocol.MakeupModeReplaceLesson || got.RequesterID != "t07" {
		t.Fatalf("기존 요청이 덮어써지면 안 됩니다: %+v", got)
	}
	// 정리: 위조 시도 신청은 본인이 취소
	if code, raw = doRecorderReq(t, h, http.MethodDelete, "/api/timetable/requests?id="+forged.ID, tokDonor, nil); code != http.StatusOK {
		t.Fatalf("위조 시도 신청 취소 실패: %d %s", code, raw)
	}

	// 2. 일과계가 기존 ID로 신청(즉시 반영 포함)하면 409, 원래 요청은 지워지지 않음
	for _, auto := range []bool{false, true} {
		code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
			"id": orig.ID, "requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": mon, "targetDate": mon, "autoApprove": auto,
			"requesterId": "t05", "requesterName": "정행사", "partnerId": "t06", "partnerName": "국어", "partnerAgreed": true,
			"sourceCell": map[string]interface{}{"className": "1-1", "period": 2, "dayOfWeek": 1, "subject": "사회", "teacherId": "t05"},
		})
		if code != http.StatusConflict {
			t.Fatalf("기존 ID 신청은 409여야 합니다(autoApprove=%v): %d %s", auto, code, raw)
		}
		if got := loadReq(orig.ID); got == nil || got.RequestType != "MAKEUP_CLASS" {
			t.Fatalf("기존 ID 신청 거부 뒤에도 원래 요청은 보존되어야 합니다(autoApprove=%v): %+v", auto, got)
		}
	}

	// 3. 보강 승인 뒤, 그 자리를 덮는 일회성 대강 즉시 반영은 409이고 신청이 남지 않으며 보강은 그대로
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokDonor, map[string]interface{}{"requestId": orig.ID, "agreed": true}); code != http.StatusOK {
		t.Fatalf("내어주는 교사 동의 실패: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tokAdmin, map[string]interface{}{
		"requestId": orig.ID, "approve": true, "donorSurplusConfirmed": true, "donorSurplusNote": "사회 여유 확인",
	})
	if code != http.StatusOK {
		t.Fatalf("보강 승인 실패: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
		"id": "req-guard-over", "requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": mon, "targetDate": mon, "autoApprove": true,
		"requesterId": "t05", "requesterName": "정행사", "partnerId": "t06", "partnerName": "국어", "partnerAgreed": true, "reason": "출장",
		"sourceCell": map[string]interface{}{"className": "1-1", "period": 2, "dayOfWeek": 1, "subject": "사회", "teacherId": "t05"},
	})
	if code != http.StatusConflict || !strings.Contains(string(raw), orig.ID) {
		t.Fatalf("승인된 보강을 덮는 일회성 대강은 409여야 합니다: %d %s", code, raw)
	}
	if got := loadReq("req-guard-over"); got != nil {
		t.Fatalf("거부된 즉시 반영 신청은 남지 않아야 합니다: %+v", got)
	}
	_, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/cells?weekStart="+mon, tokMth, nil)
	var week []protocol.TimetableCell
	_ = json.Unmarshal(raw, &week)
	for _, c := range week {
		if c.LessonDate == mon && c.ClassName == "1-1" && c.Period == 2 && (c.Subject != "수학" || c.TeacherID != "t07") {
			t.Fatalf("보강 수업이 유지되어야 합니다: %+v", c)
		}
	}

	// 4. 원장 응답: 적용 중인 보강은 보류가 아님(보류 표시 필드 존재)
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/ledger", tokAdmin, nil)
	var rep protocol.SemesterLedgerReport
	_ = json.Unmarshal(raw, &rep)
	if v, ok := rep.Summary["makeupHeldCount"]; code != http.StatusOK || !ok || v != 0 || len(rep.HeldMakeupIDs) != 0 {
		t.Fatalf("원장 보류 보강 표시가 잘못되었습니다: %d %+v", code, rep.Summary)
	}
}
