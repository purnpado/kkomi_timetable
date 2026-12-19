package api_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
)

// TestNEISAndStatsRedactionAndErrors는 /api/timetable/neis와 /api/stats/summary(approvedChanges·heldChanges)가
// 일반 교사에게 비공개 대강 인정 근거·이력, 보강 처리·미실시 정정·개별 취소 사유와 처리자를 변경 목록과 같은 기준으로 숨기고,
// 자료 로딩 실패 때 DB 내부 오류 문구를 드러내지 않는지 실제 MariaDB와 HTTP 경로로 검증합니다.
func TestNEISAndStatsRedactionAndErrors(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	tokEng := loginForToken(t, h, "t08", "1234") // 대강과 무관한 일반 교사

	mon := mondayOf(time.Now()).AddDate(0, 0, 28)
	day := mon.Format("2006-01-02")
	cell := protocol.TimetableCell{ID: "ohred-1", DayOfWeek: 1, Period: 1, ClassName: "9-7", Grade: 9, Subject: "국어", TeacherID: "t06"}
	if err := app.Store.SaveRecord("timetable_cells", cell.ID, cell); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
	secret := func(tag string) string { return "비공개-" + tag }
	credit := &protocol.SubstitutionCreditDecision{Mode: "CREDIT", Credited: true, Overridden: true, Reason: secret("인정사유"), DecidedByID: "t02", DecidedBy: "이수업"}
	history := []protocol.SubstitutionCreditChange{{Stage: "APPROVAL", Mode: "CREDIT", Credited: true, Reason: secret("인정이력"), ChangedByID: "t02", ChangedBy: "이수업"}}
	sub := func(id string, src protocol.TimetableCell) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", Status: protocol.StatusApproved,
			SourceDate: day, TargetDate: day, RequesterID: "t06", RequesterName: "강국어", PartnerID: "t07", PartnerName: "조수학",
			SourceCell: src, CommittedAt: "2026-01-01 09:00:00", CreatedAt: "2026-01-01 09:00:00", Reason: "출장",
			CreditDecision: credit, CreditHistory: history}
	}
	applied := sub("ohred-sub", cell)
	held := sub("ohred-held", protocol.TimetableCell{ClassName: "9-7", Grade: 9, DayOfWeek: 1, Period: 5, Subject: "국어", TeacherID: "t06"}) // 원수업 없음 → 반영 보류
	mk := protocol.TimetableChangeRequest{ID: "ohred-mk", RequestType: "MAKEUP_CLASS", Scope: "DATE_ONLY", Status: protocol.StatusApproved,
		TargetDate: mon.AddDate(0, 0, 1).Format("2006-01-02"), RequesterID: "t06", RequesterName: "강국어", Reason: "보강",
		TargetCell:        protocol.TimetableCell{ClassName: "9-7", Grade: 9, Period: 6, Subject: "국어", TeacherID: "t06"},
		CommittedAt:       "2026-01-02 09:00:00", CreatedAt: "2026-01-02 09:00:00",
		MakeupLinkHistory: []protocol.MakeupLinkDecision{{Reason: secret("보강처리사유")}},
		NotHeldHistory:    []protocol.MakeupNotHeldCorrection{{Action: "RESTORE", Reason: secret("정정사유"), DecidedByID: "t02", DecidedBy: "이수업"}},
		CancelHistory:     []protocol.MakeupCancellation{{Reason: secret("취소사유"), DecidedByID: "t02", DecidedBy: "이수업"}}}
	for _, rq := range []protocol.TimetableChangeRequest{applied, held, mk} {
		if err := app.Store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("요청 저장 실패: %v", err)
		}
	}
	statsURL := "/api/stats/summary?mode=CUSTOM&startDate=" + mon.AddDate(0, 0, -7).Format("2006-01-02") + "&endDate=" + mon.AddDate(0, 0, 14).Format("2006-01-02")

	for _, path := range []string{"/api/timetable/neis", statsURL} {
		code, raw := doRecorderReq(t, h, http.MethodGet, path, tokEng, nil)
		if code != http.StatusOK {
			t.Fatalf("%s 일반 교사 조회 실패: %d %s", path, code, raw)
		}
		if strings.Contains(string(raw), "비공개-") || !strings.Contains(string(raw), "ohred-held") || !strings.Contains(string(raw), "ohred-mk") {
			t.Fatalf("%s: 일반 교사 응답에 비공개 사유가 있거나 항목이 빠졌습니다: %s", path, raw)
		}
		code, raw = doRecorderReq(t, h, http.MethodGet, path, tokAdmin, nil)
		for _, tag := range []string{"인정사유", "인정이력", "보강처리사유", "정정사유", "취소사유"} {
			if code != http.StatusOK || !strings.Contains(string(raw), secret(tag)) {
				t.Fatalf("%s: 일과계에게는 %s가 보여야 합니다: %d %s", path, tag, code, raw)
			}
		}
	}
	// 보류 대강은 통계 heldChanges에 있고(일반 교사에게도 사유는 숨김) 실적에서 빠짐
	code, raw := doRecorderReq(t, h, http.MethodGet, statsURL, tokEng, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"totalHeldChanges":1`) {
		t.Fatalf("보류 대강은 heldChanges로 구분되어야 합니다: %d %s", code, raw)
	}

	// 행사 자료를 읽지 못하면 정상 반영으로 보지 않고 오류, 내부 오류 문구는 숨김
	if err := app.Store.SaveRecord("school_events", "ohred-broken", "깨진 행사 자료"); err != nil {
		t.Fatalf("깨진 자료 저장 실패: %v", err)
	}
	for _, path := range []string{"/api/timetable/neis", statsURL} {
		code, raw := doRecorderReq(t, h, http.MethodGet, path, tokAdmin, nil)
		body := strings.ToLower(string(raw))
		if code != http.StatusInternalServerError || strings.Contains(body, "json") || strings.Contains(body, "unmarshal") || strings.Contains(body, "school_events") {
			t.Fatalf("%s: 로딩 실패는 500 + 일반 안내여야 합니다: %d %s", path, code, raw)
		}
	}
}
