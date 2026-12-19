import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCreditPolicyChangePayload,
  buildInitialCreditPolicyActions,
  collectPolicyActiveLinkedMakeups,
  CREDIT_POLICY_ACTION_APPLY,
  CREDIT_POLICY_ACTION_PRESERVE,
  hasOtherSchoolConfigChanges,
  isCreditPolicyConflictError,
  reconcilePolicyMakeupActions,
  reconcilePolicySameDayConfirmIds,
  setAllCreditPolicyActions,
  setItemCreditPolicyAction,
  summarizeCreditPolicySelection,
  validateCreditPolicyChangeInput,
} from "./creditPolicyUtils.js";

const SAMPLE_IMPACT = {
  currentCrossSubjectSubCredit: false,
  newCrossSubjectSubCredit: true,
  affectedCount: 3,
  toCreditCount: 3,
  toNoCreditCount: 0,
  applyBlockedCount: 1,
  pinnedCount: 2,
  impactToken: "tok-abc123",
  items: [
    {
      requestId: "req-1",
      targetDate: "2026-11-10",
      className: "1-2",
      period: 3,
      originalSubject: "국어",
      currentCredited: false,
      newCredited: true,
      applyBlocked: false,
    },
    {
      requestId: "req-2",
      targetDate: "2026-11-11",
      className: "2-1",
      period: 4,
      originalSubject: "수학",
      currentCredited: false,
      newCredited: true,
      linkedDebtResolved: true,
      applyBlocked: true,
    },
    {
      requestId: "req-3",
      targetDate: "2026-11-12",
      className: "3-1",
      period: 2,
      originalSubject: "영어",
      currentCredited: false,
      newCredited: true,
      applyBlocked: false,
    },
  ],
};

test("초기 선택은 모든 건을 PRESERVE로 설정하고 새로고침 시 유효한 선택만 유지하되 막힌 건은 PRESERVE로 고정한다", () => {
  const initial = buildInitialCreditPolicyActions(SAMPLE_IMPACT);
  assert.deepEqual(initial, {
    "req-1": CREDIT_POLICY_ACTION_PRESERVE,
    "req-2": CREDIT_POLICY_ACTION_PRESERVE,
    "req-3": CREDIT_POLICY_ACTION_PRESERVE,
  });

  // 이전 선택에 막힌 건 APPLY와 제거된 건이 섞여 있어도 안전하게 정리
  const reconciled = buildInitialCreditPolicyActions(SAMPLE_IMPACT, {
    "req-1": CREDIT_POLICY_ACTION_APPLY,
    "req-2": CREDIT_POLICY_ACTION_APPLY,
    "req-old": CREDIT_POLICY_ACTION_APPLY,
  });
  assert.deepEqual(reconciled, {
    "req-1": CREDIT_POLICY_ACTION_APPLY,
    "req-2": CREDIT_POLICY_ACTION_PRESERVE,
    "req-3": CREDIT_POLICY_ACTION_PRESERVE,
  });
});

test("일괄 소급 적용 및 건별 변경 시 applyBlocked 보강 건은 절대 APPLY로 바뀌지 않는다", () => {
  const allApply = setAllCreditPolicyActions(SAMPLE_IMPACT, CREDIT_POLICY_ACTION_APPLY);
  assert.deepEqual(allApply, {
    "req-1": CREDIT_POLICY_ACTION_APPLY,
    "req-2": CREDIT_POLICY_ACTION_PRESERVE,
    "req-3": CREDIT_POLICY_ACTION_APPLY,
  });

  const triedBlocked = setItemCreditPolicyAction(
    SAMPLE_IMPACT,
    allApply,
    "req-2",
    CREDIT_POLICY_ACTION_APPLY
  );
  assert.equal(triedBlocked["req-2"], CREDIT_POLICY_ACTION_PRESERVE);

  const toggledOne = setItemCreditPolicyAction(
    SAMPLE_IMPACT,
    allApply,
    "req-3",
    CREDIT_POLICY_ACTION_PRESERVE
  );
  assert.equal(toggledOne["req-3"], CREDIT_POLICY_ACTION_PRESERVE);

  const summary = summarizeCreditPolicySelection(SAMPLE_IMPACT, toggledOne);
  assert.deepEqual(summary, {
    totalCount: 3,
    preserveCount: 2,
    applyCount: 1,
    blockedCount: 1,
    eligibleForApplyCount: 2,
  });
});

