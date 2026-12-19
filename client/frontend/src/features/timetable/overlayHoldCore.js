// 승인된 일회성 대강·주차 교환의 시간표 반영 보류(overlay hold) 핵심 판별·정규화 유틸리티
// 서버 계약(pkg/protocol/models_overlay_hold.go, server/internal/modules/timetable/overlay_hold_history.go)을 따릅니다.

import { isMakeupRequest } from "./makeupReplaceUtils.js";

export const OVERLAY_HOLD_KIND_SUBSTITUTION = "SUBSTITUTION";
export const OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP = "CROSS_WEEK_SWAP";

export const OVERLAY_HOLD_CODE_NO_SOURCE_LESSON = "NO_SOURCE_LESSON";
export const OVERLAY_HOLD_CODE_SOURCE_BLOCKED = "SOURCE_BLOCKED";
export const OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH = "PARTICIPANT_MISMATCH";
export const OVERLAY_HOLD_CODE_LESSON_CHANGED = "LESSON_CHANGED";

const CODE_META_MAP = {
  [OVERLAY_HOLD_CODE_NO_SOURCE_LESSON]: {
    label: "원수업 없음",
    tone: "red",
    recheckHint: "시간표 확인·재신청 필요",
  },
  [OVERLAY_HOLD_CODE_SOURCE_BLOCKED]: {
    label: "행사·휴업일 미개설",
    tone: "amber",
    recheckHint: "일정·보강 재확인 필요",
  },
  [OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH]: {
    label: "담당 교사 변경(미동의)",
    tone: "red",
    recheckHint: "교사 확인·재신청 필요",
  },
  [OVERLAY_HOLD_CODE_LESSON_CHANGED]: {
    label: "수업 과목 변경",
    tone: "red",
    recheckHint: "과목 확인·재신청 필요",
  },
};

export function getOverlayHoldKindLabel(kind) {
  const k = String(kind || "").trim().toUpperCase();
  if (k === OVERLAY_HOLD_KIND_SUBSTITUTION) return "일회성 대강";
  if (k === OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP) return "주차 교환";
  return "대강·교환";
}

export function getOverlayHoldCodeMeta(code) {
  const c = String(code || "").trim().toUpperCase();
  return (
    CODE_META_MAP[c] || {
      label: "시간표 반영 보류",
      tone: "red",
      recheckHint: "재확인·재신청 필요",
    }
  );
}

// normalizeOverlayHold는 서버 OverlayHold 객체를 안전한 표준 구조로 정규화합니다.
export function normalizeOverlayHold(raw) {
  if (!raw || typeof raw !== "object") return null;
  const requestId = String(raw.requestId || "").trim();
  const kind = String(raw.kind || "").trim().toUpperCase();
  const code = String(raw.code || "").trim().toUpperCase();
  const actualTeacherIds = Array.isArray(raw.actualTeacherIds)
    ? raw.actualTeacherIds.map((id) => String(id || "").trim()).filter(Boolean)
    : [];
  return {
    requestId,
    requestType: String(raw.requestType || "").trim(),
    kind,
    code,
    reason: String(raw.reason || "").trim(),
    date: String(raw.date || "").trim(),
    className: String(raw.className || "").trim(),
    period: Number(raw.period || 0),
    actualTeacherIds,
    pastReview: Boolean(raw.pastReview),
    recorded: Boolean(raw.recorded),
    recordedOn: String(raw.recordedOn || "").trim(),
    historyMissing: Boolean(raw.historyMissing),
    partialPast: Boolean(raw.partialPast),
  };
}

// isOverlayHoldPastReview는 날짜가 지나 집계를 유지하되 '실시 확인 필요' 표시된 건인지 반환합니다.
export function isOverlayHoldPastReview(hold) {
  return Boolean(hold?.pastReview);
}

// isOverlayHoldExcluded는 실제 미반영 보류(원장·통계 제외 및 나이스 복사 차단 대상)인지 반환합니다.
// 서버 overlayHoldExcluded(h) = !h.PastReview와 동일한 기준입니다(기록 유지 보류·한쪽 경과 교환 포함).
export function isOverlayHoldExcluded(hold) {
  return Boolean(hold) && !hold.pastReview;
}

// isOverlayHoldRecordedHold는 날짜 전 보류 판정 기록으로 보류가 유지되는(집계 제외) 건인지 반환합니다.
export function isOverlayHoldRecordedHold(hold) {
  return Boolean(hold?.recorded) && !hold?.pastReview;
}

// isOverlayHoldPartialPast는 주차 교환의 한쪽 날짜만 지나 남은 쪽 미반영(집계 제외) + 지난 쪽 확인 필요 건인지 반환합니다.
export function isOverlayHoldPartialPast(hold) {
  return Boolean(hold?.partialPast) && !hold?.pastReview;
}

// isOverlayHoldHistoryMissing은 당시 판정 기록이 없는 지난 날짜 건인지 반환합니다.
export function isOverlayHoldHistoryMissing(hold) {
  return Boolean(hold?.historyMissing);
}

