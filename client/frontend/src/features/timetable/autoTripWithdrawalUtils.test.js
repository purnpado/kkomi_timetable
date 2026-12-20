import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_TRIP_WITHDRAWAL_FILTER,
  buildAutoTripReissuePayload,
  filterAutoTripWithdrawals,
  formatAutoTripReissueError,
  isPastAutoTripDate,
  normalizeAutoTripWithdrawals,
  summarizeAutoTripWithdrawals,
  validateAutoTripReissueInput,
} from "./autoTripWithdrawalUtils.js";
import { resolveActiveAutoTripTarget } from "./autoTripReviewUtils.js";

test("isPastAutoTripDate는 오늘 이전 날짜만 true로 판별한다", () => {
  assert.equal(isPastAutoTripDate("2026-11-19", "2026-11-20"), true);
  assert.equal(isPastAutoTripDate("2026-11-20", "2026-11-20"), false);
  assert.equal(isPastAutoTripDate("2026-11-21", "2026-11-20"), false);
  assert.equal(isPastAutoTripDate("", "2026-11-20"), false);
});

test("normalizeAutoTripWithdrawals는 철회 기록·시간표 칸·교사 정보·지난 날짜 여부를 결합한다", () => {
  const raw = [
    {
      requestId: "evt-trip-evt1-t01-c1",
      origin: {
        kind: "SCHOOL_EVENT",
        sourceId: "evt1",
        date: "2026-11-18",
        teacherId: "t01",
        cellId: "c1",
      },
      withdrawnById: "t01",
      withdrawnBy: "김국어",
      byAdmin: false,
      withdrawnAt: "2026-11-18 10:15:00",
    },
    {
      requestId: "ext-trip-exam1-t02-c2",
      origin: {
        kind: "EXTERNAL_EXAM",
        sourceId: "exam1",
        date: "2026-11-21",
        teacherId: "t02",
        cellId: "c2",
      },
      withdrawnById: "admin",
      withdrawnBy: "일과계",
      byAdmin: true,
      withdrawnAt: "2026-11-17 09:00:00",
      reissuedAt: "2026-11-18 11:00:00",
      reissuedById: "admin",
      reissuedBy: "일과계",
      reissueReason: "출장 일정 재확정",
      reissuedRequestId: "ext-trip-exam1-t02-c2-v2",
    },
  ];
  const cells = [
    { id: "c1", className: "1-2", period: 3, subject: "국어" },
    { id: "c2", className: "2-1", period: 4, subject: "수학" },
  ];
  const teachersMap = {
    t01: { id: "t01", name: "김국어" },
    t02: { id: "t02", name: "이수학" },
  };

  const list = normalizeAutoTripWithdrawals(raw, { cells, teachersMap, todayISO: "2026-11-20" });
  assert.equal(list.length, 2);
  assert.equal(list[0].isReissued, false);
  assert.equal(list[0].isPastDate, true);
  assert.equal(list[0].className, "1-2");
  assert.equal(list[0].period, 3);
  assert.equal(list[0].tripTeacherName, "김국어");
  assert.equal(list[0].byAdmin, false);

  assert.equal(list[1].isReissued, true);
  assert.equal(list[1].isPastDate, false);
  assert.equal(list[1].reissuedRequestId, "ext-trip-exam1-t02-c2-v2");
  assert.equal(list[1].reissueReason, "출장 일정 재확정");
  assert.equal(list[1].byAdmin, true);

  assert.deepEqual(summarizeAutoTripWithdrawals(list), { total: 2, pending: 1, reissued: 1 });
  assert.equal(filterAutoTripWithdrawals(list, AUTO_TRIP_WITHDRAWAL_FILTER.PENDING).length, 1);
  assert.equal(filterAutoTripWithdrawals(list, AUTO_TRIP_WITHDRAWAL_FILTER.REISSUED).length, 1);
});

