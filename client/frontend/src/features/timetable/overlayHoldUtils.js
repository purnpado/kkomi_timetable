// 승인된 일회성 대강·주차 교환 반영 보류 및 보류 대강 연결 보강 집계·표시 유틸리티
// 핵심 판별 함수는 overlayHoldCore.js에서 가져와 함께 내보냅니다.

import { collectCellTeacherIds, formatTeacherNames, isMakeupRequest } from "./makeupReplaceUtils.js";
import { isNotHeldMakeupRequest } from "./makeupNotHeldUtils.js";
import {
  OVERLAY_HOLD_CODE_LESSON_CHANGED,
  OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
  OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
  OVERLAY_HOLD_CODE_SOURCE_BLOCKED,
  OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
  OVERLAY_HOLD_KIND_SUBSTITUTION,
  buildOverlayHoldMap,
  getOverlayHoldCodeMeta,
  getOverlayHoldForRequest,
  getOverlayHoldKindLabel,
  getOverlayHoldStatusMeta,
  isExcludedOverlayHoldRequest,
  isOverlayHoldExcluded,
  isOverlayHoldHistoryMissing,
  isOverlayHoldPartialPast,
  isOverlayHoldPastReview,
  isOverlayHoldRecordedHold,
  isOverlayHoldRequest,
  isPastReviewOverlayHoldRequest,
  normalizeOverlayHold,
} from "./overlayHoldCore.js";

export {
  OVERLAY_HOLD_CODE_LESSON_CHANGED,
  OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
  OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
  OVERLAY_HOLD_CODE_SOURCE_BLOCKED,
  OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
  OVERLAY_HOLD_KIND_SUBSTITUTION,
  buildOverlayHoldMap,
  getOverlayHoldCodeMeta,
  getOverlayHoldForRequest,
  getOverlayHoldKindLabel,
  getOverlayHoldStatusMeta,
  isExcludedOverlayHoldRequest,
  isOverlayHoldExcluded,
  isOverlayHoldHistoryMissing,
  isOverlayHoldPartialPast,
  isOverlayHoldPastReview,
  isOverlayHoldRecordedHold,
  isOverlayHoldRequest,
  isPastReviewOverlayHoldRequest,
  normalizeOverlayHold,
};

const DEFAULT_LINKED_SUB_HOLD_REASON =
  "연결된 대강이 반영 보류(집계 제외)되어 이 보강이 회복할 결손이 확정되지 않았습니다. 확정된 결손 보충으로 보지 말고 시수 확정 전 확인하세요.";

// getLinkedSubstitutionHoldForRequest는 승인 보강(MAKEUP_CLASS)에 연결된 대강이 반영 보류(집계 제외)인 경우
// 그 보류 정보를 반환합니다(/api/timetable/neis의 linkedSubstitutionHold 우선, 없으면 heldLinkedMakeupIds·overlayHoldSource 사용).
export function getLinkedSubstitutionHoldForRequest(req, overlayHoldSource = null, heldLinkedMakeupIdSet = null) {
  if (!req || !isMakeupRequest(req)) return null;
  if (req.linkedSubstitutionHold && typeof req.linkedSubstitutionHold === "object") {
    return normalizeOverlayHold(req.linkedSubstitutionHold);
  }
  if (String(req.status || "").trim().toUpperCase() !== "APPROVED") return null;
  const linkedSubId = String(req.linkedSubstitutionId || "").trim();
  const reqId = String(req.id || "").trim();
  const holdMap =
    overlayHoldSource instanceof Map
      ? overlayHoldSource
      : Array.isArray(overlayHoldSource)
        ? buildOverlayHoldMap(overlayHoldSource)
        : null;
  if (linkedSubId && holdMap) {
    const h = holdMap.get(linkedSubId);
    if (h && isOverlayHoldExcluded(h) && h.kind === OVERLAY_HOLD_KIND_SUBSTITUTION) {
      return h;
    }
  }
  const inLinkedSet =
    reqId &&
    ((heldLinkedMakeupIdSet instanceof Set && heldLinkedMakeupIdSet.has(reqId)) ||
      (Array.isArray(heldLinkedMakeupIdSet) && heldLinkedMakeupIdSet.includes(reqId)));
  if (inLinkedSet) {
    return normalizeOverlayHold({
      requestId: linkedSubId || reqId,
      requestType: "SUBSTITUTE",
      kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
      code: "",
      reason: DEFAULT_LINKED_SUB_HOLD_REASON,
    });
  }
  return null;
}

