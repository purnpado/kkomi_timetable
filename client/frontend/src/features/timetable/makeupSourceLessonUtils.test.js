import test from "node:test";
import assert from "node:assert/strict";

import {
  buildApprovedMakeupReplaceAlertItems,
  buildSourceLessonConfirmPayload,
  canConfirmSourceLesson,
  formatSourceLessonConfirmError,
  getAvailableSourceLessonActions,
  getEffectiveSourceLessonResult,
  getLatestSourceLessonConfirmation,
  getSourceLessonActionMeta,
  getSourceLessonStateMeta,
  hasConfirmedSourceLesson,
  partitionNotHeldSourceRequests,
  SOURCE_LESSON_ACTION_CLEAR,
  SOURCE_LESSON_HELD,
  SOURCE_LESSON_NOT_HELD,
  summarizeSourceLessonReviews,
  validateSourceLessonConfirmInput,
} from "./makeupSourceLessonUtils.js";

const baseNotHeldReplace = {
  id: "mk-rep-1",
  requestType: "MAKEUP_CLASS",
  makeupMode: "REPLACE_LESSON",
  status: "NOT_HELD",
  targetDate: "2026-04-06",
};

test("getEffectiveSourceLessonResult는 미실시 정정된 수업 대체 보강일 때만 유효한 결과를 반환한다", () => {
  assert.equal(getEffectiveSourceLessonResult({ ...baseNotHeldReplace, sourceLessonResult: "HELD" }), SOURCE_LESSON_HELD);
  assert.equal(getEffectiveSourceLessonResult({ ...baseNotHeldReplace, sourceLessonResult: "not_held" }), SOURCE_LESSON_NOT_HELD);
  assert.equal(getEffectiveSourceLessonResult({ ...baseNotHeldReplace, sourceLessonResult: "" }), "");
  assert.equal(getEffectiveSourceLessonResult({ ...baseNotHeldReplace, status: "APPROVED", sourceLessonResult: "HELD" }), "");
  assert.equal(getEffectiveSourceLessonResult({ ...baseNotHeldReplace, makeupMode: "FREE_SLOT", sourceLessonResult: "HELD" }), "");
  assert.equal(hasConfirmedSourceLesson({ ...baseNotHeldReplace, sourceLessonResult: "NOT_HELD" }), true);
  assert.equal(hasConfirmedSourceLesson({ ...baseNotHeldReplace }), false);
});

test("canConfirmSourceLesson과 getAvailableSourceLessonActions는 일과계 권한과 상태별 허용 처리를 정확히 판별한다", () => {
  assert.deepEqual(getAvailableSourceLessonActions(""), [SOURCE_LESSON_HELD, SOURCE_LESSON_NOT_HELD]);
  assert.deepEqual(getAvailableSourceLessonActions(SOURCE_LESSON_HELD), [SOURCE_LESSON_NOT_HELD, SOURCE_LESSON_ACTION_CLEAR]);
  assert.deepEqual(getAvailableSourceLessonActions(SOURCE_LESSON_NOT_HELD), [SOURCE_LESSON_HELD, SOURCE_LESSON_ACTION_CLEAR]);

  const teacherDenied = canConfirmSourceLesson(baseNotHeldReplace, false);
  assert.equal(teacherDenied.canConfirm, false);
  assert.match(teacherDenied.blockedReason, /일과계/);

  const adminPending = canConfirmSourceLesson(baseNotHeldReplace, true);
  assert.equal(adminPending.canConfirm, true);
  assert.equal(adminPending.canClear, false);
  assert.deepEqual(adminPending.availableActions, [SOURCE_LESSON_HELD, SOURCE_LESSON_NOT_HELD]);

  const adminConfirmed = canConfirmSourceLesson({ ...baseNotHeldReplace, sourceLessonResult: SOURCE_LESSON_HELD }, true);
  assert.equal(adminConfirmed.canConfirm, true);
  assert.equal(adminConfirmed.canClear, true);
  assert.deepEqual(adminConfirmed.availableActions, [SOURCE_LESSON_NOT_HELD, SOURCE_LESSON_ACTION_CLEAR]);

  const approvedDenied = canConfirmSourceLesson({ ...baseNotHeldReplace, status: "APPROVED" }, true);
  assert.equal(approvedDenied.canConfirm, false);
});

