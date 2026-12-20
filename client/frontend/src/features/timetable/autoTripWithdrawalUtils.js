// 철회된 자동 출장 대강 목록 조회 및 일과계 재발행 유틸리티입니다.
// 서버 계약(pkg/protocol/models_auto_trip.go, server/internal/modules/timetable/auto_trip_withdraw.go)을 따릅니다.
// 지난 날짜 재발행 확인값(confirmPastReissue) 관련 판별·검증·페이로드·오류 처리는 별도 함수로 분리해
// 서버 최종 계약 확정 시 한곳에서 대조·조정할 수 있도록 구성했습니다.

import { toFriendlyApiError } from "../../utils/friendlyError.js";
import { getLocalTodayISO } from "./makeupNotHeldUtils.js";
import {
  countAutoTripReasonChars,
  formatAutoTripTimestamp,
  getAutoTripOriginKindMeta,
  MAX_AUTO_TRIP_REASON_LEN,
} from "./autoTripReviewUtils.js";

export const AUTO_TRIP_WITHDRAWAL_FILTER = {
  ALL: "ALL",
  PENDING: "PENDING",
  REISSUED: "REISSUED",
};

export const AUTO_TRIP_REISSUE_REASON_CHIPS = [
  "출장 일정 재확정으로 자동 출장 대강 재발행",
  "착오 철회 확인 — 대강 동의 재요청을 위해 재발행",
  "행사·외부 감독 인솔 유지 확인에 따른 재발행",
];

function resolveTeacherName(teacherId, fallbackName, teachersMap) {
  const id = String(teacherId || "").trim();
  if (id && teachersMap?.[id]?.name) return teachersMap[id].name;
  const fb = String(fallbackName || "").trim();
  if (fb) return fb;
  return id || "";
}

// isPastAutoTripDate는 출장 날짜(YYYY-MM-DD)가 기준 오늘 날짜보다 지난 날짜인지 판별합니다.
export function isPastAutoTripDate(dateStr, todayISO = getLocalTodayISO()) {
  const date = String(dateStr || "").trim();
  const today = String(todayISO || "").trim() || getLocalTodayISO();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    return false;
  }
  return date < today;
}

// normalizeAutoTripWithdrawals는 서버 AutoTripWithdrawal[]에 시간표 칸·교사 정보·지난 날짜 여부를 결합합니다.
export function normalizeAutoTripWithdrawals(
  rawList,
  { cells = [], teachersMap = {}, todayISO = getLocalTodayISO() } = {}
) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const cellById = new Map();
  for (const c of Array.isArray(cells) ? cells : []) {
    if (c?.id) cellById.set(c.id, c);
  }

  return rawList
    .filter((item) => item && typeof item === "object")
    .map((item, idx) => {
      const requestId = String(item.requestId || "").trim();
      const originRaw = item.origin && typeof item.origin === "object" ? item.origin : {};
      const origin = {
        kind: String(originRaw.kind || "").trim(),
        sourceId: String(originRaw.sourceId || "").trim(),
        date: String(originRaw.date || "").trim(),
        teacherId: String(originRaw.teacherId || "").trim(),
        cellId: String(originRaw.cellId || "").trim(),
      };
      const matchedCell = origin.cellId ? cellById.get(origin.cellId) || null : null;
      const kindMeta = getAutoTripOriginKindMeta(origin.kind);

      const className = String(matchedCell?.className || "").trim();
      const periodNum = Number(matchedCell?.period || 0);
      const period = Number.isFinite(periodNum) && periodNum > 0 ? periodNum : 0;
      const subject = String(matchedCell?.subject || "").trim();
      const tripTeacherName = resolveTeacherName(origin.teacherId, "", teachersMap) || "-";

      const withdrawnBy = resolveTeacherName(item.withdrawnById, item.withdrawnBy, teachersMap) || "-";
      const withdrawnAt = String(item.withdrawnAt || "").trim();
      const reissuedAt = String(item.reissuedAt || "").trim();
      const isReissued = Boolean(reissuedAt);
      const reissuedBy = resolveTeacherName(item.reissuedById, item.reissuedBy, teachersMap);

      return {
        key: requestId || `${origin.sourceId || "withdraw"}-${origin.date || idx}-${idx}`,
        requestId,
        origin,
        kindMeta,
        date: origin.date,
        isPastDate: isPastAutoTripDate(origin.date, todayISO),
        className,
        period,
        subject,
        tripTeacherName,
        withdrawnById: String(item.withdrawnById || "").trim(),
        withdrawnBy,
        byAdmin: Boolean(item.byAdmin),
        withdrawnAt,
        withdrawnAtLabel: formatAutoTripTimestamp(withdrawnAt),
        isReissued,
        reissuedAt,
        reissuedAtLabel: formatAutoTripTimestamp(reissuedAt),
        reissuedBy,
        reissueReason: String(item.reissueReason || "").trim(),
        reissuedRequestId: String(item.reissuedRequestId || "").trim(),
        reissuePastConfirmed: Boolean(item.reissuePastConfirmed),
      };
    });
}

