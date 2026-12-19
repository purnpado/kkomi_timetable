// 승인된 보강(MAKEUP_CLASS)의 사후 미실시 정정(NOT_HELD) 및 복원(RESTORE) 유틸리티
// 서버 계약(pkg/protocol/models_makeup_not_held.go, server/internal/modules/timetable/makeup_not_held.go)을 따릅니다.

import { isMakeupReplaceRequest, isMakeupRequest } from "./makeupReplaceUtils.js";

export const STATUS_NOT_HELD = "NOT_HELD";
export const MAKEUP_NOT_HELD_ACTION_MARK = "NOT_HELD";
export const MAKEUP_NOT_HELD_ACTION_RESTORE = "RESTORE";
export const MAX_NOT_HELD_REASON_LEN = 500;

export const NOT_HELD_REASON_CHIPS = [
  "당일 보강 미실시 확인",
  "학급·행사 일정 변경으로 미실시",
  "담당 교사 부재로 보강 미실시",
];

export const RESTORE_REASON_CHIPS = [
  "실제 보강 실시 확인 (오정정 복원)",
  "담당 교사 실시 확인 후 정정 취소",
];

// getLocalTodayISO는 로컬 시간 기준 오늘 날짜(YYYY-MM-DD)를 반환합니다.
export function getLocalTodayISO(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(dt.getTime())) return "";
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// countReasonChars는 서버 Go utf8.RuneCountInString과 동일하게 공백 제거 후 유니코드 문자 수를 셉니다.
export function countReasonChars(reason) {
  return Array.from(String(reason || "").trim()).length;
}

// isNotHeldMakeupRequest는 보강(MAKEUP_CLASS)이 사후 미실시 정정(NOT_HELD) 상태인지 판별합니다.
export function isNotHeldMakeupRequest(req) {
  if (!isMakeupRequest(req)) return false;
  return String(req.status || "").trim().toUpperCase() === STATUS_NOT_HELD;
}

// isNotHeldReplaceMakeupRequest는 미실시 정정(NOT_HELD)된 수업 대체형 보강인지 판별합니다.
// 해당 건의 내어준 원수업은 실제 진행 여부가 확정되지 않아 '원수업 실시 확인 필요' 대상입니다.
export function isNotHeldReplaceMakeupRequest(req) {
  return isNotHeldMakeupRequest(req) && isMakeupReplaceRequest(req);
}

// getNotHeldCorrectionMeta는 정정·복원 이력 1건의 상태 뱃지·색상·보류 안내 문구를 반환합니다.
export function getNotHeldCorrectionMeta(corr) {
  const action = String(corr?.action || "").trim().toUpperCase();
  const wasHeld = Boolean(corr?.wasHeld);
  if (action === MAKEUP_NOT_HELD_ACTION_MARK) {
    return {
      isMark: true,
      restoredAsHeld: false,
      actionLabel: "미실시 정정",
      tone: "red",
      heldBadge: wasHeld ? "정정 당시 적용 보류" : "",
    };
  }
  if (wasHeld) {
    return {
      isMark: false,
      restoredAsHeld: true,
      actionLabel: "보류 상태 복원",
      tone: "amber",
      heldBadge: "적용 보류 유지 (미반영)",
    };
  }
  return {
    isMark: false,
    restoredAsHeld: false,
    actionLabel: "승인(실시) 복원",
    tone: "green",
    heldBadge: "",
  };
}

// wasHeldAtLastNotHeldMark는 가장 최근 미실시 정정(NOT_HELD) 시점에 적용 보류 상태였는지 반환합니다.
export function wasHeldAtLastNotHeldMark(req) {
  const history = Array.isArray(req?.notHeldHistory) ? req.notHeldHistory : [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (String(history[i]?.action || "").trim().toUpperCase() === MAKEUP_NOT_HELD_ACTION_MARK) {
      return Boolean(history[i]?.wasHeld);
    }
  }
  return false;
}