// getOverlayHoldStatusMeta는 최신 서버 보류 이력 필드(recorded, historyMissing, partialPast, pastReview)에 따른
// 뱃지·집계 의미·보조 뱃지·안내 문구를 반환합니다.
export function getOverlayHoldStatusMeta(hold) {
  if (!hold) return null;
  const subBadges = [];
  if (isOverlayHoldPartialPast(hold)) {
    subBadges.push({ label: "지난 쪽 실시 확인 필요", tone: "amber" });
    if (hold.historyMissing) subBadges.push({ label: "판정 기록 없음", tone: "gray" });
    return {
      badge: "한쪽 경과 보류 (집계 제외)",
      shortBadge: "한쪽 경과 보류",
      tone: "red",
      summaryLine: "한쪽 날짜 경과 · 남은 쪽 미반영으로 집계 제외 · 지난 쪽 실제 실시 확인 필요 · 나이스 복사 차단",
      subBadges,
    };
  }
  if (isOverlayHoldRecordedHold(hold)) {
    subBadges.push({
      label: hold.recordedOn ? `${hold.recordedOn} 보류 기록 유지` : "보류 판정 기록 유지",
      tone: "gray",
    });
    return {
      badge: "기록 유지 보류 (집계 제외)",
      shortBadge: "기록 유지 보류",
      tone: "red",
      summaryLine: "날짜 전 보류 판정 기록 유지 · 날짜가 지나도 실적으로 되돌리지 않음 · 집계 제외 · 나이스 복사 차단",
      subBadges,
    };
  }
  if (isOverlayHoldPastReview(hold)) {
    if (hold.historyMissing) {
      subBadges.push({ label: "당시 판정 기록 없음", tone: "gray" });
      return {
        badge: "실시 확인 필요 (집계 유지)",
        shortBadge: "확인 필요 · 기록 없음",
        tone: "amber",
        summaryLine: "당시 판정 기록 없음 · 현재 시간표 기준 판정 · 원장/통계 집계 유지 · 실제 실시 여부 확인 필요",
        subBadges,
      };
    }
    if (hold.recorded) {
      subBadges.push({
        label: hold.recordedOn ? `${hold.recordedOn} 반영 기록` : "당시 반영 기록 있음",
        tone: "blue",
      });
      return {
        badge: "실시 확인 필요 (집계 유지)",
        shortBadge: "확인 필요 · 반영 기록",
        tone: "amber",
        summaryLine: "날짜 전 반영 기록 있음 · 집계 유지 · 이후 시간표 변경으로 현재 기준 미반영 · 실제 실시 확인 필요",
        subBadges,
      };
    }
    subBadges.push({ label: "미반영 단정 안 함", tone: "gray" });
    return {
      badge: "실시 확인 필요 (집계 유지)",
      shortBadge: "실시 확인 필요",
      tone: "amber",
      summaryLine: "날짜 경과 · 현재 시간표 기준 판정 · 원장/통계 집계 유지 · 실제 실시 여부 확인 필요",
      subBadges,
    };
  }
  return {
    badge: "반영 보류 (미반영)",
    shortBadge: "반영 보류",
    tone: "red",
    summaryLine:
      hold.kind === OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP
        ? "양쪽 칸 모두 시간표 미반영 · 집계 제외 · 나이스 복사 차단"
        : "시간표 미반영 · 원장 결강/대강·부채 제외 · 나이스 복사 차단",
    subBadges,
  };
}

// buildOverlayHoldMap은 원장 응답의 overlayHolds와 heldSubstitutionIds를 요청 ID 기준 Map으로 결합합니다.
export function buildOverlayHoldMap(overlayHolds = [], heldSubstitutionIds = []) {
  const map = new Map();
  if (Array.isArray(overlayHolds)) {
    for (const raw of overlayHolds) {
      const normalized = normalizeOverlayHold(raw);
      if (normalized && normalized.requestId) {
        map.set(normalized.requestId, normalized);
      }
    }
  }
  if (Array.isArray(heldSubstitutionIds)) {
    for (const rawId of heldSubstitutionIds) {
      const id = String(rawId || "").trim();
      if (!id || map.has(id)) continue;
      map.set(id, {
        requestId: id,
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: "",
        reason: "실제 주차 시간표에 반영되지 못한 일회성 대강입니다(재확인 필요).",
        date: "",
        className: "",
        period: 0,
        actualTeacherIds: [],
        pastReview: false,
        recorded: false,
        recordedOn: "",
        historyMissing: false,
        partialPast: false,
      });
    }
  }
  return map;
}

// getOverlayHoldForRequest는 요청(또는 /api/timetable/neis 항목)에 해당하는 대강·주차 교환 반영 보류 정보를 반환합니다.
// 보강(MAKEUP_CLASS)은 별도 보강 적용 보류 체계이므로 항상 null을 반환합니다.
export function getOverlayHoldForRequest(req, overlayHoldSource = null) {
  if (!req || isMakeupRequest(req)) return null;
  if (req.overlayHold && typeof req.overlayHold === "object") {
    return normalizeOverlayHold({ requestId: req.id, ...req.overlayHold });
  }
  if (String(req.status || "").trim().toUpperCase() !== "APPROVED") return null;
  const id = String(req.id || "").trim();
  if (!id || !overlayHoldSource) return null;
  if (overlayHoldSource instanceof Map) {
    return overlayHoldSource.get(id) || null;
  }
  if (Array.isArray(overlayHoldSource)) {
    return buildOverlayHoldMap(overlayHoldSource).get(id) || null;
  }
  return null;
}

export function isOverlayHoldRequest(req, overlayHoldSource = null) {
  return Boolean(getOverlayHoldForRequest(req, overlayHoldSource));
}

export function isExcludedOverlayHoldRequest(req, overlayHoldSource = null) {
  return isOverlayHoldExcluded(getOverlayHoldForRequest(req, overlayHoldSource));
}

export function isPastReviewOverlayHoldRequest(req, overlayHoldSource = null) {
  return isOverlayHoldPastReview(getOverlayHoldForRequest(req, overlayHoldSource));
}
