// 자동 출장 대강(행사·외부 시험감독) 원천 변경 확인 목록 유틸리티입니다.
// 서버 계약(pkg/protocol/models_auto_trip.go, server/internal/modules/timetable/auto_trip_review.go)을 따릅니다.

export const AUTO_TRIP_REVIEW_REASON = {
  SOURCE_REMOVED: "SOURCE_REMOVED",
  NOT_TARGET: "NOT_TARGET",
};

export const AUTO_TRIP_KIND = {
  SCHOOL_EVENT: "SCHOOL_EVENT",
  EXTERNAL_EXAM: "EXTERNAL_EXAM",
};

export const AUTO_TRIP_EXEC_STATE = {
  FUTURE: "FUTURE",
  SAME_DAY: "SAME_DAY",
  PAST: "PAST",
};

export const MAX_AUTO_TRIP_REASON_LEN = 500;

// 일반 교사는 /api/timetable/auto-trip-reviews·auto-trip-withdrawals(일과계 전용)를 요청하지 않도록 가드합니다.
export function shouldFetchAutoTripReviews({ isAdmin, serverUrl, userId } = {}) {
  return Boolean(isAdmin && serverUrl && userId);
}

export function countAutoTripReasonChars(reason) {
  return Array.from(String(reason || "").trim()).length;
}

export function getAutoTripReviewReasonMeta(reason) {
  const code = String(reason || "").toUpperCase();
  if (code === AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED) {
    return {
      code,
      symbol: "✕",
      label: "원본 삭제·연동 제외",
      shortLabel: "원본 삭제",
      tone: "red",
      badgeClass: "badge-red",
      description: "원천 행사·외부 감독 공고가 삭제·취소됐거나 출장 연동 대상에서 제외됨",
    };
  }
  if (code === AUTO_TRIP_REVIEW_REASON.NOT_TARGET) {
    return {
      code,
      symbol: "!",
      label: "대상 제외",
      shortLabel: "대상 제외",
      tone: "amber",
      badgeClass: "badge-amber",
      description: "원천은 남아 있으나 날짜·인솔 교사·교시 변경으로 더는 대상이 아님",
    };
  }
  return {
    code: code || "UNKNOWN",
    symbol: "?",
    label: "확인 필요",
    shortLabel: "확인 필요",
    tone: "gray",
    badgeClass: "badge-gray",
    description: "원천 변경으로 일과계 확인이 필요함",
  };
}

export function getAutoTripOriginKindMeta(kind) {
  const code = String(kind || "").toUpperCase();
  if (code === AUTO_TRIP_KIND.SCHOOL_EVENT) {
    return { code, label: "학교 행사", badgeClass: "badge-blue" };
  }
  if (code === AUTO_TRIP_KIND.EXTERNAL_EXAM) {
    return { code, label: "외부 시험감독", badgeClass: "badge-blue" };
  }
  return { code: code || "UNKNOWN", label: "자동 출장", badgeClass: "badge-gray" };
}

export function getAutoTripRequestStatusMeta(status) {
  const code = String(status || "").toUpperCase();
  switch (code) {
    case "APPROVED":
      return { code, symbol: "✓", label: "승인 유지", tone: "green", badgeClass: "badge-green" };
    case "STAGING":
      return { code, symbol: "…", label: "승인 대기", tone: "amber", badgeClass: "badge-amber" };
    case "CANCELLED":
      return { code, symbol: "⊘", label: "취소됨", tone: "gray", badgeClass: "badge-gray" };
    case "NOT_HELD":
      return { code, symbol: "✕", label: "미실시 정정", tone: "red", badgeClass: "badge-red" };
    case "REJECTED":
      return { code, symbol: "✕", label: "반려됨", tone: "gray", badgeClass: "badge-gray" };
    default:
      return {
        code: code || "UNKNOWN",
        symbol: "•",
        label: code ? `상태(${code})` : "상태 정보 없음",
        tone: "gray",
        badgeClass: "badge-gray",
      };
  }
}