// isMakeupDatePassed는 서버 makeupExecuted 규칙과 동일하게 보강 날짜가 오늘보다 이전인지(당일 제외) 판별합니다.
export function isMakeupDatePassed(req, todayISO = getLocalTodayISO()) {
  const targetDate = String(req?.targetDate || "").trim();
  const today = String(todayISO || "").trim() || getLocalTodayISO();
  if (!targetDate || !today) return false;
  return targetDate < today;
}

// getLatestNotHeldCorrection은 보강 요청의 가장 최근 미실시 정정·복원 이력 1건을 반환합니다.
export function getLatestNotHeldCorrection(req) {
  const history = Array.isArray(req?.notHeldHistory) ? req.notHeldHistory : [];
  return history.length > 0 ? history[history.length - 1] : null;
}

// canCorrectMakeupNotHeld는 현재 사용자와 날짜 기준으로 미실시 정정(NOT_HELD) 또는 복원(RESTORE) 가능 여부를 판별합니다.
export function canCorrectMakeupNotHeld(req, isAdmin = false, todayISO = getLocalTodayISO()) {
  const status = String(req?.status || "").trim().toUpperCase();
  const historyCount = Array.isArray(req?.notHeldHistory) ? req.notHeldHistory.length : 0;

  if (!isMakeupRequest(req)) {
    return {
      status,
      canMark: false,
      canRestore: false,
      hasHistory: historyCount > 0,
      blockedReason: "보강(MAKEUP_CLASS) 신청만 미실시 정정 대상입니다.",
    };
  }

  if (status === STATUS_NOT_HELD) {
    const sourceResult =
      isMakeupReplaceRequest(req) &&
      (String(req?.sourceLessonResult || "").trim().toUpperCase() === "HELD" ||
        String(req?.sourceLessonResult || "").trim().toUpperCase() === "NOT_HELD")
        ? String(req.sourceLessonResult).trim().toUpperCase()
        : "";
    if (sourceResult) {
      const stateText = sourceResult === "HELD" ? "실시 확인(HELD)" : "미실시 확인(NOT_HELD)";
      return {
        status,
        canMark: false,
        canRestore: false,
        needsSourceLessonClear: true,
        sourceLessonResult: sourceResult,
        hasHistory: historyCount > 0,
        blockedReason: isAdmin
          ? `내어준 원수업의 실시 확인 기록(${stateText})이 있어 복원할 수 없습니다. 먼저 원수업 확인을 취소(CLEAR)하세요.`
          : "미실시 정정 복원은 일과계 담당자만 처리할 수 있습니다.",
      };
    }
    return {
      status,
      canMark: false,
      canRestore: Boolean(isAdmin),
      needsSourceLessonClear: false,
      sourceLessonResult: "",
      hasHistory: historyCount > 0,
      blockedReason: isAdmin ? "" : "미실시 정정 복원은 일과계 담당자만 처리할 수 있습니다.",
    };
  }

  if (status === "APPROVED") {
    const passed = isMakeupDatePassed(req, todayISO);
    if (!isAdmin) {
      return {
        status,
        canMark: false,
        canRestore: false,
        hasHistory: historyCount > 0,
        blockedReason: "보강 미실시 정정은 일과계 담당자만 처리할 수 있습니다.",
      };
    }
    if (!passed) {
      return {
        status,
        canMark: false,
        canRestore: false,
        hasHistory: historyCount > 0,
        blockedReason: "보강 날짜가 지난 뒤(당일 제외)에만 미실시로 정정할 수 있습니다.",
      };
    }
    return {
      status,
      canMark: true,
      canRestore: false,
      hasHistory: historyCount > 0,
      blockedReason: "",
    };
  }

  return {
    status,
    canMark: false,
    canRestore: false,
    hasHistory: historyCount > 0,
    blockedReason: "승인(APPROVED)된 보강만 미실시로 정정할 수 있습니다.",
  };
}

