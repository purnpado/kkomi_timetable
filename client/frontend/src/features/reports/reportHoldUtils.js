// 통합 통계 보고서(PeriodStatsReport)의 반영 보류·확인 필요·보류 계산 오류 정규화 유틸리티
// 서버 계약(pkg/protocol/models_reports.go, server/internal/modules/stats/service.go)을 따릅니다.

import { toFriendlyApiError } from "../../utils/friendlyError.js";

const DEFAULT_HOLD_INDEX_ERROR =
  "시간표 반영 보류 여부를 확인하지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요.";
const DEFAULT_LINKED_MAKEUP_REVIEW_REASON =
  "연결된 대강이 반영 보류(집계 제외)되어 이 보강이 회복할 결손이 확정되지 않았습니다. 확정된 결손 보충으로 보지 말고 시수 확정 전 확인하세요.";

const REQUEST_TYPE_LABEL_MAP = {
  SUBSTITUTE: "대강",
  ABSENCE_SUBSTITUTE: "결근 대강",
  EXTERNAL_TRIP: "외부 출장 대강",
  EVENT_TRIP: "행사 대강",
  CROSS_WEEK_SWAP: "주차 교환",
  SWAP: "맞교환",
  CHAIN_SWAP: "연쇄 교환",
  MAKEUP_CLASS: "보강",
};

// formatReportChangeType은 요청 유형 코드를 사람이 읽는 한글 이름으로 변환합니다.
export function formatReportChangeType(requestType) {
  const key = String(requestType || "").trim().toUpperCase();
  return REQUEST_TYPE_LABEL_MAP[key] || key || "수업 변경";
}

// formatReportChangeDate는 보고서 요청 항목의 기준 날짜를 반환합니다.
export function formatReportChangeDate(req) {
  if (!req) return "-";
  const target = String(req.targetDate || "").trim();
  if (target) return target;
  const source = String(req.sourceDate || "").trim();
  if (source) return source;
  const committed = String(req.committedAt || "").trim();
  if (committed.length >= 10) return committed.slice(0, 10);
  return "정규";
}

// formatReportChangeSlot은 요청의 학급·교시 표시 문자열을 반환합니다.
export function formatReportChangeSlot(req) {
  if (!req) return "-";
  const src = req.sourceCell || {};
  const tgt = req.targetCell || {};
  const cls = src.className || tgt.className || "";
  const period = src.period || tgt.period || 0;
  if (!cls && !period) return "-";
  return `${cls ? `${cls}반` : ""}${cls && period ? " " : ""}${period ? `${period}교시` : ""}`.trim();
}

// formatReportChangeDetail은 보류·확인 필요 요청 1건의 내용을 한 줄 요약으로 반환합니다.
export function formatReportChangeDetail(req, teachersMap = {}) {
  if (!req) return "요청 상세 없음";
  const src = req.sourceCell || {};
  const tgt = req.targetCell || {};
  const type = String(req.requestType || "").trim().toUpperCase();
  const resolveName = (id, fallback) => {
    const tid = String(id || "").trim();
    if (tid && teachersMap[tid]?.name) return teachersMap[tid].name;
    return fallback || tid || "-";
  };

  if (type === "CROSS_WEEK_SWAP") {
    const srcTeacher = resolveName(src.teacherId, req.requesterName);
    const tgtTeacher = resolveName(tgt.teacherId || req.partnerId, req.partnerName);
    return `${req.sourceDate || "-"} ${src.className || "-"}반 ${src.period || "-"}교시 ${src.subject || "-"}(${srcTeacher}) ↔ ${req.targetDate || "-"} ${tgt.className || "-"}반 ${tgt.period || "-"}교시 ${tgt.subject || "-"}(${tgtTeacher})`;
  }
  if (type === "MAKEUP_CLASS") {
    const tgtSubj = tgt.subject || src.subject || "-";
    const teacherName = resolveName(tgt.teacherId || req.requesterId, req.requesterName);
    if (String(req.makeupMode || "").trim().toUpperCase() === "REPLACE_LESSON") {
      const donorName = resolveName(src.teacherId || req.partnerId, req.partnerName);
      return `수업 대체 보강 · ${src.subject || "-"}(${donorName}) → ${tgtSubj}(${teacherName})`;
    }
    return `보강 · ${tgtSubj}(${teacherName})`;
  }
  const origName = resolveName(src.teacherId || req.requesterId, req.requesterName);
  const partnerName = resolveName(req.partnerId || tgt.teacherId, req.partnerName);
  const subject = src.subject || tgt.subject || "-";
  return `${subject} · ${origName} → ${partnerName}`;
}

