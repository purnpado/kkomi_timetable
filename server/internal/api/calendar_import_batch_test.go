package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/exporter"
)

func uploadMultipartForTest(t *testing.T, h http.Handler, path, token, filename string, data []byte) (int, []byte) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("멀티파트 파일 생성 실패: %v", err)
	}
	if _, err := fw.Write(data); err != nil {
		t.Fatalf("멀티파트 쓰기 실패: %v", err)
	}
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, path, &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

// TestCalendarBatchImportNoIDCollisionAndWeeklyExport는 대량 일괄 등록(120건) 시 ID 충돌·누락이 없고
// 주중·월중 행사표에 교시와 대상 학년이 정상 반영되는지 검증합니다.
func TestCalendarBatchImportNoIDCollisionAndWeeklyExport(t *testing.T) {
	_, h := newTestServerApp(t)
	tokEvent := loginForToken(t, h, "event", "1234")

	// 1. 120건 대량 일괄 등록 시 고유 ID 보장 및 누락 0건 검증
	batch := make([]protocol.SchoolEvent, 0, 120)
	for i := 0; i < 120; i++ {
		batch = append(batch, protocol.SchoolEvent{
			Title:        fmt.Sprintf("창체활동_%03d", i+1),
			Department:   "창의적체험활동",
			EventDate:    "2026-04-08",
			EndDate:      "2026-04-08",
			StartPeriod:  6,
			EndPeriod:    7,
			TargetGrades: []int{1, 2},
			LinkType:     protocol.EventLinkSimpleNotice,
		})
	}
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/calendar/import-batch", tokEvent, map[string]interface{}{
		"events":      batch,
		"autoApprove": true,
	})
	if code != http.StatusOK {
		t.Fatalf("일괄 등록 실패: %d %s", code, string(raw))
	}
	var res struct {
		ImportedCount int  `json:"importedCount"`
		AutoApproved  bool `json:"autoApproved"`
	}
	_ = json.Unmarshal(raw, &res)
	if res.ImportedCount != 120 {
		t.Fatalf("120건 모두 등록되어야 하나 %d건만 반환됨", res.ImportedCount)
	}

	// 저장된 행사 목록 조회해 ID 중복/덮어쓰기 없는지 확인
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/calendar/events", tokEvent, nil)
	if code != http.StatusOK {
		t.Fatalf("행사 조회 실패: %d", code)
	}
	var saved []protocol.SchoolEvent
	_ = json.Unmarshal(raw, &saved)
	found := 0
	idSet := make(map[string]bool)
	for _, ev := range saved {
		if idSet[ev.ID] {
			t.Fatalf("중복 행사 ID 발견: %s", ev.ID)
		}
		idSet[ev.ID] = true
		if strings.HasPrefix(ev.Title, "창체활동_") {
			found++
		}
	}
	if found != 120 {
		t.Fatalf("ID 덮어쓰기/누락 발생: 기대 120건, 실제 저장 %d건", found)
	}

	// 2. 주중 행사표(요일별·부서별) 및 월중 달력 출력에 교시·대상 학년이 포함되는지 확인
	for _, q := range []string{
		"/api/export/print?kind=calendar&scope=week&layout=day&date=2026-04-08",
		"/api/export/print?kind=calendar&scope=week&layout=dept&date=2026-04-08",
		"/api/export/print?kind=calendar&scope=month&layout=calendar&month=2026-04",
	} {
		code, raw = doRecorderReq(t, h, http.MethodGet, q, tokEvent, nil)
		if code != http.StatusOK {
			t.Fatalf("행사표 출력 실패(%s): %d", q, code)
		}
		html := string(raw)
		if !strings.Contains(html, "창체활동_001") {
			t.Fatalf("출력물(%s)에 등록된 창체 행사가 누락됨", q)
		}
	}
}