// validateMakeupNotHeldInput은 POST /api/timetable/requests/makeup-not-held 전송 전 입력값을 검증합니다.
export function validateMakeupNotHeldInput({ requestId, action, reason }) {
  const id = String(requestId || "").trim();
  const normalizedAction = String(action || MAKEUP_NOT_HELD_ACTION_MARK).trim().toUpperCase();
  const trimmedReason = String(reason || "").trim();
  const charCount = countReasonChars(trimmedReason);

  if (!id) {
    return {
      valid: false,
      error: "정정할 보강 신청 ID가 필요합니다.",
      charCount,
      normalizedAction,
      trimmedReason,
    };
  }
  if (
    normalizedAction !== MAKEUP_NOT_HELD_ACTION_MARK &&
    normalizedAction !== MAKEUP_NOT_HELD_ACTION_RESTORE
  ) {
    return {
      valid: false,
      error: "처리 방식은 NOT_HELD 또는 RESTORE여야 합니다.",
      charCount,
      normalizedAction,
      trimmedReason,
    };
  }
  if (!trimmedReason) {
    return {
      valid: false,
      error:
        normalizedAction === MAKEUP_NOT_HELD_ACTION_RESTORE
          ? "복원(정정 취소) 사유를 필수로 입력해 주세요."
          : "미실시 정정 사유를 필수로 입력해 주세요.",
      charCount,
      normalizedAction,
      trimmedReason,
    };
  }
  if (charCount > MAX_NOT_HELD_REASON_LEN) {
    return {
      valid: false,
      error: `사유는 ${MAX_NOT_HELD_REASON_LEN}자 이하로 입력해 주세요. (현재 ${charCount}자)`,
      charCount,
      normalizedAction,
      trimmedReason,
    };
  }
  return {
    valid: true,
    error: "",
    charCount,
    normalizedAction,
    trimmedReason,
  };
}

// buildMakeupNotHeldPayload는 서버 계약에 맞는 POST /api/timetable/requests/makeup-not-held 요청 본문을 생성합니다.
export function buildMakeupNotHeldPayload({ requestId, action, reason }) {
  const normalizedAction = String(action || MAKEUP_NOT_HELD_ACTION_MARK).trim().toUpperCase();
  return {
    requestId: String(requestId || "").trim(),
    action: normalizedAction,
    reason: String(reason || "").trim(),
  };
}