test("validateAutoTripReissueInput과 buildAutoTripReissuePayload가 필수 사유·중복·지난 날짜 confirmPastReissue를 검증·구성한다", () => {
  assert.equal(validateAutoTripReissueInput({ requestId: "r1", reason: "  " }).valid, false);
  assert.equal(validateAutoTripReissueInput({ requestId: "r1", reason: "재확정", isReissued: true }).valid, false);
  assert.equal(validateAutoTripReissueInput({ requestId: "r1", reason: "출장 재확정" }).valid, true);
  assert.deepEqual(
    buildAutoTripReissuePayload({ requestId: " r1 ", reason: " 출장 재확정 " }),
    { requestId: "r1", reason: "출장 재확정" }
  );

  // 지난 날짜는 confirmPastReissue 확인 체크 필수
  assert.equal(
    validateAutoTripReissueInput({
      requestId: "r1",
      reason: "소급 재발행",
      isPastDate: true,
      confirmPastReissue: false,
    }).valid,
    false
  );
  assert.equal(
    validateAutoTripReissueInput({
      requestId: "r1",
      reason: "소급 재발행",
      isPastDate: true,
      confirmPastReissue: true,
    }).valid,
    true
  );
  assert.deepEqual(
    buildAutoTripReissuePayload({
      requestId: "r1",
      reason: "소급 재발행",
      isPastDate: true,
      confirmPastReissue: true,
    }),
    { requestId: "r1", reason: "소급 재발행", confirmPastReissue: true }
  );
});

test("formatAutoTripReissueError는 403과 409(중복 재발행·원본 제외·지난 날짜 확인 요구)를 정확히 구분한다", () => {
  const err403 = formatAutoTripReissueError({ status: 403, message: "권한 없음" });
  assert.equal(err403.isForbidden, true);

  const errDup = formatAutoTripReissueError({
    status: 409,
    message: "자동 출장 대강을 재발행할 수 없습니다: 이미 2026-11-18에 재발행되었습니다(새 요청 r1-v2)",
  });
  assert.equal(errDup.isConflict, true);
  assert.equal(errDup.alreadyReissued, true);
  assert.equal(errDup.sourceNotTarget, false);
  assert.equal(errDup.needsPastConfirm, false);

  const errExcluded = formatAutoTripReissueError({
    status: 409,
    message: "자동 출장 대강을 재발행할 수 없습니다: 원천 행사·공고가 삭제되었거나 날짜·교사·교시가 바뀌어 이 발생분(2026-11-20 evt1)은 더는 출장 대상이 아닙니다",
  });
  assert.equal(errExcluded.isConflict, true);
  assert.equal(errExcluded.sourceNotTarget, true);
  assert.equal(errExcluded.alreadyReissued, false);
  assert.equal(errExcluded.needsPastConfirm, false);

  const errPast = formatAutoTripReissueError({
    status: 409,
    message: "자동 출장 대강을 재발행할 수 없습니다: 지난 날짜(2026-11-10) 건은 confirmPastReissue를 확인해야 합니다",
  });
  assert.equal(errPast.isConflict, true);
  assert.equal(errPast.needsPastConfirm, true);
});

test("normalizeAutoTripWithdrawals는 reissuePastConfirmed 기록을 보존하고 새로고침 후 최신 재발행 상태를 반영한다", () => {
  const list = normalizeAutoTripWithdrawals(
    [
      {
        requestId: "evt-past-1",
        origin: { kind: "SCHOOL_EVENT", sourceId: "evt1", date: "2026-11-10", teacherId: "t01", cellId: "c1" },
        withdrawnById: "admin",
        withdrawnBy: "일과계",
        byAdmin: true,
        withdrawnAt: "2026-11-10 09:00:00",
        reissuedAt: "2026-11-12 10:00:00",
        reissuedById: "admin",
        reissuedBy: "일과계",
        reissueReason: "사후 등록 확인",
        reissuedRequestId: "evt-past-1-v2",
        reissuePastConfirmed: true,
      },
      {
        requestId: "evt-future-2",
        origin: { kind: "SCHOOL_EVENT", sourceId: "evt2", date: "2026-11-25", teacherId: "t01", cellId: "c1" },
        withdrawnById: "t01",
        withdrawnBy: "김국어",
        withdrawnAt: "2026-11-20 09:00:00",
      },
    ],
    { todayISO: "2026-11-20" }
  );

  assert.equal(list[0].reissuePastConfirmed, true);
  assert.equal(list[0].isReissued, true);
  assert.equal(list[1].reissuePastConfirmed, false);
  assert.equal(list[1].isReissued, false);

  // 409 새로고침 후 오래된 스냅샷(isReissued=false) 대신 최신 항목(isReissued=true) 반영
  const stale = { ...list[0], isReissued: false, reissuedRequestId: "" };
  const resolved = resolveActiveAutoTripTarget(
    { requestId: "evt-past-1", fallbackItem: stale },
    list,
    { loadedOnce: true, loading: false }
  );
  assert.equal(resolved.isMissing, false);
  assert.equal(resolved.item.isReissued, true);
  assert.equal(resolved.item.reissuePastConfirmed, true);
});
