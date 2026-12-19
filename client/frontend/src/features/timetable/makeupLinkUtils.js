// 대강 시수 인정 변경(사후 변경·학교 정책 변경) 시 연결된 보강(MAKEUP_CLASS) 처리 유틸리티
// 서버 계약(pkg/protocol/models_makeup_link.go, server/internal/modules/timetable/makeup_link.go)과 동일한 규칙을 따릅니다.

export const MAKEUP_ACTION_KEEP = "KEEP";
export const MAKEUP_ACTION_CANCEL = "CANCEL";

export const MAKEUP_ORIGIN_CREDIT_CHANGE = "CREDIT_CHANGE";
export const MAKEUP_ORIGIN_POLICY_APPLY = "POLICY_APPLY";
export const MAKEUP_ORIGIN_RESCHEDULE = "RESCHEDULE";

// normalizeMakeupAction은 입력된 보강 처리 방식을 KEEP, CANCEL 또는 빈 문자열로 정규화합니다.
export function normalizeMakeupAction(action) {
  const upper = String(action || "").trim().toUpperCase();
  if (upper === MAKEUP_ACTION_KEEP) return MAKEUP_ACTION_KEEP;
  if (upper === MAKEUP_ACTION_CANCEL) return MAKEUP_ACTION_CANCEL;
  return "";
}

// isActionableLinkedMakeup은 대강을 인정으로 바꿀 때 일과계가 KEEP 또는 CANCEL을 필수로 선택해야 하는
// 실시 전 활성(대기·승인) 보강인지 판별합니다.
export function isActionableLinkedMakeup(mk) {
  if (!mk || mk.executed) return false;
  const allowed = Array.isArray(mk.allowedActions) ? mk.allowedActions : [];
  return allowed.includes(MAKEUP_ACTION_KEEP) && allowed.includes(MAKEUP_ACTION_CANCEL);
}

// isExecutedLinkedMakeup은 이미 날짜가 지나 실시 완료되어 기록이 자동 유지(KEEP)되는 보강인지 판별합니다.
export function isExecutedLinkedMakeup(mk) {
  if (!mk || !mk.executed) return false;
  const allowed = Array.isArray(mk.allowedActions) ? mk.allowedActions : [];
  return allowed.includes(MAKEUP_ACTION_KEEP);
}

// isActiveLinkedMakeup은 취소·반려되지 않은 처리 대상(실시 전 또는 실시 완료) 연결 보강인지 판별합니다.
export function isActiveLinkedMakeup(mk) {
  return isActionableLinkedMakeup(mk) || isExecutedLinkedMakeup(mk);
}

// isSameDayConfirmRequiredMakeup은 CANCEL 선택 시 실제 미실시 확인(confirmSameDayNotHeldMakeupIds)이
// 필수인 승인·당일·실시 전 연결 보강인지 판별합니다.
export function isSameDayConfirmRequiredMakeup(mk) {
  return Boolean(mk && isActionableLinkedMakeup(mk) && mk.sameDayConfirmRequired);
}

// toIdSet은 ID 배열 또는 Set을 공백 제거된 문자열 Set으로 정규화합니다.
function toIdSet(ids) {
  const set = new Set();
  if (!ids) return set;
  for (const raw of ids) {
    const id = String(raw || "").trim();
    if (id) set.add(id);
  }
  return set;
}

// toggleSameDayConfirmId는 특정 보강 ID의 당일 실제 미실시 확인 체크 상태를 갱신한 새 배열을 반환합니다.
export function toggleSameDayConfirmId(prevIds = [], requestId, checked = false) {
  const id = String(requestId || "").trim();
  const next = toIdSet(prevIds);
  if (id) {
    if (checked) next.add(id);
    else next.delete(id);
  }
  return Array.from(next);
}

