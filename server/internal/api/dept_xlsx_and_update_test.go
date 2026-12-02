package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

func uploadXLSXReq(t *testing.T, h http.Handler, path, token, fieldName, fileName string, fileBytes []byte, extraFields map[string]string) (int, []byte) {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	for k, v := range extraFields {
		if err := mw.WriteField(k, v); err != nil {
			t.Fatalf("필드 쓰기 실패: %v", err)
		}
	}
	fw, err := mw.CreateFormFile(fieldName, fileName)
	if err != nil {
		t.Fatalf("폼 파일 생성 실패: %v", err)
	}
	if _, err := fw.Write(fileBytes); err != nil {
		t.Fatalf("파일 바이트 쓰기 실패: %v", err)
	}
	_ = mw.Close()

	req := httptest.NewRequest(http.MethodPost, path, &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	res := rec.Result()
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, raw
}

func TestDeptLoadTemplateMultiSheetAndReplaceSubject(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")
	tokT06 := loginForToken(t, h, "t06", "1234")

	// 1. 과목별 배포용 빈 양식 다운로드 (.xlsx) 및 다중 시트 검증
	code, tplXLSX := doRecorderReq(t, h, http.MethodGet, "/api/export/xlsx?kind=loads-template", tokAdmin, nil)
	if code != http.StatusOK || len(tplXLSX) < 500 {
		t.Fatalf("과목별 배포 양식 다운로드 실패: status=%d, size=%d", code, len(tplXLSX))
	}
	xf, err := excelize.OpenReader(bytes.NewReader(tplXLSX))
	if err != nil {
		t.Fatalf("배포 양식 엑셀 파싱 실패: %v", err)
	}
	sheets := xf.GetSheetList()
	if len(sheets) < 2 || sheets[0] != "00_작성안내" {
		t.Fatalf("다중 시트 구조 불일치: %v", sheets)
	}
	_ = xf.Close()

	// 2. 배포용 A4 가로 인쇄 HTML 검증
	code, printHTML := doRecorderReq(t, h, http.MethodGet, "/api/export/print?kind=dept-loads-template&subject=%EA%B5%AD%EC%96%B4", tokAdmin, nil)
	if code != http.StatusOK || !strings.Contains(string(printHTML), "교과협의회 확인 서명") {
		t.Fatalf("배포 인쇄 HTML 검증 실패: status=%d", code)
	}

	// 3. 교사 2명 확보 및 다중 시트 업로드 (국어과 + 수학과)
	code, rawT1 := doRecorderReq(t, h, http.MethodPost, "/api/teachers", tokAdmin, map[string]interface{}{
		"teacher": map[string]interface{}{
			"id": "t-dept-kor", "username": "deptkor", "name": "김국어신규", "subject": "국어", "position": "평교사",
		},
		"password": "1234",
	})
	if code != http.StatusOK && code != http.StatusCreated {
		t.Fatalf("국어 테스트 교사 생성 실패: %d, body=%s", code, string(rawT1))
	}
	code, rawT2 := doRecorderReq(t, h, http.MethodPost, "/api/teachers", tokAdmin, map[string]interface{}{
		"teacher": map[string]interface{}{
			"id": "t-dept-math", "username": "deptmath", "name": "이수학테스트", "subject": "수학", "position": "평교사",
		},
		"password": "1234",
	})
	if code != http.StatusOK && code != http.StatusCreated {
		t.Fatalf("수학 테스트 교사 생성 실패: %d, body=%s", code, string(rawT2))
	}

	f := excelize.NewFile()
	_ = f.SetSheetName("Sheet1", "00_작성안내")
	_ = f.SetCellValue("00_작성안내", "A1", "작성 안내")

	writeSubjSheet := func(sheetName, subj, teacherName string, hours11 int) {
		_, _ = f.NewSheet(sheetName)
		_ = f.SetCellValue(sheetName, "A1", "교과협의회 시수 배당표")
		headers := []interface{}{"순", "학년", "정식과목명", "단축과목명", "교사명", "교과교실", "연속시수", "동시그룹", "1-1", "계"}
		for c, val := range headers {
			cell, _ := excelize.CoordinatesToCellName(c+1, 2)
			_ = f.SetCellValue(sheetName, cell, val)
		}
		row := []interface{}{1, 1, subj, subj, teacherName, "", 1, "", hours11, hours11}
		for c, val := range row {
			cell, _ := excelize.CoordinatesToCellName(c+1, 3)
			_ = f.SetCellValue(sheetName, cell, val)
		}
		_ = f.SetCellValue(sheetName, "C4", "[검증] 학급별 배당 합계")
	}
	writeSubjSheet("국어과", "국어", "강국어", 4)
	writeSubjSheet("수학과", "수학", "이수학테스트", 4)

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatalf("다중 시트 엑셀 작성 실패: %v", err)
	}
	_ = f.Close()

	code, raw := uploadXLSXReq(t, h, "/api/timetable/import-loads-xlsx", tokAdmin, "file", "dept_all.xlsx", buf.Bytes(), map[string]string{"replaceSubject": "1"})
	if code != http.StatusOK {
		t.Fatalf("다중 시트 업로드 실패: status=%d, body=%s", code, string(raw))
	}

	// 4. 국어과만 김국어신규로 교체 업로드 -> 강국어 기존 국어 행은 제거되고 수학과는 보존되는지 확인
	f2 := excelize.NewFile()
	_ = f2.SetSheetName("Sheet1", "국어과")
	headers := []interface{}{"순", "학년", "정식과목명", "단축과목명", "교사명", "교과교실", "연속시수", "동시그룹", "1-1", "계"}
	for c, val := range headers {
		cell, _ := excelize.CoordinatesToCellName(c+1, 1)
		_ = f2.SetCellValue("국어과", cell, val)
	}
	for c, val := range []interface{}{1, 1, "국어", "국어", "김국어신규", "", 1, "", 4, 4} {
		cell, _ := excelize.CoordinatesToCellName(c+1, 2)
		_ = f2.SetCellValue("국어과", cell, val)
	}
	var buf2 bytes.Buffer
	_ = f2.Write(&buf2)
	_ = f2.Close()

	code, raw = uploadXLSXReq(t, h, "/api/timetable/import-loads-xlsx", tokAdmin, "file", "kor_only.xlsx", buf2.Bytes(), map[string]string{"replaceSubject": "1"})
	if code != http.StatusOK {
		t.Fatalf("교과 교체 업로드 실패: status=%d, body=%s", code, string(raw))
	}

	code, loadsRaw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/loads", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("시수표 조회 실패: %d", code)
	}
	var loadsResp struct {
		Loads []protocol.TeachingLoad `json:"loads"`
	}
	_ = json.Unmarshal(loadsRaw, &loadsResp)
	var hasOldKor, hasNewKor, hasMath bool
	for _, ld := range loadsResp.Loads {
		if ld.Subject == "국어" && ld.TeacherName == "강국어" {
			hasOldKor = true
		}
		if ld.Subject == "국어" && ld.TeacherName == "김국어신규" {
			hasNewKor = true
		}
		if ld.Subject == "수학" && ld.TeacherName == "이수학테스트" {
			hasMath = true
		}
	}
	if hasOldKor || !hasNewKor || !hasMath {
		t.Fatalf("교과 교체 결과 오류 (oldKor=%v, newKor=%v, math=%v)", hasOldKor, hasNewKor, hasMath)
	}

	// 5. 일반 교사(t06) 업로드 시 교과 제출(SUBMITTED)로 자동 등록 검증
	code, subRaw := uploadXLSXReq(t, h, "/api/timetable/import-loads-xlsx", tokT06, "file", "teacher_sub.xlsx", buf2.Bytes(), nil)
	if code != http.StatusOK || !strings.Contains(string(subRaw), `"mode":"SUBMITTED"`) {
		t.Fatalf("일반 교사 엑셀 제출 연동 실패: status=%d, body=%s", code, string(subRaw))
	}
}

