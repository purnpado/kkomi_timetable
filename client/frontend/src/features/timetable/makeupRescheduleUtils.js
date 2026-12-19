// 승인된 실시 전 보강(MAKEUP_CLASS) 일정 재편성 유틸리티
// 서버 계약(pkg/protocol/models_makeup_reschedule.go, server/internal/modules/timetable/makeup_reschedule.go)을 따릅니다.

import {
  collectCellTeacherIds,
  formatTeacherNames,
  isMakeupReplaceRequest,
  isMakeupRequest,
  MAKEUP_MODE_REPLACE_LESSON,
  MAKEUP_REQUEST_TYPE,
  validateDonorSurplusInput,
} from "./makeupReplaceUtils.js";
import { getLocalTodayISO, isMakeupDatePassed } from "./makeupNotHeldUtils.js";
import { getLatestMakeupCancellation, isCancelledMakeupRequest, isMakeupSameDay } from "./makeupCancelUtils.js";

export const MAKEUP_MODE_BLANK = "";

export const RESCHEDULE_REASON_CHIPS = [
  "학급·행사 일정 변경으로 보강 재편성",
  "담당 교사 일정 변경으로 보강 재편성",
  "보강 교시 조정",
];

// isRescheduleMakeupRequest는 기존 승인 보강을 대체하는 재편성 보강 신청인지 판별합니다.
export function isRescheduleMakeupRequest(req) {
  if (!isMakeupRequest(req)) return false;
  return Boolean(String(req.reschedulesMakeupId || "").trim());
}

// isCancelledByReschedule은 보강이 일정 재편성 승인으로 대체·취소(CANCELLED)되었는지 판별합니다.
export function isCancelledByReschedule(req) {
  if (!isCancelledMakeupRequest(req)) return false;
  const latest = getLatestMakeupCancellation(req);
  return Boolean(String(latest?.rescheduledToId || "").trim());
}

// getIsoDayOfWeek는 YYYY-MM-DD 날짜의 요일(월=1..토=6, 일=0)을 반환합니다(Go time.Weekday 규격과 일치).
export function getIsoDayOfWeek(dateStr) {
  const s = String(dateStr || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 0;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return 0;
  }
  return dt.getUTCDay();
}