// isHeldLinkedMakeupRequest는 보강 요청이 반영 보류 대강에 연결되어 결손 보충이 미확정 상태인지 반환합니다.
export function isHeldLinkedMakeupRequest(req, overlayHoldSource = null, heldLinkedMakeupIdSet = null) {
  return Boolean(getLinkedSubstitutionHoldForRequest(req, overlayHoldSource, heldLinkedMakeupIdSet));
}

// resolveHeldLinkedMakeupItems는 보류 대강에 연결된 승인 보강 목록을 표시용 배열로 변환합니다.
export function resolveHeldLinkedMakeupItems(heldLinkedMakeupIds = [], requests = [], overlayHoldSource = null) {
  const idSet = new Set(
    (Array.isArray(heldLinkedMakeupIds) ? heldLinkedMakeupIds : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  );
  const reqMap = new Map();
  for (const r of requests || []) {
    const id = String(r?.id || "").trim();
    if (!id) continue;
    reqMap.set(id, r);
    if (isHeldLinkedMakeupRequest(r, overlayHoldSource, idSet)) {
      idSet.add(id);
    }
  }
  const out = [];
  for (const id of idSet) {
    const req = reqMap.get(id) || null;
    if (req && String(req.status || "").trim().toUpperCase() !== "APPROVED") continue;
    const linkedHold = req
      ? getLinkedSubstitutionHoldForRequest(req, overlayHoldSource, idSet)
      : normalizeOverlayHold({
          requestId: id,
          kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
          reason: DEFAULT_LINKED_SUB_HOLD_REASON,
        });
    out.push({ id, request: req, linkedHold });
  }
  out.sort((a, b) => {
    const da = a.request?.targetDate || a.request?.sourceDate || "";
    const db = b.request?.targetDate || b.request?.sourceDate || "";
    if (da !== db) return da.localeCompare(db);
    return a.id.localeCompare(b.id);
  });
  return out;
}

// summarizeOverlayHolds는 학기 원장 응답에서 대강·주차 교환 반영 보류(미반영), 보류 이력 구분(recorded/partialPast/historyMissing),
// 보류 대강 연결 보강(heldLinkedMakeupIds/heldLinkedMakeupHours) 및 실시 확인 필요 건수를 구분 집계합니다.
// 보강 자체의 적용 보류(heldMakeupIds·makeupHeldCount·heldMakeupHours)와 절대 섞지 않습니다.
export function summarizeOverlayHolds(report) {
  const summary = report?.summary || {};
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  const heldSubstitutionIds = Array.isArray(report?.heldSubstitutionIds)
    ? Array.from(new Set(report.heldSubstitutionIds.map((id) => String(id || "").trim()).filter(Boolean)))
    : [];
  const heldLinkedMakeupIds = Array.isArray(report?.heldLinkedMakeupIds)
    ? Array.from(new Set(report.heldLinkedMakeupIds.map((id) => String(id || "").trim()).filter(Boolean)))
    : [];
  const overlayHolds = Array.isArray(report?.overlayHolds)
    ? report.overlayHolds.map(normalizeOverlayHold).filter((h) => h && h.requestId)
    : [];

  const excludedOverlayHolds = overlayHolds.filter((h) => isOverlayHoldExcluded(h));
  const reviewOverlayHolds = overlayHolds.filter((h) => isOverlayHoldPastReview(h));
  const subFromHolds = excludedOverlayHolds.filter((h) => h.kind === OVERLAY_HOLD_KIND_SUBSTITUTION).length;
  const swapFromHolds = excludedOverlayHolds.filter((h) => h.kind === OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP).length;
  const rowHeldSubTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.heldSubstitutionHours || 0)),
    0
  );
  const rowHeldLinkedMakeupTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.heldLinkedMakeupHours || 0)),
    0
  );
  const summarySubCount = Math.max(0, Number(summary.substitutionHeldCount || 0));
  const summarySwapCount = Math.max(0, Number(summary.crossWeekSwapHeldCount || 0));
  const summaryReviewCount = Math.max(0, Number(summary.overlayHoldReviewCount || 0));
  const summaryLinkedCount = Math.max(0, Number(summary.heldSubstitutionLinkedMakeupCount || 0));
  const recordedHoldCount = Math.max(
    0,
    Number(summary.overlayHoldRecordedCount || 0),
    excludedOverlayHolds.filter(isOverlayHoldRecordedHold).length
  );
  const historyMissingCount = Math.max(
    0,
    Number(summary.overlayHoldHistoryMissingCount || 0),
    overlayHolds.filter(isOverlayHoldHistoryMissing).length
  );
  const partialPastCount = Math.max(
    0,
    Number(summary.overlayHoldPartialPastCount || 0),
    excludedOverlayHolds.filter(isOverlayHoldPartialPast).length
  );

  const substitutionHeldCount = Math.max(summarySubCount, heldSubstitutionIds.length, subFromHolds, rowHeldSubTotal);
  const crossWeekSwapHeldCount = Math.max(summarySwapCount, swapFromHolds);
  const totalHeldCount = substitutionHeldCount + crossWeekSwapHeldCount;
  const reviewCount = Math.max(summaryReviewCount, reviewOverlayHolds.length);
  const linkedMakeupCount = Math.max(summaryLinkedCount, heldLinkedMakeupIds.length, rowHeldLinkedMakeupTotal);

  return {
    heldSubstitutionIds,
    heldLinkedMakeupIds,
    overlayHolds,
    excludedOverlayHolds,
    reviewOverlayHolds,
    substitutionHeldCount,
    crossWeekSwapHeldCount,
    linkedMakeupCount,
    rowHeldSubTotal,
    rowHeldLinkedMakeupTotal,
    recordedHoldCount,
    historyMissingCount,
    partialPastCount,
    totalHeldCount,
    reviewCount,
    hasSubstitutionHold: substitutionHeldCount > 0,
    hasCrossWeekSwapHold: crossWeekSwapHeldCount > 0,
    hasOverlayHold: totalHeldCount > 0,
    hasOverlayReview: reviewCount > 0,
    hasLinkedMakeupHold: linkedMakeupCount > 0,
  };
}

