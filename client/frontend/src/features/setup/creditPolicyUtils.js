// 학교 설정(타교과 대강 인정) 변경 시 영향 미리보기·건별 보존/소급 선택·검증 유틸리티
// 서버 계약(pkg/protocol/models_substitution.go, server/internal/modules/timetable/substitution_credit_policy.go)과 동일한 규칙을 따릅니다.

import { countRunes, MAX_CREDIT_REASON_RUNES } from "../timetable/substitutionCreditUtils.js";
import {
  buildConfirmSameDayNotHeldMakeupIds,
  buildLinkedMakeupActionsPayload,
  isActiveLinkedMakeup,
  reconcileMakeupActions,
  reconcileSameDayConfirmIds,
  validateLinkedMakeupActions,
} from "../timetable/makeupLinkUtils.js";

export const CREDIT_POLICY_ACTION_PRESERVE = "PRESERVE";
export const CREDIT_POLICY_ACTION_APPLY = "APPLY";

export const CREDIT_POLICY_REASON_CHIPS = [
  "지난 대강은 승인 당시 기준 유지",
  "학교 내규 변경에 따라 새 기준 일괄 소급 적용",
  "보충 완료 건은 보존하고 나머지 건만 새 기준 적용",
  "학기 중 운영 기준 정비에 따른 정책 변경",
];

// normalizePolicyAction은 입력된 처리 방식을 PRESERVE 또는 APPLY로 정규화합니다.
export function normalizePolicyAction(action) {
  const upper = String(action || "").trim().toUpperCase();
  if (upper === CREDIT_POLICY_ACTION_APPLY) return CREDIT_POLICY_ACTION_APPLY;
  return CREDIT_POLICY_ACTION_PRESERVE;
}

// buildInitialCreditPolicyActions는 영향 미리보기 항목별 초기 선택 맵을 생성합니다.
// 조용한 소급을 막기 위해 모든 신규 항목의 기본값은 PRESERVE(기존 결과 보존)이며,
// 이전 선택(prevActions)이 있을 경우 유효한 항목만 유지하되 소급 불가(applyBlocked) 건은 항상 PRESERVE로 고정합니다.
export function buildInitialCreditPolicyActions(impact, prevActions = null) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  const next = {};
  for (const item of items) {
    const id = String(item?.requestId || "").trim();
    if (!id) continue;
    if (item.applyBlocked) {
      next[id] = CREDIT_POLICY_ACTION_PRESERVE;
      continue;
    }
    const prev = prevActions && Object.prototype.hasOwnProperty.call(prevActions, id) ? prevActions[id] : "";
    next[id] = prev ? normalizePolicyAction(prev) : CREDIT_POLICY_ACTION_PRESERVE;
  }
  return next;
}

// setItemCreditPolicyAction은 특정 대강 건의 처리 방식을 변경합니다.
// 보충완료·관련 보충으로 소급 불가(applyBlocked)인 건은 APPLY를 허용하지 않고 PRESERVE를 유지합니다.
export function setItemCreditPolicyAction(impact, currentActions, requestId, action) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  const target = items.find((it) => it?.requestId === requestId);
  if (!target) return { ...(currentActions || {}) };
  const safeAction = target.applyBlocked
    ? CREDIT_POLICY_ACTION_PRESERVE
    : normalizePolicyAction(action);
  return {
    ...(currentActions || {}),
    [requestId]: safeAction,
  };
}

// setAllCreditPolicyActions는 영향 건 전체에 일괄 선택을 적용합니다.
// APPLY 일괄 적용 시에도 applyBlocked 건은 안전하게 PRESERVE로 유지합니다.
export function setAllCreditPolicyActions(impact, action) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  const desired = normalizePolicyAction(action);
  const next = {};
  for (const item of items) {
    const id = String(item?.requestId || "").trim();
    if (!id) continue;
    next[id] = item.applyBlocked ? CREDIT_POLICY_ACTION_PRESERVE : desired;
  }
  return next;
}

