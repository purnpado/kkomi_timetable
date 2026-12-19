import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMakeupNotHeldPayload,
  canCorrectMakeupNotHeld,
  collectNotHeldUncertainSourceRequests,
  countReasonChars,
  filterNeisEligibleRequests,
  formatMakeupNotHeldError,
  getNotHeldCorrectionMeta,
  isMakeupDatePassed,
  isNotHeldMakeupRequest,
  isNotHeldReplaceMakeupRequest,
  MAKEUP_NOT_HELD_ACTION_MARK,
  MAKEUP_NOT_HELD_ACTION_RESTORE,
  MAX_NOT_HELD_REASON_LEN,
  resolveNotHeldMakeupItems,
  STATUS_NOT_HELD,
  summarizeNotHeldMakeups,
  validateMakeupNotHeldInput,
  wasHeldAtLastNotHeldMark,
} from "./makeupNotHeldUtils.js";

test("isNotHeldMakeupRequest는 MAKEUP_CLASS + NOT_HELD 상태만 판별한다", () => {
  assert.equal(
    isNotHeldMakeupRequest({ requestType: "MAKEUP_CLASS", status: STATUS_NOT_HELD }),
    true
  );
  assert.equal(
    isNotHeldMakeupRequest({ requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "not_held" }),
    true
  );
  assert.equal(
    isNotHeldMakeupRequest({ requestType: "MAKEUP_CLASS", status: "APPROVED" }),
    false
  );
  assert.equal(
    isNotHeldMakeupRequest({ requestType: "SUBSTITUTE", status: STATUS_NOT_HELD }),
    false
  );
});