export function getAutoTripExecutionStateMeta(executionState) {
  const code = String(executionState || "").toUpperCase();
  if (code === AUTO_TRIP_EXEC_STATE.SAME_DAY) {
    return {
      code,
      symbol: "!",
      label: "당일",
      actionLabel: "당일 취소",
      tone: "amber",
      badgeClass: "badge-amber",
    };
  }
  if (code === AUTO_TRIP_EXEC_STATE.PAST) {
    return {
      code,
      symbol: "↺",
      label: "지난 날짜",
      actionLabel: "미실시 정정",
      tone: "red",
      badgeClass: "badge-red",
    };
  }
  if (code === AUTO_TRIP_EXEC_STATE.FUTURE) {
    return {
      code,
      symbol: "◷",
      label: "실시 전",
      actionLabel: "명시 취소",
      tone: "blue",
      badgeClass: "badge-blue",
    };
  }
  return {
    code: AUTO_TRIP_EXEC_STATE.FUTURE,
    symbol: "•",
    label: "시점 확인",
    actionLabel: "명시 취소",
    tone: "gray",
    badgeClass: "badge-gray",
  };
}

export function formatAutoTripTimestamp(isoStr) {
  const raw = String(isoStr || "").trim();
  if (!raw) return "-";
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  const pad = (n) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function resolveTeacherName(teacherId, fallbackName, teachersMap) {
  const id = String(teacherId || "").trim();
  if (id && teachersMap?.[id]?.name) return teachersMap[id].name;
  const fb = String(fallbackName || "").trim();
  if (fb) return fb;
  return id || "";
}

function normalizeReplacements(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((r) => r && typeof r === "object")
    .map((r) => {
      const status = String(r.status || "").toUpperCase();
      return {
        requestId: String(r.requestId || "").trim(),
        date: String(r.date || "").trim(),
        cellId: String(r.cellId || "").trim(),
        status,
        statusMeta: getAutoTripRequestStatusMeta(status),
      };
    });
}

function normalizeStringList(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((v) => String(v || "").trim()).filter(Boolean);
}

// normalizeLinkedMakeups는 연결 보강 ID 목록을 requests 기준 날짜·학급·교시·상태 정보로 변환합니다.
export function normalizeLinkedMakeups(rawIds, reqById) {
  const ids = normalizeStringList(rawIds);
  const map =
    reqById instanceof Map
      ? reqById
      : new Map((Array.isArray(reqById) ? reqById : []).filter((r) => r?.id).map((r) => [r.id, r]));

  return ids.map((requestId) => {
    const req = map.get(requestId) || null;
    const date = String(req?.targetDate || req?.sourceDate || "").trim();
    const className = String(req?.targetCell?.className || req?.sourceCell?.className || "").trim();
    const periodNum = Number(req?.targetCell?.period || req?.sourceCell?.period || 0);
    const period = Number.isFinite(periodNum) && periodNum > 0 ? periodNum : 0;
    const subject = String(req?.targetCell?.subject || req?.sourceCell?.subject || "").trim();
    const status = String(req?.status || "").toUpperCase();
    const statusMeta = status ? getAutoTripRequestStatusMeta(status) : null;
    const matched = Boolean(req);

    const slotParts = [];
    if (date) slotParts.push(date);
    if (className) slotParts.push(`${className}반`);
    if (period > 0) slotParts.push(`${period}교시`);
    const baseLabel = slotParts.join(" ") || (matched ? "보강 요청" : "연결 보강 (상세 확인 필요)");
    const summaryLabel = statusMeta ? `${baseLabel} (${statusMeta.label})` : baseLabel;

    return {
      requestId,
      date,
      className,
      period,
      subject,
      status,
      statusMeta,
      matched,
      summaryLabel,
    };
  });
}

// resolveActiveAutoTripTarget은 모달 대상이 오래된 스냅샷에 머물지 않도록 최신 목록에서 requestId로 재조회합니다.
// 목록 새로고침이 끝났는데 해당 항목이 사라졌으면 isMissing=true와 마지막 스냅샷을 함께 반환합니다.
export function resolveActiveAutoTripTarget(targetState, items = [], { loadedOnce = false, loading = false } = {}) {
  if (!targetState || !targetState.requestId) {
    return { item: null, isMissing: false };
  }
  const reqId = String(targetState.requestId).trim();
  const list = Array.isArray(items) ? items : [];
  const live = list.find((it) => String(it?.requestId || "").trim() === reqId) || null;
  if (live) {
    return { item: live, isMissing: false };
  }
  return {
    item: targetState.fallbackItem || null,
    isMissing: Boolean(loadedOnce && !loading),
  };
}

// normalizeAutoTripReviews는 서버 AutoTripReviewView[]와 현재 요청/시간표/교사 맵을 결합해 화면용 목록을 만듭니다.
export function normalizeAutoTripReviews(rawList, { requests = [], cells = [], teachersMap = {} } = {}) {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];

  const reqById = new Map();
  for (const r of Array.isArray(requests) ? requests : []) {
    if (r?.id) reqById.set(r.id, r);
  }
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
      const matchedReq = requestId ? reqById.get(requestId) || null : null;
      const matchedCell = origin.cellId ? cellById.get(origin.cellId) || null : null;

      const reason = String(item.reason || "").toUpperCase();
      const reasonMeta = getAutoTripReviewReasonMeta(reason);
      const kindMeta = getAutoTripOriginKindMeta(origin.kind);

      const sourceTitle = String(item.sourceTitle || "").trim();
      const sourceDisplayTitle =
        sourceTitle ||
        (reason === AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED ? "원본 삭제됨" : "원본 제목 없음");

      const snapshotStatus = String(item.requestStatus || "").toUpperCase();
      const currentStatus = String(matchedReq?.status || snapshotStatus || "").toUpperCase();
      const statusMeta = getAutoTripRequestStatusMeta(currentStatus);
      const snapshotStatusMeta =
        snapshotStatus && snapshotStatus !== currentStatus
          ? getAutoTripRequestStatusMeta(snapshotStatus)
          : null;

      const executionState = String(item.executionState || "").toUpperCase() || AUTO_TRIP_EXEC_STATE.FUTURE;
      const executionMeta = getAutoTripExecutionStateMeta(executionState);
      const replacements = normalizeReplacements(item.replacements);
      const doubleApplied = Boolean(item.doubleApplied) || replacements.some((r) => r.status === "APPROVED");
      const linkedMakeups = normalizeStringList(item.linkedMakeups);
      const linkedMakeupItems = normalizeLinkedMakeups(linkedMakeups, reqById);

      const date = origin.date || String(matchedReq?.sourceDate || matchedReq?.targetDate || "").trim();
      const className = String(matchedReq?.sourceCell?.className || matchedCell?.className || "").trim();
      const periodNum = Number(matchedReq?.sourceCell?.period || matchedCell?.period || 0);
      const period = Number.isFinite(periodNum) && periodNum > 0 ? periodNum : 0;
      const subject = String(matchedReq?.sourceCell?.subject || matchedCell?.subject || "").trim();

      const tripTeacherId =
        origin.teacherId ||
        String(matchedReq?.sourceCell?.teacherId || matchedReq?.requesterId || "").trim();
      const tripTeacherName =
        resolveTeacherName(tripTeacherId, matchedReq?.requesterName, teachersMap) || "-";

      const substituteTeacherId = String(matchedReq?.partnerId || "").trim();
      const substituteTeacherName = resolveTeacherName(
        substituteTeacherId,
        matchedReq?.partnerName,
        teachersMap
      );

      const detectedAt = String(item.detectedAt || "").trim();

      return {
        key: requestId || `${origin.sourceId || "review"}-${origin.date || idx}-${idx}`,
        requestId,
        origin,
        reason,
        reasonMeta,
        kindMeta,
        sourceTitle,
        sourceDisplayTitle,
        requestStatus: snapshotStatus,
        currentStatus,
        statusMeta,
        snapshotStatusMeta,
        executionState,
        executionMeta,
        replacements,
        doubleApplied,
        linkedMakeups,
        linkedMakeupItems,
        canCancel: currentStatus === "APPROVED" && linkedMakeups.length === 0,
        detectedAt,
        detectedAtLabel: formatAutoTripTimestamp(detectedAt),
        date,
        className,
        period,
        subject,
        tripTeacherId,
        tripTeacherName,
        substituteTeacherId,
        substituteTeacherName,
        hasMatchedRequest: Boolean(matchedReq),
      };
    })
    .sort((a, b) => {
      if (a.date && b.date && a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.date !== b.date) return a.date ? -1 : 1;
      return a.requestId.localeCompare(b.requestId);
    });
}