// summarizeCreditPolicySelection은 현재 건별 선택 현황(보존·소급·소급 불가 건수)을 집계합니다.
export function summarizeCreditPolicySelection(impact, itemActions = {}) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  let preserveCount = 0;
  let applyCount = 0;
  let blockedCount = 0;
  let eligibleForApplyCount = 0;

  for (const item of items) {
    if (item?.applyBlocked) {
      blockedCount += 1;
      preserveCount += 1;
      continue;
    }
    eligibleForApplyCount += 1;
    const act = normalizePolicyAction(itemActions?.[item.requestId]);
    if (act === CREDIT_POLICY_ACTION_APPLY) {
      applyCount += 1;
    } else {
      preserveCount += 1;
    }
  }

  return {
    totalCount: items.length,
    preserveCount,
    applyCount,
    blockedCount,
    eligibleForApplyCount,
  };
}

// collectPolicyActiveLinkedMakeups는 소급 적용(APPLY)으로 미인정→인정이 되는 대강에 연결된
// 활성(실시 전·실시 완료) 보강 목록을 대강 라벨과 함께 수집합니다.
export function collectPolicyActiveLinkedMakeups(impact, itemActions = {}) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  const entries = [];
  for (const item of items) {
    if (!item || item.applyBlocked || item.currentCredited || !item.newCredited) continue;
    const act = normalizePolicyAction(itemActions?.[item.requestId]);
    if (act !== CREDIT_POLICY_ACTION_APPLY) continue;
    const linked = Array.isArray(item.linkedMakeups) ? item.linkedMakeups : [];
    const subLabel = `${item.targetDate || "정규"} · ${item.className}반 ${item.period}교시${item.originalSubject ? ` (${item.originalSubject})` : ""}`;
    for (const mk of linked) {
      if (!isActiveLinkedMakeup(mk)) continue;
      entries.push({ substitution: item, substitutionLabel: subLabel, makeup: mk });
    }
  }
  return entries;
}

// reconcilePolicyMakeupActions는 현재 APPLY로 선택된 대강의 실시 전 연결 보강 선택만 유지합니다.
export function reconcilePolicyMakeupActions(impact, itemActions = {}, prevMakeupActions = null) {
  const entries = collectPolicyActiveLinkedMakeups(impact, itemActions);
  return reconcileMakeupActions(
    entries.map((e) => e.makeup),
    prevMakeupActions
  );
}

// reconcilePolicySameDayConfirmIds는 현재 APPLY 대강 중 CANCEL로 선택된 당일 승인 보강의 확인 ID만 유지합니다.
export function reconcilePolicySameDayConfirmIds(
  impact,
  itemActions = {},
  makeupActions = {},
  prevConfirmedIds = []
) {
  const entries = collectPolicyActiveLinkedMakeups(impact, itemActions);
  return reconcileSameDayConfirmIds(
    entries.map((e) => e.makeup),
    makeupActions,
    prevConfirmedIds
  );
}

// validateCreditPolicyChangeInput은 POST /api/timetable/requests/credit/policy 전송 전 입력값을 검증합니다.
export function validateCreditPolicyChangeInput({
  impact,
  itemActions = {},
  makeupActions = {},
  sameDayConfirmIds = [],
  reason = "",
}) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  const trimmedReason = String(reason || "").trim();
  const charCount = countRunes(trimmedReason);
  const affectedCount = Number(impact?.affectedCount ?? items.length);
  const reasonRequired = affectedCount > 0;
  const token = String(impact?.impactToken || "").trim();
  const activeLinkedMakeups = collectPolicyActiveLinkedMakeups(impact, itemActions).map((e) => e.makeup);
  const makeupValidation = validateLinkedMakeupActions(
    activeLinkedMakeups,
    makeupActions,
    activeLinkedMakeups.length > 0,
    sameDayConfirmIds
  );

  if (!impact || !token) {
    return {
      valid: false,
      reasonRequired,
      charCount,
      makeupValidation,
      error: "영향 미리보기 확인값이 없습니다. 영향을 다시 확인해 주세요.",
    };
  }
  if (charCount > MAX_CREDIT_REASON_RUNES) {
    return {
      valid: false,
      reasonRequired,
      charCount,
      makeupValidation,
      error: `설정 변경 사유 메모는 ${MAX_CREDIT_REASON_RUNES}자 이하로 입력해 주세요.`,
    };
  }
  if (reasonRequired && trimmedReason.length === 0) {
    return {
      valid: false,
      reasonRequired,
      charCount,
      makeupValidation,
      error: "영향 받는 기존 대강이 있으므로 설정 변경 사유 메모를 반드시 입력해 주세요.",
    };
  }
  for (const item of items) {
    const raw = String(itemActions?.[item.requestId] || "").trim().toUpperCase();
    if (item.applyBlocked && raw === CREDIT_POLICY_ACTION_APPLY) {
      return {
        valid: false,
        reasonRequired,
        charCount,
        makeupValidation,
        error: "보충 완료 또는 관련 보충이 있는 건은 소급 인정(APPLY)할 수 없습니다.",
      };
    }
  }
  if (!makeupValidation.valid) {
    return {
      valid: false,
      reasonRequired,
      charCount,
      makeupValidation,
      error: makeupValidation.error,
    };
  }
  return {
    valid: true,
    reasonRequired,
    charCount,
    makeupValidation,
    error: "",
  };
}

