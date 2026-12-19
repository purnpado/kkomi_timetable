import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMakeupCancelPayload,
  canCancelApprovedMakeup,
  createInitialMakeupCancelFormState,
  findLinkedSubstitutionRequest,
  formatLinkedSubstitutionBrief,
  formatMakeupCancelError,
  getLatestMakeupCancellation,
  isCancelledMakeupRequest,
  isMakeupSameDay,
  MAX_CANCEL_REASON_LEN,
  STATUS_CANCELLED,
  validateMakeupCancelInput,
} from "./makeupCancelUtils.js";

test("isCancelledMakeupRequest는 MAKEUP_CLASS + CANCELLED 상태만 판별한다", () => {
  assert.equal(isCancelledMakeupRequest({ requestType: "MAKEUP_CLASS", status: "CANCELLED" }), true);
  assert.equal(isCancelledMakeupRequest({ requestType: "makeup_class", status: "cancelled" }), true);
  assert.equal(isCancelledMakeupRequest({ requestType: "MAKEUP_CLASS", status: "APPROVED" }), false);
  assert.equal(isCancelledMakeupRequest({ requestType: "SUBSTITUTE", status: "CANCELLED" }), false);
  assert.equal(isCancelledMakeupRequest(null), false);
});

test("isMakeupSameDay는 보강 날짜가 오늘과 일치할 때만 true를 반환한다", () => {
  assert.equal(isMakeupSameDay({ targetDate: "2026-05-10" }, "2026-05-10"), true);
  assert.equal(isMakeupSameDay({ targetDate: "2026-05-11" }, "2026-05-10"), false);
  assert.equal(isMakeupSameDay({ targetDate: "2026-05-09" }, "2026-05-10"), false);
});

