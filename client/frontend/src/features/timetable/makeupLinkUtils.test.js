import test from "node:test";
import assert from "node:assert/strict";
import {
  buildConfirmSameDayNotHeldMakeupIds,
  buildLinkedMakeupActionsPayload,
  formatLinkedSameDayConflictMessage,
  formatMakeupLinkDecisionMeta,
  formatMakeupLinkOriginLabel,
  formatMakeupLinkResultSummary,
  formatMakeupStatusMeta,
  isActionableLinkedMakeup,
  isExecutedLinkedMakeup,
  isLinkedSameDayConfirmConflictError,
  isSameDayConfirmRequiredMakeup,
  MAKEUP_ACTION_CANCEL,
  MAKEUP_ACTION_KEEP,
  MAKEUP_ORIGIN_CREDIT_CHANGE,
  MAKEUP_ORIGIN_POLICY_APPLY,
  MAKEUP_ORIGIN_RESCHEDULE,
  reconcileMakeupActions,
  reconcileSameDayConfirmIds,
  toggleSameDayConfirmId,
  validateLinkedMakeupActions,
} from "./makeupLinkUtils.js";

const SAMPLE_MAKEUPS = [
  {
    requestId: "mk-before",
    status: "APPROVED",
    targetDate: "2026-12-28",
    period: 3,
    className: "1-2",
    subject: "국어",
    executed: false,
    allowedActions: ["KEEP", "CANCEL"],
  },
  {
    requestId: "mk-done",
    status: "APPROVED",
    targetDate: "2026-12-01",
    period: 4,
    className: "1-2",
    subject: "국어",
    executed: true,
    allowedActions: ["KEEP"],
  },
  {
    requestId: "mk-cancelled",
    status: "CANCELLED",
    targetDate: "2026-12-20",
    period: 2,
    className: "1-2",
    subject: "국어",
    executed: false,
    allowedActions: [],
  },
];

test("연결 보강 분류: 실시 전·실시 완료·취소 보강을 서버 allowedActions 기준으로 구분한다", () => {
  assert.equal(isActionableLinkedMakeup(SAMPLE_MAKEUPS[0]), true);
  assert.equal(isExecutedLinkedMakeup(SAMPLE_MAKEUPS[0]), false);

  assert.equal(isActionableLinkedMakeup(SAMPLE_MAKEUPS[1]), false);
  assert.equal(isExecutedLinkedMakeup(SAMPLE_MAKEUPS[1]), true);

  assert.equal(isActionableLinkedMakeup(SAMPLE_MAKEUPS[2]), false);
  assert.equal(isExecutedLinkedMakeup(SAMPLE_MAKEUPS[2]), false);
});

test("reconcileMakeupActions는 실시 전 항목의 기존 선택만 유지하고 기본값을 임의로 채우지 않는다", () => {
  assert.deepEqual(reconcileMakeupActions(SAMPLE_MAKEUPS), {});
  assert.deepEqual(
    reconcileMakeupActions(SAMPLE_MAKEUPS, {
      "mk-before": "cancel",
      "mk-done": "KEEP",
      "mk-cancelled": "KEEP",
      "mk-gone": "CANCEL",
    }),
    { "mk-before": MAKEUP_ACTION_CANCEL }
  );
});

test("validateLinkedMakeupActions는 실시 전 항목 필수 선택과 실시 완료 보강 취소 금지를 강제한다", () => {
  const missing = validateLinkedMakeupActions(SAMPLE_MAKEUPS, {}, true);
  assert.equal(missing.valid, false);
  assert.deepEqual(missing.missingIds, ["mk-before"]);

  const cancelDone = validateLinkedMakeupActions(
    SAMPLE_MAKEUPS,
    { "mk-before": MAKEUP_ACTION_KEEP, "mk-done": MAKEUP_ACTION_CANCEL },
    true
  );
  assert.equal(cancelDone.valid, false);

  const okKeep = validateLinkedMakeupActions(
    SAMPLE_MAKEUPS,
    { "mk-before": MAKEUP_ACTION_KEEP },
    true
  );
  assert.equal(okKeep.valid, true);
  assert.equal(okKeep.keptCount, 2); // 실시 전 KEEP 1 + 실시 완료 자동 KEEP 1
  assert.equal(okKeep.cancelledCount, 0);

  const okCancel = validateLinkedMakeupActions(
    SAMPLE_MAKEUPS,
    { "mk-before": MAKEUP_ACTION_CANCEL },
    true
  );
  assert.equal(okCancel.valid, true);
  assert.equal(okCancel.keptCount, 1); // 실시 완료 자동 KEEP 1
  assert.equal(okCancel.cancelledCount, 1);

  // 인정으로 바꾸지 않는 경우(required=false)는 선택 불필요
  const notRequired = validateLinkedMakeupActions(SAMPLE_MAKEUPS, {}, false);
  assert.equal(notRequired.valid, true);
});

