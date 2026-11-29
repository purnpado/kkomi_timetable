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

	// 5. 시스템 절대관리자(purnpadosori)는 조회·상태 변경·삭제 가능
	adminTok := loginForToken(t, handler, "purnpadosori", "1234")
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

func TestDemoFeedbackTelegramNotificationAndTestEndpoint(t *testing.T) {
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	var receivedChatID, receivedText string
	mockTG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]interface{}
		_ = json.NewDecoder(r.Body).Decode(&body)
		receivedChatID, _ = body["chat_id"].(string)
		receivedText, _ = body["text"].(string)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":1}}`))
	}))
	defer mockTG.Close()

	prevBase := api.TelegramAPIBase
	api.TelegramAPIBase = mockTG.URL
	defer func() { api.TelegramAPIBase = prevBase }()

	_, handler := newTestServerApp(t)
	adminTok := loginForToken(t, handler, "purnpadosori", "1234")

	// 1. 텔레그램 설정 저장 (토큰 원문 비노출 검증)
	codeCfg, bodyCfg := doRecorderReq(t, handler, http.MethodPost, "/api/demo-feedback/config", adminTok, map[string]interface{}{
		"telegramEnabled":  true,
		"telegramBotToken": "123456:SECRET_TEST_TOKEN",
		"telegramChatId":   "987654321",
	})
	if codeCfg != http.StatusOK {
		t.Fatalf("텔레그램 설정 저장 실패: code=%d body=%s", codeCfg, string(bodyCfg))
	}
	if bytes.Contains(bodyCfg, []byte("SECRET_TEST_TOKEN")) {
		t.Fatalf("응답에 텔레그램 봇 토큰 원문이 노출되면 안 됩니다: %s", string(bodyCfg))
	}

	// 2. 테스트 발송 API 검증
	codeTest, bodyTest := doRecorderReq(t, handler, http.MethodPost, "/api/demo-feedback/telegram-test", adminTok, nil)
	if codeTest != http.StatusOK {
		t.Fatalf("텔레그램 테스트 발송 실패: code=%d body=%s", codeTest, string(bodyTest))
	}
	if receivedChatID != "987654321" || receivedText == "" {
		t.Fatalf("텔레그램 테스트 메시지 내용 불일치: chat=%s text=%s", receivedChatID, receivedText)
	}

	// 3. 피드백 접수 시 텔레그램 실시간 전달 검증
	receivedText = ""
	postBody := `{"category":"BUG","schoolLevel":"HIGH","nickname":"일과계","message":"시간표 편성 화면이 훨씬 깔끔해졌습니다!","pageTab":"timetable-planning","pageLabel":"시간표 편성"}`
	req := httptest.NewRequest(http.MethodPost, "/api/demo-feedback", bytes.NewBufferString(postBody))
	req.RemoteAddr = "203.0.113.55:50011"
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("피드백 제출 실패: code=%d body=%s", rec.Code, rec.Body.String())
	}
	var item api.DemoFeedbackItem
	_ = json.Unmarshal(rec.Body.Bytes(), &item)
	if !item.TelegramSent {
		t.Fatalf("텔레그램 전송 성공 플래그가 true여야 합니다: %+v", item)
	}
	if !bytes.Contains([]byte(receivedText), []byte("오류 제보")) || !bytes.Contains([]byte(receivedText), []byte("시간표 편성")) {
		t.Fatalf("텔레그램 본문에 피드백 내용이 포함되어야 합니다: %s", receivedText)
	}
}

