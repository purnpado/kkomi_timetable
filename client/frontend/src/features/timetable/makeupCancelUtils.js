// 승인된 실시 전 보강(MAKEUP_CLASS) 개별 취소(CANCELLED) 유틸리티
// 서버 계약(pkg/protocol/models_makeup_cancel.go, server/internal/modules/timetable/makeup_cancel.go)을 따릅니다.

import { isMakeupRequest } from "./makeupReplaceUtils.js";
import { countReasonChars, getLocalTodayISO, isMakeupDatePassed } from "./makeupNotHeldUtils.js";

export const STATUS_CANCELLED = "CANCELLED";
export const MAX_CANCEL_REASON_LEN = 500;

export const CANCEL_REASON_CHIPS = [
  "학급·행사 일정 변경으로 보강 취소",
  "담당 교사 일정 변경으로 보강 취소",
  "보강 불필요 확인 (연결 대강·일정 조정)",
];

// isCancelledMakeupRequest는 보강(MAKEUP_CLASS)이 취소(CANCELLED) 상태인지 판별합니다.
export function isCancelledMakeupRequest(req) {
  if (!isMakeupRequest(req)) return false;
  return String(req.status || "").trim().toUpperCase() === STATUS_CANCELLED;
}

// isMakeupSameDay는 보강 날짜(targetDate)가 오늘(todayISO)과 같은 당일 보강인지 판별합니다.
export function isMakeupSameDay(req, todayISO = getLocalTodayISO()) {
  const targetDate = String(req?.targetDate || "").trim();
  const today = String(todayISO || "").trim() || getLocalTodayISO();
  if (!targetDate || !today) return false;
  return targetDate === today;
}

// getLatestMakeupCancellation은 보강 요청의 가장 최근 개별 취소 이력(cancelHistory) 1건을 반환합니다.
export function getLatestMakeupCancellation(req) {
  const history = Array.isArray(req?.cancelHistory) ? req.cancelHistory : [];
  return history.length > 0 ? history[history.length - 1] : null;
}

// findLinkedSubstitutionRequest는 보강의 linkedSubstitutionId에 해당하는 대강 요청을 요청 목록에서 찾습니다.
export function findLinkedSubstitutionRequest(req, requests = []) {
  const subId = String(req?.linkedSubstitutionId || "").trim();
  if (!subId) return null;
  return (requests || []).find((r) => String(r?.id || "").trim() === subId) || null;
}

// formatLinkedSubstitutionBrief는 연결 대강 요청을 한 줄 요약 문구로 변환합니다.
export function formatLinkedSubstitutionBrief(subReq, linkedSubId = "", teachersMap = {}) {
  const id = String(subReq?.id || linkedSubId || "").trim();
  if (!subReq) {
    return id ? `연결 대강 (${id})` : "";
  }
  const cell = subReq.sourceCell || subReq.targetCell || {};
  const dateLabel = subReq.targetDate || subReq.sourceDate || "-";
  const classLabel = cell.className ? `${cell.className}반` : "";
  const periodLabel = cell.period ? `${cell.period}교시` : "";
  const subjectLabel = cell.subject || "-";
  const teacherName =
    teachersMap?.[subReq.partnerId]?.name ||
    subReq.partnerName ||
    teachersMap?.[cell.teacherId]?.name ||
    subReq.requesterName ||
    "";
  const slot = [dateLabel, classLabel, periodLabel].filter(Boolean).join(" ");
  return `${slot} ${subjectLabel}${teacherName ? ` (${teacherName})` : ""}`.trim();
}

