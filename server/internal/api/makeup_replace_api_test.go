package api_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestMakeupReplaceLessonAPI는 수업 대체형 보강의 일반 교사 신청(동의 값 무시·권한 403)·후보 조회·
// 상대 교사 동의·일과계 승인(여유 확인 없으면 409)·주차 시간표 반영과 일과계 즉시 반영 거부를 API로 검증합니다.
func TestMakeupReplaceLessonAPI(t *testing.T) {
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
	d := time.Now().AddDate(0, 0, 14)
	for d.Weekday() != time.Monday {
		d = d.AddDate(0, 0, 1)
	}
	mon := d.Format("2006-01-02")
	body := func(teacher string, extra map[string]interface{}) map[string]interface{} {
		b := map[string]interface{}{
			"requestType": "MAKEUP_CLASS", "makeupMode": "REPLACE_LESSON", "targetDate": mon,
			"targetCell": map[string]interface{}{"className": "1-1", "period": 2, "subject": "수학", "teacherId": teacher},
			"reason":     "수학 시수 확보",
		}
		for k, v := range extra {
			b[k] = v
		}
		return b
	}

	// 1. 후보 조회: 1-1반 월 2교시(사회)가 후보이며 여유 추정값 없이 MANUAL
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/makeup-replace-candidates?className=1-1&subject=%EC%88%98%ED%95%99&from="+mon+"&to="+mon, tokMth, nil)
	var cands []protocol.MakeupReplaceCandidate
	_ = json.Unmarshal(raw, &cands)
	found := false
	for _, c := range cands {
		if c.Period == 2 && c.Lesson.Subject == "사회" && c.SurplusBasis == protocol.MakeupSurplusBasisManual && len(c.DonorTeacherIDs) == 1 && c.DonorTeacherIDs[0] == "t05" {
			found = true
		}
	}
	if code != http.StatusOK || !found {
		t.Fatalf("후보 조회에 1-1반 월 2교시 사회가 있어야 합니다: %d %s", code, raw)
	}

	// 2. 다른 교사를 보강 교사로 지정한 일반 교사 신청은 403
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokMth, body("t08", nil)); code != http.StatusForbidden {
		t.Fatalf("본인이 관련 없는 수업 대체 보강 신청은 403이어야 합니다: %d %s", code, raw)
	}

	// 3. 보강 교사 본인 신청: 보낸 동의 값·상대 교사는 무시되고 서버가 원수업 교사를 동의 대상으로 지정
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokMth, body("t07", map[string]interface{}{
		"partnerAgreed": true, "partnerId": "t09", "autoApprove": true,
	}))
	var saved protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &saved)
	if code != http.StatusOK || saved.Status != protocol.StatusStaging || saved.PartnerID != "t05" || saved.PartnerAgreed ||
		saved.SourceCell.Subject != "사회" || saved.RequesterID != "t07" {
		t.Fatalf("수업 대체형 보강 신청 결과가 서버 기준이어야 합니다: %d %s", code, raw)
	}

	// 4. 상대 교사 동의 → 일과계 승인: 여유 확인 없으면 409, 있으면 반영
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokDonor, map[string]interface{}{"requestId": saved.ID, "agreed": true}); code != http.StatusOK {
		t.Fatalf("내어주는 교사 동의 실패: %d %s", code, raw)
	}
	commit := map[string]interface{}{"requestId": saved.ID, "approve": true}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tokAdmin, commit); code != http.StatusConflict {
		t.Fatalf("여유 확인 없는 승인은 409여야 합니다: %d %s", code, raw)
	}
	commit["donorSurplusConfirmed"], commit["donorSurplusNote"] = true, "사회 학기 말 예상 여유 확인"
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tokAdmin, commit)
	var ok protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &ok)
	if code != http.StatusOK || ok.Status != protocol.StatusApproved || ok.DonorSurplus == nil || ok.DonorSurplus.Basis != "MANUAL" {
		t.Fatalf("수업 대체형 보강 승인 실패: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/cells?weekStart="+mon, tokMth, nil)
	var week []protocol.TimetableCell
	_ = json.Unmarshal(raw, &week)
	n := 0
	for _, c := range week {
		if c.LessonDate == mon && c.ClassName == "1-1" && c.Period == 2 {
			n++
			if c.Subject != "수학" || c.TeacherID != "t07" || !strings.Contains(c.ChangeNote, "수업대체 보강") {
				t.Fatalf("주차 시간표 원수업 자리가 보강으로 바뀌어야 합니다: %+v", c)
			}
		}
	}
	if code != http.StatusOK || n != 1 {
		t.Fatalf("주차 시간표에 1-1반 월 2교시가 1건이어야 합니다: %d n=%d", code, n)
	}

	// 5. 일과계 즉시 반영도 여유 확인이 없으면 409이고 신청은 남지 않음
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
		"id": "req-mr-api-auto", "requestType": "MAKEUP_CLASS", "makeupMode": "REPLACE_LESSON", "targetDate": mon,
		"requesterId": "t02", "requesterName": "이수업", "autoApprove": true, "partnerAgreed": true,
		"targetCell": map[string]interface{}{"className": "1-1", "period": 6, "subject": "수학", "teacherId": "t07"},
	})
	if code != http.StatusConflict {
		t.Fatalf("여유 확인 없는 즉시 반영은 409여야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokAdmin, nil)
	if code != http.StatusOK || strings.Contains(string(raw), "req-mr-api-auto") {
		t.Fatalf("거부된 즉시 반영 신청은 남지 않아야 합니다: %d", code)
	}
}