// buildCreditPolicyChangePayload는 서버 계약에 맞는 POST /api/timetable/requests/credit/policy 요청 본문을 생성합니다.
export function buildCreditPolicyChangePayload({
  impact,
  itemActions = {},
  makeupActions = {},
  sameDayConfirmIds = [],
  reason = "",
}) {
  const items = Array.isArray(impact?.items) ? impact.items : [];
  const cleanActions = {};
  for (const item of items) {
    const id = String(item?.requestId || "").trim();
    if (!id) continue;
    cleanActions[id] = item.applyBlocked
      ? CREDIT_POLICY_ACTION_PRESERVE
      : normalizePolicyAction(itemActions?.[id]);
  }
  const activeLinkedMakeups = collectPolicyActiveLinkedMakeups(impact, cleanActions).map((e) => e.makeup);
  const cleanMakeupActions = buildLinkedMakeupActionsPayload(activeLinkedMakeups, makeupActions);
  const cleanSameDayConfirmIds = buildConfirmSameDayNotHeldMakeupIds(
    activeLinkedMakeups,
    cleanMakeupActions,
    sameDayConfirmIds
  );
  const payload = {
    crossSubjectSubCredit: Boolean(impact?.newCrossSubjectSubCredit),
    defaultAction: CREDIT_POLICY_ACTION_PRESERVE,
    itemActions: cleanActions,
    reason: String(reason || "").trim(),
    impactToken: String(impact?.impactToken || "").trim(),
  };
  if (Object.keys(cleanMakeupActions).length > 0) {
    payload.makeupActions = cleanMakeupActions;
  }
  if (cleanSameDayConfirmIds.length > 0) {
    payload.confirmSameDayNotHeldMakeupIds = cleanSameDayConfirmIds;
  }
  return payload;
}

// formatPolicyValueLabel은 타교과 대강 인정 설정값의 짧은 한국어 라벨을 반환합니다.
export function formatPolicyValueLabel(crossSubjectSubCredit) {
  return crossSubjectSubCredit ? "타교과 대강 인정" : "타교과 대강 미인정";
}

// hasOtherSchoolConfigChanges는 crossSubjectSubCredit 외의 다른 학교 설정 필드가 변경되었는지 비교합니다.
export function hasOtherSchoolConfigChanges(savedConfig, draftConfig) {
  if (!savedConfig || !draftConfig) return false;
  const stripPolicy = (cfg) => {
    const rest = { ...cfg };
    delete rest.crossSubjectSubCredit;
    return rest;
  };
  try {
    return JSON.stringify(stripPolicy(savedConfig)) !== JSON.stringify(stripPolicy(draftConfig));
  } catch {
    return true;
  }
}

// isCreditPolicyConflictError는 일반 학교 설정 저장(409)에서 타교과 정책 확인이 필요한 오류인지 판별합니다.
export function isCreditPolicyConflictError(err) {
  if (!err) return false;
  if (Number(err.status) === 409) return true;
  const msg = String(err.message || "");
  return msg.includes("영향 확인 후 처리 방식") || msg.includes("시수 인정 기준 변경에서 영향");
}