func TestDemoResetPreservesSystemAdminPassword(t *testing.T) {
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	app, handler := newTestServerApp(t)

	// 1. 공개 체험 모드에서 절대관리자(purnpadosori) 비밀번호를 임의의 새 비밀번호로 변경
	adminTok, _ := loginRawToken(t, handler, "purnpadosori", "1234")
	codePw, bodyPw := doRecorderReq(t, handler, http.MethodPost, "/api/auth/change-password", adminTok, map[string]string{
		"currentPassword": "1234",
		"newPassword":     "MySecretAdmin#2026",
	})
	if codePw != http.StatusOK {
		t.Fatalf("절대관리자 비밀번호 변경 실패: code=%d body=%s", codePw, string(bodyPw))
	}

	// 1-2. Gitea 토큰(system_config/update_source) 저장 후 스냅샷 복원·초기화에서도 보존되는지 검증
	if err := app.Store.SaveRecord("system_config", "update_source", map[string]string{
		"provider":   "gitea",
		"giteaToken": "test-gitea-secret-token-999",
	}); err != nil {
		t.Fatalf("Gitea 토큰 저장 실패: %v", err)
	}
	bakPath, err := app.Store.ExportEncryptedBackup("golden_test")
	if err != nil {
		t.Fatalf("테스트 백업 생성 실패: %v", err)
	}
	if _, _, err := app.Store.RestoreEncryptedBackup(filepath.Base(bakPath)); err != nil {
		t.Fatalf("백업 복원 실패: %v", err)
	}

	// 2. 체험 데이터 초기화(DEMO_SEED_RESET) 실행
	if _, err := app.Store.ResetSystem(database.ResetModeDemoSeed); err != nil {
		t.Fatalf("체험 데이터 초기화 실패: %v", err)
	}

	// 2-2. Gitea 토큰이 그대로 보존되어 있어야 함
	savedCfg, err := database.LoadRecord[map[string]string](app.Store, "system_config", "update_source")
	if err != nil || savedCfg == nil || (*savedCfg)["giteaToken"] != "test-gitea-secret-token-999" {
		t.Fatalf("체험 데이터 초기화·복원 후 Gitea 토큰이 유실되었습니다: %+v, err=%v", savedCfg, err)
	}

	// 3. 기존 초기 비밀번호(1234)로는 로그인 불가, 변경된 비밀번호로만 로그인 성공해야 함
	codeOld, _ := doRecorderReq(t, handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"username": "purnpadosori",
		"password": "1234",
	})
	if codeOld == http.StatusOK {
		t.Fatalf("체험 데이터 초기화 후 절대관리자 비밀번호가 1234로 되돌아가면 안 됩니다")
	}
	codeNew, bodyNew := doRecorderReq(t, handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"username": "purnpadosori",
		"password": "MySecretAdmin#2026",
	})
	if codeNew != http.StatusOK {
		t.Fatalf("체험 데이터 초기화 후 변경된 절대관리자 비밀번호가 유지되어야 합니다: code=%d body=%s", codeNew, string(bodyNew))
	}

	// 4. 공개 체험 서버에서는 전체 초기화(FULL_FACTORY_RESET)에서도 절대관리자 비밀번호가 1234로 풀리지 않고 유지되어야 함
	if _, err := app.Store.ResetSystem(database.ResetModeFullFactory); err != nil {
		t.Fatalf("전체 초기화 실패: %v", err)
	}
	codeFullOld, _ := doRecorderReq(t, handler, http.MethodPost, "/api/auth/login", "", map[string]string{
		"username": "purnpadosori",
		"password": "1234",
	})
	if codeFullOld == http.StatusOK {
		t.Fatalf("데모 서버 전체 초기화 후 절대관리자 비밀번호가 1234로 초기화되면 안 됩니다")
	}
	adminTok2 := loginForToken(t, handler, "purnpadosori", "MySecretAdmin#2026")

	// 5. 백업 수동 삭제 API 검증 (일반 백업 삭제 성공 + demo_golden.kbackup 보호)
	codeDelGolden, _ := doRecorderReq(t, handler, http.MethodDelete, "/api/system/backups?fileName=demo_golden.kbackup", adminTok2, nil)
	if codeDelGolden == http.StatusOK {
		t.Fatalf("기준 스냅샷(demo_golden.kbackup)은 삭제가 거부되어야 합니다")
	}
	codeDelOk, bodyDelOk := doRecorderReq(t, handler, http.MethodDelete, "/api/system/backups?fileName="+filepath.Base(bakPath), adminTok2, nil)
	if codeDelOk != http.StatusOK {
		t.Fatalf("수동 백업 삭제 실패: code=%d body=%s", codeDelOk, string(bodyDelOk))
	}
}