export function summarizeAutoTripWithdrawals(items = []) {
  let pending = 0;
  let reissued = 0;
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.isReissued) reissued += 1;
    else pending += 1;
  }
  return {
    total: Array.isArray(items) ? items.length : 0,
    pending,
    reissued,
  };
}

export function filterAutoTripWithdrawals(items = [], statusFilter = AUTO_TRIP_WITHDRAWAL_FILTER.ALL) {
  const safe = Array.isArray(items) ? items : [];
  if (statusFilter === AUTO_TRIP_WITHDRAWAL_FILTER.PENDING) {
    return safe.filter((item) => !item?.isReissued);
  }
  if (statusFilter === AUTO_TRIP_WITHDRAWAL_FILTER.REISSUED) {
    return safe.filter((item) => Boolean(item?.isReissued));
  }
  return safe;
}

export function validateAutoTripReissueInput({
  requestId = "",
  reason = "",
  isReissued = false,
  isPastDate = false,
  requirePastConfirm = false,
  confirmPastReissue = false,
} = {}) {
  if (!String(requestId || "").trim()) {
    return { valid: false, message: "재발행할 철회 기록 ID가 없습니다." };
  }
  if (isReissued) {
    return { valid: false, message: "이미 재발행된 철회 기록입니다." };
  }
  const trimmed = String(reason || "").trim();
  if (!trimmed) {
    return { valid: false, message: "재발행 사유를 입력해야 합니다." };
  }
  if (countAutoTripReasonChars(trimmed) > MAX_AUTO_TRIP_REASON_LEN) {
    return { valid: false, message: `사유는 ${MAX_AUTO_TRIP_REASON_LEN}자 이하로 입력해 주세요.` };
  }
  if ((isPastDate || requirePastConfirm) && !confirmPastReissue) {
    return {
      valid: false,
      message: "지난 날짜 출장 대강은 소급 재발행 확인 체크가 필요합니다.",
    };
  }
  return { valid: true, message: "" };
}

export function buildAutoTripReissuePayload({
  requestId = "",
  reason = "",
  isPastDate = false,
  requirePastConfirm = false,
  confirmPastReissue = false,
} = {}) {
  const payload = {
    requestId: String(requestId || "").trim(),
    reason: String(reason || "").trim(),
  };
  if ((isPastDate || requirePastConfirm) && confirmPastReissue) {
    payload.confirmPastReissue = true;
  }
  return payload;
}

export function formatAutoTripReissueError(err) {
  const status = Number(err?.status || 0);
  const raw = String(err?.message || "").trim();
  const message = toFriendlyApiError(
    err,
    "자동 출장 대강을 재발행하지 못했습니다. 목록을 새로고침한 뒤 다시 시도해 주세요."
  );

  if (status === 403) {
    return {
      status,
      isForbidden: true,
      isConflict: false,
      alreadyReissued: false,
      sourceNotTarget: false,
      needsPastConfirm: false,
      title: "일과계 권한 필요 (403)",
      message: "일과계 관리자만 철회된 자동 출장 대강을 재발행할 수 있습니다.",
    };
  }
  if (status === 404) {
    return {
      status,
      isForbidden: false,
      isConflict: false,
      alreadyReissued: false,
      sourceNotTarget: false,
      needsPastConfirm: false,
      title: "철회 기록을 찾을 수 없음 (404)",
      message,
    };
  }
  if (status === 409) {
    const alreadyReissued = raw.includes("이미") && raw.includes("재발행");
    const sourceNotTarget =
      raw.includes("더는 출장 대상이 아닙니다") || raw.includes("원천 행사·공고가 삭제");
    const needsPastConfirm =
      raw.includes("confirmPastReissue") || raw.includes("지난 날짜");
    return {
      status,
      isForbidden: false,
      isConflict: true,
      alreadyReissued,
      sourceNotTarget,
      needsPastConfirm,
      title: needsPastConfirm
        ? "지난 날짜 재발행 확인 필요 (409)"
        : alreadyReissued
          ? "중복 재발행 불가 (409)"
          : sourceNotTarget
            ? "원본 제외·삭제로 재발행 불가 (409)"
            : "재발행 불가 (409)",
      message,
    };
  }
  return {
    status,
    isForbidden: false,
    isConflict: false,
    alreadyReissued: false,
    sourceNotTarget: false,
    needsPastConfirm: false,
    title: "재발행 처리 실패",
    message,
  };
}