test("검증 및 요청 본문 생성은 사유 필수·200자 제한·확인값·막힌 건 차단을 서버 계약대로 지킨다", () => {
  const actions = setAllCreditPolicyActions(SAMPLE_IMPACT, CREDIT_POLICY_ACTION_APPLY);

  const missingReason = validateCreditPolicyChangeInput({
    impact: SAMPLE_IMPACT,
    itemActions: actions,
    reason: "   ",
  });
  assert.equal(missingReason.valid, false);

  const tooLong = validateCreditPolicyChangeInput({
    impact: SAMPLE_IMPACT,
    itemActions: actions,
    reason: "가".repeat(201),
  });
  assert.equal(tooLong.valid, false);

  const forcedBlockedApply = validateCreditPolicyChangeInput({
    impact: SAMPLE_IMPACT,
    itemActions: { ...actions, "req-2": CREDIT_POLICY_ACTION_APPLY },
    reason: "사유 있음",
  });
  assert.equal(forcedBlockedApply.valid, false);

  const valid = validateCreditPolicyChangeInput({
    impact: SAMPLE_IMPACT,
    itemActions: actions,
    reason: "  보충 완료 건 제외 후 새 기준 적용  ",
  });
  assert.equal(valid.valid, true);

  const payload = buildCreditPolicyChangePayload({
    impact: SAMPLE_IMPACT,
    itemActions: { ...actions, "req-2": CREDIT_POLICY_ACTION_APPLY },
    reason: "  보충 완료 건 제외 후 새 기준 적용  ",
  });
  assert.deepEqual(payload, {
    crossSubjectSubCredit: true,
    defaultAction: CREDIT_POLICY_ACTION_PRESERVE,
    itemActions: {
      "req-1": CREDIT_POLICY_ACTION_APPLY,
      "req-2": CREDIT_POLICY_ACTION_PRESERVE,
      "req-3": CREDIT_POLICY_ACTION_APPLY,
    },
    reason: "보충 완료 건 제외 후 새 기준 적용",
    impactToken: "tok-abc123",
  });
});

test("동일 저장에 다른 학교 설정 변경 여부를 crossSubjectSubCredit와 독립적으로 판별한다", () => {
  const saved = { schoolName: "한빛중", academicYear: 2026, crossSubjectSubCredit: false };
  assert.equal(
    hasOtherSchoolConfigChanges(saved, { ...saved, crossSubjectSubCredit: true }),
    false
  );
  assert.equal(
    hasOtherSchoolConfigChanges(saved, { ...saved, schoolName: "새빛중", crossSubjectSubCredit: true }),
    true
  );
  assert.equal(isCreditPolicyConflictError({ status: 409, message: "conflict" }), true);
  assert.equal(
    isCreditPolicyConflictError({ status: 400, message: "시수 인정 기준 변경에서 영향을 확인" }),
    true
  );
  assert.equal(isCreditPolicyConflictError({ status: 500, message: "server error" }), false);
});

