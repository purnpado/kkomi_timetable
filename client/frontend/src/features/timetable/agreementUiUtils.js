// agreementUiUtils.js는 수업교환·결보강 신청 시 동의 대기 상태 계산,
// 서버 응답 partnerAgreements 정본 기반 참여 교사·동의 버튼 판정,
// 참고 메모 표기, 일과계 사유 필수 예외 승인 검토 및 승인 실패 오류 포맷을 담당하는 순수 유틸리티입니다.

import {
  collectCellTeacherIds,
  formatTeacherNames,
  isEmptyPeriodMakeupRequest,
  isMakeupReplaceRequest,
  isMakeupRequest,
} from "./makeupReplaceUtils.js";
import {
  formatMakeupRescheduleError,
  isRescheduleMakeupRequest,
} from "./makeupRescheduleUtils.js";

const EXCHANGE_REQUEST_TYPES = new Set([
  "SWAP",
  "MOVE",
  "TRIANGLE",
  "QUAD",
  "BLOCK_MOVE",
  "CROSS_WEEK_SWAP",
]);

const SUBSTITUTION_REQUEST_TYPES = new Set([
  "SUBSTITUTE",
  "ABSENCE_SUBSTITUTE",
  "EXTERNAL_TRIP",
  "EVENT_TRIP",
]);

export const AGREEMENT_MEMO_PLACEHOLDER = "참고 메모 (선택 · 동의 대체 안 됨, 예: 사전 구두 협의 내용)";
export const AGREEMENT_MEMO_HELPER = "참고 메모는 안내용이며 상대 교사의 실제 동의를 대신하지 않습니다.";
export const AGREEMENT_FLOW_HELP_TEXT =
  "일반 신청은 상대 교사 동의 대기로 등록됩니다. 참여 교사가 직접 동의해야 일반 승인할 수 있으며, 미동의 건은 일과계가 사유를 남기는 예외 확정으로만 승인됩니다.";

// hasPartnerAgreementMap은 서버 응답에 요청자 외 참여 교사 키가 1개 이상 담긴 partnerAgreements 맵이 있는지 판별합니다.
export function hasPartnerAgreementMap(req) {
  if (!req || !req.partnerAgreements || typeof req.partnerAgreements !== "object" || Array.isArray(req.partnerAgreements)) {
    return false;
  }
  const reqId = String(req.requesterId || "").trim();
  return Object.keys(req.partnerAgreements).some((rawKey) => {
    const id = String(rawKey || "").trim();
    return Boolean(id && id !== reqId);
  });
}

// collectLessonTeachersFromRequest는 서버 lessonTeachersFromRequest 계약에 맞춰
// 요청 유형별 원수업·교환 수업 교사(협력 교사 포함) ID 목록을 반환합니다.
function collectLessonTeachersFromRequest(req) {
  if (!req || isMakeupRequest(req)) return [];
  const reqType = String(req.requestType || "").trim().toUpperCase();
  const reqId = String(req.requesterId || "").trim();
  if (SUBSTITUTION_REQUEST_TYPES.has(reqType)) {
    const src = collectCellTeacherIds(req.sourceCell);
    if (reqId && src.includes(reqId)) return [];
    return src;
  }
  if (EXCHANGE_REQUEST_TYPES.has(reqType)) {
    const ids = [...collectCellTeacherIds(req.sourceCell)];
    if (reqType === "SWAP" || reqType === "CROSS_WEEK_SWAP") {
      ids.push(...collectCellTeacherIds(req.targetCell));
    }
    return ids;
  }
  return [];
}