func TestUpdateChannelConfigSwitchAndMasking(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")

	// 1. 일반 학교 배포판(기본): GitHub 공개 채널 기본 + 사내 Gitea 주소 미노출 검증
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/system/update-config", tokAdmin, nil)
	if code != http.StatusOK || !strings.Contains(string(raw), `"provider":"github"`) || strings.Contains(string(raw), "gitea.gguk.link") {
		t.Fatalf("기본 업데이트 채널(GitHub 공개/Gitea 숨김) 조회 실패: status=%d, body=%s", code, string(raw))
	}

	// 2. 내부 프리뷰 플래그 활성화 시 Gitea 전환 및 토큰 마스킹 검증
	t.Setenv("KKOMI_ENABLE_GITEA", "1")
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/system/update-config", tokAdmin, map[string]interface{}{
		"provider":          "gitea",
		"includePrerelease": false,
		"authToken":         "super-secret-token-value",
	})
	if code != http.StatusOK {
		t.Fatalf("업데이트 채널 전환 실패: status=%d, body=%s", code, string(raw))
	}
	s := string(raw)
	if strings.Contains(s, "super-secret-token-value") || !strings.Contains(s, `"provider":"gitea"`) || !strings.Contains(s, `"hasAuthToken":true`) {
		t.Fatalf("업데이트 설정 저장/토큰 마스킹 오류: %s", s)
	}
}
