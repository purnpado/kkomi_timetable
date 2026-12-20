import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_TRIP_EXEC_STATE,
  AUTO_TRIP_KIND,
  AUTO_TRIP_REVIEW_REASON,
  buildAutoTripReviewAlertItems,
  filterAutoTripReviews,
  formatAutoTripTimestamp,
  getAutoTripExecutionStateMeta,
  getAutoTripOriginKindMeta,
  getAutoTripRequestStatusMeta,
  getAutoTripReviewReasonMeta,
  MAX_AUTO_TRIP_REASON_LEN,
  normalizeAutoTripReviews,
  normalizeLinkedMakeups,
  resolveActiveAutoTripTarget,
  shouldFetchAutoTripReviews,
  summarizeAutoTripReviews,
} from "./autoTripReviewUtils.js";
import {
  buildAutoTripCancelPayload,
  formatAutoTripCancelError,
  resolveEffectiveCancelExecutionState,
  validateAutoTripCancelInput,
} from "./autoTripCancelUtils.js";

test("shouldFetchAutoTripReviews는 일과계(isAdmin=true)이면서 서버·사용자 정보가 있을 때만 true를 반환한다", () => {
  assert.equal(
    shouldFetchAutoTripReviews({ isAdmin: false, serverUrl: "http://127.0.0.1:8080", userId: "t01" }),
    false
  );
  assert.equal(
    shouldFetchAutoTripReviews({ isAdmin: true, serverUrl: "", userId: "admin" }),
    false
  );
  assert.equal(
    shouldFetchAutoTripReviews({ isAdmin: true, serverUrl: "http://127.0.0.1:8080", userId: "" }),
    false
  );
  assert.equal(
    shouldFetchAutoTripReviews({ isAdmin: true, serverUrl: "http://127.0.0.1:8080", userId: "timetable" }),
    true
  );
});

test("사유·원본 종류·대강 상태·실행 시점을 한글 라벨과 기호·색상 톤으로 변환한다", () => {
  const removed = getAutoTripReviewReasonMeta(AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED);
  assert.equal(removed.shortLabel, "원본 삭제");
  assert.equal(removed.tone, "red");
  assert.ok(removed.symbol.length > 0);

  const notTarget = getAutoTripReviewReasonMeta(AUTO_TRIP_REVIEW_REASON.NOT_TARGET);
  assert.equal(notTarget.shortLabel, "대상 제외");
  assert.equal(notTarget.tone, "amber");

  assert.equal(getAutoTripOriginKindMeta(AUTO_TRIP_KIND.SCHOOL_EVENT).label, "학교 행사");
  assert.equal(getAutoTripOriginKindMeta(AUTO_TRIP_KIND.EXTERNAL_EXAM).label, "외부 시험감독");

  assert.equal(getAutoTripRequestStatusMeta("APPROVED").label, "승인 유지");
  assert.equal(getAutoTripRequestStatusMeta("CANCELLED").label, "취소됨");
  assert.equal(getAutoTripRequestStatusMeta("NOT_HELD").label, "미실시 정정");

  assert.equal(getAutoTripExecutionStateMeta(AUTO_TRIP_EXEC_STATE.FUTURE).actionLabel, "명시 취소");
  assert.equal(getAutoTripExecutionStateMeta(AUTO_TRIP_EXEC_STATE.SAME_DAY).actionLabel, "당일 취소");
  assert.equal(getAutoTripExecutionStateMeta(AUTO_TRIP_EXEC_STATE.PAST).actionLabel, "미실시 정정");
});