test("buildLinkedMakeupActionsPayload는 실시 전 활성 보강 선택만 서버 요청 맵에 담는다", () => {
  const payload = buildLinkedMakeupActionsPayload(SAMPLE_MAKEUPS, {
    "mk-before": MAKEUP_ACTION_CANCEL,
    "mk-done": MAKEUP_ACTION_KEEP,
    "mk-cancelled": MAKEUP_ACTION_KEEP,
  });
  assert.deepEqual(payload, { "mk-before": MAKEUP_ACTION_CANCEL });
});

test("상태 라벨 및 처리 결과 요약 문자열을 정확히 반환한다", () => {
  assert.equal(formatMakeupStatusMeta(SAMPLE_MAKEUPS[0]).label, "승인 완료 · 실시 전");
  assert.equal(formatMakeupStatusMeta(SAMPLE_MAKEUPS[1]).label, "실시 완료");
  assert.equal(formatMakeupStatusMeta(SAMPLE_MAKEUPS[2]).label, "취소됨");
  assert.equal(
    formatMakeupLinkResultSummary({ keptMakeupIds: ["mk-1"], cancelledMakeupIds: ["mk-2"] }),
    "연결 보강 유지 1건 · 취소 1건"
  );
  assert.equal(formatMakeupLinkResultSummary({ keptMakeupIds: [], cancelledMakeupIds: [] }), "");
});

test("당일 승인 연결 보강 CANCEL 선택 시 건별 실제 미실시 확인이 필수이며 KEEP·비당일·대기 보강은 확인을 요구하지 않는다", () => {
  const makeups = [
    {
      requestId: "mk-today-approved",
      status: "APPROVED",
      targetDate: "2026-12-19",
      period: 3,
      className: "1-2",
      subject: "국어",
      executed: false,
      allowedActions: ["KEEP", "CANCEL"],
      sameDay: true,
      sameDayConfirmRequired: true,
    },
    {
      requestId: "mk-future-approved",
      status: "APPROVED",
      targetDate: "2026-12-22",
      period: 4,
      className: "1-2",
      subject: "국어",
      executed: false,
      allowedActions: ["KEEP", "CANCEL"],
      sameDay: false,
      sameDayConfirmRequired: false,
    },
    {
      requestId: "mk-today-staging",
      status: "STAGING",
      targetDate: "2026-12-19",
      period: 5,
      className: "1-2",
      subject: "국어",
      executed: false,
      allowedActions: ["KEEP", "CANCEL"],
      sameDay: false,
      sameDayConfirmRequired: false,
    },
  ];

  assert.equal(isSameDayConfirmRequiredMakeup(makeups[0]), true);
  assert.equal(isSameDayConfirmRequiredMakeup(makeups[1]), false);
  assert.equal(isSameDayConfirmRequiredMakeup(makeups[2]), false);

  const actionsCancelAll = {
    "mk-today-approved": MAKEUP_ACTION_CANCEL,
    "mk-future-approved": MAKEUP_ACTION_CANCEL,
    "mk-today-staging": MAKEUP_ACTION_CANCEL,
  };

  // 미확인 시 검증 실패
  const missingConfirm = validateLinkedMakeupActions(makeups, actionsCancelAll, true, []);
  assert.equal(missingConfirm.valid, false);
  assert.equal(missingConfirm.requiredSameDayConfirmCount, 1);
  assert.deepEqual(missingConfirm.missingSameDayConfirmIds, ["mk-today-approved"]);

  // 확인 체크 시 검증 통과 및 당일 승인 보강 ID만 전송 목록에 포함
  const toggled = toggleSameDayConfirmId([], "mk-today-approved", true);
  const confirmed = validateLinkedMakeupActions(makeups, actionsCancelAll, true, toggled);
  assert.equal(confirmed.valid, true);
  assert.equal(confirmed.requiredSameDayConfirmCount, 1);
  assert.deepEqual(confirmed.missingSameDayConfirmIds, []);
  assert.deepEqual(
    buildConfirmSameDayNotHeldMakeupIds(makeups, actionsCancelAll, [
      ...toggled,
      "mk-future-approved",
      "mk-today-staging",
      "mk-unknown",
      "mk-today-approved",
    ]),
    ["mk-today-approved"]
  );

  // KEEP으로 전환 시 오래된 확인 ID가 즉시 제거되고 확인 없이 통과
  const switchedToKeep = {
    ...actionsCancelAll,
    "mk-today-approved": MAKEUP_ACTION_KEEP,
  };
  const reconciled = reconcileSameDayConfirmIds(makeups, switchedToKeep, toggled);
  assert.deepEqual(reconciled, []);
  const keepValid = validateLinkedMakeupActions(makeups, switchedToKeep, true, reconciled);
  assert.equal(keepValid.valid, true);
  assert.equal(keepValid.requiredSameDayConfirmCount, 0);
  assert.deepEqual(buildConfirmSameDayNotHeldMakeupIds(makeups, switchedToKeep, toggled), []);

  // 체크 해제 동작 검증
  assert.deepEqual(toggleSameDayConfirmId(toggled, "mk-today-approved", false), []);
});