export function summarizeAutoTripReviews(items = []) {
  let sourceRemoved = 0;
  let notTarget = 0;
  let doubleApplied = 0;
  let linkedMakeupBlocked = 0;
  for (const item of Array.isArray(items) ? items : []) {
    if (item?.reason === AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED) sourceRemoved += 1;
    else if (item?.reason === AUTO_TRIP_REVIEW_REASON.NOT_TARGET) notTarget += 1;
    if (item?.doubleApplied) doubleApplied += 1;
    if (Array.isArray(item?.linkedMakeups) && item.linkedMakeups.length > 0) linkedMakeupBlocked += 1;
  }
  return {
    total: Array.isArray(items) ? items.length : 0,
    sourceRemoved,
    notTarget,
    doubleApplied,
    linkedMakeupBlocked,
  };
}

export function filterAutoTripReviews(items = [], reasonFilter = "ALL") {
  const safe = Array.isArray(items) ? items : [];
  if (!reasonFilter || reasonFilter === "ALL") return safe;
  return safe.filter((item) => item?.reason === reasonFilter);
}

// 경고 상자용 안내 항목을 생성합니다(숫자 중복 방지를 위해 건수 표시는 필터 버튼 줄에만 둡니다).
export function buildAutoTripReviewAlertItems(summary = {}) {
  if (!summary || !summary.total) return [];
  const items = [
    {
      badge: "자동 취소 안 됨",
      tone: "amber",
      message:
        "승인된 출장 대강은 자동으로 취소·삭제되지 않습니다. 일과계가 확인 후 사유를 남겨 직접 취소·정정하세요.",
    },
  ];
  if (summary.doubleApplied > 0) {
    items.push({
      badge: "이중 반영 주의",
      tone: "red",
      message:
        "같은 원천·교사의 새 날짜 출장 대강도 이미 승인되어 옛 날짜와 새 날짜가 모두 원장·시간표에 반영 중인 건이 있습니다.",
    });
  }
  if (summary.linkedMakeupBlocked > 0) {
    items.push({
      badge: "연결 보강 선행 정리",
      tone: "amber",
      message:
        "진행 중 보강이 연결된 출장 대강은 취소할 수 없습니다. 해당 보강을 먼저 취소·정리한 뒤 다시 시도하세요.",
    });
  }
  if (summary.sourceRemoved > 0) {
    items.push({
      badge: "✕ 원본 삭제",
      tone: "red",
      message: "원천 행사·외부 시험감독 공고가 삭제·취소됐거나 출장 연동 대상에서 제외된 건이 있습니다.",
    });
  }
  if (summary.notTarget > 0) {
    items.push({
      badge: "! 대상 제외",
      tone: "amber",
      message: "원천은 남아 있으나 날짜·인솔 교사·교시 변경으로 더는 대상이 아닌 건이 있습니다.",
    });
  }
  return items;
}