// getRescheduleParticipantIds는 보강 일정 재편성에서 신청자 본인을 제외한 동의 대상 교사 ID 목록을 반환합니다.
// 서버 CollectParticipantTeacherIDs + rescheduleParticipantIDs 계약:
// 기존·새 보강 교사(협력 교사 포함) + 수업 대체형 시 새 내어주는 교사(협력 교사 포함), 신청자 제외.
// 기존 내어준 교사는 수업이 돌아오므로 알림만 받으며 동의 대상에서 제외합니다.
export function getRescheduleParticipantIds(req, originalReq = null) {
  if (!req) return [];
  const isReschedule = isRescheduleMakeupRequest(req) || Boolean(originalReq);
  if (!isReschedule) return [];
  const reqId = String(req.requesterId || "").trim();
  const seen = new Set();
  const out = [];
  const add = (id) => {
    const trimmed = String(id || "").trim();
    if (!trimmed || trimmed === reqId || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  add(req.partnerId);
  if (isMakeupReplaceRequest(req)) {
    collectCellTeacherIds(req.targetCell).forEach(add);
    collectCellTeacherIds(req.sourceCell).forEach(add);
  }
  collectCellTeacherIds(req.targetCell).forEach(add);
  const origTargetCell = req.rescheduleRecord?.originalTargetCell || originalReq?.targetCell || null;
  collectCellTeacherIds(origTargetCell).forEach(add);
  return out;
}

// getMakeupInvolvedTeacherIds는 보강의 신청자·보강 교사·내어준 교사(협력 교사 포함) ID 목록을 반환합니다.
export function getMakeupInvolvedTeacherIds(req) {
  if (!req) return [];
  const seen = new Set();
  const out = [];
  const add = (id) => {
    const trimmed = String(id || "").trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  add(req.requesterId);
  add(req.partnerId);
  collectCellTeacherIds(req.targetCell).forEach(add);
  if (isMakeupReplaceRequest(req)) {
    collectCellTeacherIds(req.sourceCell).forEach(add);
  }
  return out;
}

// findPendingRescheduleForOriginal은 기존 보강 ID를 대체하려는 승인 대기(STAGING) 재편성 신청을 찾습니다.
export function findPendingRescheduleForOriginal(origId, requests = []) {
  const id = String(origId || "").trim();
  if (!id) return null;
  return (
    (requests || []).find(
      (r) =>
        String(r?.status || "").trim().toUpperCase() === "STAGING" &&
        String(r?.reschedulesMakeupId || "").trim() === id
    ) || null
  );
}

// canRescheduleApprovedMakeup은 승인된 실시 전 보강을 현재 사용자가 재편성 신청할 수 있는지 판별합니다.
export function canRescheduleApprovedMakeup(
  req,
  { userId = "", isAdmin = false, requests = [], todayISO = getLocalTodayISO() } = {}
) {
  const status = String(req?.status || "").trim().toUpperCase();
  const sameDay = isMakeupSameDay(req, todayISO);
  const datePassed = isMakeupDatePassed(req, todayISO);
  const pendingReschedule = req?.id ? findPendingRescheduleForOriginal(req.id, requests) : null;
  const hasPendingReschedule = Boolean(pendingReschedule);

  const blocked = (blockedReason) => ({
    status,
    canReschedule: false,
    sameDay,
    datePassed,
    hasPendingReschedule,
    pendingReschedule,
    blockedReason,
  });

  if (!isMakeupRequest(req)) {
    return blocked("보강(MAKEUP_CLASS) 신청만 일정 재편성 대상입니다.");
  }
  if (status !== "APPROVED") {
    return blocked(
      status === "CANCELLED"
        ? "이미 취소·대체된 보강은 재편성할 수 없습니다."
        : status === "NOT_HELD"
          ? "미실시 정정(NOT_HELD)된 보강은 재편성 대상이 아닙니다."
          : `승인(APPROVED) 상태의 보강만 재편성할 수 있습니다. (현재: ${status || "알 수 없음"})`
    );
  }
  const targetDate = String(req?.targetDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    return blocked("기존 보강 날짜를 확인할 수 없어 재편성할 수 없습니다.");
  }
  if (datePassed) {
    return blocked(
      "기존 보강 날짜가 지나 실시된 것으로 처리되었습니다. 실제로 실시하지 않았다면 '미실시 정정'을 사용하세요."
    );
  }
  if (hasPendingReschedule) {
    return blocked(
      `이미 승인 대기 중인 재편성 신청(${pendingReschedule.targetDate || "-"} ${pendingReschedule.targetCell?.period || ""}교시)이 있습니다. 해당 신청을 철회·반려한 뒤 다시 신청하세요.`
    );
  }
  const uid = String(userId || "").trim();
  if (!isAdmin && (!uid || !getMakeupInvolvedTeacherIds(req).includes(uid))) {
    return blocked("기존 보강의 신청자·보강 교사·내어준 교사 또는 일과계만 재편성을 신청할 수 있습니다.");
  }
  return {
    status,
    canReschedule: true,
    sameDay,
    datePassed: false,
    hasPendingReschedule: false,
    pendingReschedule: null,
    blockedReason: "",
  };
}

// isSameMakeupSlot은 기존 보강과 새 보강이 날짜·교시·보강 교사·방식이 모두 같은지 판별합니다.
export function isSameMakeupSlot(origReq, { targetDate = "", period = 0, makeupMode = "", makeupTeacherIds = [] } = {}) {
  const origDate = String(origReq?.targetDate || "").trim();
  const nextDate = String(targetDate || "").trim();
  const origPeriod = Number(origReq?.targetCell?.period || 0);
  const nextPeriod = Number(period || 0);
  const origMode = String(origReq?.makeupMode || "").trim().toUpperCase();
  const nextMode = String(makeupMode || "").trim().toUpperCase();
  const origTeachers = [...collectCellTeacherIds(origReq?.targetCell)].sort();
  const nextTeachers = [...(makeupTeacherIds || []).map((t) => String(t || "").trim()).filter(Boolean)].sort();
  if (origDate !== nextDate || origPeriod !== nextPeriod || origMode !== nextMode) {
    return false;
  }
  if (origTeachers.length !== nextTeachers.length) return false;
  return origTeachers.every((t, i) => t === nextTeachers[i]);
}

// validateMakeupRescheduleInput은 보강 일정 재편성 신청·즉시 반영 입력값을 서버 계약에 맞게 검증합니다.
export function validateMakeupRescheduleInput({
  originalReq,
  nextMode = MAKEUP_MODE_BLANK,
  targetDate = "",
  period = 0,
  makeupTeacherId = "",
  candidate = null,
  isAdmin = false,
  instantApply = false,
  donorSurplusConfirmed = false,
  donorSurplusNote = "",
  originalSameDay = false,
  confirmOriginalSameDayNotHeld = false,
  todayISO = getLocalTodayISO(),
}) {
  if (!originalReq || !isMakeupRequest(originalReq) || String(originalReq.status || "").toUpperCase() !== "APPROVED") {
    return { valid: false, error: "재편성할 승인 보강 정보가 올바르지 않습니다." };
  }
  const normalizedMode = String(nextMode || "").trim().toUpperCase();
  const isReplace = normalizedMode === MAKEUP_MODE_REPLACE_LESSON;
  const effDate = isReplace ? String(candidate?.date || "").trim() : String(targetDate || "").trim();
  const effPeriod = isReplace ? Number(candidate?.period || 0) : Number(period || 0);
  const effTeacherId = String(makeupTeacherId || "").trim();

  if (isReplace && !candidate) {
    return { valid: false, error: "수업 대체형 재편성은 대체할 원수업 후보를 먼저 선택해야 합니다." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effDate)) {
    return { valid: false, error: "새 보강 날짜(YYYY-MM-DD)를 올바르게 입력해 주세요." };
  }
  if (todayISO && effDate < todayISO) {
    return { valid: false, error: `지난 날짜(${effDate})로는 재편성할 수 없습니다.` };
  }
  if (!Number.isInteger(effPeriod) || effPeriod < 1) {
    return { valid: false, error: "새 보강 교시를 1교시 이상으로 선택해 주세요." };
  }
  if (!effTeacherId) {
    return { valid: false, error: "보강 담당 교사를 선택해 주세요." };
  }
  if (
    isSameMakeupSlot(originalReq, {
      targetDate: effDate,
      period: effPeriod,
      makeupMode: normalizedMode,
      makeupTeacherIds: [effTeacherId],
    })
  ) {
    return {
      valid: false,
      error: "기존 보강과 날짜·교시·보강 교사·방식이 모두 같아 바꿀 내용이 없습니다.",
    };
  }
  const isInstant = Boolean(isAdmin && instantApply);
  if (isInstant && isReplace) {
    const surplus = validateDonorSurplusInput({ confirmed: donorSurplusConfirmed, note: donorSurplusNote });
    if (!surplus.valid) {
      return { valid: false, error: surplus.error, surplusError: surplus.error };
    }
  }
  if (isInstant && Boolean(originalSameDay) && !Boolean(confirmOriginalSameDayNotHeld)) {
    const msg = "기존 보강이 오늘 날짜입니다. '기존 보강을 실제로 실시하지 않았음'을 확인(체크)해야 즉시 반영할 수 있습니다.";
    return { valid: false, error: msg, sameDayError: msg };
  }
  return { valid: true, error: "" };
}

// buildMakeupRescheduleSubmitPayload는 POST /api/timetable/requests 재편성 요청 본문을 조립합니다.
export function buildMakeupRescheduleSubmitPayload({
  originalReq,
  nextMode = MAKEUP_MODE_BLANK,
  targetDate = "",
  period = 0,
  makeupTeacherId = "",
  candidate = null,
  room = "",
  reason = "",
  requesterId = "",
  requesterName = "",
  teachersMap = {},
  isAdmin = false,
  instantApply = false,
  donorSurplusConfirmed = false,
  donorSurplusNote = "",
  originalSameDay = false,
  confirmOriginalSameDayNotHeld = false,
}) {
  const normalizedMode = String(nextMode || "").trim().toUpperCase();
  const isReplace = normalizedMode === MAKEUP_MODE_REPLACE_LESSON;
  const origTarget = originalReq?.targetCell || {};
  const origClass = String(origTarget.className || originalReq?.sourceCell?.className || "").trim();
  const origSubject = String(origTarget.subject || originalReq?.sourceCell?.subject || "").trim();
  const origGrade = Number(origTarget.grade || originalReq?.sourceCell?.grade || 0);
  const effTeacherId = String(makeupTeacherId || "").trim();
  const trimmedReason = String(reason || "").trim() || "보강 일정 재편성";
  const trimmedRoom = String(room || "").trim();
  const instant = Boolean(isAdmin && instantApply);
  const linkedSubId = String(originalReq?.linkedSubstitutionId || "").trim();

  let effDate = String(targetDate || "").trim();
  let effPeriod = Number(period || 0);
  let effDayOfWeek = getIsoDayOfWeek(effDate);
  let sourceCell;

  if (isReplace && candidate) {
    const lesson = candidate.lesson || {};
    effDate = String(candidate.date || "").trim();
    effPeriod = Number(candidate.period || lesson.period || 0);
    effDayOfWeek = Number(candidate.dayOfWeek || lesson.dayOfWeek || getIsoDayOfWeek(effDate));
    sourceCell = lesson;
  }

  const targetCell = {
    className: origClass,
    grade: isReplace && candidate?.lesson?.grade ? candidate.lesson.grade : origGrade,
    dayOfWeek: effDayOfWeek,
    period: effPeriod,
    subject: origSubject,
    teacherId: effTeacherId,
    ...(trimmedRoom ? { room: trimmedRoom } : origTarget.room && !isReplace ? { room: origTarget.room } : {}),
  };

  const payload = {
    requestType: MAKEUP_REQUEST_TYPE,
    scope: "DATE_ONLY",
    sourceDate: effDate,
    targetDate: effDate,
    reschedulesMakeupId: String(originalReq?.id || "").trim(),
    targetCell,
    reason: trimmedReason,
    ...(linkedSubId ? { linkedSubstitutionId: linkedSubId } : {}),
  };

  if (isReplace) {
    payload.makeupMode = MAKEUP_MODE_REPLACE_LESSON;
    payload.sourceCell = sourceCell;
  } else {
    payload.makeupMode = "";
    if (effTeacherId && effTeacherId !== String(requesterId || "").trim()) {
      payload.partnerId = effTeacherId;
      payload.partnerName = teachersMap?.[effTeacherId]?.name || effTeacherId;
      payload.partnerAgreed = false;
    }
  }

  if (isAdmin && requesterId) {
    payload.requesterId = requesterId;
    payload.requesterName = requesterName || requesterId;
  }

  if (instant) {
    payload.autoApprove = true;
    payload.partnerAgreed = true;
    if (isReplace) {
      payload.donorSurplusConfirmed = Boolean(donorSurplusConfirmed);
      payload.donorSurplusNote = String(donorSurplusNote || "").trim();
    }
    if (Boolean(originalSameDay) && Boolean(confirmOriginalSameDayNotHeld)) {
      payload.confirmOriginalSameDayNotHeld = true;
    }
  }

  return payload;
}

// getRescheduleOriginalSummary는 재편성 요청의 기존 승인 보강 정보(서버 rescheduleRecord 우선)를 정리해 반환합니다.
export function getRescheduleOriginalSummary(req, requests = [], teachersMap = {}) {
  const rec = req?.rescheduleRecord || null;
  const origId = String(rec?.originalId || req?.reschedulesMakeupId || "").trim();
  const origReq = origId ? (requests || []).find((r) => String(r?.id || "").trim() === origId) || null : null;

  const targetCell = rec?.originalTargetCell || origReq?.targetCell || {};
  const sourceCell = rec?.originalSourceCell || (origReq && isMakeupReplaceRequest(origReq) ? origReq.sourceCell : null);
  const mode = String(rec?.originalMakeupMode ?? origReq?.makeupMode ?? "").trim().toUpperCase();
  const isReplace = mode === MAKEUP_MODE_REPLACE_LESSON;
  const date = String(rec?.originalDate || origReq?.targetDate || "").trim();
  const dayOfWeek = targetCell.dayOfWeek || sourceCell?.dayOfWeek || getIsoDayOfWeek(date);
  const makeupIds = collectCellTeacherIds(targetCell);
  const donorIds = sourceCell ? collectCellTeacherIds(sourceCell) : [];
  const partnerId = String(rec?.originalPartnerId || origReq?.partnerId || "").trim();

  return {
    originalId: origId,
    date,
    dayOfWeek,
    period: Number(targetCell.period || sourceCell?.period || 0),
    className: String(targetCell.className || sourceCell?.className || "").trim(),
    subject: String(targetCell.subject || "").trim(),
    makeupMode: mode,
    isReplace,
    makeupTeacherIds: makeupIds,
    makeupTeacherNames: formatTeacherNames(makeupIds, teachersMap, origReq?.requesterName || "-"),
    donorSubject: sourceCell?.subject || "",
    donorTeacherNames: isReplace
      ? formatTeacherNames(donorIds, teachersMap, teachersMap?.[partnerId]?.name || origReq?.partnerName || "-")
      : "",
    room: targetCell.room || sourceCell?.room || "",
    linkedSubstitutionId: String(rec?.originalLinkedSubstitutionId || origReq?.linkedSubstitutionId || "").trim(),
    originalWasHeld: Boolean(rec?.originalWasHeld),
    originalSameDay: Boolean(rec?.originalSameDay),
    sameDayNotHeldConfirmed: Boolean(rec?.sameDayNotHeldConfirmed),
    approvedAt: String(rec?.approvedAt || "").trim(),
  };
}

// getRescheduleNextSummary는 재편성 신청(또는 작성 중인 새 보강)의 새 일정 정보를 반환합니다.
export function getRescheduleNextSummary(req, teachersMap = {}) {
  const tgt = req?.targetCell || {};
  const src = req?.sourceCell || null;
  const mode = String(req?.makeupMode || "").trim().toUpperCase();
  const isReplace = mode === MAKEUP_MODE_REPLACE_LESSON;
  const date = String(req?.targetDate || req?.sourceDate || "").trim();
  const dayOfWeek = tgt.dayOfWeek || src?.dayOfWeek || getIsoDayOfWeek(date);
  const makeupIds = collectCellTeacherIds(tgt);
  const donorIds = isReplace && src ? collectCellTeacherIds(src) : [];

  return {
    date,
    dayOfWeek,
    period: Number(tgt.period || src?.period || 0),
    className: String(tgt.className || src?.className || "").trim(),
    subject: String(tgt.subject || "").trim(),
    makeupMode: mode,
    isReplace,
    makeupTeacherIds: makeupIds,
    makeupTeacherNames: formatTeacherNames(makeupIds, teachersMap, "-"),
    donorSubject: isReplace ? src?.subject || "" : "",
    donorTeacherNames: isReplace
      ? formatTeacherNames(donorIds, teachersMap, req?.partnerName || "-")
      : "",
    room: tgt.room || (isReplace ? src?.room : "") || "",
  };
}

// isRescheduleOriginalSameDay는 재편성 대상 기존 보강 날짜가 오늘(당일)인지 판별합니다.
export function isRescheduleOriginalSameDay(req, requests = [], todayISO = getLocalTodayISO()) {
  if (!isRescheduleMakeupRequest(req)) return false;
  const orig = getRescheduleOriginalSummary(req, requests);
  const today = String(todayISO || "").trim() || getLocalTodayISO();
  return Boolean(orig.date && today && orig.date === today);
}

// getRescheduleChangedLabels는 기존 보강과 새 보강 사이에서 달라진 항목 라벨 목록을 반환합니다.
export function getRescheduleChangedLabels(origSummary, nextSummary) {
  if (!origSummary || !nextSummary) return [];
  const changes = [];
  if (origSummary.date && nextSummary.date && origSummary.date !== nextSummary.date) changes.push("날짜 변경");
  if (origSummary.period && nextSummary.period && origSummary.period !== nextSummary.period) changes.push("교시 변경");
  if (origSummary.isReplace !== nextSummary.isReplace) changes.push("보강 방식 변경");
  const origTeachers = [...(origSummary.makeupTeacherIds || [])].sort().join(",");
  const nextTeachers = [...(nextSummary.makeupTeacherIds || [])].sort().join(",");
  if (origTeachers && nextTeachers && origTeachers !== nextTeachers) changes.push("보강 교사 변경");
  return changes;
}

// formatMakeupRescheduleError는 보강 일정 재편성 신청·승인 오류(400/403/409)를 사용자 안내 구조로 변환합니다.
export function formatMakeupRescheduleError(err) {
  const status = Number(err?.status || 0);
  const rawMessage = String(err?.message || "").trim() || "보강 일정 재편성 처리 중 오류가 발생했습니다.";

  if (status === 409) {
    const needsSameDayConfirm =
      rawMessage.includes("confirmOriginalSameDayNotHeld") ||
      (rawMessage.includes("당일 보강") && rawMessage.includes("실시하지 않았음"));
    const isDuplicate = rawMessage.includes("이미 승인 대기 중인 재편성");
    const isAlreadyProcessed =
      rawMessage.includes("승인 상태가 아닙니다") || rawMessage.includes("날짜") && rawMessage.includes("미실시 정정");
    const isSlotConflict = rawMessage.includes("겹칩니다") || rawMessage.includes("이미") && rawMessage.includes("수업");

    return {
      status,
      isConflict: true,
      needsSameDayConfirm,
      title: needsSameDayConfirm
        ? "당일 기존 보강 미실시 확인 필요"
        : isDuplicate
          ? "중복 재편성 신청 불가 (1건 제한)"
          : isAlreadyProcessed
            ? "기존 보강 상태 변경 · 재편성 불가"
            : isSlotConflict
              ? "새 보강 시간표 충돌"
              : "보강 일정 재편성 충돌 (409)",
      message: rawMessage,
      hint: needsSameDayConfirm
        ? "기존 보강이 오늘 날짜입니다. 기존 보강을 실제로 실시하지 않은 것이 맞으면 확인란을 체크한 뒤 다시 진행하세요. 실패 시 기존 보강은 승인 상태로 유지됩니다."
        : isDuplicate
          ? "기존 보강 1건에는 승인 대기 중인 재편성 신청을 1건만 둘 수 있습니다. 기존 대기 신청을 철회·반려한 뒤 다시 신청하세요."
          : isAlreadyProcessed
            ? "기존 보강이 이미 취소·정정되었거나 날짜가 지났습니다. 최신 목록을 확인해 주세요."
            : "기존 보강은 승인 상태로 그대로 유지되었습니다. 새 날짜·교시나 충돌 수업을 확인한 뒤 다시 시도해 주세요.",
    };
  }
  if (status === 403) {
    return { status, isConflict: false, needsSameDayConfirm: false, title: "재편성 신청 권한 없음", message: rawMessage, hint: "일반 교사는 기존 보강의 신청자·보강 교사·내어준 교사일 때만 재편성을 신청할 수 있습니다." };
  }
  if (status === 400) {
    return { status, isConflict: false, needsSameDayConfirm: false, title: "재편성 입력값 확인 필요", message: rawMessage, hint: "같은 학급·과목이며 기존 보강과 날짜·교시·보강 교사·방식 중 하나 이상이 달라야 합니다." };
  }
  return { status, isConflict: false, needsSameDayConfirm: false, title: "보강 일정 재편성 실패", message: rawMessage, hint: "" };
}
