package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
)

func dialTestWS(t *testing.T, srvURL, token string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	wsURL := strings.Replace(srvURL, "http://", "ws://", 1) + "/ws?token=" + token
	return websocket.DefaultDialer.Dial(wsURL, nil)
}

func assertWSClosed(t *testing.T, conn *websocket.Conn, label string) {
	t.Helper()
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	_, _, err := conn.ReadMessage()
	if err == nil {
		t.Fatalf("%s: 활성 WebSocket 연결이 종료되지 않았습니다", label)
	}
}

// TestMustChangePasswordEnforcementAndPublicDemoScope는 초기 비밀번호 변경 전 REST·WebSocket 차단과
// 비밀번호 변경 후 허용, 공개 체험 서버의 관리자/일반 계정 예외 분리를 검증합니다.
func TestMustChangePasswordEnforcementAndPublicDemoScope(t *testing.T) {
	_, h := newTestServerApp(t)
	srv := httptest.NewServer(h)
	defer srv.Close()

	// 1. 초기 비밀번호 미변경 상태에서 업무 API(403) 및 WebSocket(401) 차단
	rawTok, mustChange := loginRawToken(t, h, "t06", "1234")
	if !mustChange {
		t.Fatalf("시드 계정 t06은 mustChangePassword=true여야 합니다")
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", rawTok, nil); code != http.StatusForbidden {
		t.Fatalf("초기 비번 미변경 계정의 /api/dashboard 접근이 403으로 차단되지 않았습니다: got=%d", code)
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/teachers", rawTok, nil); code != http.StatusForbidden {
		t.Fatalf("초기 비번 미변경 계정의 /api/teachers 접근이 403으로 차단되지 않았습니다: got=%d", code)
	}
	if conn, resp, err := dialTestWS(t, srv.URL, rawTok); err == nil {
		_ = conn.Close()
		t.Fatalf("초기 비번 미변경 계정의 WebSocket 연결이 차단되지 않았습니다")
	} else if resp != nil && resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("초기 비번 미변경 WebSocket 차단 코드 오류: got=%d", resp.StatusCode)
	}

	// 2. 비밀번호 변경 허용 후 새 토큰으로 REST·WebSocket 정상 접근
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/auth/change-password", rawTok, map[string]string{
		"currentPassword": "1234",
		"newPassword":     "securePass99",
	})
	if code != http.StatusOK {
		t.Fatalf("초기 비밀번호 변경 실패: status=%d, body=%s", code, string(raw))
	}
	var pwRes struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(raw, &pwRes)
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", pwRes.Token, nil); code != http.StatusOK {
		t.Fatalf("비밀번호 변경 후 /api/dashboard 접근 실패: got=%d", code)
	}
	conn, _, err := dialTestWS(t, srv.URL, pwRes.Token)
	if err != nil {
		t.Fatalf("비밀번호 변경 후 WebSocket 연결 실패: %v", err)
	}
	_ = conn.Close()

	// 3. 초기 비번 미변경 상태에서도 로그아웃은 허용
	rawTok2, _ := loginRawToken(t, h, "event", "1234")
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/auth/logout", rawTok2, nil); code != http.StatusOK {
		t.Fatalf("초기 비번 미변경 계정의 로그아웃이 실패했습니다: got=%d", code)
	}

	// 4. 공개 체험 모드(KKOMI_PUBLIC_DEMO=1): 비밀번호 변경이 잠긴 공용 체험 계정은
	//    로그인 응답부터 mustChangePassword=false로 내려가고 즉시 업무 API 접근을 허용하며,
	//    시스템 절대관리자(admin/최고관리자)는 비번 변경이 가능하므로 변경을 강제합니다.
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	demoTeacherTok, demoTeacherMust := loginRawToken(t, h, "timetable", "1234")
	if demoTeacherMust {
		t.Fatalf("공개 체험 공용 계정은 로그인 시 mustChangePassword=false여야 합니다")
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", demoTeacherTok, nil); code != http.StatusOK {
		t.Fatalf("공개 체험 공용 계정의 /api/dashboard 접근이 허용되어야 합니다: got=%d", code)
	}
	demoAdminTok, demoAdminMust := loginRawToken(t, h, "admin", "1234")
	if !demoAdminMust {
		t.Fatalf("공개 체험 모드에서도 시스템 절대관리자(admin)는 mustChangePassword=true여야 합니다")
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", demoAdminTok, nil); code != http.StatusForbidden {
		t.Fatalf("공개 체험 모드에서도 시스템 절대관리자는 초기 비번 변경이 강제되어야 합니다: got=%d", code)
	}
}