test("normalizeAutoTripReviews는 AutoTripReviewView의 executionState·replacements·doubleApplied·linkedMakeups까지 결합한다", () => {
  const raw = [
    {
      requestId: "ext-trip-exam1-t02-c2",
      origin: {
        kind: "EXTERNAL_EXAM",
        sourceId: "exam1",
        date: "2026-11-20",
        teacherId: "t02",
        cellId: "c2",
      },
      reason: "NOT_TARGET",
      sourceTitle: "2026 수능 외부감독",
      requestStatus: "APPROVED",
      detectedAt: "2026-11-18T09:30:00+09:00",
      executionState: "PAST",
      replacements: [{ requestId: "ext-trip-exam1-t02-c2-new", date: "2026-11-23", cellId: "c2", status: "APPROVED" }],
      doubleApplied: true,
      linkedMakeups: ["mk-101"],
    },
    {
      requestId: "evt-trip-evt1-t01-c1",
      origin: {
        kind: "SCHOOL_EVENT",
        sourceId: "evt1",
        date: "2026-11-16",
        teacherId: "t01",
        cellId: "c1",
      },
      reason: "SOURCE_REMOVED",
      sourceTitle: "",
      requestStatus: "APPROVED",
      detectedAt: "2026-11-15T14:05:00+09:00",
      executionState: "SAME_DAY",
      replacements: [],
      doubleApplied: false,
      linkedMakeups: [],
    },
  ];
  const requests = [
    {
      id: "evt-trip-evt1-t01-c1",
      status: "APPROVED",
      requesterId: "t01",
      requesterName: "김국어",
      partnerId: "t03",
      partnerName: "박대강",
      sourceCell: { id: "c1", className: "1-2", period: 3, subject: "국어", teacherId: "t01" },
    },
  ];
  const cells = [
    { id: "c2", className: "2-4", period: 5, subject: "수학", teacherId: "t02" },
  ];
  const teachersMap = {
    t01: { id: "t01", name: "김국어" },
    t02: { id: "t02", name: "이수학" },
    t03: { id: "t03", name: "박대강" },
  };

  const list = normalizeAutoTripReviews(raw, { requests, cells, teachersMap });
  assert.equal(list.length, 2);

  // 날짜 오름차순 정렬 확인
  assert.equal(list[0].requestId, "evt-trip-evt1-t01-c1");
  assert.equal(list[0].executionState, "SAME_DAY");
  assert.equal(list[0].canCancel, true);
  assert.equal(list[0].doubleApplied, false);
  assert.deepEqual(list[0].linkedMakeups, []);
  assert.equal(list[0].tripTeacherName, "김국어");
  assert.equal(list[0].substituteTeacherName, "박대강");
  assert.equal(list[0].sourceDisplayTitle, "원본 삭제됨");

  // 두 번째 건: linkedMakeups가 있어 canCancel=false, doubleApplied=true, replacements 정규화
  assert.equal(list[1].requestId, "ext-trip-exam1-t02-c2");
  assert.equal(list[1].executionState, "PAST");
  assert.equal(list[1].doubleApplied, true);
  assert.equal(list[1].replacements.length, 1);
  assert.equal(list[1].replacements[0].date, "2026-11-23");
  assert.equal(list[1].replacements[0].statusMeta.label, "승인 유지");
  assert.deepEqual(list[1].linkedMakeups, ["mk-101"]);
  assert.equal(list[1].canCancel, false);
});

test("summarizeAutoTripReviews, filterAutoTripReviews, buildAutoTripReviewAlertItems가 이중 반영·연결 보강까지 집계한다", () => {
  const items = normalizeAutoTripReviews([
    {
      requestId: "r1",
      origin: { kind: "SCHOOL_EVENT", date: "2026-11-16" },
      reason: "SOURCE_REMOVED",
      requestStatus: "APPROVED",
      doubleApplied: true,
    },
    {
      requestId: "r2",
      origin: { kind: "EXTERNAL_EXAM", date: "2026-11-17" },
      reason: "NOT_TARGET",
      requestStatus: "APPROVED",
      linkedMakeups: ["mk-1"],
    },
    {
      requestId: "r3",
      origin: { kind: "SCHOOL_EVENT", date: "2026-11-18" },
      reason: "NOT_TARGET",
      requestStatus: "APPROVED",
    },
  ]);

  const summary = summarizeAutoTripReviews(items);
  assert.deepEqual(summary, {
    total: 3,
    sourceRemoved: 1,
    notTarget: 2,
    doubleApplied: 1,
    linkedMakeupBlocked: 1,
  });

  assert.equal(filterAutoTripReviews(items, "ALL").length, 3);
  assert.equal(filterAutoTripReviews(items, "SOURCE_REMOVED").length, 1);
  assert.equal(filterAutoTripReviews(items, "NOT_TARGET").length, 2);

  const alerts = buildAutoTripReviewAlertItems(summary);
  assert.ok(alerts.some((a) => a.badge === "이중 반영 주의"));
  assert.ok(alerts.some((a) => a.badge === "연결 보강 선행 정리"));
  assert.equal(buildAutoTripReviewAlertItems({ total: 0 }).length, 0);
});