test("canCorrectMakeupNotHeld는 일과계 권한·날짜 경과(당일 제외)·상태 조건을 정확히 판별한다", () => {
  const pastApproved = { id: "mk-1", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-12-18" };
  const todayApproved = { id: "mk-2", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-12-19" };
  const futureApproved = { id: "mk-3", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-12-22" };
  const notHeld = { id: "mk-4", requestType: "MAKEUP_CLASS", status: "NOT_HELD", targetDate: "2026-12-18" };

  assert.equal(isMakeupDatePassed(pastApproved, "2026-12-19"), true);
  assert.equal(isMakeupDatePassed(todayApproved, "2026-12-19"), false);
  assert.equal(isMakeupDatePassed(futureApproved, "2026-12-19"), false);

  // 일과계: 과거 승인 보강은 정정 가능, 당일·미래는 불가
  assert.equal(canCorrectMakeupNotHeld(pastApproved, true, "2026-12-19").canMark, true);
  assert.equal(canCorrectMakeupNotHeld(todayApproved, true, "2026-12-19").canMark, false);
  assert.equal(canCorrectMakeupNotHeld(futureApproved, true, "2026-12-19").canMark, false);

  // 일과계: NOT_HELD 보강은 복원 가능
  const restoreAdmin = canCorrectMakeupNotHeld(notHeld, true, "2026-12-19");
  assert.equal(restoreAdmin.canMark, false);
  assert.equal(restoreAdmin.canRestore, true);

  // 일반 교사: 정정·복원 모두 불가
  assert.equal(canCorrectMakeupNotHeld(pastApproved, false, "2026-12-19").canMark, false);
  assert.equal(canCorrectMakeupNotHeld(notHeld, false, "2026-12-19").canRestore, false);
});

test("validateMakeupNotHeldInput과 buildMakeupNotHeldPayload는 필수 사유와 500자 제한을 검증한다", () => {
  assert.equal(
    validateMakeupNotHeldInput({ requestId: "mk-1", action: MAKEUP_NOT_HELD_ACTION_MARK, reason: "   " }).valid,
    false
  );

  const exact500 = "가".repeat(MAX_NOT_HELD_REASON_LEN);
  assert.equal(countReasonChars(exact500), 500);
  const valid500 = validateMakeupNotHeldInput({
    requestId: "mk-1",
    action: MAKEUP_NOT_HELD_ACTION_MARK,
    reason: ` ${exact500} `,
  });
  assert.equal(valid500.valid, true);

  const over500 = "가".repeat(MAX_NOT_HELD_REASON_LEN + 1);
  const invalid501 = validateMakeupNotHeldInput({
    requestId: "mk-1",
    action: MAKEUP_NOT_HELD_ACTION_RESTORE,
    reason: over500,
  });
  assert.equal(invalid501.valid, false);
  assert.match(invalid501.error, /500자 이하/);

  const payload = buildMakeupNotHeldPayload({
    requestId: " mk-9 ",
    action: "restore",
    reason: "  실제 실시 확인  ",
  });
  assert.deepEqual(payload, {
    requestId: "mk-9",
    action: MAKEUP_NOT_HELD_ACTION_RESTORE,
    reason: "실제 실시 확인",
  });
});

test("formatMakeupNotHeldError는 복원 409 충돌 오류와 403 권한 오류를 명확히 구분한다", () => {
  const err409 = Object.assign(new Error("해당 교시에 이미 다른 수업이 배정되어 있습니다"), { status: 409 });
  const formatted = formatMakeupNotHeldError(err409, MAKEUP_NOT_HELD_ACTION_RESTORE);
  assert.equal(formatted.isConflict, true);
  assert.match(formatted.title, /복원 불가/);
  assert.match(formatted.hint, /충돌|연결/);

  const err403 = Object.assign(new Error("권한이 없습니다"), { status: 403 });
  const formatted403 = formatMakeupNotHeldError(err403, MAKEUP_NOT_HELD_ACTION_MARK);
  assert.equal(formatted403.isConflict, false);
  assert.match(formatted403.hint, /일과계/);
});

test("summarizeNotHeldMakeups와 resolveNotHeldMakeupItems는 원장 미실시 정정 계약을 집계한다", () => {
  const requests = [
    {
      id: "mk-nh-1",
      requestType: "MAKEUP_CLASS",
      makeupMode: "REPLACE_LESSON",
      status: "NOT_HELD",
      targetDate: "2026-12-10",
      notHeldHistory: [
        { action: "NOT_HELD", reason: "현장체험학습 일정 변경", decidedBy: "김일과", decidedAt: "2026-12-11 09:00:00" },
      ],
    },
    {
      id: "mk-nh-2",
      requestType: "MAKEUP_CLASS",
      status: "NOT_HELD",
      targetDate: "2026-12-12",
      notHeldHistory: [],
    },
  ];

  const empty = summarizeNotHeldMakeups({ summary: { makeupNotHeldCount: 0 }, rows: [{ notHeldMakeupHours: 0 }] });
  assert.equal(empty.hasNotHeld, false);
  assert.equal(empty.notHeldCount, 0);

  const report = {
    summary: { makeupNotHeldCount: 2, makeupNotHeldSourceUncertainCount: 1 },
    rows: [
      { notHeldMakeupHours: 1, notHeldSourceUncertainHours: 0 },
      { notHeldMakeupHours: 1, notHeldSourceUncertainHours: 1 },
    ],
    notHeldMakeupIds: ["mk-nh-1", "mk-nh-2", "mk-nh-1"],
  };
  const summary = summarizeNotHeldMakeups(report);
  assert.equal(summary.hasNotHeld, true);
  assert.equal(summary.notHeldCount, 2);
  assert.equal(summary.rowNotHeldTotal, 2);
  assert.equal(summary.hasUncertainSource, true);
  assert.equal(summary.uncertainSourceCount, 1);
  assert.equal(summary.rowUncertainSourceTotal, 1);

  const items = resolveNotHeldMakeupItems(report.notHeldMakeupIds, requests);
  assert.equal(items.length, 2);
  assert.equal(items[0].isReplace, true);
  assert.equal(items[0].latestCorrection?.reason, "현장체험학습 일정 변경");
  assert.equal(items[1].isReplace, false);
});

test("filterNeisEligibleRequests와 collectNotHeldUncertainSourceRequests는 NOT_HELD 제외 및 원수업 확인 필요 대상을 분리한다", () => {
  const list = [
    { id: "r1", requestType: "SWAP", status: "APPROVED" },
    { id: "r2", requestType: "MAKEUP_CLASS", status: "NOT_HELD" },
    { id: "r3", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "NOT_HELD" },
    { id: "r4", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "APPROVED" },
  ];
  const filtered = filterNeisEligibleRequests(list);
  assert.deepEqual(filtered.map((r) => r.id), ["r1", "r4"]);

  const uncertain = collectNotHeldUncertainSourceRequests(list);
  assert.deepEqual(uncertain.map((r) => r.id), ["r3"]);
  assert.equal(isNotHeldReplaceMakeupRequest(list[2]), true);
  assert.equal(isNotHeldReplaceMakeupRequest(list[1]), false);
});

test("getNotHeldCorrectionMeta와 wasHeldAtLastNotHeldMark는 보류 상태 복원과 일반 실시 복원을 구분한다", () => {
  const markHeld = getNotHeldCorrectionMeta({ action: MAKEUP_NOT_HELD_ACTION_MARK, wasHeld: true });
  assert.equal(markHeld.isMark, true);
  assert.equal(markHeld.tone, "red");
  assert.equal(markHeld.heldBadge, "정정 당시 적용 보류");

  const restoreHeld = getNotHeldCorrectionMeta({ action: MAKEUP_NOT_HELD_ACTION_RESTORE, wasHeld: true });
  assert.equal(restoreHeld.restoredAsHeld, true);
  assert.equal(restoreHeld.tone, "amber");
  assert.match(restoreHeld.actionLabel, /보류 상태 복원/);
  assert.match(restoreHeld.heldBadge, /미반영/);

  const restoreActive = getNotHeldCorrectionMeta({ action: MAKEUP_NOT_HELD_ACTION_RESTORE, wasHeld: false });
  assert.equal(restoreActive.restoredAsHeld, false);
  assert.equal(restoreActive.tone, "green");
  assert.equal(restoreActive.heldBadge, "");

  assert.equal(
    wasHeldAtLastNotHeldMark({
      notHeldHistory: [
        { action: "NOT_HELD", wasHeld: false },
        { action: "RESTORE", wasHeld: false },
        { action: "NOT_HELD", wasHeld: true },
      ],
    }),
    true
  );
  assert.equal(
    wasHeldAtLastNotHeldMark({
      notHeldHistory: [{ action: "NOT_HELD", wasHeld: false }],
    }),
    false
  );
});

test("원수업 확인 결과가 남아 있는 미실시 수업 대체 보강은 복원이 차단되고 원장·확인필요 집계에 반영된다", () => {
  const confirmedHeld = {
    id: "mk-src-1",
    requestType: "MAKEUP_CLASS",
    makeupMode: "REPLACE_LESSON",
    status: "NOT_HELD",
    targetDate: "2026-12-10",
    sourceLessonResult: "HELD",
  };
  const confirmedNotHeld = {
    ...confirmedHeld,
    id: "mk-src-2",
    sourceLessonResult: "NOT_HELD",
  };
  const pendingSource = {
    ...confirmedHeld,
    id: "mk-src-3",
    sourceLessonResult: "",
  };

  const blocked = canCorrectMakeupNotHeld(confirmedHeld, true, "2026-12-19");
  assert.equal(blocked.canRestore, false);
  assert.equal(blocked.needsSourceLessonClear, true);
  assert.match(blocked.blockedReason, /CLEAR/);

  const cleared = canCorrectMakeupNotHeld(pendingSource, true, "2026-12-19");
  assert.equal(cleared.canRestore, true);
  assert.equal(cleared.needsSourceLessonClear, false);

  const errClear = Object.assign(new Error("먼저 원수업 확인을 취소(CLEAR)하세요"), { status: 409 });
  const fmtClear = formatMakeupNotHeldError(errClear, MAKEUP_NOT_HELD_ACTION_RESTORE);
  assert.match(fmtClear.title, /CLEAR/);

  const sum = summarizeNotHeldMakeups({
    summary: {
      makeupNotHeldCount: 3,
      makeupNotHeldSourceUncertainCount: 1,
      makeupNotHeldSourceHeldCount: 1,
      makeupNotHeldSourceNotHeldCount: 1,
    },
    rows: [
      { notHeldMakeupHours: 3, notHeldSourceUncertainHours: 1, notHeldSourceHeldHours: 1, notHeldSourceNotHeldHours: 1 },
    ],
  });
  assert.equal(sum.uncertainSourceCount, 1);
  assert.equal(sum.heldSourceCount, 1);
  assert.equal(sum.notHeldSourceCount, 1);
  assert.equal(sum.hasHeldSource, true);
  assert.equal(sum.hasNotHeldSource, true);

  assert.deepEqual(
    collectNotHeldUncertainSourceRequests([confirmedHeld, confirmedNotHeld, pendingSource]).map((r) => r.id),
    ["mk-src-3"]
  );
});