// resolveOverlayHoldItems는 overlayHolds·heldSubstitutionIds를 요청 목록과 매칭해 표시용 배열로 변환합니다.
export function resolveOverlayHoldItems(overlayHolds = [], heldSubstitutionIds = [], requests = []) {
  const reqMap = new Map();
  for (const r of requests || []) {
    const id = String(r?.id || "").trim();
    if (id) reqMap.set(id, r);
  }
  const holdMap = buildOverlayHoldMap(overlayHolds, heldSubstitutionIds);
  const items = [];
  for (const [id, hold] of holdMap.entries()) {
    const req = reqMap.get(id) || null;
    const isCrossWeekSwap = hold.kind === OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP;
    items.push({
      id,
      hold,
      request: req,
      kind: hold.kind,
      kindLabel: getOverlayHoldKindLabel(hold.kind),
      codeMeta: getOverlayHoldCodeMeta(hold.code),
      statusMeta: getOverlayHoldStatusMeta(hold),
      isSubstitution: !isCrossWeekSwap,
      isCrossWeekSwap,
      isPastReview: isOverlayHoldPastReview(hold),
      isExcluded: isOverlayHoldExcluded(hold),
      isRecordedHold: isOverlayHoldRecordedHold(hold),
      isPartialPast: isOverlayHoldPartialPast(hold),
      isHistoryMissing: isOverlayHoldHistoryMissing(hold),
    });
  }
  items.sort((a, b) => {
    const da = a.hold.date || a.request?.targetDate || a.request?.sourceDate || "";
    const db = b.hold.date || b.request?.targetDate || b.request?.sourceDate || "";
    if (da !== db) return da.localeCompare(db);
    return a.id.localeCompare(b.id);
  });
  return items;
}