test("소급 적용(APPLY) 대강의 연결 보강은 실시 전 필수 선택, 실시 완료 자동 유지, PRESERVE 전환 시 제외를 보장한다", () => {
  const impactWithMakeups = {
    ...SAMPLE_IMPACT,
    items: [
      {
        ...SAMPLE_IMPACT.items[0],
        linkedMakeups: [
          {
            requestId: "mk-1-before",
            status: "APPROVED",
            targetDate: "2026-12-29",
            period: 5,
            className: "1-2",
            subject: "국어",
            executed: false,
            allowedActions: ["KEEP", "CANCEL"],
          },
          {
            requestId: "mk-1-done",
            status: "APPROVED",
            targetDate: "2026-12-01",
            period: 2,
            className: "1-2",
            subject: "국어",
            executed: true,
            allowedActions: ["KEEP"],
          },
        ],
      },
      SAMPLE_IMPACT.items[1],
      {
        ...SAMPLE_IMPACT.items[2],
        linkedMakeups: [
          {
            requestId: "mk-3-before",
            status: "STAGING",
            targetDate: "2026-12-30",
            period: 1,
            className: "3-1",
            subject: "영어",
            executed: false,
            allowedActions: ["KEEP", "CANCEL"],
          },
        ],
      },
    ],
  };

  // req-1만 APPLY, req-3는 PRESERVE
  const itemActions = {
    "req-1": CREDIT_POLICY_ACTION_APPLY,
    "req-2": CREDIT_POLICY_ACTION_PRESERVE,
    "req-3": CREDIT_POLICY_ACTION_PRESERVE,
  };

  const activeEntries = collectPolicyActiveLinkedMakeups(impactWithMakeups, itemActions);
  assert.deepEqual(
    activeEntries.map((e) => e.makeup.requestId),
    ["mk-1-before", "mk-1-done"]
  );

  // 실시 전 보강 미선택 시 검증 실패
  const missingMk = validateCreditPolicyChangeInput({
    impact: impactWithMakeups,
    itemActions,
    makeupActions: {},
    reason: "정책 변경 사유",
  });
  assert.equal(missingMk.valid, false);
  assert.deepEqual(missingMk.makeupValidation.missingIds, ["mk-1-before"]);

  // 실시 완료 보강 취소 시도 차단
  const cancelExecuted = validateCreditPolicyChangeInput({
    impact: impactWithMakeups,
    itemActions,
    makeupActions: { "mk-1-before": "KEEP", "mk-1-done": "CANCEL" },
    reason: "정책 변경 사유",
  });
  assert.equal(cancelExecuted.valid, false);

  // 실시 전 보강 선택 완료 시 통과 및 PRESERVE 대강 보강은 payload에서 제외
  const rawMakeupActions = {
    "mk-1-before": "CANCEL",
    "mk-3-before": "KEEP",
  };
  const reconciled = reconcilePolicyMakeupActions(impactWithMakeups, itemActions, rawMakeupActions);
  assert.deepEqual(reconciled, { "mk-1-before": "CANCEL" });

  const ok = validateCreditPolicyChangeInput({
    impact: impactWithMakeups,
    itemActions,
    makeupActions: rawMakeupActions,
    reason: "정책 변경 사유",
  });
  assert.equal(ok.valid, true);

  const payload = buildCreditPolicyChangePayload({
    impact: impactWithMakeups,
    itemActions,
    makeupActions: rawMakeupActions,
    reason: "정책 변경 사유",
  });
  assert.deepEqual(payload.makeupActions, { "mk-1-before": "CANCEL" });
  assert.equal("confirmSameDayNotHeldMakeupIds" in payload, false);
});

