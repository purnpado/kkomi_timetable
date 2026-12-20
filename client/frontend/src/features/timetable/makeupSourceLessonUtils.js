// 미실시로 정정된 수업 대체형 보강의 원수업(내어준 수업) 실시 여부 확인 유틸리티
// 서버 계약(pkg/protocol/models_source_lesson.go, server/internal/modules/timetable/makeup_source_confirm.go)을 따릅니다.

import { isMakeupReplaceRequest } from "./makeupReplaceUtils.js";
import { countReasonChars, MAX_NOT_HELD_REASON_LEN, STATUS_NOT_HELD } from "./makeupNotHeldUtils.js";

export const SOURCE_LESSON_HELD = "HELD";
export const SOURCE_LESSON_NOT_HELD = "NOT_HELD";
export const SOURCE_LESSON_ACTION_CLEAR = "CLEAR";

export const SLOT_NOT_FOUND_WARNING_TEXT =
  "현재 주차 시간표에서 이 원수업 칸을 찾지 못했습니다(이후 시간표 변경 등). 확인 기록은 저장되지만 시간표 칸 표시와 출력 합계는 바뀌지 않으며, 원장 건수에만 반영됩니다.";

export const SOURCE_LESSON_REASON_CHIPS = {
  [SOURCE_LESSON_HELD]: [
    "담당 교사 확인: 원수업 정상 진행",
    "학급 출결·수업 기록 확인: 원수업 실시됨",
  ],
  [SOURCE_LESSON_NOT_HELD]: [
    "담당 교사 확인: 원수업 미실시 (자습 진행)",
    "학급 일정 변동으로 원수업도 진행되지 않음",
  ],
  [SOURCE_LESSON_ACTION_CLEAR]: [
    "확인 기록 오기재로 확인 전 상태로 되돌림",
    "보강 미실시 정정 복원을 위해 원수업 확인 취소",
  ],
};

// isEligibleNotHeldReplaceRequest는 미실시 정정(NOT_HELD)된 수업 대체형 보강인지 판별합니다.
export function isEligibleNotHeldReplaceRequest(req) {
  if (!req || !isMakeupReplaceRequest(req)) return false;
  return String(req.status || "").trim().toUpperCase() === STATUS_NOT_HELD;
}

// normalizeSourceLessonResult는 원수업 확인 결과 문자열을 서버 계약 값("HELD" | "NOT_HELD" | "")으로 정규화합니다.
export function normalizeSourceLessonResult(raw) {
  const val = String(raw || "").trim().toUpperCase();
  if (val === SOURCE_LESSON_HELD || val === SOURCE_LESSON_NOT_HELD) return val;
  return "";
}

// getEffectiveSourceLessonResult는 현재 효력이 있는 원수업 실시 확인 결과를 반환합니다.
// 서버 effectiveSourceLessonResult와 동일하게 NOT_HELD 상태의 수업 대체형 보강일 때만 유효합니다.
export function getEffectiveSourceLessonResult(req) {
  if (!isEligibleNotHeldReplaceRequest(req)) return "";
  return normalizeSourceLessonResult(req?.sourceLessonResult);
}

// hasConfirmedSourceLesson은 원수업 실시 확인 결과(HELD 또는 NOT_HELD)가 기록되어 있는지 반환합니다.
export function hasConfirmedSourceLesson(req) {
  return getEffectiveSourceLessonResult(req) !== "";
}

// getSourceLessonStateMeta는 원수업 실시 확인 결과("", "HELD", "NOT_HELD")의 표시 메타 정보를 반환합니다.
export function getSourceLessonStateMeta(result) {
  const norm = normalizeSourceLessonResult(result);
  if (norm === SOURCE_LESSON_HELD) {
    return {
      result: SOURCE_LESSON_HELD,
      label: "원수업 실시 확인",
      shortLabel: "실시 확인",
      tone: "green",
      symbol: "✓",
      countsAsLesson: true,
      description: "시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 정상 수업으로 셉니다.",
    };
  }
  if (norm === SOURCE_LESSON_NOT_HELD) {
    return {
      result: SOURCE_LESSON_NOT_HELD,
      label: "원수업 미실시 확인",
      shortLabel: "미실시 확인",
      tone: "red",
      symbol: "✕",
      countsAsLesson: false,
      description:
        "시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 실시 수업으로 세지 않습니다. 원장 시수는 설정된 기준에 따라 반영합니다.",
    };
  }
  return {
    result: "",
    label: "원수업 실시 확인 필요",
    shortLabel: "확인 필요",
    tone: "amber",
    symbol: "⚠",
    countsAsLesson: false,
    description:
      "실제 진행 여부가 아직 확인되지 않아 시간표·나이스 일괄 자료·교사별 합계에서 실시 수업으로 세지 않습니다.",
  };
}

