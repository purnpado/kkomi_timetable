package api_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"kkomi-timetable/server/internal/api"
	"kkomi-timetable/server/internal/database"
)

func TestDemoFeedbackLifecycleAndBackupPreservation(t *testing.T) {
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	app, handler := newTestServerApp(t)

	// 기준 백업 먼저 생성 (피드백 등록 전 상태)
	backupFullPath, err := app.Store.ExportEncryptedBackup("before_feedback")
	if err != nil {
		t.Fatalf("기준 백업 생성 실패: %v", err)
	}
	backupFile := filepath.Base(backupFullPath)

	// 1. 체험자 피드백 제출 성공
	postBody := `{"category":"FEATURE","schoolLevel":"MIDDLE","nickname":"교무부장","contact":"test@school.kr","message":"자유학기제 자습감독 기능이 아주 유용합니다!","pageTab":"internal-exam","pageLabel":"교내 시험감독"}`
	req := httptest.NewRequest(http.MethodPost, "/api/demo-feedback", bytes.NewBufferString(postBody))
	req.RemoteAddr = "203.0.113.10:50001"
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("피드백 제출 실패: code=%d body=%s", rec.Code, rec.Body.String())
	}
	var created api.DemoFeedbackItem
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if created.ID == "" || created.Status != "NEW" {
		t.Fatalf("생성된 피드백 상태가 올바르지 않습니다: %+v", created)
	}

	// 2. 동일 IP 연속 제출 스팸 차단(429) 확인
	reqDup := httptest.NewRequest(http.MethodPost, "/api/demo-feedback", bytes.NewBufferString(postBody))
	reqDup.RemoteAddr = "203.0.113.10:50002"
	recDup := httptest.NewRecorder()
	handler.ServeHTTP(recDup, reqDup)
	if recDup.Code != http.StatusTooManyRequests {
		t.Fatalf("연속 제출 쿨타임 차단이 동작해야 합니다: got %d", recDup.Code)
	}

	// 3. 피드백 등록 이전 스냅샷으로 복원해도 피드백은 영구 보존되어야 함
	if _, _, err := app.Store.RestoreEncryptedBackup(backupFile); err != nil {
		t.Fatalf("스냅샷 복원 실패: %v", err)
	}
	saved, err := database.LoadCollection[api.DemoFeedbackItem](app.Store, "demo_feedbacks")
	if err != nil || len(saved) != 1 || saved[0].ID != created.ID {
		t.Fatalf("스냅샷 복원 후에도 피드백이 보존되어야 합니다: len=%d err=%v", len(saved), err)
	}

	// 4. 학교 최고관리자(kim)는 공개 데모 모드에서 피드백함 조회 불가(403)
	kimTok := loginForToken(t, handler, "kim", "1234")
	codeKim, _ := doRecorderReq(t, handler, http.MethodGet, "/api/demo-feedback", kimTok, nil)
	if codeKim != http.StatusForbidden {
		t.Fatalf("공개 데모 모드에서 일반 최고관리자(kim)는 피드백함 조회가 차단되어야 합니다: got %d", codeKim)
	}

	// 5. 시스템 절대관리자(admin)는 조회·상태 변경·삭제 가능
	adminTok := loginForToken(t, handler, "admin", "1234")
	codeGet, bodyGet := doRecorderReq(t, handler, http.MethodGet, "/api/demo-feedback", adminTok, nil)
	if codeGet != http.StatusOK {
		t.Fatalf("절대관리자 피드백함 조회 실패: code=%d body=%s", codeGet, string(bodyGet))
	}

	codePatch, bodyPatch := doRecorderReq(t, handler, http.MethodPatch, "/api/demo-feedback", adminTok, map[string]string{
		"id":        created.ID,
		"status":    "DONE",
		"adminNote": "v0.2.1-rc.7 반영 완료",
	})
	if codePatch != http.StatusOK {
		t.Fatalf("피드백 상태 변경 실패: code=%d body=%s", codePatch, string(bodyPatch))
	}

	codeDel, bodyDel := doRecorderReq(t, handler, http.MethodDelete, "/api/demo-feedback?id="+created.ID, adminTok, nil)
	if codeDel != http.StatusOK {
		t.Fatalf("피드백 삭제 실패: code=%d body=%s", codeDel, string(bodyDel))
	}
}