test("409 서버 날짜 변경으로 당일 연결 보강 확인이 필요해진 충돌 오류를 정확히 판별한다", () => {
  const err409SameDay = {
    status: 409,
    message:
      "보강을 취소할 수 없습니다: 당일 보강은 실제로 실시하지 않았음을 확인해야 취소할 수 있습니다 — confirmSameDayNotHeldMakeupIds에 보강 ID를 넣어 다시 요청하세요",
  };
  assert.equal(isLinkedSameDayConfirmConflictError(err409SameDay), true);
  assert.match(formatLinkedSameDayConflictMessage(err409SameDay), /최신 서버 날짜 기준/);

  const err409Other = { status: 409, message: "후속 변경 충돌로 취소할 수 없습니다." };
  assert.equal(isLinkedSameDayConfirmConflictError(err409Other), false);
  assert.equal(formatLinkedSameDayConflictMessage(err409Other), err409Other.message);

  assert.equal(isLinkedSameDayConfirmConflictError({ status: 400, message: "confirmSameDayNotHeldMakeupIds" }), false);
});

test("MakeupLinkDecision의 RESCHEDULE 경로와 inheritedFromId 승계 정보를 한글로 변환한다", () => {
  assert.equal(formatMakeupLinkOriginLabel(MAKEUP_ORIGIN_CREDIT_CHANGE), "사후 인정 변경");
  assert.equal(formatMakeupLinkOriginLabel(MAKEUP_ORIGIN_POLICY_APPLY), "학교 정책 소급 적용");
  assert.equal(formatMakeupLinkOriginLabel(MAKEUP_ORIGIN_RESCHEDULE), "재편성 승계");
  assert.equal(formatMakeupLinkOriginLabel(""), "");

  const meta = formatMakeupLinkDecisionMeta({
    action: MAKEUP_ACTION_KEEP,
    executed: false,
    origin: MAKEUP_ORIGIN_RESCHEDULE,
    inheritedFromId: "mk-orig-10",
  });
  assert.equal(meta.actionLabel, "유지");
  assert.equal(meta.originLabel, "재편성 승계");
  assert.equal(meta.isRescheduleInherited, true);
  assert.equal(meta.inheritedFromId, "mk-orig-10");
  assert.equal(meta.inheritedLabel, "기존 보강(mk-orig-10) 유지 승계");

  const withoutId = formatMakeupLinkDecisionMeta({
    action: MAKEUP_ACTION_KEEP,
    origin: MAKEUP_ORIGIN_RESCHEDULE,
  });
  assert.equal(withoutId.inheritedLabel, "기존 보강 유지 승계");

  const creditMeta = formatMakeupLinkDecisionMeta({
    action: MAKEUP_ACTION_CANCEL,
    origin: MAKEUP_ORIGIN_CREDIT_CHANGE,
  });
  assert.equal(creditMeta.actionLabel, "취소");
  assert.equal(creditMeta.originLabel, "사후 인정 변경");
  assert.equal(creditMeta.isRescheduleInherited, false);
  assert.equal(creditMeta.inheritedLabel, "");
});