test("validateSourceLessonConfirmInput과 buildSourceLessonConfirmPayload는 사유 필수·500자 제한·충돌 방지 규칙을 검증한다", () => {
  assert.equal(
    validateSourceLessonConfirmInput({ requestId: "mk-1", result: SOURCE_LESSON_HELD, reason: "   ", currentResult: "" }).valid,
    false
  );
  assert.equal(
    validateSourceLessonConfirmInput({ requestId: "mk-1", result: SOURCE_LESSON_ACTION_CLEAR, reason: "취소", currentResult: "" }).valid,
    false
  );
  assert.equal(
    validateSourceLessonConfirmInput({ requestId: "mk-1", result: SOURCE_LESSON_HELD, reason: "중복", currentResult: SOURCE_LESSON_HELD }).valid,
    false
  );
  assert.equal(
    validateSourceLessonConfirmInput({ requestId: "mk-1", result: SOURCE_LESSON_NOT_HELD, reason: "가".repeat(500), currentResult: "" }).valid,
    true
  );
  assert.equal(
    validateSourceLessonConfirmInput({ requestId: "mk-1", result: SOURCE_LESSON_NOT_HELD, reason: "가".repeat(501), currentResult: "" }).valid,
    false
  );
  assert.deepEqual(
    buildSourceLessonConfirmPayload({ requestId: " mk-1 ", result: " clear ", reason: " 정정 복원 준비 " }),
    { requestId: "mk-1", result: "CLEAR", reason: "정정 복원 준비" }
  );
});

test("formatSourceLessonConfirmError는 409 충돌과 403 권한 오류를 명확히 구분한다", () => {
  const err409 = Object.assign(new Error("이미 같은 결과로 확인되어 있습니다"), { status: 409 });
  const fmt409 = formatSourceLessonConfirmError(err409, SOURCE_LESSON_HELD);
  assert.equal(fmt409.isConflict, true);
  assert.match(fmt409.title, /충돌/);

  const err403 = Object.assign(new Error("권한이 없습니다"), { status: 403 });
  const fmt403 = formatSourceLessonConfirmError(err403, SOURCE_LESSON_ACTION_CLEAR);
  assert.equal(fmt403.title, "권한 없음");
});

test("summarizeSourceLessonReviews와 partitionNotHeldSourceRequests는 상태별 건수와 slotFound 미발견을 정확히 집계한다", () => {
  const reviewSummary = summarizeSourceLessonReviews([
    { requestId: "r1", result: "", slotFound: true },
    { requestId: "r2", result: "HELD", slotFound: true },
    { requestId: "r3", result: "NOT_HELD", slotFound: false },
  ]);
  assert.deepEqual(reviewSummary, {
    total: 3,
    pendingCount: 1,
    heldCount: 1,
    notHeldCount: 1,
    missingSlotCount: 1,
  });

  const part = partitionNotHeldSourceRequests([
    { ...baseNotHeldReplace, id: "p1", sourceLessonResult: "" },
    { ...baseNotHeldReplace, id: "h1", sourceLessonResult: "HELD" },
    { ...baseNotHeldReplace, id: "n1", sourceLessonResult: "NOT_HELD" },
    { ...baseNotHeldReplace, id: "a1", status: "APPROVED", sourceLessonResult: "HELD" },
  ]);
  assert.deepEqual(part.pending.map((r) => r.id), ["p1"]);
  assert.deepEqual(part.held.map((r) => r.id), ["h1"]);
  assert.deepEqual(part.notHeld.map((r) => r.id), ["n1"]);
  assert.equal(part.all.length, 3);
});

test("getSourceLessonStateMeta·getSourceLessonActionMeta·getLatestSourceLessonConfirmation은 표시 메타를 반환한다", () => {
  assert.equal(getSourceLessonStateMeta("").tone, "amber");
  assert.equal(getSourceLessonStateMeta(SOURCE_LESSON_HELD).countsAsLesson, true);
  assert.equal(getSourceLessonStateMeta(SOURCE_LESSON_NOT_HELD).countsAsLesson, false);
  assert.equal(getSourceLessonActionMeta(SOURCE_LESSON_ACTION_CLEAR).label, "확인 취소");
  const latest = getLatestSourceLessonConfirmation({
    sourceLessonHistory: [{ action: "HELD", decidedAt: "2026-04-07 09:00:00" }, { action: "CLEAR", decidedAt: "2026-04-07 10:00:00" }],
  });
  assert.equal(latest.action, "CLEAR");
});