test("validateAutoTripCancelInput과 buildAutoTripCancelPayload가 시점별 필수 확인값과 expectedStatus를 검증·구성한다", () => {
  assert.equal(validateAutoTripCancelInput({ requestId: "r1", reason: "   " }).valid, false);
  assert.equal(
    validateAutoTripCancelInput({ requestId: "r1", reason: "a".repeat(MAX_AUTO_TRIP_REASON_LEN + 1) }).valid,
    false
  );
  assert.equal(
    validateAutoTripCancelInput({ requestId: "r1", reason: "일정 변경", linkedMakeups: ["mk-1"] }).valid,
    false
  );

  // FUTURE: 사유만으로 유효
  assert.equal(
    validateAutoTripCancelInput({ requestId: "r1", reason: "일정 변경", executionState: "FUTURE" }).valid,
    true
  );
  assert.deepEqual(
    buildAutoTripCancelPayload({
      requestId: "r1",
      reason: " 일정 변경 ",
      expectedStatus: "APPROVED",
      executionState: "FUTURE",
    }),
    { requestId: "r1", reason: "일정 변경", expectedStatus: "APPROVED" }
  );

  // SAME_DAY: confirmSameDayNotHeld 필수
  assert.equal(
    validateAutoTripCancelInput({
      requestId: "r1",
      reason: "당일 취소",
      executionState: "SAME_DAY",
      confirmSameDayNotHeld: false,
    }).valid,
    false
  );
  assert.deepEqual(
    buildAutoTripCancelPayload({
      requestId: "r1",
      reason: "당일 취소",
      expectedStatus: "APPROVED",
      executionState: "SAME_DAY",
      confirmSameDayNotHeld: true,
    }),
    {
      requestId: "r1",
      reason: "당일 취소",
      expectedStatus: "APPROVED",
      confirmSameDayNotHeld: true,
    }
  );

  // PAST: confirmPastNotHeld 필수
  assert.equal(
    validateAutoTripCancelInput({
      requestId: "r1",
      reason: "미실시 정정",
      executionState: "PAST",
      confirmPastNotHeld: false,
    }).valid,
    false
  );
  assert.deepEqual(
    buildAutoTripCancelPayload({
      requestId: "r1",
      reason: "미실시 정정",
      expectedStatus: "APPROVED",
      executionState: "PAST",
      confirmPastNotHeld: true,
    }),
    {
      requestId: "r1",
      reason: "미실시 정정",
      expectedStatus: "APPROVED",
      confirmPastNotHeld: true,
    }
  );
});

test("formatAutoTripCancelError는 403·404·409(당일/과거 확인 요구 및 충돌)를 정확히 구분한다", () => {
  const err403 = formatAutoTripCancelError({ status: 403, message: "권한이 없습니다" });
  assert.equal(err403.isForbidden, true);
  assert.match(err403.title, /403/);

  const errSameDay = formatAutoTripCancelError({
    status: 409,
    message: "자동 출장 대강을 취소할 수 없습니다: 오늘(2026-11-16) 출장 대강은 confirmSameDayNotHeld를 확인해 다시 요청하세요",
  });
  assert.equal(errSameDay.isConflict, true);
  assert.equal(errSameDay.needsSameDayConfirm, true);
  assert.equal(errSameDay.needsPastConfirm, false);

  const errPast = formatAutoTripCancelError({
    status: 409,
    message: "자동 출장 대강을 취소할 수 없습니다: 지난 날짜(2026-11-10) 출장 대강입니다. confirmPastNotHeld를 확인해 정정하세요",
  });
  assert.equal(errPast.isConflict, true);
  assert.equal(errPast.needsPastConfirm, true);
  assert.equal(errPast.needsSameDayConfirm, false);

  const errStatus = formatAutoTripCancelError({
    status: 409,
    message: "다른 사용자가 먼저 처리해 상태가 바뀌었습니다",
  });
  assert.equal(errStatus.isConflict, true);
  assert.equal(errStatus.needsSameDayConfirm, false);
  assert.equal(errStatus.needsPastConfirm, false);
});