// canCancelApprovedMakeup은 현재 사용자와 날짜 기준으로 실시 전 승인 보강 개별 취소 가능 여부를 판별합니다.
// 서버 계약: 일과계 전용, MAKEUP_CLASS, status === APPROVED, 날짜가 오늘 이후(당일 포함).
export function canCancelApprovedMakeup(req, isAdmin = false, todayISO = getLocalTodayISO()) {
  const status = String(req?.status || "").trim().toUpperCase();
  const historyCount = Array.isArray(req?.cancelHistory) ? req.cancelHistory.length : 0;
  const sameDay = isMakeupSameDay(req, todayISO);
  const datePassed = isMakeupDatePassed(req, todayISO);

  if (!isMakeupRequest(req)) {
    return {
      status,
      canCancel: false,
      sameDay: false,
      datePassed: false,
      hasHistory: historyCount > 0,
      blockedReason: "보강(MAKEUP_CLASS) 신청만 개별 취소 대상입니다.",
    };
  }

  if (status === STATUS_CANCELLED) {
    return {
      status,
      canCancel: false,
      sameDay,
      datePassed,
      hasHistory: historyCount > 0,
      blockedReason:
        "이미 취소(CANCELLED)된 보강입니다. 취소한 보강은 복원할 수 없으며, 다시 필요하면 새 보강으로 신청·승인해야 합니다.",
    };
  }

  if (status === "STAGING") {
    return {
      status,
      canCancel: false,
      sameDay,
      datePassed,
      hasHistory: historyCount > 0,
      blockedReason: "승인 대기 중인 보강은 기존 '신청 취소(철회)' 기능으로 처리합니다.",
    };
  }

  if (status === "NOT_HELD") {
    return {
      status,
      canCancel: false,
      sameDay,
      datePassed,
      hasHistory: historyCount > 0,
      blockedReason: "미실시(NOT_HELD)로 정정된 보강입니다. 정정 확인·복원은 미실시 정정 기능을 사용하세요.",
    };
  }

  if (status !== "APPROVED") {
    return {
      status,
      canCancel: false,
      sameDay,
      datePassed,
      hasHistory: historyCount > 0,
      blockedReason: `승인(APPROVED)된 보강만 취소할 수 있습니다. (현재 상태: ${status || "알 수 없음"})`,
    };
  }

  const targetDate = String(req?.targetDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return {
      status,
      canCancel: false,
      sameDay: false,
      datePassed: false,
      hasHistory: historyCount > 0,
      blockedReason: "보강 날짜를 확인할 수 없어 실시 전 여부를 판단할 수 없습니다.",
    };
  }

  if (datePassed) {
    return {
      status,
      canCancel: false,
      sameDay: false,
      datePassed: true,
      hasHistory: historyCount > 0,
      blockedReason:
        "보강 날짜가 지나 자동 실시 처리된 건입니다. 실제로 실시하지 않았다면 '미실시 정정' 기능을 사용하세요.",
    };
  }

  if (!isAdmin) {
    return {
      status,
      canCancel: false,
      sameDay,
      datePassed: false,
      hasHistory: historyCount > 0,
      blockedReason: "승인 보강 개별 취소는 일과계 담당자만 처리할 수 있습니다.",
    };
  }

  return {
    status,
    canCancel: true,
    sameDay,
    datePassed: false,
    hasHistory: historyCount > 0,
    blockedReason: "",
  };
}

// createInitialMakeupCancelFormState는 보강 취소 모달 열기·닫기·대상 변경 시 초기화할 폼 상태를 반환합니다.
export function createInitialMakeupCancelFormState() {
  return {
    reason: "",
    confirmSameDayNotHeld: false,
    serverSameDayRequired: false,
  };
}

// validateMakeupCancelInput은 POST /api/timetable/requests/makeup-cancel 전송 전 입력값을 검증합니다.
// 당일 보강(sameDay=true)은 confirmSameDayNotHeld 명시적 체크가 필수이며, 다른 날짜는 불필요합니다.
export function validateMakeupCancelInput({
  requestId,
  reason,
  sameDay = false,
  confirmSameDayNotHeld = false,
}) {
  const id = String(requestId || "").trim();
  const trimmedReason = String(reason || "").trim();
  const charCount = countReasonChars(trimmedReason);
  const needsSameDayConfirm = Boolean(sameDay);
  const confirmedSameDay = Boolean(confirmSameDayNotHeld);

  let idError = "";
  if (!id) {
    idError = "취소할 보강 신청 ID가 필요합니다.";
  }

  let reasonError = "";
  if (!trimmedReason) {
    reasonError = "보강 취소 사유를 필수로 입력해 주세요.";
  } else if (charCount > MAX_CANCEL_REASON_LEN) {
    reasonError = `사유는 ${MAX_CANCEL_REASON_LEN}자 이하로 입력해 주세요. (현재 ${charCount}자)`;
  }

  let sameDayError = "";
  if (needsSameDayConfirm && !confirmedSameDay) {
    sameDayError = "당일 보강은 '실제로 보강을 실시하지 않았음'을 확인(체크)해야 취소할 수 있습니다.";
  }

  const error = idError || reasonError || sameDayError;
  return {
    valid: !error,
    error,
    reasonError,
    sameDayError,
    needsSameDayConfirm,
    charCount,
    trimmedReason,
  };
}