// TestSessionPersistenceAcrossRestartAndWSDisconnect는 B안 정책을 검증합니다:
// - 일반 재시작 시 기존 7일 세션 유지
// - 로그아웃: 해당 세션 + 해당 WS만 종료 (다른 기기 유지), 재시작 후에도 폐기 유지
// - 비밀번호 변경: 해당 계정 전체 세션 + 모든 WS 종료, 재시작 후에도 폐기 유지
// - 백업 복원(재시작 없이 실행): 복원 전·백업 시점 세션 모두 즉시 무효화 + 모든 WS 종료 + 재시작 후에도 부활 불가
func TestSessionPersistenceAcrossRestartAndWSDisconnect(t *testing.T) {
	app, h := newTestServerApp(t)
	srv := httptest.NewServer(h)
	defer srv.Close()

	tokAdmin := loginForToken(t, h, "admin", "1234")
	tokUserA := loginForToken(t, h, "t06", "1234")
	tokUserB := loginForToken(t, h, "t06", "1234") // 동일 계정의 두 번째 기기 세션

	// 두 기기 모두 WebSocket 연결
	wsA, _, err := dialTestWS(t, srv.URL, tokUserA)
	if err != nil {
		t.Fatalf("기기 A WebSocket 연결 실패: %v", err)
	}
	defer wsA.Close()
	wsB, _, err := dialTestWS(t, srv.URL, tokUserB)
	if err != nil {
		t.Fatalf("기기 B WebSocket 연결 실패: %v", err)
	}
	defer wsB.Close()

	// 1. 기기 A 로그아웃 -> 기기 A 토큰·WS만 종료, 기기 B 토큰·WS는 유지
	if code, _ := doRecorderReq(t, h, http.MethodPost, "/api/auth/logout", tokUserA, nil); code != http.StatusOK {
		t.Fatalf("기기 A 로그아웃 실패: %d", code)
	}
	assertWSClosed(t, wsA, "로그아웃된 기기 A")
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", tokUserA, nil); code != http.StatusUnauthorized {
		t.Fatalf("로그아웃된 기기 A 토큰이 무효화되지 않았습니다: %d", code)
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", tokUserB, nil); code != http.StatusOK {
		t.Fatalf("로그아웃하지 않은 기기 B 토큰이 유지되어야 합니다: %d", code)
	}

	// 2. 일반 서버 재시작 시뮬레이션(동일 Store로 새 ServerApp 생성) -> 기기 B는 유지, 로그아웃된 기기 A는 계속 차단
	restartedApp := api.NewServerApp(app.Store, nil)
	defer restartedApp.InternalExam.StopScheduler()
	restartedH := restartedApp.Handler(nil)

	if code, _ := doRecorderReq(t, restartedH, http.MethodGet, "/api/dashboard", tokUserB, nil); code != http.StatusOK {
		t.Fatalf("일반 재시작 후 유효한 7일 세션(기기 B)이 유지되어야 합니다: %d", code)
	}
	if code, _ := doRecorderReq(t, restartedH, http.MethodGet, "/api/dashboard", tokUserA, nil); code != http.StatusUnauthorized {
		t.Fatalf("일반 재시작 후 로그아웃된 토큰(기기 A)이 부활했습니다: %d", code)
	}

	// 3. 비밀번호 변경 -> 해당 계정의 기존 모든 세션 및 활성 WS 즉시 종료 + 재시작 후에도 구 토큰 차단
	tokUserC := loginForToken(t, h, "t06", "1234")
	wsC, _, err := dialTestWS(t, srv.URL, tokUserC)
	if err != nil {
		t.Fatalf("기기 C WebSocket 연결 실패: %v", err)
	}
	defer wsC.Close()

	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/auth/change-password", tokUserB, map[string]string{
		"currentPassword": "testpass1234",
		"newPassword":     "rotatedPass88",
	})
	if code != http.StatusOK {
		t.Fatalf("비밀번호 변경 실패: status=%d, body=%s", code, string(raw))
	}
	assertWSClosed(t, wsB, "비밀번호 변경 전 기기 B")
	assertWSClosed(t, wsC, "비밀번호 변경 전 기기 C")
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", tokUserC, nil); code != http.StatusUnauthorized {
		t.Fatalf("비밀번호 변경 후 타 기기 구 토큰이 무효화되지 않았습니다: %d", code)
	}
	restartedApp2 := api.NewServerApp(app.Store, nil)
	defer restartedApp2.InternalExam.StopScheduler()
	if code, _ := doRecorderReq(t, restartedApp2.Handler(nil), http.MethodGet, "/api/dashboard", tokUserC, nil); code != http.StatusUnauthorized {
		t.Fatalf("재시작 후 비밀번호 변경 전 구 토큰이 부활했습니다: %d", code)
	}

	// 4. 백업 생성 -> 재시작 없이 백업 복원 실행 -> 복원 전 모든 토큰 및 활성 WS 즉시 종료 + 재시작 후에도 부활 불가
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/system/backups", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("백업 생성 실패: status=%d, body=%s", code, string(raw))
	}
	var bkRes struct {
		BackupFile string `json:"backupFile"`
	}
	_ = json.Unmarshal(raw, &bkRes)
	bkName := filepath.Base(bkRes.BackupFile)

	tokBeforeRestore := loginForToken(t, h, "timetable", "1234")
	wsBeforeRestore, _, err := dialTestWS(t, srv.URL, tokBeforeRestore)
	if err != nil {
		t.Fatalf("복원 전 WebSocket 연결 실패: %v", err)
	}
	defer wsBeforeRestore.Close()

	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/system/backups/restore", tokAdmin, map[string]string{
		"fileName": bkName,
	})
	if code != http.StatusOK {
		t.Fatalf("백업 복원 실패: status=%d, body=%s", code, string(raw))
	}
	assertWSClosed(t, wsBeforeRestore, "백업 복원 전 활성 WS")
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", tokBeforeRestore, nil); code != http.StatusUnauthorized {
		t.Fatalf("재시작 없는 백업 복원 직후 기존 토큰이 무효화되지 않았습니다: %d", code)
	}
	if code, _ := doRecorderReq(t, h, http.MethodGet, "/api/dashboard", tokAdmin, nil); code != http.StatusUnauthorized {
		t.Fatalf("백업 복원 직후 관리자 기존 토큰이 무효화되지 않았습니다: %d", code)
	}

	// 복원 이후 서버를 재시작해도 과거 토큰이 부활하지 않는지 검증
	restartedApp3 := api.NewServerApp(app.Store, nil)
	defer restartedApp3.InternalExam.StopScheduler()
	if code, _ := doRecorderReq(t, restartedApp3.Handler(nil), http.MethodGet, "/api/dashboard", tokBeforeRestore, nil); code != http.StatusUnauthorized {
		t.Fatalf("백업 복원 + 재시작 후 과거 토큰이 부활했습니다: %d", code)
	}
}