// filterVisibleOverlayHoldItems는 신청함에서 현재 사용자가 볼 수 있는 반영 보류 항목만 추려 반환합니다.
export function filterVisibleOverlayHoldItems(items = [], user = null, isAdmin = false) {
  if (isAdmin) return items || [];
  const uid = String(user?.id || "").trim();
  if (!uid) return [];
  return (items || []).filter(({ hold, request }) => {
    if ((hold?.actualTeacherIds || []).includes(uid)) return true;
    if (!request) return false;
    if (String(request.requesterId || "").trim() === uid) return true;
    if (String(request.partnerId || "").trim() === uid) return true;
    if (collectCellTeacherIds(request.sourceCell).includes(uid)) return true;
    if (collectCellTeacherIds(request.targetCell).includes(uid)) return true;
    if (Array.isArray(request.verifiedParticipantIds) && request.verifiedParticipantIds.includes(uid)) return true;
    return false;
  });
}

// formatActualTeachersLabel은 보류 칸의 실제 담당 교사 목록을 읽기 쉬운 문자열로 변환합니다.
export function formatActualTeachersLabel(hold, teachersMap = {}) {
  const ids = Array.isArray(hold?.actualTeacherIds) ? hold.actualTeacherIds : [];
  if (ids.length > 0) {
    return formatTeacherNames(ids, teachersMap, "-");
  }
  if (hold?.code === OVERLAY_HOLD_CODE_NO_SOURCE_LESSON) {
    return "수업 없음";
  }
  return "";
}

// mergeNeisItemsWithFallback은 /api/timetable/neis 응답이 있으면 우선 사용하고, 미로딩·오류 시 approvedList를 대체 사용합니다.
export function mergeNeisItemsWithFallback(neisItems, approvedList = []) {
  if (Array.isArray(neisItems)) return neisItems;
  return Array.isArray(approvedList) ? approvedList : [];
}

// canCopyNeisItem은 나이스 도우미 항목의 과목코드 복사가 허용되는지 판별합니다.
// 보강 적용 보류, 사후 미실시 정정(NOT_HELD), 집계 제외 대강·주차 교환 반영 보류(!pastReview, 기록 유지·한쪽 경과 포함)는 복사를 차단합니다.
// 지난 날짜 실시 확인 필요(pastReview: true) 및 보류 대강 연결 보강(자체는 시간표 반영됨)은 확인 안내와 함께 복사를 허용합니다.
export function canCopyNeisItem(item, heldMakeupIdSet = null, overlayHoldSource = null) {
  if (!item) return false;
  if (isNotHeldMakeupRequest(item)) return false;
  if (isMakeupRequest(item)) {
    const id = String(item.id || "").trim();
    if (heldMakeupIdSet instanceof Set && heldMakeupIdSet.has(id)) return false;
    if (Array.isArray(heldMakeupIdSet) && heldMakeupIdSet.includes(id)) return false;
    return true;
  }
  return !isExcludedOverlayHoldRequest(item, overlayHoldSource);
}

