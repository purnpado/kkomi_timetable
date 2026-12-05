package ws

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCheckWSOrigin_LanAndDemoModes(t *testing.T) {
	// 1. 학교 내부망 모드: 임의 Origin 허용
	t.Setenv("KKOMI_PUBLIC_DEMO", "")
	t.Setenv("KKOMI_ALLOWED_ORIGINS", "")
	lanReq := httptest.NewRequest(http.MethodGet, "/ws", nil)
	lanReq.Header.Set("Origin", "http://192.168.1.20:8080")
	if !checkWSOrigin(lanReq) {
		t.Fatalf("LAN 모드에서는 내부망 출처 WebSocket 접속이 허용되어야 합니다")
	}

	// 2. 공개 체험 모드: 기본 허용 출처(https://time.gguk.link)만 허용
	t.Setenv("KKOMI_PUBLIC_DEMO", "1")
	okReq := httptest.NewRequest(http.MethodGet, "/ws", nil)
	okReq.Header.Set("Origin", "https://time.gguk.link")
	if !checkWSOrigin(okReq) {
		t.Fatalf("체험 모드 기본 출처 WebSocket 접속이 허용되어야 합니다")
	}

	badReq := httptest.NewRequest(http.MethodGet, "/ws", nil)
	badReq.Header.Set("Origin", "https://evil.example")
	if checkWSOrigin(badReq) {
		t.Fatalf("체험 모드에서 미허용 외부 출처 WebSocket 접속은 차단되어야 합니다")
	}

	// 3. Origin 헤더가 없는 동일 출처/네이티브 클라이언트 허용
	noOriginReq := httptest.NewRequest(http.MethodGet, "/ws", nil)
	if !checkWSOrigin(noOriginReq) {
		t.Fatalf("Origin이 비어 있는 동일 출처/네이티브 요청은 허용되어야 합니다")
	}

	// 4. KKOMI_ALLOWED_ORIGINS 커스텀 목록 허용
	t.Setenv("KKOMI_ALLOWED_ORIGINS", "https://time.gguk.link,https://alt.gguk.link/")
	altReq := httptest.NewRequest(http.MethodGet, "/ws", nil)
	altReq.Header.Set("Origin", "https://alt.gguk.link")
	if !checkWSOrigin(altReq) {
		t.Fatalf("KKOMI_ALLOWED_ORIGINS에 포함된 출처는 허용되어야 합니다")
	}
}