// getRequestParticipants는 요청자 본인을 제외한 참여 교사 목록([{ id, name, agreed, inAgreementMap, verified }])을 반환합니다.
// 서버 응답에 partnerAgreements 키가 있으면 그 키 집합을 동의 대상의 정본으로 사용하고,
// 개별 동의 기록이 없는 옛 데이터는 verifiedParticipantIds·chainSteps·partnerId·sourceCell/targetCell·보강/재편성에서 호환 추론합니다.
export function getRequestParticipants(req, teachersMap = {}) {
  if (!req) return [];
  const reqId = String(req.requesterId || "").trim();
  const isReschedule = isRescheduleMakeupRequest(req);
  const verifiedSet = new Set(
    (Array.isArray(req.verifiedParticipantIds) ? req.verifiedParticipantIds : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  );

  const fallbackNames = new Map();
  const preferredOrder = [];
  const orderSeen = new Set();
  const pushOrder = (rawId, fallbackName = "") => {
    const id = String(rawId || "").trim();
    if (!id || id === reqId) return;
    if (fallbackName && !fallbackNames.has(id)) {
      fallbackNames.set(id, String(fallbackName).trim());
    }
    if (!orderSeen.has(id)) {
      orderSeen.add(id);
      preferredOrder.push(id);
    }
  };

  (Array.isArray(req.chainSteps) ? req.chainSteps : []).forEach((st) => pushOrder(st?.teacherId, st?.teacherName));
  pushOrder(req.partnerId, req.partnerName);
  verifiedSet.forEach((id) => pushOrder(id, ""));
  collectLessonTeachersFromRequest(req).forEach((id) => pushOrder(id, ""));
  if (isMakeupReplaceRequest(req)) {
    collectCellTeacherIds(req.targetCell).forEach((id) => pushOrder(id, ""));
    collectCellTeacherIds(req.sourceCell).forEach((id) => pushOrder(id, ""));
  }
  if (isEmptyPeriodMakeupRequest(req)) {
    collectCellTeacherIds(req.targetCell).forEach((id) => pushOrder(id, ""));
  }
  if (isReschedule) {
    collectCellTeacherIds(req.targetCell).forEach((id) => pushOrder(id, ""));
    collectCellTeacherIds(req.rescheduleRecord?.originalTargetCell).forEach((id) => pushOrder(id, ""));
  }

  if (hasPartnerAgreementMap(req)) {
    const normalizedMap = new Map();
    for (const [rawKey, val] of Object.entries(req.partnerAgreements)) {
      const id = String(rawKey || "").trim();
      if (!id || id === reqId) continue;
      if (!normalizedMap.has(id)) {
        normalizedMap.set(id, Boolean(val));
      }
    }
    const list = [];
    const emitted = new Set();
    const emit = (id) => {
      if (!normalizedMap.has(id) || emitted.has(id)) return;
      emitted.add(id);
      list.push({
        id,
        name: teachersMap[id]?.name || fallbackNames.get(id) || id,
        agreed: Boolean(normalizedMap.get(id)),
        inAgreementMap: true,
        verified: verifiedSet.has(id),
      });
    };
    preferredOrder.forEach(emit);
    for (const id of normalizedMap.keys()) {
      emit(id);
    }
    return list;
  }

  return preferredOrder.map((id) => ({
    id,
    name: teachersMap[id]?.name || fallbackNames.get(id) || id,
    agreed: isReschedule ? false : Boolean(req.partnerAgreed),
    inAgreementMap: false,
    verified: verifiedSet.has(id),
  }));
}

// isRequestAllParticipantsAgreed는 서버 participantsAllAgreed 계약에 맞춰 참여 교사 전원 동의 여부를 반환합니다.
export function isRequestAllParticipantsAgreed(req, participants = null) {
  if (!req) return false;
  const list = Array.isArray(participants) ? participants : getRequestParticipants(req);
  if (list.length === 0) return Boolean(req.partnerAgreed);
  if (!req.partnerAgreed) return false;
  if (hasPartnerAgreementMap(req) || isRescheduleMakeupRequest(req)) {
    return list.every((p) => p.agreed);
  }
  return true;
}

// canUserRespondAgreement는 현재 사용자가 이 요청에 대해 동의/거절/내 동의 취소를 수행할 수 있는지 판별합니다.
// 서버 partnerAgreements 맵이 있으면 내 ID가 맵에 키로 존재할 때만 허용하며, 기록이 없는 옛 데이터는 참여자 목록으로 호환 판별합니다.
export function canUserRespondAgreement(req, userId = "", participants = null) {
  const uid = String(userId || "").trim();
  if (!req || !uid) return false;
  if (uid === String(req.requesterId || "").trim()) return false;
  if (hasPartnerAgreementMap(req)) {
    return Object.keys(req.partnerAgreements).some((rawKey) => String(rawKey || "").trim() === uid);
  }
  const list = Array.isArray(participants) ? participants : getRequestParticipants(req);
  return list.some((p) => p.id === uid);
}

// getPendingAgreementsForUser는 현재 로그인한 교사가 아직 동의하지 않은 대기열(STAGING) 요청 목록을 반환합니다.
export function getPendingAgreementsForUser(requests = [], userId = "") {
  const uid = String(userId || "").trim();
  if (!uid) return [];
  return (requests || []).filter((r) => {
    if (!r || r.status !== "STAGING" || String(r.requesterId || "").trim() === uid) return false;
    const participants = getRequestParticipants(r);
    if (!canUserRespondAgreement(r, uid, participants)) return false;
    const mine = participants.find((p) => p.id === uid);
    return Boolean(mine && !mine.agreed);
  });
}

// formatRequestCellTeachers는 서버가 반환한 수업 셀(sourceCell/targetCell)의 주담당·협력 교사 이름 문자열을 반환합니다.
export function formatRequestCellTeachers(cell, teachersMap = {}, fallback = "-") {
  const ids = collectCellTeacherIds(cell);
  if (ids.length === 0) return fallback;
  return formatTeacherNames(ids, teachersMap, fallback);
}

// formatApprovalCommitError는 승인(/api/timetable/commit) 실패 시 서버 메시지를 화면 AlertBox용 구조로 변환합니다.
export function formatApprovalCommitError(err, { isReschedule = false } = {}) {
  const rawMessage = String(err?.message || "").trim() || "승인 처리 중 오류가 발생했습니다.";
  const sourceChanged = rawMessage.includes("원수업 교사가 바뀌어");
  const needsForceApprove =
    sourceChanged ||
    rawMessage.includes("동의가 완료되지 않아") ||
    rawMessage.includes("예외 확정");
  if (isReschedule) {
    const formatted = formatMakeupRescheduleError(err);
    return { ...formatted, needsForceApprove };
  }
  const status = Number(err?.status || 0);
  const title = sourceChanged
    ? "원수업 교사 변경 · 새 참여 교사 미동의"
    : needsForceApprove
      ? "참여 교사 동의 미완료 · 예외 확정 필요"
      : status === 409
        ? "시간표 반영 충돌"
        : "승인 처리 실패";
  const hint = sourceChanged
    ? "아래 예외 확정을 체크하고 사유를 입력해 반영하거나, 반려 후 다시 신청해 주세요."
    : needsForceApprove
      ? "아래 예외 확정을 체크하고 사유를 입력해야 반영할 수 있습니다."
      : "";
  return {
    status,
    title,
    message: rawMessage,
    hint,
    needsSameDayConfirm: false,
    needsForceApprove,
  };
}

// getManualRequestAgreementState는 수동 신청 폼에 표시할 등록 후 동의 상태 뱃지 정보를 반환합니다.
export function getManualRequestAgreementState({ isAdmin = false, instantApply = false, requesterId = "", partnerId = "" } = {}) {
  if (isAdmin && instantApply) {
    return {
      tone: "green",
      badge: "일과계 즉시 반영",
      summary: "승인 대기를 생략하고 시간표에 바로 반영합니다.",
    };
  }
  const reqId = String(requesterId || "").trim();
  const partId = String(partnerId || "").trim();
  if (partId && reqId && partId === reqId) {
    return {
      tone: "blue",
      badge: "본인 수업 변경",
      summary: "상대 교사 동의 없이 승인 대기열로 등록됩니다.",
    };
  }
  return {
    tone: "amber",
    badge: "상대 동의 대기",
    summary: "등록 후 상대 교사가 직접 동의해야 일반 승인됩니다.",
  };
}

// buildManualTimetableRequestPayload는 수동 결보강·수업교환 신청 API 요청 본문을 생성합니다.
// 일반 신청(일과계 즉시 반영 제외)은 구두 합의로 partnerAgreed를 true로 보낼 수 없습니다.
export function buildManualTimetableRequestPayload({
  reqType,
  scope,
  targetDate,
  user,
  partnerId,
  partnerName,
  agreementNote = "",
  sourceCell,
  reason = "",
  isAdmin = false,
  instantApply = false,
  isInstantSub = false,
  creditMode = "",
  creditReason = "",
}) {
  const instant = Boolean(isAdmin && instantApply);
  return {
    requestType: reqType,
    scope,
    sourceDate: targetDate,
    targetDate,
    requesterId: user?.id || "",
    requesterName: user?.name || "",
    partnerId,
    partnerName: partnerName || partnerId,
    partnerAgreed: instant,
    agreementNote: String(agreementNote || "").trim(),
    autoApprove: instant,
    sourceCell,
    targetCell: { ...sourceCell, teacherId: partnerId },
    reason,
    ...(isInstantSub ? { creditMode, creditReason: String(creditReason || "").trim() } : {}),
  };
}

// getStagingAgreementActions는 대기열 항목 1건에 대해 현재 사용자가 수행할 수 있는
// 참여자 본인 동작(동의·거절·내 동의 취소)과 일과계 승인 검토 동작(승인 검토·예외 승인 검토)을 분리해 반환합니다.
// 사유 없는 일과계 대리 "전원 동의 확인" 동작은 제공하지 않습니다.
export function getStagingAgreementActions({
  request,
  userId = "",
  isAdmin = false,
  participants = [],
  allAgreed = false,
}) {
  const uid = String(userId || "").trim();
  const list = Array.isArray(participants) ? participants : [];
  const canRespond = request ? canUserRespondAgreement(request, uid, list) : Boolean(uid && list.some((p) => p.id === uid));
  const myParticipant = canRespond ? list.find((p) => p.id === uid) || null : null;
  const myAgreed = Boolean(myParticipant?.agreed);
  const agreedCount = list.filter((p) => p.agreed).length;

  return {
    myParticipant,
    agreedCount,
    totalParticipants: list.length,
    canAgree: Boolean(myParticipant && !myAgreed),
    canDecline: Boolean(myParticipant && !myAgreed),
    canCancelMyAgreement: Boolean(myParticipant && myAgreed),
    canOpenApproval: Boolean(isAdmin && allAgreed),
    canOpenExceptionApproval: Boolean(isAdmin && !allAgreed),
    canCancelRequest: Boolean(isAdmin || (uid && request?.requesterId === uid)),
    statusBadge: allAgreed
      ? { tone: "green", label: list.length > 0 ? "전원 동의 완료" : "동의 완료" }
      : { tone: "red", label: "동의 대기 중" },
  };
}

// buildAgreementRespondPayload는 참여자 본인의 동의·거절·동의 취소 API 요청 본문을 생성합니다.
export function buildAgreementRespondPayload({ requestId, userName = "", agreed = false, decline = false }) {
  const actor = String(userName || "").trim();
  if (decline) {
    return {
      requestId,
      agreed: false,
      decline: true,
      note: actor ? `${actor} 요청 거절` : "요청 거절",
    };
  }
  return {
    requestId,
    agreed: Boolean(agreed),
    decline: false,
    note: actor ? `${actor} ${agreed ? "직접 동의" : "동의 취소"}` : agreed ? "직접 동의" : "동의 취소",
  };
}

// shouldSetCrossWeekPartnerAgreed는 다른 주 교환 신청 시 사전 동의 여부를 결정합니다.
// 상대 교사가 본인 외 타인인 경우 항상 미동의(false)로 시작합니다.
export function shouldSetCrossWeekPartnerAgreed({ requesterId = "", partnerId = "" } = {}) {
  const reqId = String(requesterId || "").trim();
  const partId = String(partnerId || "").trim();
  return Boolean(reqId && partId && reqId === partId);
}

// buildSubstitutionSubmitNotification은 대강 신청(POST /api/timetable/requests) 서버 응답 정본을 기준으로
// 완료 토스트 제목·안내 문구를 생성합니다.
// 목록의 동의 상태 판정(getRequestParticipants·isRequestAllParticipantsAgreed)과 동일한 기준을 사용해
// 일과계 본인 대강 등 전원 동의 완료된 대기 등록에 '상대 교사 동의 대기'가 잘못 표시되지 않도록 합니다.
export function buildSubstitutionSubmitNotification({
  savedRequest = null,
  instantApply = false,
  teachersMap = {},
} = {}) {
  const status = String(savedRequest?.status || "").trim().toUpperCase();
  // 실 서버(pkg/protocol/models.go StatusApproved)는 즉시 반영 완료 시 status="APPROVED"를 반환합니다.
  // 구버전 호환을 위해 status="COMMITTED" 또는 status 없는 응답의 instantApply 폴백만 유지하며,
  // status="STAGING" 등 명시적 상태가 있으면 instantApply 플래그보다 서버 응답 정본을 우선합니다.
  if (status === "APPROVED" || status === "COMMITTED" || (!status && instantApply)) {
    return {
      title: "대강 즉시 반영 완료",
      message: "일과계 즉시 반영으로 처리되었습니다.",
    };
  }
  if (!savedRequest || typeof savedRequest !== "object") {
    return {
      title: "대강 승인 대기 등록 완료",
      message: "승인 대기열에 등록되었습니다.",
    };
  }
  const participants = getRequestParticipants(savedRequest, teachersMap);
  const allAgreed = isRequestAllParticipantsAgreed(savedRequest, participants);
  if (allAgreed) {
    return {
      title: "대강 승인 대기 등록 완료",
      message:
        participants.length > 0
          ? "전원 동의 완료 상태로 승인 대기열에 등록되었습니다. 일과계 승인 후 시간표에 반영됩니다."
          : "추가 동의 없이 승인 대기열에 등록되었습니다. 일과계 승인 후 시간표에 반영됩니다.",
    };
  }
  const pendingNames = participants
    .filter((p) => !p.agreed)
    .map((p) => String(p.name || "").trim())
    .filter(Boolean);
  if (pendingNames.length > 0) {
    const namesLabel =
      pendingNames.length > 1
        ? `${pendingNames.join("·")} 교사(${pendingNames.length}명)`
        : `${pendingNames[0]} 교사`;
    return {
      title: "대강 신청 완료",
      message: `${namesLabel} 동의 대기 상태로 등록되었습니다. 대상 교사 화면에 동의 알림이 표시됩니다.`,
    };
  }
  return {
    title: "대강 신청 완료",
    message: "상대 교사 동의 대기 상태로 등록되었습니다. 대상 교사 화면에 동의 알림이 표시됩니다.",
  };
}