// formatMakeupNotHeldError는 정정·복원 API 오류(특히 복원 409 충돌)를 사용자 안내 구조로 변환합니다.
export function formatMakeupNotHeldError(err, action = MAKEUP_NOT_HELD_ACTION_MARK) {
  const status = Number(err?.status || 0);
  const rawMessage = String(err?.message || "").trim() || "보강 미실시 정정 처리 중 오류가 발생했습니다.";
  const isRestore = String(action || "").trim().toUpperCase() === MAKEUP_NOT_HELD_ACTION_RESTORE;

  if (status === 409) {
    const isSourceLessonConflict =
      isRestore && (rawMessage.includes("원수업") || rawMessage.toUpperCase().includes("CLEAR"));
    return {
      status,
      isConflict: true,
      title: isSourceLessonConflict
        ? "복원 불가 · 원수업 확인 취소(CLEAR) 필요"
        : isRestore
          ? "승인(실시) 복원 불가 · 시간표/연결 충돌"
          : "미실시 정정 불가 (상태·날짜 조건)",
      message: rawMessage,
      hint: isSourceLessonConflict
        ? "내어준 원수업의 실시 확인 기록이 남아 있으면 보강 미실시 정정을 복원할 수 없습니다. 먼저 [원수업 확인]에서 확인 취소(CLEAR)를 처리한 뒤 다시 복원해 주세요."
        : isRestore
          ? "미실시 정정 이후 같은 교시에 다른 수업·변경이 들어갔거나, 연결된 대강에 새 보강이 연결되어 복원할 수 없습니다. 최신 시간표와 연결 대강 상태를 확인해 주세요."
          : "승인(APPROVED) 상태이면서 날짜가 지난(당일 제외) 보강만 미실시로 정정할 수 있습니다.",
    };
  }
  if (status === 403) {
    return {
      status,
      isConflict: false,
      title: "권한 없음",
      message: rawMessage,
      hint: "보강 미실시 정정 및 복원은 일과계 담당자만 처리할 수 있습니다.",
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
    title: isRestore ? "복원 처리 실패" : "미실시 정정 실패",
    message: rawMessage,
    hint: "",
  };
}

// summarizeNotHeldMakeups는 학기 원장 응답에서 미실시 정정 보강 건수, ID 목록, 원수업 실시 확인 필요 건수를 집계합니다.
export function summarizeNotHeldMakeups(report) {
  const summary = report?.summary || {};
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  const notHeldIds = Array.isArray(report?.notHeldMakeupIds)
    ? Array.from(new Set(report.notHeldMakeupIds.map((id) => String(id || "").trim()).filter(Boolean)))
    : [];
  const summaryCount = Math.max(0, Number(summary.makeupNotHeldCount || 0));
  const rowNotHeldTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.notHeldMakeupHours || 0)),
    0
  );
  const notHeldCount = Math.max(summaryCount, notHeldIds.length, rowNotHeldTotal);
  const summaryUncertainCount = Math.max(0, Number(summary.makeupNotHeldSourceUncertainCount || 0));
  const rowUncertainSourceTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.notHeldSourceUncertainHours || 0)),
    0
  );
  const uncertainSourceCount = Math.max(summaryUncertainCount, rowUncertainSourceTotal);
  const summaryHeldSourceCount = Math.max(0, Number(summary.makeupNotHeldSourceHeldCount || 0));
  const rowHeldSourceTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.notHeldSourceHeldHours || 0)),
    0
  );
  const heldSourceCount = Math.max(summaryHeldSourceCount, rowHeldSourceTotal);
  const summaryNotHeldSourceCount = Math.max(0, Number(summary.makeupNotHeldSourceNotHeldCount || 0));
  const rowNotHeldSourceTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.notHeldSourceNotHeldHours || 0)),
    0
  );
  const notHeldSourceCount = Math.max(summaryNotHeldSourceCount, rowNotHeldSourceTotal);
  return {
    notHeldIds,
    notHeldCount,
    rowNotHeldTotal,
    hasNotHeld: notHeldCount > 0,
    uncertainSourceCount,
    rowUncertainSourceTotal,
    hasUncertainSource: uncertainSourceCount > 0,
    heldSourceCount,
    rowHeldSourceTotal,
    hasHeldSource: heldSourceCount > 0,
    notHeldSourceCount,
    rowNotHeldSourceTotal,
    hasNotHeldSource: notHeldSourceCount > 0,
  };
}

// resolveNotHeldMakeupItems는 원장의 notHeldMakeupIds를 요청 목록과 매칭해 표시용 항목 배열로 변환합니다.
export function resolveNotHeldMakeupItems(notHeldMakeupIds = [], requests = []) {
  const reqMap = new Map();
  for (const r of requests || []) {
    const id = String(r?.id || "").trim();
    if (id) reqMap.set(id, r);
  }
  const seen = new Set();
  const items = [];
  for (const raw of notHeldMakeupIds || []) {
    const id = String(raw || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const req = reqMap.get(id) || null;
    items.push({
      id,
      request: req,
      isReplace: Boolean(req && isMakeupReplaceRequest(req)),
      latestCorrection: getLatestNotHeldCorrection(req),
      history: Array.isArray(req?.notHeldHistory) ? req.notHeldHistory : [],
    });
  }
  return items;
}

// filterNeisEligibleRequests는 나이스 입력 도우미에서 미실시 정정(NOT_HELD) 보강이 포함되지 않도록 방어 필터링합니다.
export function filterNeisEligibleRequests(approvedList = []) {
  return (approvedList || []).filter((r) => !isNotHeldMakeupRequest(r));
}

// collectNotHeldUncertainSourceRequests는 미실시 정정된 수업 대체형 보강 중 원수업 실시 확인 전(확인 필요) 목록을 추출합니다.
export function collectNotHeldUncertainSourceRequests(requests = []) {
  return (requests || []).filter((r) => {
    if (!isNotHeldReplaceMakeupRequest(r)) return false;
    const res = String(r?.sourceLessonResult || "").trim().toUpperCase();
    return res !== "HELD" && res !== "NOT_HELD";
  });
}