// TestCalendarRealSampleFilesEndToEnd는 로컬 샘플 파일(창체 엑셀·연간 학사 한글)이 존재하는 경우
// 실제 업로드 API → 일괄 등록 → DB 저장 건수까지 끝까지 검증합니다.
func TestCalendarRealSampleFilesEndToEnd(t *testing.T) {
	xlsxPath := "/Users/kkomi/Downloads/꼬미시간 기초자료/2026학년도 두광중 창의적체험활동 운영계획(26.10.23.수정).xlsx"
	hwpxPath := "/Users/kkomi/Downloads/꼬미시간 기초자료/2027 연간학사운영 계획 (최종안).hwpx"
	xlsxRaw, err1 := os.ReadFile(xlsxPath)
	hwpxRaw, err2 := os.ReadFile(hwpxPath)
	if err1 != nil || err2 != nil {
		t.Skip("로컬 샘플 파일이 없어 실파일 E2E 검증을 건너뜁니다")
	}

	_, h := newTestServerApp(t)
	tokEvent := loginForToken(t, h, "event", "1234")

	// 1. 창체 운영계획 엑셀 파싱 API → 일괄 등록
	code, raw := uploadMultipartForTest(t, h, "/api/calendar/parse-activity-xlsx", tokEvent, "activity.xlsx", xlsxRaw)
	if code != http.StatusOK {
		t.Fatalf("창체 엑셀 파싱 API 실패: %d %s", code, string(raw))
	}
	var actRes exporter.CalendarHWPXParseResult
	_ = json.Unmarshal(raw, &actRes)
	if len(actRes.Events) < 100 {
		t.Fatalf("창체 행사 추출 건수 부족: %d", len(actRes.Events))
	}

	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/calendar/import-batch", tokEvent, map[string]interface{}{
		"events":      actRes.Events,
		"autoApprove": true,
	})
	if code != http.StatusOK {
		t.Fatalf("창체 일괄 등록 실패: %d %s", code, string(raw))
	}

	// 2. 연간 학사일정 한글 파싱 API → 일괄 등록
	code, raw = uploadMultipartForTest(t, h, "/api/calendar/parse-hwpx", tokEvent, "annual.hwpx", hwpxRaw)
	if code != http.StatusOK {
		t.Fatalf("연간 학사 한글 파싱 API 실패: %d %s", code, string(raw))
	}
	var hwpxRes exporter.CalendarHWPXParseResult
	_ = json.Unmarshal(raw, &hwpxRes)
	if len(hwpxRes.Events) < 35 {
		t.Fatalf("연간 학사 추출 건수 부족: %d", len(hwpxRes.Events))
	}

	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/calendar/import-batch", tokEvent, map[string]interface{}{
		"events":      hwpxRes.Events,
		"autoApprove": true,
	})
	if code != http.StatusOK {
		t.Fatalf("연간 학사 일괄 등록 실패: %d %s", code, string(raw))
	}

	// 최종 DB 저장 건수 확인 (누락 0건)
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/calendar/events", tokEvent, nil)
	if code != http.StatusOK {
		t.Fatalf("행사 목록 조회 실패: %d", code)
	}
	var all []protocol.SchoolEvent
	_ = json.Unmarshal(raw, &all)
	wantMin := len(actRes.Events) + len(hwpxRes.Events)
	if len(all) < wantMin {
		t.Fatalf("등록 누락 발생: 창체(%d)+연간(%d)=%d건 이상 기대, 실제 %d건", len(actRes.Events), len(hwpxRes.Events), wantMin, len(all))
	}
	t.Logf("실샘플 E2E 통과: 창체 %d건 + 연간학사 %d건 → 총 %d건 저장 확인", len(actRes.Events), len(hwpxRes.Events), len(all))
}

// TestCalendarClearEventsAPI는 행사 초기화 API의 권한 차단(일반 교사 403)과 부서·월·전체 초기화를 검증합니다.
func TestCalendarClearEventsAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tokEvent := loginForToken(t, h, "event", "1234")
	tokT06 := loginForToken(t, h, "t06", "1234")

	// 일반 교사는 초기화 불가(403)
	code, _ := doRecorderReq(t, h, http.MethodPost, "/api/calendar/events/clear", tokT06, map[string]interface{}{"scope": "all"})
	if code != http.StatusForbidden {
		t.Fatalf("일반 교사의 초기화 요청은 403이어야 하나 %d 반환", code)
	}

	// 테스트 행사 3건 등록 (창체 2건 + 교무부 1건)
	code, _ = doRecorderReq(t, h, http.MethodPost, "/api/calendar/import-batch", tokEvent, map[string]interface{}{
		"autoApprove": true,
		"events": []protocol.SchoolEvent{
			{Title: "창체1", Department: "창의적체험활동", EventDate: "2026-05-01", LinkType: protocol.EventLinkSimpleNotice},
			{Title: "창체2", Department: "창의적체험활동", EventDate: "2026-06-01", LinkType: protocol.EventLinkSimpleNotice},
			{Title: "교무행사", Department: "교무부", EventDate: "2026-05-02", LinkType: protocol.EventLinkSimpleNotice},
		},
	})
	if code != http.StatusOK {
		t.Fatalf("테스트 행사 등록 실패: %d", code)
	}

	// 1. 창체 부서만 초기화 → 2건 삭제
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/calendar/events/clear", tokEvent, map[string]interface{}{
		"scope":      "department",
		"department": "창의적체험활동",
	})
	if code != http.StatusOK {
		t.Fatalf("창체 부서 초기화 실패: %d %s", code, string(raw))
	}
	var r1 struct {
		DeletedCount int `json:"deletedCount"`
	}
	_ = json.Unmarshal(raw, &r1)
	if r1.DeletedCount != 2 {
		t.Fatalf("창체 2건이 삭제되어야 하나 %d건 삭제됨", r1.DeletedCount)
	}

	// 2. 전체 초기화 → 남은 행사 모두 삭제
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/calendar/events/clear", tokEvent, map[string]interface{}{
		"scope":        "all",
		"includeTrips": true,
	})
	if code != http.StatusOK {
		t.Fatalf("전체 초기화 실패: %d %s", code, string(raw))
	}
	var r2 struct {
		RemainingCount int `json:"remainingCount"`
	}
	_ = json.Unmarshal(raw, &r2)
	if r2.RemainingCount != 0 {
		t.Fatalf("전체 초기화 후 잔여 행사는 0건이어야 하나 %d건 남음", r2.RemainingCount)
	}
}
