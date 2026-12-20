// 원천 변경된 승인 자동 출장 대강의 명시 취소·지난 날짜 정정 검증/페이로드/오류 유틸리티입니다.
// 서버 계약(pkg/protocol/models_auto_trip.go, server/internal/modules/timetable/auto_trip_cancel.go)을 따릅니다.

import { toFriendlyApiError } from "../../utils/friendlyError.js";
import {
  AUTO_TRIP_EXEC_STATE,
  countAutoTripReasonChars,
  MAX_AUTO_TRIP_REASON_LEN,
} from "./autoTripReviewUtils.js";

export const AUTO_TRIP_CANCEL_REASON_CHIPS = {
  [AUTO_TRIP_EXEC_STATE.FUTURE]: [
    "원천 행사·감독 일정 변경으로 기존 출장 대강 취소",
    "원천 행사·감독 취소로 출장 대강 불필요",
    "새 날짜 출장 대강 승인에 따른 기존 건 정리",
  ],
  [AUTO_TRIP_EXEC_STATE.SAME_DAY]: [
    "당일 행사·감독 취소 확인 (원 교사 정상 수업)",
    "당일 출장 미실시 확인 (대강 미진행)",
  ],
  [AUTO_TRIP_EXEC_STATE.PAST]: [
    "행사·감독 일정 변경으로 해당 날짜 실제 출장·대강 미실시 정정",
    "원천 취소 확인 — 해당 날짜 원 교사 정상 수업으로 정정",
  ],
};

const VALID_EXEC_STATES = new Set([
  AUTO_TRIP_EXEC_STATE.FUTURE,
  AUTO_TRIP_EXEC_STATE.SAME_DAY,
  AUTO_TRIP_EXEC_STATE.PAST,
]);

// resolveEffectiveCancelExecutionState는 서버 409 시점 요구가 있으면 항목 스냅샷 시점을 덮어써
// SAME_DAY와 PAST 확인 체크가 동시에 요구되지 않도록 상호 배타적으로 단일 실행 시점을 결정합니다.
export function resolveEffectiveCancelExecutionState(
  itemExecutionState = AUTO_TRIP_EXEC_STATE.FUTURE,
  serverExecutionOverride = ""
) {
  const override = String(serverExecutionOverride || "").toUpperCase();
  if (VALID_EXEC_STATES.has(override)) return override;
  const base = String(itemExecutionState || "").toUpperCase();
  if (VALID_EXEC_STATES.has(base)) return base;
  return AUTO_TRIP_EXEC_STATE.FUTURE;
}

function resolveCancelConfirmRequirements({
  executionState = AUTO_TRIP_EXEC_STATE.FUTURE,
  serverExecutionOverride = "",
  requireSameDayConfirm = false,
  requirePastConfirm = false,
} = {}) {
  const override = String(serverExecutionOverride || "").toUpperCase();
  if (VALID_EXEC_STATES.has(override)) {
    return {
      effectiveState: override,
      needSameDay: override === AUTO_TRIP_EXEC_STATE.SAME_DAY,
      needPast: override === AUTO_TRIP_EXEC_STATE.PAST,
    };
  }
  if (requirePastConfirm && !requireSameDayConfirm) {
    return { effectiveState: AUTO_TRIP_EXEC_STATE.PAST, needSameDay: false, needPast: true };
  }
  if (requireSameDayConfirm && !requirePastConfirm) {
    return { effectiveState: AUTO_TRIP_EXEC_STATE.SAME_DAY, needSameDay: true, needPast: false };
  }
  const effectiveState = resolveEffectiveCancelExecutionState(executionState, "");
  return {
    effectiveState,
    needSameDay: effectiveState === AUTO_TRIP_EXEC_STATE.SAME_DAY,
    needPast: effectiveState === AUTO_TRIP_EXEC_STATE.PAST,
  };
}