// TestLoginRateLimitAndForceApproveAuditTransaction은 로그인 시도 제한(429)과
// 미동의 교환 요청 차단 및 일과계 예외 확정(사유 필수 + 동일 트랜잭션 감사 기록)을 검증합니다.
func TestLoginRateLimitAndForceApproveAuditTransaction(t *testing.T) {
	app, h := newTestServerApp(t)

	// 1. 로그인 5회 연속 실패 후 6회째 429 Too Many Requests 차단
	for i := 0; i < 5; i++ {
		code, _ := doRecorderReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]string{
			"username": "t06", "password": "wrong-password",
		})
		if code != http.StatusUnauthorized {
			t.Fatalf("%d회차 실패 응답은 401이어야 합니다: got=%d", i+1, code)
		}
	}
	code, _ := doRecorderReq(t, h, http.MethodPost, "/api/auth/login", "", map[string]string{
		"username": "t06", "password": "1234",
	})
	if code != http.StatusTooManyRequests {
		t.Fatalf("5회 실패 후 6회차 시도가 429로 차단되지 않았습니다: got=%d", code)
	}
	// 다른 계정(timetable)은 영향 없음
	tokTimetable := loginForToken(t, h, "timetable", "1234")
	tokEvent := loginForToken(t, h, "event", "1234")

	// 2. 미동의 교환 요청 등록
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokEvent, map[string]interface{}{
		"requestType":   "SWAP",
		"scope":         "DATE_ONLY",
		"sourceDate":    "2026-11-26",
		"targetDate":    "2026-11-26",
		"partnerId":     "t03",
		"partnerName":   "박평가",
		"partnerAgreed": false,
		"sourceCell":    map[string]interface{}{"id": "c-fa-1", "className": "1-1", "dayOfWeek": 4, "period": 1, "subject": "사회", "teacherId": "t05"},
		"targetCell":    map[string]interface{}{"id": "c-fa-2", "className": "1-1", "dayOfWeek": 4, "period": 2, "subject": "영어", "teacherId": "t03"},
		"reason":        "미동의 예외 확정 검증 요청",
	})
	if code != http.StatusOK {
		t.Fatalf("미동의 요청 등록 실패: status=%d, body=%s", code, string(raw))
	}
	var created protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &created)

	// 2-1. 일반 확정(forceApprove=false) 차단(400)
	code, _ = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tokTimetable, map[string]interface{}{
		"requestId": created.ID,
		"approve":   true,
	})
	if code != http.StatusBadRequest {
		t.Fatalf("미동의 요청 일반 확정이 차단되지 않았습니다: got=%d", code)
	}

	// 2-2. 사유 없는 예외 확정(forceApprove=true, reason="") 차단(400)
	code, _ = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tokTimetable, map[string]interface{}{
		"requestId":          created.ID,
		"approve":            true,
		"forceApprove":       true,
		"forceApproveReason": "   ",
	})
	if code != http.StatusBadRequest {
		t.Fatalf("사유 없는 예외 확정이 차단되지 않았습니다: got=%d", code)
	}

	// 2-3. 사유 포함 예외 확정 성공 + 요청 레코드 및 audit_logs 동일 트랜잭션 기록 확인
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tokTimetable, map[string]interface{}{
		"requestId":          created.ID,
		"approve":            true,
		"forceApprove":       true,
		"forceApproveReason": "교무실 구두 합의 확인 완료",
	})
	if code != http.StatusOK {
		t.Fatalf("사유 포함 예외 확정 실패: status=%d, body=%s", code, string(raw))
	}
	var approved protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &approved)
	if !approved.ForceApproved || approved.ForceApproveReason != "교무실 구두 합의 확인 완료" || approved.ReviewedByID == "" {
		t.Fatalf("예외 확정 필드가 올바르게 저장되지 않았습니다: %+v", approved)
	}

	logs, err := app.Store.ListAuditLogs(30)
	if err != nil {
		t.Fatalf("감사 로그 조회 실패: %v", err)
	}
	foundAudit := false
	for _, lg := range logs {
		if strings.Contains(lg.Title, "[예외 확정]") && strings.Contains(lg.Message, "교무실 구두 합의 확인 완료") {
			foundAudit = true
			break
		}
	}
	if !foundAudit {
		t.Fatalf("예외 확정 감사 로그가 audit_logs에 트랜잭션으로 기록되지 않았습니다")
	}
}