// reconcileSameDayConfirmIds는 현재 CANCEL을 선택한 당일 승인 보강(sameDayConfirmRequired)에 해당하는
// 확인 ID만 유지하고, KEEP·비당일·미대상·삭제된 보강의 오래된 확인을 제거합니다.
export function reconcileSameDayConfirmIds(linkedMakeups, makeupActions = {}, prevConfirmedIds = []) {
  const list = Array.isArray(linkedMakeups) ? linkedMakeups : [];
  const prevSet = toIdSet(prevConfirmedIds);
  if (prevSet.size === 0) return [];
  const next = [];
  const seen = new Set();
  for (const mk of list) {
    const id = String(mk?.requestId || "").trim();
    if (!id || seen.has(id)) continue;
    if (!isSameDayConfirmRequiredMakeup(mk)) continue;
    if (normalizeMakeupAction(makeupActions?.[id]) !== MAKEUP_ACTION_CANCEL) continue;
    if (!prevSet.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  return next;
}

// reconcileMakeupActions는 연결 보강 목록이 새로 도착했을 때 기존 선택 중 아직 유효한 실시 전 항목만 유지합니다.
// 실시 전 보강은 일과계가 직접 선택하도록 기본값을 빈 문자열로 두어 임의 기본 선택을 방지합니다.
export function reconcileMakeupActions(linkedMakeups, prevActions = null) {
  const list = Array.isArray(linkedMakeups) ? linkedMakeups : [];
  const next = {};
  for (const mk of list) {
    const id = String(mk?.requestId || "").trim();
    if (!id || !isActionableLinkedMakeup(mk)) continue;
    const prev = prevActions && Object.prototype.hasOwnProperty.call(prevActions, id) ? prevActions[id] : "";
    const normalized = normalizeMakeupAction(prev);
    if (normalized) next[id] = normalized;
  }
  return next;
}

// validateLinkedMakeupActions는 미인정→인정 변경 시 연결 보강별 유지/취소 선택과
// 당일 승인 보강 CANCEL 시 실제 미실시 확인 체크의 유효성을 검증합니다.
export function validateLinkedMakeupActions(
  linkedMakeups,
  makeupActions = {},
  required = true,
  sameDayConfirmIds = []
) {
  const list = Array.isArray(linkedMakeups) ? linkedMakeups : [];
  const confirmedSet = toIdSet(sameDayConfirmIds);
  let actionableCount = 0;
  let executedCount = 0;
  let keptCount = 0;
  let cancelledCount = 0;
  let requiredSameDayConfirmCount = 0;
  const missingIds = [];
  const missingSameDayConfirmIds = [];

  if (!required) {
    return {
      valid: true,
      actionableCount: 0,
      executedCount: 0,
      keptCount: 0,
      cancelledCount: 0,
      requiredSameDayConfirmCount: 0,
      missingIds: [],
      missingSameDayConfirmIds: [],
      error: "",
    };
  }

  for (const mk of list) {
    const id = String(mk?.requestId || "").trim();
    if (!id) continue;
    if (isExecutedLinkedMakeup(mk)) {
      executedCount += 1;
      const raw = normalizeMakeupAction(makeupActions?.[id]);
      if (raw === MAKEUP_ACTION_CANCEL) {
        return {
          valid: false,
          actionableCount,
          executedCount,
          keptCount,
          cancelledCount,
          requiredSameDayConfirmCount,
          missingIds,
          missingSameDayConfirmIds,
          error: `이미 실시된 보강(${mk.targetDate || id})은 취소할 수 없으며 실제 실시 기록이 유지됩니다.`,
        };
      }
      keptCount += 1;
      continue;
    }
    if (!isActionableLinkedMakeup(mk)) continue;
    actionableCount += 1;
    const chosen = normalizeMakeupAction(makeupActions?.[id]);
    if (!chosen) {
      missingIds.push(id);
    } else if (chosen === MAKEUP_ACTION_KEEP) {
      keptCount += 1;
    } else if (chosen === MAKEUP_ACTION_CANCEL) {
      cancelledCount += 1;
      if (isSameDayConfirmRequiredMakeup(mk)) {
        requiredSameDayConfirmCount += 1;
        if (!confirmedSet.has(id)) {
          missingSameDayConfirmIds.push(id);
        }
      }
    }
  }

  if (missingIds.length > 0) {
    return {
      valid: false,
      actionableCount,
      executedCount,
      keptCount,
      cancelledCount,
      requiredSameDayConfirmCount,
      missingIds,
      missingSameDayConfirmIds,
      error: `실시 전 연결 보강 ${missingIds.length}건의 유지 또는 취소 여부를 모두 선택해 주세요.`,
    };
  }

  if (missingSameDayConfirmIds.length > 0) {
    return {
      valid: false,
      actionableCount,
      executedCount,
      keptCount,
      cancelledCount,
      requiredSameDayConfirmCount,
      missingIds: [],
      missingSameDayConfirmIds,
      error: `당일 승인 보강 취소 ${missingSameDayConfirmIds.length}건의 '실제로 실시하지 않음' 확인을 모두 체크해 주세요.`,
    };
  }

  return {
    valid: true,
    actionableCount,
    executedCount,
    keptCount,
    cancelledCount,
    requiredSameDayConfirmCount,
    missingIds: [],
    missingSameDayConfirmIds: [],
    error: "",
  };
}

// buildLinkedMakeupActionsPayload는 서버에 전달할 makeupActions 맵(실시 전 활성 보강만 포함)을 생성합니다.
// 이미 실시된 보강은 서버가 자동으로 KEEP(실시 기록 유지) 처리하며, 비활성 보강은 제외합니다.
export function buildLinkedMakeupActionsPayload(linkedMakeups, makeupActions = {}) {
  const list = Array.isArray(linkedMakeups) ? linkedMakeups : [];
  const out = {};
  for (const mk of list) {
    const id = String(mk?.requestId || "").trim();
    if (!id || !isActionableLinkedMakeup(mk)) continue;
    const chosen = normalizeMakeupAction(makeupActions?.[id]);
    if (chosen) out[id] = chosen;
  }
  return out;
}

// buildConfirmSameDayNotHeldMakeupIds는 서버 계약(confirmSameDayNotHeldMakeupIds)에 맞춰
// CANCEL을 선택한 당일 승인 보강 중 실제 미실시 확인을 체크한 보강 ID 목록만 반환합니다.
export function buildConfirmSameDayNotHeldMakeupIds(linkedMakeups, makeupActions = {}, sameDayConfirmIds = []) {
  return reconcileSameDayConfirmIds(linkedMakeups, makeupActions, sameDayConfirmIds);
}

// isLinkedSameDayConfirmConflictError는 서버 날짜 변경 등으로 409 당일 연결 보강 실제 미실시 확인이
// 필요해진 충돌 오류인지 판별합니다.
export function isLinkedSameDayConfirmConflictError(err) {
  if (!err || Number(err?.status) !== 409) return false;
  const msg = String(err?.message || "");
  return (
    msg.includes("confirmSameDayNotHeldMakeupIds") ||
    (msg.includes("당일") && msg.includes("실시하지 않았음"))
  );
}

// formatLinkedSameDayConflictMessage는 409 당일 보강 확인 충돌 시 최신 상태 재조회 안내를 덧붙입니다.
export function formatLinkedSameDayConflictMessage(err, fallback = "변경 처리 중 오류가 발생했습니다.") {
  const raw = String(err?.message || "").trim() || fallback;
  if (isLinkedSameDayConfirmConflictError(err)) {
    return `${raw} — 최신 서버 날짜 기준으로 연결 보강 정보를 다시 불러왔습니다. 당일 보강 취소 항목의 '실제로 실시하지 않음' 확인란을 체크한 뒤 다시 저장해 주세요.`;
  }
  return raw;
}

// formatMakeupStatusMeta는 연결 보강의 상태와 실시 여부에 맞는 뱃지 라벨과 톤 클래스를 반환합니다.
export function formatMakeupStatusMeta(mk) {
  const status = String(mk?.status || "").toUpperCase();
  if (status === "CANCELLED") return { label: "취소됨", cls: "badge-gray" };
  if (status === "NOT_HELD") return { label: "미실시 정정", cls: "badge-red" };
  if (status === "REJECTED") return { label: "반려됨", cls: "badge-red" };
  if (status === "STAGING") return { label: "승인 대기 · 실시 전", cls: "badge-amber" };
  if (status === "APPROVED") {
    return mk?.executed
      ? { label: "실시 완료", cls: "badge-green" }
      : { label: "승인 완료 · 실시 전", cls: "badge-blue" };
  }
  return { label: status || "확인", cls: "badge-gray" };
}

// formatMakeupActionLabel은 연결 보강 처리 방식의 짧은 한국어 라벨을 반환합니다.
export function formatMakeupActionLabel(action, executed = false) {
  const upper = String(action || "").trim().toUpperCase();
  if (upper === MAKEUP_ACTION_CANCEL) return "취소";
  if (upper === MAKEUP_ACTION_KEEP) {
    return executed ? "실시 기록 유지" : "유지";
  }
  return "미선택";
}

// formatMakeupLinkOriginLabel은 연결 보강 처리 이력(MakeupLinkDecision.origin)의 한글 라벨을 반환합니다.
export function formatMakeupLinkOriginLabel(origin) {
  const upper = String(origin || "").trim().toUpperCase();
  if (upper === MAKEUP_ORIGIN_CREDIT_CHANGE) return "사후 인정 변경";
  if (upper === MAKEUP_ORIGIN_POLICY_APPLY) return "학교 정책 소급 적용";
  if (upper === MAKEUP_ORIGIN_RESCHEDULE) return "재편성 승계";
  return "";
}

// formatMakeupLinkDecisionMeta는 MakeupLinkDecision 1건의 화면 표시용 한글 라벨·승계 정보를 정리해 반환합니다.
export function formatMakeupLinkDecisionMeta(decision) {
  if (!decision) return null;
  const origin = String(decision.origin || "").trim().toUpperCase();
  const isRescheduleInherited = origin === MAKEUP_ORIGIN_RESCHEDULE;
  const inheritedFromId = String(decision.inheritedFromId || "").trim();
  const inheritedLabel = inheritedFromId
    ? `기존 보강(${inheritedFromId}) 유지 승계`
    : isRescheduleInherited
      ? "기존 보강 유지 승계"
      : "";
  return {
    actionLabel: formatMakeupActionLabel(decision.action, decision.executed),
    origin,
    originLabel: formatMakeupLinkOriginLabel(origin),
    isRescheduleInherited,
    inheritedFromId,
    inheritedLabel,
  };
}

// formatMakeupLinkResultSummary는 서버 응답의 keptMakeupIds·cancelledMakeupIds를 짧은 안내 문구로 요약합니다.
export function formatMakeupLinkResultSummary(result) {
  const kept = Array.isArray(result?.keptMakeupIds) ? result.keptMakeupIds.length : 0;
  const cancelled = Array.isArray(result?.cancelledMakeupIds) ? result.cancelledMakeupIds.length : 0;
  if (kept === 0 && cancelled === 0) return "";
  const parts = [];
  if (kept > 0) parts.push(`유지 ${kept}건`);
  if (cancelled > 0) parts.push(`취소 ${cancelled}건`);
  return `연결 보강 ${parts.join(" · ")}`;
}
