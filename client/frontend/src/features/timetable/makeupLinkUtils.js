// 대강 시수 인정 변경(사후 변경·학교 정책 변경) 시 연결된 보강(MAKEUP_CLASS) 처리 유틸리티
// 서버 계약(pkg/protocol/models_makeup_link.go, server/internal/modules/timetable/makeup_link.go)과 동일한 규칙을 따릅니다.

export const MAKEUP_ACTION_KEEP = "KEEP";
export const MAKEUP_ACTION_CANCEL = "CANCEL";

export const MAKEUP_ORIGIN_CREDIT_CHANGE = "CREDIT_CHANGE";
export const MAKEUP_ORIGIN_POLICY_APPLY = "POLICY_APPLY";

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

// validateLinkedMakeupActions는 미인정→인정 변경 시 연결 보강별 유지/취소 선택의 유효성을 검증합니다.
export function validateLinkedMakeupActions(linkedMakeups, makeupActions = {}, required = true) {
  const list = Array.isArray(linkedMakeups) ? linkedMakeups : [];
  let actionableCount = 0;
  let executedCount = 0;
  let keptCount = 0;
  let cancelledCount = 0;
  const missingIds = [];

  if (!required) {
    return {
      valid: true,
      actionableCount: 0,
      executedCount: 0,
      keptCount: 0,
      cancelledCount: 0,
      missingIds: [],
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
          missingIds,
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
    }
  }

  if (missingIds.length > 0) {
    return {
      valid: false,
      actionableCount,
      executedCount,
      keptCount,
      cancelledCount,
      missingIds,
      error: `실시 전 연결 보강 ${missingIds.length}건의 유지 또는 취소 여부를 모두 선택해 주세요.`,
    };
  }

  return {
    valid: true,
    actionableCount,
    executedCount,
    keptCount,
    cancelledCount,
    missingIds: [],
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