// getSourceLessonActionMeta는 원수업 확인 이력 1건의 action(HELD, NOT_HELD, CLEAR) 표시 정보를 반환합니다.
export function getSourceLessonActionMeta(action) {
  const act = String(action || "").trim().toUpperCase();
  if (act === SOURCE_LESSON_HELD) {
    return { action: SOURCE_LESSON_HELD, label: "실시 확인", tone: "green", symbol: "✓" };
  }
  if (act === SOURCE_LESSON_NOT_HELD) {
    return { action: SOURCE_LESSON_NOT_HELD, label: "미실시 확인", tone: "red", symbol: "✕" };
  }
  return { action: SOURCE_LESSON_ACTION_CLEAR, label: "확인 취소", tone: "amber", symbol: "↺" };
}

// getLatestSourceLessonConfirmation은 요청의 가장 최근 원수업 실시 확인 이력을 반환합니다.
export function getLatestSourceLessonConfirmation(req) {
  const history = Array.isArray(req?.sourceLessonHistory) ? req.sourceLessonHistory : [];
  return history.length > 0 ? history[history.length - 1] : null;
}

// getAvailableSourceLessonActions는 현재 확인 결과에서 선택 가능한 서버 허용 action 목록을 반환합니다.
export function getAvailableSourceLessonActions(currentResult = "") {
  const cur = normalizeSourceLessonResult(currentResult);
  if (cur === SOURCE_LESSON_HELD) {
    return [SOURCE_LESSON_NOT_HELD, SOURCE_LESSON_ACTION_CLEAR];
  }
  if (cur === SOURCE_LESSON_NOT_HELD) {
    return [SOURCE_LESSON_HELD, SOURCE_LESSON_ACTION_CLEAR];
  }
  return [SOURCE_LESSON_HELD, SOURCE_LESSON_NOT_HELD];
}

// canConfirmSourceLesson은 현재 사용자와 보강 상태를 기준으로 원수업 실시 확인 가능 여부를 판별합니다.
export function canConfirmSourceLesson(req, isAdmin = false, fallbackResult = "") {
  const history = Array.isArray(req?.sourceLessonHistory) ? req.sourceLessonHistory : [];
  const hasHistory = history.length > 0;
  const currentResult = req ? getEffectiveSourceLessonResult(req) : normalizeSourceLessonResult(fallbackResult);

  if (req && !isEligibleNotHeldReplaceRequest(req)) {
    return {
      canConfirm: false,
      canClear: false,
      currentResult: "",
      availableActions: [],
      hasHistory,
      blockedReason: "미실시로 정정(NOT_HELD)된 수업 대체형 보강만 원수업 실시 여부를 확인할 수 있습니다.",
    };
  }
  if (!isAdmin) {
    return {
      canConfirm: false,
      canClear: false,
      currentResult,
      availableActions: [],
      hasHistory,
      blockedReason: "원수업 실시 여부 확인·변경·취소는 일과계 담당자만 처리할 수 있습니다.",
    };
  }
  const availableActions = getAvailableSourceLessonActions(currentResult);
  return {
    canConfirm: true,
    canClear: currentResult !== "",
    currentResult,
    availableActions,
    hasHistory,
    blockedReason: "",
  };
}