// buildOverlayHoldAlertItems는 학기 원장 상단 AlertBox에 표시할 대강·주차 교환 반영 보류 및 실시 확인 필요 항목을 생성합니다.
export function buildOverlayHoldAlertItems(overlayHoldSummary) {
  if (!overlayHoldSummary) return [];
  const items = [];
  if (overlayHoldSummary.hasSubstitutionHold) {
    const recNote =
      overlayHoldSummary.recordedHoldCount > 0
        ? " (판정 기록 유지 보류 포함: 날짜가 지나도 실적으로 되돌리지 않음)"
        : "";
    items.push({
      badge: `대강 반영 보류 ${overlayHoldSummary.substitutionHeldCount}건 (미반영 · 집계 제외)`,
      tone: "red",
      message: `승인된 일회성 대강이 원수업 없음·행사·담당 교사 변경 등으로 실제 시간표에 반영되지 않았습니다${recNote}. 결강·대강 시수와 미보충 부채에서 제외되었으며 자동 취소되지 않으므로 재확인·재신청이 필요합니다.`,
    });
  }
  if (overlayHoldSummary.hasCrossWeekSwapHold) {
    const partialNote =
      overlayHoldSummary.partialPastCount > 0
        ? ` 한쪽 날짜만 지난 교환 ${overlayHoldSummary.partialPastCount}건은 남은 쪽 미반영으로 집계에서 제외되었으니 지난 쪽의 실제 실시 여부를 별도로 확인하세요.`
        : "";
    items.push({
      badge: `주차 교환 반영 보류 ${overlayHoldSummary.crossWeekSwapHeldCount}건 (미반영 · 집계 제외)`,
      tone: "red",
      message: `승인된 주차 교환의 한쪽 칸 수업이 없거나 교사·과목이 달라져 반영되지 않았습니다.${partialNote} 자동 취소되지 않으므로 원인을 확인해 재신청하세요.`,
    });
  }
  if (overlayHoldSummary.linkedMakeupCount > 0) {
    items.push({
      badge: `보류 대강 연결 보강 ${overlayHoldSummary.linkedMakeupCount}건 (결손 보충 미확정)`,
      tone: "amber",
      message: "반영 보류(집계 제외)된 대강에 연결된 승인 보강입니다. 보강 자체는 시간표에 들어가도 회복할 결손이 확정되지 않아 확정된 결손 보충으로 볼 수 없으므로 대강 반영 여부와 보강 시수를 확인하세요.",
    });
  }
  if (overlayHoldSummary.hasOverlayReview) {
    const missingNote =
      overlayHoldSummary.historyMissingCount > 0
        ? ` (당시 판정 기록 없음 ${overlayHoldSummary.historyMissingCount}건 포함)`
        : "";
    items.push({
      badge: `지난 대강·교환 실시 확인 필요 ${overlayHoldSummary.reviewCount}건 (집계 유지)`,
      tone: "amber",
      message: `날짜가 지난 건은 당시 반영 기록 또는 판정 기록 부재로 미반영으로 단정하지 않고 원장 시수·부채 집계를 그대로 유지했습니다${missingNote}. 실제 실시 여부를 확인하세요.`,
    });
  }
  return items;
}

// buildLedgerAlertItems는 학기 시수 원장 상단 AlertBox의 모든 경고·보류 항목을 조합해 반환합니다.
export function buildLedgerAlertItems({
  hasReplaceMakeupLedger = false,
  donatedPlannedTotal = 0,
  donatedDoneTotal = 0,
  heldSummary = null,
  notHeldSummary = null,
  overlayHoldSummary = null,
}) {
  const items = [];
  if (hasReplaceMakeupLedger) {
    items.push({
      badge: `내어준 수업 참고: 예정 ${donatedPlannedTotal}건 · 실시 ${donatedDoneTotal}건`,
      tone: "amber",
      message: "현재 원장 합계는 내어준 과목 시수 차감을 반영하지 않으며 예정 보강이 포함될 수 있어 확정된 실제 시수로 볼 수 없습니다.",
    });
  }
  if (heldSummary?.hasHeld) {
    items.push({
      badge: `적용 보류 보강 ${heldSummary.heldCount}건 (미반영)`,
      tone: "red",
      message: "승인 기록은 보존되지만 정규 시간표 변경·확정 행사 등으로 실제 주차 시간표에 들어가지 못해 보충·예정·실시·내어준 수업·연결 대강 집계에서 제외되었습니다.",
    });
  }
  if (notHeldSummary?.hasNotHeld) {
    items.push({
      badge: `미실시 정정 보강 ${notHeldSummary.notHeldCount}건 (NOT_HELD)`,
      tone: "red",
      message: "날짜 경과 후 일과계가 미실시로 정정한 보강은 기록이 보존되며 추가 시수·예정·실시·내어준 건수·연결 대강 보충·나이스 입력에서 제외되었습니다.",
    });
  }
  if (notHeldSummary?.hasUncertainSource) {
    items.push({
      badge: `원수업 실시 확인 필요 ${notHeldSummary.uncertainSourceCount}건`,
      tone: "amber",
      message: "미실시로 정정된 수업 대체 보강의 내어준 원수업은 실제 진행 여부가 확정되지 않았습니다. 원장 기존 시수 계산(미차감)을 유지하므로 해당 과목의 실확보 시수를 확정된 실제 시수로 오인하지 않도록 확인이 필요합니다.",
    });
  }
  if (notHeldSummary?.hasNotHeldSource) {
    items.push({
      badge: `원수업 미실시 확인 ${notHeldSummary.notHeldSourceCount}건 (원장 미차감 · 참고)`,
      tone: "red",
      message: "일과계가 미실시로 확인한 원수업은 시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 제외됩니다. 원장 실제 시수 차감·결손 기준은 미확정이므로 원장 기존 계산은 바꾸지 않고 건수로만 표시합니다.",
    });
  }
  if (notHeldSummary?.hasHeldSource) {
    items.push({
      badge: `원수업 실시 확인 ${notHeldSummary.heldSourceCount}건 (정상 수업 반영)`,
      tone: "green",
      message: "일과계가 실제 진행됨으로 확인한 원수업은 시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 정상 수업으로 집계됩니다.",
    });
  }
  items.push(...buildOverlayHoldAlertItems(overlayHoldSummary));
  return items;
}