test("canCancelApprovedMakeup은 일과계 권한·승인 상태·당일 포함 실시 전 날짜 조건을 정확히 판별한다", () => {
  const futureReq = { id: "mk-1", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-05-12" };
  const todayReq = { id: "mk-2", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-05-10" };
  const pastReq = { id: "mk-3", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-05-09" };
  const stagingReq = { id: "mk-4", requestType: "MAKEUP_CLASS", status: "STAGING", targetDate: "2026-05-12" };
  const notHeldReq = { id: "mk-5", requestType: "MAKEUP_CLASS", status: "NOT_HELD", targetDate: "2026-05-09" };
  const cancelledReq = {
    id: "mk-6",
    requestType: "MAKEUP_CLASS",
    status: STATUS_CANCELLED,
    targetDate: "2026-05-12",
    cancelHistory: [{ prevStatus: "APPROVED", newStatus: "CANCELLED", reason: "일정 변경" }],
  };

  // 미래 승인 보강: 일과계 가능, 일반 교사 불가
  const futureAdmin = canCancelApprovedMakeup(futureReq, true, "2026-05-10");
  assert.equal(futureAdmin.canCancel, true);
  assert.equal(futureAdmin.sameDay, false);

  const futureTeacher = canCancelApprovedMakeup(futureReq, false, "2026-05-10");
  assert.equal(futureTeacher.canCancel, false);
  assert.match(futureTeacher.blockedReason, /일과계/);

  // 당일 승인 보강: 실시 전으로 간주해 취소 가능 + sameDay 경고 플래그 true
  const todayAdmin = canCancelApprovedMakeup(todayReq, true, "2026-05-10");
  assert.equal(todayAdmin.canCancel, true);
  assert.equal(todayAdmin.sameDay, true);

  // 날짜 경과 승인 보강: 취소 불가(미실시 정정 안내)
  const pastAdmin = canCancelApprovedMakeup(pastReq, true, "2026-05-10");
  assert.equal(pastAdmin.canCancel, false);
  assert.equal(pastAdmin.datePassed, true);
  assert.match(pastAdmin.blockedReason, /미실시 정정/);

  // 대기/미실시/이미 취소됨: 모두 차단
  assert.equal(canCancelApprovedMakeup(stagingReq, true, "2026-05-10").canCancel, false);
  assert.equal(canCancelApprovedMakeup(notHeldReq, true, "2026-05-10").canCancel, false);
  const cancelledAdmin = canCancelApprovedMakeup(cancelledReq, true, "2026-05-10");
  assert.equal(cancelledAdmin.canCancel, false);
  assert.equal(cancelledAdmin.hasHistory, true);
  assert.match(cancelledAdmin.blockedReason, /복원할 수 없/);
});

test("validateMakeupCancelInput과 buildMakeupCancelPayload는 필수 사유·500자 제한·expectedStatus 계약을 따른다", () => {
  assert.equal(validateMakeupCancelInput({ requestId: "", reason: "사유" }).valid, false);
  assert.equal(validateMakeupCancelInput({ requestId: "mk-1", reason: "   " }).valid, false);
  assert.equal(
    validateMakeupCancelInput({ requestId: "mk-1", reason: "가".repeat(MAX_CANCEL_REASON_LEN) }).valid,
    true
  );
  assert.equal(
    validateMakeupCancelInput({ requestId: "mk-1", reason: "가".repeat(MAX_CANCEL_REASON_LEN + 1) }).valid,
    false
  );

  const payload = buildMakeupCancelPayload({
    requestId: " mk-1 ",
    reason: " 학급 행사 변경 ",
    expectedStatus: "approved",
  });
  assert.deepEqual(payload, {
    requestId: "mk-1",
    reason: "학급 행사 변경",
    expectedStatus: "APPROVED",
  });
});

test("당일 보강은 confirmSameDayNotHeld 명시적 체크가 필수이며 다른 날짜는 불필요하다", () => {
  // 당일 보강 + 미체크: 사유가 유효해도 제출 차단
  const sameDayUnchecked = validateMakeupCancelInput({
    requestId: "mk-today",
    reason: "보강 교사 병가",
    sameDay: true,
    confirmSameDayNotHeld: false,
  });
  assert.equal(sameDayUnchecked.valid, false);
  assert.equal(sameDayUnchecked.reasonError, "");
  assert.match(sameDayUnchecked.sameDayError, /실제로 보강을 실시하지 않았음/);
  assert.equal(sameDayUnchecked.error, sameDayUnchecked.sameDayError);

  // 당일 보강 + 체크 완료: 통과 및 confirmSameDayNotHeld: true 페이로드 포함
  const sameDayChecked = validateMakeupCancelInput({
    requestId: "mk-today",
    reason: "보강 교사 병가",
    sameDay: true,
    confirmSameDayNotHeld: true,
  });
  assert.equal(sameDayChecked.valid, true);
  assert.equal(sameDayChecked.sameDayError, "");

  assert.deepEqual(
    buildMakeupCancelPayload({
      requestId: "mk-today",
      reason: "보강 교사 병가",
      expectedStatus: "APPROVED",
      sameDay: true,
      confirmSameDayNotHeld: true,
    }),
    {
      requestId: "mk-today",
      reason: "보강 교사 병가",
      expectedStatus: "APPROVED",
      confirmSameDayNotHeld: true,
    }
  );

  // 당일 보강 + 미체크 시 페이로드에 confirmSameDayNotHeld: true를 절대 싣지 않음
  const sameDayUncheckedPayload = buildMakeupCancelPayload({
    requestId: "mk-today",
    reason: "보강 교사 병가",
    expectedStatus: "APPROVED",
    sameDay: true,
    confirmSameDayNotHeld: false,
  });
  assert.equal("confirmSameDayNotHeld" in sameDayUncheckedPayload, false);

  // 다른 날짜(미래 보강): 체크 없이도 통과하며, confirmSameDayNotHeld는 페이로드에 포함하지 않음
  const otherDayValid = validateMakeupCancelInput({
    requestId: "mk-future",
    reason: "일정 변경",
    sameDay: false,
    confirmSameDayNotHeld: false,
  });
  assert.equal(otherDayValid.valid, true);
  assert.equal(otherDayValid.needsSameDayConfirm, false);

  const otherDayPayload = buildMakeupCancelPayload({
    requestId: "mk-future",
    reason: "일정 변경",
    expectedStatus: "APPROVED",
    sameDay: false,
    confirmSameDayNotHeld: true,
  });
  assert.equal("confirmSameDayNotHeld" in otherDayPayload, false);
});

test("createInitialMakeupCancelFormState는 모달 열기·닫기·대상 변경 시 안전한 초기 상태를 새 객체로 반환한다", () => {
  const first = createInitialMakeupCancelFormState();
  assert.deepEqual(first, {
    reason: "",
    confirmSameDayNotHeld: false,
    serverSameDayRequired: false,
  });
  first.reason = "임시";
  first.confirmSameDayNotHeld = true;
  first.serverSameDayRequired = true;

  const second = createInitialMakeupCancelFormState();
  assert.deepEqual(second, {
    reason: "",
    confirmSameDayNotHeld: false,
    serverSameDayRequired: false,
  });
});

test("formatMakeupCancelError는 409 당일 확인 누락·동시 처리·후속 변경 충돌과 403 권한 오류를 명확히 구분한다", () => {
  const sameDayRequired = formatMakeupCancelError({
    status: 409,
    message:
      "보강을 취소할 수 없습니다: 당일 보강은 실제로 실시하지 않았음을 확인해야 취소할 수 있습니다 (보강 날짜 2026-05-10). 실시하지 않은 것이 맞으면 confirmSameDayNotHeld를 확인해 다시 요청하세요",
  });
  assert.equal(sameDayRequired.isConflict, true);
  assert.equal(sameDayRequired.needsSameDayConfirm, true);
  assert.match(sameDayRequired.title, /당일 보강 확인 필요/);
  assert.match(sameDayRequired.hint, /실제로 보강을 실시하지 않았음/);

  const statusConflict = formatMakeupCancelError({
    status: 409,
    message: "다른 사용자가 먼저 처리해 보강 상태가 바뀌었습니다 (화면: APPROVED, 현재: CANCELLED)",
  });
  assert.equal(statusConflict.isConflict, true);
  assert.equal(statusConflict.needsSameDayConfirm, false);
  assert.match(statusConflict.title, /동시 처리 충돌/);

  const cascadeConflict = formatMakeupCancelError({
    status: 409,
    message: "보강을 취소할 수 없습니다: 후속 변경과 충돌합니다",
  });
  assert.equal(cascadeConflict.isConflict, true);
  assert.equal(cascadeConflict.needsSameDayConfirm, false);
  assert.match(cascadeConflict.title, /후속 변경/);
  assert.match(cascadeConflict.hint, /자동으로 취소·재편성하지 않습니다/);

  const forbidden = formatMakeupCancelError({ status: 403, message: "일과계 권한이 필요합니다" });
  assert.equal(forbidden.isConflict, false);
  assert.equal(forbidden.needsSameDayConfirm, false);
  assert.match(forbidden.title, /권한 없음/);
});

test("findLinkedSubstitutionRequest, formatLinkedSubstitutionBrief, getLatestMakeupCancellation이 정확히 동작한다", () => {
  const requests = [
    {
      id: "sub-1",
      requestType: "SUBSTITUTE",
      targetDate: "2026-05-04",
      partnerId: "t2",
      partnerName: "김교사",
      sourceCell: { className: "2-3", period: 2, subject: "수학" },
    },
  ];
  const mk = {
    id: "mk-1",
    linkedSubstitutionId: "sub-1",
    cancelHistory: [
      { prevStatus: "APPROVED", newStatus: "CANCELLED", reason: "첫 취소", decidedAt: "2026-05-08 10:00:00" },
    ],
  };

  const found = findLinkedSubstitutionRequest(mk, requests);
  assert.equal(found?.id, "sub-1");
  assert.equal(
    formatLinkedSubstitutionBrief(found, mk.linkedSubstitutionId, { t2: { name: "김교사" } }),
    "2026-05-04 2-3반 2교시 수학 (김교사)"
  );
  assert.equal(formatLinkedSubstitutionBrief(null, "sub-999"), "연결 대강 (sub-999)");
  assert.equal(getLatestMakeupCancellation(mk)?.reason, "첫 취소");
});