// validateSourceLessonConfirmInput은 POST /api/timetable/requests/makeup-source-lesson 전송 전 입력을 검증합니다.
export function validateSourceLessonConfirmInput({ requestId, result, reason, currentResult = "" }) {
  const id = String(requestId || "").trim();
  const action = String(result || "").trim().toUpperCase();
  const cur = normalizeSourceLessonResult(currentResult);
  const trimmedReason = String(reason || "").trim();
  const charCount = countReasonChars(trimmedReason);

  if (!id) {
    return { valid: false, error: "확인할 보강 신청 ID가 필요합니다.", charCount, action, trimmedReason };
  }
  if (
    action !== SOURCE_LESSON_HELD &&
    action !== SOURCE_LESSON_NOT_HELD &&
    action !== SOURCE_LESSON_ACTION_CLEAR
  ) {
    return { valid: false, error: "확인 결과(HELD, NOT_HELD, CLEAR)를 선택해 주세요.", charCount, action, trimmedReason };
  }
  if (action === SOURCE_LESSON_ACTION_CLEAR && cur === "") {
    return { valid: false, error: "취소할 원수업 확인 기록이 없습니다(이미 확인 필요 상태).", charCount, action, trimmedReason };
  }
  if (action !== SOURCE_LESSON_ACTION_CLEAR && cur === action) {
    return { valid: false, error: "이미 같은 결과로 확인되어 있습니다.", charCount, action, trimmedReason };
  }
  if (!trimmedReason) {
    const label =
      action === SOURCE_LESSON_ACTION_CLEAR
        ? "원수업 확인 취소 사유를 필수로 입력해 주세요."
        : "원수업 실시 확인 사유를 필수로 입력해 주세요.";
    return { valid: false, error: label, charCount, action, trimmedReason };
  }
  if (charCount > MAX_NOT_HELD_REASON_LEN) {
    return {
      valid: false,
      error: `사유는 ${MAX_NOT_HELD_REASON_LEN}자 이하로 입력해 주세요. (현재 ${charCount}자)`,
      charCount,
      action,
      trimmedReason,
    };
  }
  return { valid: true, error: "", charCount, action, trimmedReason };
}

// buildSourceLessonConfirmPayload는 서버 계약(SourceLessonConfirmInput)에 맞는 요청 본문을 생성합니다.
export function buildSourceLessonConfirmPayload({ requestId, result, reason }) {
  return {
    requestId: String(requestId || "").trim(),
    result: String(result || "").trim().toUpperCase(),
    reason: String(reason || "").trim(),
  };
}

// formatSourceLessonConfirmError는 원수업 실시 확인 API 오류(400/403/404/409)를 안내 구조로 변환합니다.
export function formatSourceLessonConfirmError(err, action = SOURCE_LESSON_HELD) {
  const status = Number(err?.status || 0);
  const rawMessage = String(err?.message || "").trim() || "원수업 실시 확인 처리 중 오류가 발생했습니다.";
  const act = String(action || "").trim().toUpperCase();

  if (status === 409) {
    return {
      status,
      isConflict: true,
      title: act === SOURCE_LESSON_ACTION_CLEAR ? "원수업 확인 취소 불가 (상태 충돌)" : "원수업 실시 확인 불가 (상태 충돌)",
      message: rawMessage,
      hint: "보강 상태가 변경되었거나 이미 같은 결과로 처리되었을 수 있습니다. 목록을 새로고침해 최신 상태를 확인해 주세요.",
    };
  }
  if (status === 403) {
    return {
      status,
      isConflict: false,
      title: "권한 없음",
      message: rawMessage,
      hint: "원수업 실시 여부 확인은 일과계 담당자만 처리할 수 있습니다.",
    };
  }
  if (status === 404) {
    return {
      status,
      isConflict: false,
      title: "보강 신청을 찾을 수 없음",
      message: rawMessage,
      hint: "화면을 새로고침해 최신 보강 목록을 확인해 주세요.",
    };
  }
  return {
    status,
    isConflict: false,
    title: act === SOURCE_LESSON_ACTION_CLEAR ? "원수업 확인 취소 실패" : "원수업 실시 확인 실패",
    message: rawMessage,
    hint: "",
  };
}