// buildMakeupCancelPayload는 서버 계약에 맞는 POST /api/timetable/requests/makeup-cancel 요청 본문을 생성합니다.
// 당일 보강에서 명시적으로 체크한 경우에만 confirmSameDayNotHeld: true를 포함합니다.
export function buildMakeupCancelPayload({
  requestId,
  reason,
  expectedStatus = "APPROVED",
  sameDay = false,
  confirmSameDayNotHeld = false,
}) {
  const payload = {
    requestId: String(requestId || "").trim(),
    reason: String(reason || "").trim(),
  };
  const normalizedExpected = String(expectedStatus || "").trim().toUpperCase();
  if (normalizedExpected) {
    payload.expectedStatus = normalizedExpected;
  }
  if (Boolean(sameDay) && Boolean(confirmSameDayNotHeld)) {
    payload.confirmSameDayNotHeld = true;
  }
  return payload;
}

// formatMakeupCancelError는 개별 취소 API 오류(409 당일 확인 누락·동시 처리·후속 변경 충돌)를 사용자 안내 구조로 변환합니다.
export function formatMakeupCancelError(err) {
  const status = Number(err?.status || 0);
  const rawMessage = String(err?.message || "").trim() || "보강 취소 처리 중 오류가 발생했습니다.";

  if (status === 409) {
    const isSameDayConfirmRequired =
      rawMessage.includes("confirmSameDayNotHeld") ||
      (rawMessage.includes("당일 보강") && rawMessage.includes("실시하지 않았음"));
    const isStatusChanged =
      rawMessage.includes("다른 사용자가 먼저 처리") || rawMessage.includes("상태가 바뀌었습니다");
    const isPassed = rawMessage.includes("날짜") && rawMessage.includes("미실시 정정");
    return {
      status,
      isConflict: true,
      needsSameDayConfirm: isSameDayConfirmRequired,
      title: isSameDayConfirmRequired
        ? "당일 보강 확인 필요 · 실제 미실시 체크 필수"
        : isStatusChanged
          ? "동시 처리 충돌 · 보강 상태가 변경됨"
          : isPassed
            ? "취소 불가 · 보강 날짜가 경과함"
            : "보강 취소 불가 · 후속 변경 또는 시간표 충돌",
      message: rawMessage,
      hint: isSameDayConfirmRequired
        ? "보강 당일에는 '실제로 보강을 실시하지 않았음' 확인란을 체크한 뒤 다시 취소해 주세요. 이미 실시한 보강이라면 취소하지 말고 실시 기록을 유지하세요."
        : isStatusChanged
          ? "목록이 최신 상태로 새로고침됩니다. 변경된 상태를 확인해 주세요."
          : isPassed
            ? "날짜가 지난 보강은 개별 취소 대신 '미실시 정정' 기능을 사용하세요."
            : "중첩된 후속 변경이나 교사 시간표 충돌은 서버가 자동으로 취소·재편성하지 않습니다. 먼저 관련된 후속 변경을 정리한 뒤 다시 시도해 주세요.",
    };
  }
  if (status === 403) {
    return {
      status,
      isConflict: false,
      needsSameDayConfirm: false,
      title: "권한 없음 (일과계 전용)",
      message: rawMessage,
      hint: "승인된 보강의 개별 취소는 일과계 담당자만 처리할 수 있습니다.",
    };
  }
  if (status === 404) {
    return {
      status,
      isConflict: false,
      needsSameDayConfirm: false,
      title: "보강 신청을 찾을 수 없음",
      message: rawMessage,
      hint: "화면을 새로고침해 최신 보강 목록을 확인해 주세요.",
    };
  }
  return {
    status,
    isConflict: false,
    needsSameDayConfirm: false,
    title: "보강 취소 실패",
    message: rawMessage,
    hint: "",
  };
}