// getLedgerAlertTitle은 원장 상단 AlertBox의 통합 제목을 결정합니다.
export function getLedgerAlertTitle({
  hasUnconfirmedActualHours = false,
  hasOverlayHold = false,
  hasOverlayReview = false,
  hasLinkedMakeupHold = false,
  hasHeldMakeup = false,
  hasNotHeldMakeup = false,
}) {
  if (hasUnconfirmedActualHours) return "원장 시수 미확정(참고)·제외/보류 안내 (확정 실제 시수 아님)";
  if (hasOverlayHold && (hasHeldMakeup || hasNotHeldMakeup)) return "보강 제외 및 대강·주차 교환 반영 보류 안내 (재확인 필요)";
  if (hasOverlayHold && hasOverlayReview) return "대강·주차 교환 반영 보류 및 지난 건 실시 확인 필요 안내";
  if (hasOverlayHold) return "대강·주차 교환 반영 보류 안내 (시간표 미반영 · 집계 제외)";
  if (hasLinkedMakeupHold) return "보류 대강 연결 보강 확인 필요 안내 (결손 보충 미확정)";
  if (hasOverlayReview && (hasHeldMakeup || hasNotHeldMakeup)) return "보강 제외 및 지난 대강·교환 실시 확인 필요 안내";
  if (hasOverlayReview) return "지난 대강·주차 교환 실시 확인 필요 안내 (집계 유지)";
  if (hasHeldMakeup && hasNotHeldMakeup) return "적용 보류 및 미실시 정정 보강 안내 (원장 집계 제외)";
  if (hasNotHeldMakeup) return "사후 미실시 정정 보강 안내 (원장 집계 제외)";
  return "적용 보류 보강 안내 (원장 집계 제외)";
}

// formatOverlayHoldRequestSummary는 보류된 대강·주차 교환 요청의 신청 내용을 한 줄 요약으로 반환합니다.
export function formatOverlayHoldRequestSummary(item, teachersMap = {}) {
  const req = item?.request;
  const hold = item?.hold;
  if (!req) return `요청 ID: ${item?.id || "-"}`;
  const src = req.sourceCell || {};
  const tgt = req.targetCell || {};
  if (item?.isCrossWeekSwap) {
    const srcName = formatTeacherNames(collectCellTeacherIds(src), teachersMap, req.requesterName || "-");
    const tgtName = formatTeacherNames(collectCellTeacherIds(tgt), teachersMap, req.partnerName || "-");
    return `${req.sourceDate || "-"} ${src.className || "-"}반 ${src.period || "-"}교시 ${src.subject || "-"}(${srcName}) ↔ ${req.targetDate || "-"} ${tgt.className || "-"}반 ${tgt.period || "-"}교시 ${tgt.subject || "-"}(${tgtName})`;
  }
  const origName = formatTeacherNames(collectCellTeacherIds(src), teachersMap, req.requesterName || "-");
  const subName = teachersMap[req.partnerId]?.name || req.partnerName || req.partnerId || "-";
  const subj = src.subject || hold?.className || "-";
  return `${subj} · ${origName} → ${subName}`;
}