// summarizeSourceLessonReviews는 GET /api/timetable/requests/makeup-source-lesson 응답 목록을 상태별로 집계합니다.
export function summarizeSourceLessonReviews(items = []) {
  const list = Array.isArray(items) ? items : [];
  let pendingCount = 0;
  let heldCount = 0;
  let notHeldCount = 0;
  let missingSlotCount = 0;
  for (const it of list) {
    const res = normalizeSourceLessonResult(it?.result);
    if (res === SOURCE_LESSON_HELD) heldCount += 1;
    else if (res === SOURCE_LESSON_NOT_HELD) notHeldCount += 1;
    else pendingCount += 1;
    if (it && it.slotFound === false) missingSlotCount += 1;
  }
  return {
    total: list.length,
    pendingCount,
    heldCount,
    notHeldCount,
    missingSlotCount,
  };
}

// partitionNotHeldSourceRequests는 미실시 정정된 수업 대체형 보강을 원수업 확인 상태(확인 필요·실시·미실시)로 분류합니다.
export function partitionNotHeldSourceRequests(requests = []) {
  const pending = [];
  const held = [];
  const notHeld = [];
  const all = [];
  for (const r of requests || []) {
    if (!isEligibleNotHeldReplaceRequest(r)) continue;
    all.push(r);
    const res = getEffectiveSourceLessonResult(r);
    if (res === SOURCE_LESSON_HELD) held.push(r);
    else if (res === SOURCE_LESSON_NOT_HELD) notHeld.push(r);
    else pending.push(r);
  }
  return { pending, held, notHeld, all };
}

// buildApprovedMakeupReplaceAlertItems는 승인된 수업 대체형 보강 목록 상단 AlertBox 안내 항목을 생성합니다.
// 적용 보류 건수와 미실시 정정(NOT_HELD) 건수, 원수업 실시 확인 상태(미확인·미실시·실시)를 구분해 표시합니다.
export function buildApprovedMakeupReplaceAlertItems({ heldCount = 0, notHeldRequests = [] } = {}) {
  const safeHeldCount = Math.max(0, Number(heldCount) || 0);
  const part = partitionNotHeldSourceRequests(notHeldRequests);
  const notHeldCount = part.all.length;
  const sourcePendingCount = part.pending.length;
  const sourceNotHeldCount = part.notHeld.length;
  const sourceHeldCount = part.held.length;

  const items = [];
  if (safeHeldCount > 0) {
    items.push({
      badge: `적용 보류 ${safeHeldCount}건 · 미반영`,
      tone: "red",
      message:
        "실제 시간표에 반영되지 못한 보류 항목은 학기 원장의 추가 시수·예정·실시 및 내어준 수업 참고 집계에서 제외되었습니다.",
    });
  }
  if (notHeldCount > 0) {
    items.push({
      badge: `미실시 정정 ${notHeldCount}건 (NOT_HELD)`,
      tone: "red",
      message:
        "날짜 경과 후 일과계가 미실시로 정정한 보강은 기록이 보존되며 학기 원장 시수·연결 대강 보충·나이스 입력에서 제외되었습니다.",
    });
  }
  if (sourcePendingCount > 0) {
    items.push({
      badge: `원수업 실시 확인 필요 ${sourcePendingCount}건`,
      tone: "amber",
      message:
        "내어준 원수업의 실제 진행 여부가 아직 확인되지 않아 시간표·원장·나이스 일괄 자료에서 확인 필요로 구분됩니다.",
    });
  }
  if (sourceNotHeldCount > 0) {
    items.push({
      badge: `원수업 미실시 확인 ${sourceNotHeldCount}건`,
      tone: "red",
      message:
        "일과계가 원수업도 진행되지 않음으로 확인한 교시는 시간표·나이스 일괄 자료·교사별 시수 합계에서 제외됩니다(원장은 설정된 기준에 따라 반영).",
    });
  }
  if (sourceHeldCount > 0) {
    items.push({
      badge: `원수업 실시 확인 ${sourceHeldCount}건`,
      tone: "green",
      message:
        "일과계가 원수업이 실제 진행된 것으로 확인한 교시는 시간표·나이스 일괄 자료·교사별 시수 합계에서 정상 수업으로 집계됩니다.",
    });
  }
  return items;
}