export function validateAutoTripCancelInput({
  requestId = "",
  reason = "",
  executionState = AUTO_TRIP_EXEC_STATE.FUTURE,
  serverExecutionOverride = "",
  requireSameDayConfirm = false,
  confirmSameDayNotHeld = false,
  requirePastConfirm = false,
  confirmPastNotHeld = false,
  linkedMakeups = [],
} = {}) {
  if (!String(requestId || "").trim()) {
    return { valid: false, message: "취소할 출장 대강 요청 ID가 없습니다." };
  }
  if (Array.isArray(linkedMakeups) && linkedMakeups.length > 0) {
    return {
      valid: false,
      message: "연결된 진행 중 보강이 있어 취소할 수 없습니다. 보강을 먼저 취소·정리하세요.",
    };
  }
  const trimmed = String(reason || "").trim();
  if (!trimmed) {
    return { valid: false, message: "취소·정정 사유를 입력해야 합니다." };
  }
  if (countAutoTripReasonChars(trimmed) > MAX_AUTO_TRIP_REASON_LEN) {
    return { valid: false, message: `사유는 ${MAX_AUTO_TRIP_REASON_LEN}자 이하로 입력해 주세요.` };
  }
  const { needSameDay, needPast } = resolveCancelConfirmRequirements({
    executionState,
    serverExecutionOverride,
    requireSameDayConfirm,
    requirePastConfirm,
  });
  if (needSameDay && !confirmSameDayNotHeld) {
    return {
      valid: false,
      message: "오늘 출장 대강은 실제 미실시(원 교사 수업) 확인 체크가 필요합니다.",
    };
  }
  if (needPast && !confirmPastNotHeld) {
    return {
      valid: false,
      message: "지난 날짜 출장 대강은 실제 미실시 정정 확인 체크가 필요합니다.",
    };
  }
  return { valid: true, message: "" };
}

export function buildAutoTripCancelPayload({
  requestId = "",
  reason = "",
  expectedStatus = "APPROVED",
  executionState = AUTO_TRIP_EXEC_STATE.FUTURE,
  serverExecutionOverride = "",
  requireSameDayConfirm = false,
  confirmSameDayNotHeld = false,
  requirePastConfirm = false,
  confirmPastNotHeld = false,
} = {}) {
  const payload = {
    requestId: String(requestId || "").trim(),
    reason: String(reason || "").trim(),
  };
  const exp = String(expectedStatus || "").trim().toUpperCase();
  if (exp) payload.expectedStatus = exp;

  const { needSameDay, needPast } = resolveCancelConfirmRequirements({
    executionState,
    serverExecutionOverride,
    requireSameDayConfirm,
    requirePastConfirm,
  });
  if (needSameDay && confirmSameDayNotHeld) {
    payload.confirmSameDayNotHeld = true;
  } else if (needPast && confirmPastNotHeld) {
    payload.confirmPastNotHeld = true;
  }
  return payload;
}

export function formatAutoTripCancelError(err) {
  const status = Number(err?.status || 0);
  const raw = String(err?.message || "").trim();
  const message = toFriendlyApiError(
    err,
    "출장 대강 취소·정정을 처리하지 못했습니다. 목록을 새로고침한 뒤 다시 시도해 주세요."
  );

  if (status === 403) {
    return {
      status,
      isForbidden: true,
      isConflict: false,
      needsSameDayConfirm: false,
      needsPastConfirm: false,
      title: "일과계 권한 필요 (403)",
      message: "일과계 관리자만 원본 변경 출장 대강을 취소·정정할 수 있습니다.",
    };
  }
  if (status === 404) {
    return {
      status,
      isForbidden: false,
      isConflict: false,
      needsSameDayConfirm: false,
      needsPastConfirm: false,
      title: "출장 대강을 찾을 수 없음 (404)",
      message,
    };
  }
  if (status === 409) {
    const needsPastConfirm =
      raw.includes("confirmPastNotHeld") || raw.includes("지난 날짜(");
    const needsSameDayConfirm =
      !needsPastConfirm && (raw.includes("confirmSameDayNotHeld") || raw.includes("오늘("));
    const serverRequiredExecutionState = needsPastConfirm
      ? AUTO_TRIP_EXEC_STATE.PAST
      : needsSameDayConfirm
        ? AUTO_TRIP_EXEC_STATE.SAME_DAY
        : "";
    return {
      status,
      isForbidden: false,
      isConflict: true,
      needsSameDayConfirm,
      needsPastConfirm,
      serverRequiredExecutionState,
      title: needsSameDayConfirm
        ? "당일 실제 미실시 확인 필요 (409)"
        : needsPastConfirm
          ? "지난 날짜 미실시 정정 확인 필요 (409)"
          : "취소·정정 불가 — 상태·시간표 충돌 (409)",
      message,
    };
  }
  return {
    status,
    isForbidden: false,
    isConflict: false,
    needsSameDayConfirm: false,
    needsPastConfirm: false,
    title: "취소·정정 처리 실패",
    message,
  };
}