test("formatAutoTripTimestamp는 빈 값이나 잘못된 문자열에서도 안전하게 동작한다", () => {
  assert.equal(formatAutoTripTimestamp(""), "-");
  assert.equal(formatAutoTripTimestamp("not-a-date"), "not-a-date");
  assert.match(formatAutoTripTimestamp("2026-11-18T09:30:00Z"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("SAME_DAY→PAST 및 역방향 PAST→SAME_DAY 서버 409 시 확인 체크와 payload가 상호 배타적으로 동작한다", () => {
  // SAME_DAY 스냅샷 → 서버 409가 PAST 요구
  assert.equal(
    resolveEffectiveCancelExecutionState(AUTO_TRIP_EXEC_STATE.SAME_DAY, AUTO_TRIP_EXEC_STATE.PAST),
    AUTO_TRIP_EXEC_STATE.PAST
  );
  // confirmSameDayNotHeld=false여도 confirmPastNotHeld=true면 유효해야 함(두 체크 동시 요구 금지)
  assert.equal(
    validateAutoTripCancelInput({
      requestId: "r1",
      reason: "자정 경계 지난 날짜 정정",
      executionState: AUTO_TRIP_EXEC_STATE.SAME_DAY,
      serverExecutionOverride: AUTO_TRIP_EXEC_STATE.PAST,
      confirmSameDayNotHeld: false,
      confirmPastNotHeld: true,
    }).valid,
    true
  );
  assert.deepEqual(
    buildAutoTripCancelPayload({
      requestId: "r1",
      reason: "자정 경계 지난 날짜 정정",
      expectedStatus: "APPROVED",
      executionState: AUTO_TRIP_EXEC_STATE.SAME_DAY,
      serverExecutionOverride: AUTO_TRIP_EXEC_STATE.PAST,
      confirmSameDayNotHeld: true,
      confirmPastNotHeld: true,
    }),
    {
      requestId: "r1",
      reason: "자정 경계 지난 날짜 정정",
      expectedStatus: "APPROVED",
      confirmPastNotHeld: true,
    }
  );

  // 역방향 시계차: PAST 스냅샷 → 서버 409가 SAME_DAY 요구
  assert.equal(
    resolveEffectiveCancelExecutionState(AUTO_TRIP_EXEC_STATE.PAST, AUTO_TRIP_EXEC_STATE.SAME_DAY),
    AUTO_TRIP_EXEC_STATE.SAME_DAY
  );
  assert.equal(
    validateAutoTripCancelInput({
      requestId: "r1",
      reason: "시계차 당일 취소",
      executionState: AUTO_TRIP_EXEC_STATE.PAST,
      serverExecutionOverride: AUTO_TRIP_EXEC_STATE.SAME_DAY,
      confirmSameDayNotHeld: true,
      confirmPastNotHeld: false,
    }).valid,
    true
  );
  assert.deepEqual(
    buildAutoTripCancelPayload({
      requestId: "r1",
      reason: "시계차 당일 취소",
      expectedStatus: "APPROVED",
      executionState: AUTO_TRIP_EXEC_STATE.PAST,
      serverExecutionOverride: AUTO_TRIP_EXEC_STATE.SAME_DAY,
      confirmSameDayNotHeld: true,
      confirmPastNotHeld: true,
    }),
    {
      requestId: "r1",
      reason: "시계차 당일 취소",
      expectedStatus: "APPROVED",
      confirmSameDayNotHeld: true,
    }
  );

  // formatAutoTripCancelError도 serverRequiredExecutionState를 상호 배타적으로 반환
  const errPast = formatAutoTripCancelError({
    status: 409,
    message: "지난 날짜(2026-11-10) 출장 대강입니다. confirmPastNotHeld를 확인해 정정하세요",
  });
  assert.equal(errPast.serverRequiredExecutionState, AUTO_TRIP_EXEC_STATE.PAST);
  const errSameDay = formatAutoTripCancelError({
    status: 409,
    message: "오늘(2026-11-16) 출장 대강은 confirmSameDayNotHeld를 확인하세요",
  });
  assert.equal(errSameDay.serverRequiredExecutionState, AUTO_TRIP_EXEC_STATE.SAME_DAY);
});

test("resolveActiveAutoTripTarget은 409 새로고침 후 오래된 스냅샷 대신 최신 항목을 반환하고 사라지면 isMissing=true를 반환한다", () => {
  const stale = { requestId: "r1", currentStatus: "APPROVED", executionState: "SAME_DAY" };
  const fresh = { requestId: "r1", currentStatus: "CANCELLED", executionState: "PAST" };
  const targetState = { requestId: "r1", fallbackItem: stale };

  const updated = resolveActiveAutoTripTarget(targetState, [fresh], { loadedOnce: true, loading: false });
  assert.equal(updated.isMissing, false);
  assert.equal(updated.item, fresh);

  const loadingMissing = resolveActiveAutoTripTarget(targetState, [], { loadedOnce: true, loading: true });
  assert.equal(loadingMissing.isMissing, false);
  assert.equal(loadingMissing.item, stale);

  const disappeared = resolveActiveAutoTripTarget(targetState, [], { loadedOnce: true, loading: false });
  assert.equal(disappeared.isMissing, true);
  assert.equal(disappeared.item, stale);
});

test("normalizeLinkedMakeups는 연결 보강 raw ID를 requests 기준 날짜·학급·교시·상태 요약으로 변환한다", () => {
  const requests = [
    {
      id: "mk-101",
      requestType: "MAKEUP_CLASS",
      status: "APPROVED",
      targetDate: "2026-11-25",
      targetCell: { className: "2-4", period: 6, subject: "수학" },
    },
    {
      id: "mk-102",
      requestType: "MAKEUP_CLASS",
      status: "STAGING",
      sourceDate: "2026-11-26",
      sourceCell: { className: "1-1", period: 2, subject: "국어" },
    },
  ];
  const resolved = normalizeLinkedMakeups(["mk-101", "mk-102", "mk-unknown"], requests);
  assert.equal(resolved.length, 3);
  assert.equal(resolved[0].summaryLabel, "2026-11-25 2-4반 6교시 (승인 유지)");
  assert.equal(resolved[0].summaryLabel.includes("mk-101"), false);
  assert.equal(resolved[1].summaryLabel, "2026-11-26 1-1반 2교시 (승인 대기)");
  assert.equal(resolved[2].matched, false);
  assert.equal(resolved[2].summaryLabel.includes("mk-unknown"), false);
});
