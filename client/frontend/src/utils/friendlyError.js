// API·네트워크·서버 내부 오류를 비개발자(교사)에게 안전한 일반 안내 문구로 변환합니다.
// DB 오류, SQL, 타임아웃, 스택, 영문 네트워크 원문 등은 화면에 직접 노출하지 않습니다.

const TECHNICAL_ERROR_PATTERNS = [
  /failed to fetch/i,
  /load failed/i,
  /networkerror/i,
  /network request failed/i,
  /err_/i,
  /econnrefused/i,
  /etimedout/i,
  /dial tcp/i,
  /connection refused/i,
  /unexpected token/i,
  /syntaxerror/i,
  /typeerror/i,
  /referenceerror/i,
  /internal server error/i,
  /bad gateway/i,
  /service unavailable/i,
  /gateway timeout/i,
  /context deadline/i,
  /\bsql\b/i,
  /mariadb|mysql|sqlite/i,
  /\bdb\b/i,
  /timeout/i,
  /\beof\b/i,
  /panic:/i,
  /요청 오류\s*\(5\d\d\)/,
  /http\s*5\d\d/i,
];

// isTechnicalErrorMessage는 원문 오류 메시지가 서버·DB·네트워크 내부 문구인지 판별합니다.
export function isTechnicalErrorMessage(message) {
  const text = String(message || "").trim();
  if (!text) return true;
  if (TECHNICAL_ERROR_PATTERNS.some((re) => re.test(text))) return true;
  // 한글이 전혀 없는 영문/기호 위주 메시지는 내부 오류로 간주합니다.
  if (!/[가-힣]/.test(text)) return true;
  return false;
}

// toFriendlyApiError는 API 오류 객체 또는 문자열을 사용자 친화적인 일반 안내 문구로 반환합니다.
export function toFriendlyApiError(
  errOrMessage,
  fallback = "요청을 처리하지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요."
) {
  const status = Number(errOrMessage?.status || 0);
  const raw =
    typeof errOrMessage === "string"
      ? errOrMessage.trim()
      : String(errOrMessage?.message || "").trim();

  if (status >= 500) {
    return fallback;
  }
  if (!raw || isTechnicalErrorMessage(raw)) {
    return fallback;
  }
  return raw;
}