test("buildApprovedMakeupReplaceAlertItems는 원수업 HELD 단건 시 확인 필요·미확정 경고를 표시하지 않는다", () => {
  const items = buildApprovedMakeupReplaceAlertItems({
    heldCount: 0,
    notHeldRequests: [{ ...baseNotHeldReplace, id: "h1", sourceLessonResult: "HELD" }],
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].badge, "미실시 정정 1건 (NOT_HELD)");
  assert.equal(items[0].tone, "red");
  assert.equal(items[1].badge, "원수업 실시 확인 1건");
  assert.equal(items[1].tone, "green");
  assert.match(items[1].message, /정상 수업으로 집계/);
  for (const item of items) {
    assert.doesNotMatch(item.badge, /확인 필요/);
    assert.doesNotMatch(item.message, /미확정|확인 필요/);
  }
});

test("buildApprovedMakeupReplaceAlertItems는 원수업 NOT_HELD·미확인 단건과 빈 상태를 정확히 구분한다", () => {
  assert.deepEqual(buildApprovedMakeupReplaceAlertItems({ heldCount: 0, notHeldRequests: [] }), []);

  const notHeldOnly = buildApprovedMakeupReplaceAlertItems({
    heldCount: 0,
    notHeldRequests: [{ ...baseNotHeldReplace, id: "n1", sourceLessonResult: "NOT_HELD" }],
  });
  assert.deepEqual(
    notHeldOnly.map((it) => [it.badge, it.tone]),
    [
      ["미실시 정정 1건 (NOT_HELD)", "red"],
      ["원수업 미실시 확인 1건", "red"],
    ]
  );
  for (const item of notHeldOnly) {
    assert.doesNotMatch(item.badge, /확인 필요/);
  }

  const pendingOnly = buildApprovedMakeupReplaceAlertItems({
    heldCount: 0,
    notHeldRequests: [{ ...baseNotHeldReplace, id: "p1", sourceLessonResult: "" }],
  });
  assert.deepEqual(
    pendingOnly.map((it) => [it.badge, it.tone]),
    [
      ["미실시 정정 1건 (NOT_HELD)", "red"],
      ["원수업 실시 확인 필요 1건", "amber"],
    ]
  );
});

test("buildApprovedMakeupReplaceAlertItems는 적용 보류와 원수업 HELD/NOT_HELD/미확인 혼합 건수를 정확히 구분한다", () => {
  const mixed = buildApprovedMakeupReplaceAlertItems({
    heldCount: 2,
    notHeldRequests: [
      { ...baseNotHeldReplace, id: "p1", sourceLessonResult: "" },
      { ...baseNotHeldReplace, id: "n1", sourceLessonResult: "not_held" },
      { ...baseNotHeldReplace, id: "n2", sourceLessonResult: "NOT_HELD" },
      { ...baseNotHeldReplace, id: "h1", sourceLessonResult: " held " },
      { ...baseNotHeldReplace, id: "h2", sourceLessonResult: "HELD" },
      { ...baseNotHeldReplace, id: "h3", sourceLessonResult: "HELD" },
      // 대상 외(승인 상태, 빈 교시 보강)는 제외되어야 함
      { ...baseNotHeldReplace, id: "ignored-approved", status: "APPROVED", sourceLessonResult: "" },
      { ...baseNotHeldReplace, id: "ignored-free", makeupMode: "", sourceLessonResult: "" },
    ],
  });
  assert.deepEqual(
    mixed.map((it) => [it.badge, it.tone]),
    [
      ["적용 보류 2건 · 미반영", "red"],
      ["미실시 정정 6건 (NOT_HELD)", "red"],
      ["원수업 실시 확인 필요 1건", "amber"],
      ["원수업 미실시 확인 2건", "red"],
      ["원수업 실시 확인 3건", "green"],
    ]
  );

  const confirmedMix = buildApprovedMakeupReplaceAlertItems({
    heldCount: 0,
    notHeldRequests: [
      { ...baseNotHeldReplace, id: "n1", sourceLessonResult: "NOT_HELD" },
      { ...baseNotHeldReplace, id: "h1", sourceLessonResult: "HELD" },
    ],
  });
  assert.deepEqual(
    confirmedMix.map((it) => [it.badge, it.tone]),
    [
      ["미실시 정정 2건 (NOT_HELD)", "red"],
      ["원수업 미실시 확인 1건", "red"],
      ["원수업 실시 확인 1건", "green"],
    ]
  );
});