test("학교 정책 변경에서 당일 승인 보강 CANCEL 시 실제 미실시 확인 필수·오래된 확인 제거·서버 날짜 변경(409 재조회)을 보장한다", () => {
  const makeImpact = (sameDayRequired) => ({
    ...SAMPLE_IMPACT,
    items: [
      {
        ...SAMPLE_IMPACT.items[0],
        linkedMakeups: [
          {
            requestId: "mk-1-today",
            status: "APPROVED",
            targetDate: "2026-12-19",
            period: 5,
            className: "1-2",
            subject: "국어",
            executed: false,
            allowedActions: ["KEEP", "CANCEL"],
            sameDay: sameDayRequired,
            sameDayConfirmRequired: sameDayRequired,
          },
        ],
      },
      SAMPLE_IMPACT.items[1],
      {
        ...SAMPLE_IMPACT.items[2],
        linkedMakeups: [
          {
            requestId: "mk-3-future",
            status: "APPROVED",
            targetDate: "2026-12-25",
            period: 2,
            className: "3-1",
            subject: "영어",
            executed: false,
            allowedActions: ["KEEP", "CANCEL"],
            sameDay: false,
            sameDayConfirmRequired: false,
          },
        ],
      },
    ],
  });

  const itemActionsBothApply = {
    "req-1": CREDIT_POLICY_ACTION_APPLY,
    "req-2": CREDIT_POLICY_ACTION_PRESERVE,
    "req-3": CREDIT_POLICY_ACTION_APPLY,
  };
  const makeupActionsBothCancel = {
    "mk-1-today": "CANCEL",
    "mk-3-future": "CANCEL",
  };

  // 1) 자정 전 조회(sameDayConfirmRequired: false)에서는 확인 없이 통과
  const beforeMidnightImpact = makeImpact(false);
  const beforeValid = validateCreditPolicyChangeInput({
    impact: beforeMidnightImpact,
    itemActions: itemActionsBothApply,
    makeupActions: makeupActionsBothCancel,
    sameDayConfirmIds: [],
    reason: "정책 변경 사유",
  });
  assert.equal(beforeValid.valid, true);

  // 2) 409 서버 날짜 변경 후 재조회(sameDayConfirmRequired: true) → 기존 CANCEL 유지, 미확인 차단
  const afterMidnightImpact = makeImpact(true);
  const afterMissing = validateCreditPolicyChangeInput({
    impact: afterMidnightImpact,
    itemActions: itemActionsBothApply,
    makeupActions: makeupActionsBothCancel,
    sameDayConfirmIds: [],
    reason: "정책 변경 사유",
  });
  assert.equal(afterMissing.valid, false);
  assert.deepEqual(afterMissing.makeupValidation.missingSameDayConfirmIds, ["mk-1-today"]);

  // 3) 확인 체크 후 통과 및 payload에 당일 승인 보강 ID만 포함(비당일 ID는 자동 필터링)
  const confirmedIds = ["mk-1-today", "mk-3-future", "mk-stale"];
  const afterOk = validateCreditPolicyChangeInput({
    impact: afterMidnightImpact,
    itemActions: itemActionsBothApply,
    makeupActions: makeupActionsBothCancel,
    sameDayConfirmIds: confirmedIds,
    reason: "정책 변경 사유",
  });
  assert.equal(afterOk.valid, true);
  const payloadWithConfirm = buildCreditPolicyChangePayload({
    impact: afterMidnightImpact,
    itemActions: itemActionsBothApply,
    makeupActions: makeupActionsBothCancel,
    sameDayConfirmIds: confirmedIds,
    reason: "정책 변경 사유",
  });
  assert.deepEqual(payloadWithConfirm.confirmSameDayNotHeldMakeupIds, ["mk-1-today"]);

  // 4) 대강을 PRESERVE로 되돌리거나 보강을 KEEP으로 바꾸면 오래된 확인 ID가 제거되고 payload에서 키 생략
  const preserveReq1 = {
    ...itemActionsBothApply,
    "req-1": CREDIT_POLICY_ACTION_PRESERVE,
  };
  assert.deepEqual(
    reconcilePolicySameDayConfirmIds(afterMidnightImpact, preserveReq1, makeupActionsBothCancel, ["mk-1-today"]),
    []
  );
  const payloadAfterPreserve = buildCreditPolicyChangePayload({
    impact: afterMidnightImpact,
    itemActions: preserveReq1,
    makeupActions: makeupActionsBothCancel,
    sameDayConfirmIds: ["mk-1-today"],
    reason: "정책 변경 사유",
  });
  assert.equal("confirmSameDayNotHeldMakeupIds" in payloadAfterPreserve, false);

  const keepTodayMakeup = {
    ...makeupActionsBothCancel,
    "mk-1-today": "KEEP",
  };
  assert.deepEqual(
    reconcilePolicySameDayConfirmIds(afterMidnightImpact, itemActionsBothApply, keepTodayMakeup, ["mk-1-today"]),
    []
  );
  const payloadAfterKeep = buildCreditPolicyChangePayload({
    impact: afterMidnightImpact,
    itemActions: itemActionsBothApply,
    makeupActions: keepTodayMakeup,
    sameDayConfirmIds: ["mk-1-today"],
    reason: "정책 변경 사유",
  });
  assert.equal("confirmSameDayNotHeldMakeupIds" in payloadAfterKeep, false);
});
