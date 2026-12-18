import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLinkedMakeupActionsPayload,
  formatMakeupLinkResultSummary,
  formatMakeupStatusMeta,
  isActionableLinkedMakeup,
  isExecutedLinkedMakeup,
  MAKEUP_ACTION_CANCEL,
  MAKEUP_ACTION_KEEP,
  reconcileMakeupActions,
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
