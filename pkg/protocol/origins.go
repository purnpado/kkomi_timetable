package protocol

import (
	"os"
	"strings"
)

const DefaultDemoAllowedOrigin = "https://time.gguk.link"

// IsPublicDemoMode는 공개 웹 체험 모드(KKOMI_PUBLIC_DEMO=1 또는 true) 여부를 반환합니다.
func IsPublicDemoMode() bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("KKOMI_PUBLIC_DEMO")))
	return v == "1" || v == "true"
}

// AllowedDemoOrigins는 공개 체험 모드에서 허용할 Origin 목록을 반환합니다.
// 환경변수 KKOMI_ALLOWED_ORIGINS(쉼표 구분)가 비어 있으면 기본값(https://time.gguk.link)을 사용합니다.
func AllowedDemoOrigins() []string {
	raw := strings.TrimSpace(os.Getenv("KKOMI_ALLOWED_ORIGINS"))
	if raw == "" {
		return []string{DefaultDemoAllowedOrigin}
	}
	var list []string
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimRight(strings.TrimSpace(part), "/"); trimmed != "" {
			list = append(list, trimmed)
		}
	}
	if len(list) == 0 {
		return []string{DefaultDemoAllowedOrigin}
	}
	return list
}

// IsAllowedDemoOrigin은 주어진 Origin 헤더가 공개 체험 모드 허용 목록에 포함되는지 확인합니다.
func IsAllowedDemoOrigin(origin string) bool {
	norm := strings.TrimRight(strings.TrimSpace(origin), "/")
	if norm == "" {
		return false
	}
	for _, allowed := range AllowedDemoOrigins() {
		if strings.EqualFold(norm, allowed) {
			return true
		}
	}
	return false
}