// summarizeReportHolds는 PeriodStatsReport의 보류·확인 필요(지난 건 / 보류 대강 연결 보강)·보류 계산 오류 정보를 표준 구조로 집계합니다.
export function summarizeReportHolds(report) {
  const rawHoldIndexError = String(report?.holdIndexError || "").trim();
  const hasHoldIndexError = rawHoldIndexError.length > 0;
  const holdIndexError = hasHoldIndexError
    ? toFriendlyApiError(rawHoldIndexError, DEFAULT_HOLD_INDEX_ERROR)
    : "";
  const heldReasons =
    report?.heldReasons && typeof report.heldReasons === "object" ? report.heldReasons : {};
  const heldChanges = Array.isArray(report?.heldChanges) ? report.heldChanges : [];
  const approvedChanges = Array.isArray(report?.approvedChanges) ? report.approvedChanges : [];
  const reviewChangeIds = Array.isArray(report?.reviewChangeIds)
    ? Array.from(new Set(report.reviewChangeIds.map((id) => String(id || "").trim()).filter(Boolean)))
    : [];

  const approvedById = new Map();
  for (const rq of approvedChanges) {
    const id = String(rq?.id || "").trim();
    if (id) approvedById.set(id, rq);
  }

  const heldItems = heldChanges.map((rq, idx) => {
    const id = String(rq?.id || `held-${idx}`).trim();
    return {
      id,
      request: rq,
      reason: String(heldReasons[id] || "").trim(),
      typeLabel: formatReportChangeType(rq?.requestType),
      dateLabel: formatReportChangeDate(rq),
      slotLabel: formatReportChangeSlot(rq),
    };
  });

  const reviewItems = reviewChangeIds.map((id) => {
    const rq = approvedById.get(id) || null;
    const isLinkedMakeupReview =
      String(rq?.requestType || "").trim().toUpperCase() === "MAKEUP_CLASS";
    return {
      id,
      request: rq,
      isLinkedMakeupReview,
      reason:
        String(heldReasons[id] || "").trim() ||
        (isLinkedMakeupReview ? DEFAULT_LINKED_MAKEUP_REVIEW_REASON : ""),
      typeLabel: rq ? formatReportChangeType(rq.requestType) : "확인 필요",
      dateLabel: rq ? formatReportChangeDate(rq) : "-",
      slotLabel: rq ? formatReportChangeSlot(rq) : "-",
    };
  });

  const linkedMakeupReviewItems = reviewItems.filter((it) => it.isLinkedMakeupReview);
  const pastReviewItems = reviewItems.filter((it) => !it.isLinkedMakeupReview);

  const totalHeldChanges = Math.max(0, Number(report?.totalHeldChanges || 0), heldItems.length);
  const reviewCount = reviewItems.length;
  const pastReviewCount = pastReviewItems.length;
  const linkedMakeupReviewCount = linkedMakeupReviewItems.length;

  return {
    holdIndexError,
    totalHeldChanges,
    reviewCount,
    pastReviewCount,
    linkedMakeupReviewCount,
    heldItems,
    reviewItems,
    pastReviewItems,
    linkedMakeupReviewItems,
    heldReasons,
    reviewChangeIds,
    hasHoldIndexError,
    hasHeldChanges: totalHeldChanges > 0,
    hasReviewChanges: reviewCount > 0,
    hasPastReviewChanges: pastReviewCount > 0,
    hasLinkedMakeupReviewChanges: linkedMakeupReviewCount > 0,
    hasAnyNotice: hasHoldIndexError || totalHeldChanges > 0 || reviewCount > 0,
  };
}
