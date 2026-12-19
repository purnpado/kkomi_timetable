import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMakeupRescheduleSubmitPayload,
  canRescheduleApprovedMakeup,
  findPendingRescheduleForOriginal,
  formatMakeupRescheduleError,
  getIsoDayOfWeek,
  getMakeupInvolvedTeacherIds,
  getRescheduleChangedLabels,
  getRescheduleNextSummary,
  getRescheduleOriginalSummary,
  getRescheduleParticipantIds,
  isCancelledByReschedule,
  isRescheduleMakeupRequest,
  isRescheduleOriginalSameDay,
  isSameMakeupSlot,
  MAKEUP_MODE_BLANK,
  validateMakeupRescheduleInput,
} from "./makeupRescheduleUtils.js";
import { MAKEUP_MODE_REPLACE_LESSON } from "./makeupReplaceUtils.js";

const TEACHERS_MAP = {
  t01: { id: "t01", name: "김수학", subject: "수학" },
  t02: { id: "t02", name: "이영어", subject: "영어" },
  t03: { id: "t03", name: "박국어", subject: "국어" },
};

const ORIG_BLANK = {
  id: "mk-orig-1",
  requestType: "MAKEUP_CLASS",
  status: "APPROVED",
  targetDate: "2026-12-22",
  requesterId: "t01",
  requesterName: "김수학",
  linkedSubstitutionId: "sub-1",
  targetCell: { className: "1-1", grade: 1, dayOfWeek: 2, period: 6, subject: "수학", teacherId: "t01", room: "1-1" },
};

const ORIG_REPLACE = {
  id: "mk-orig-2",
  requestType: "MAKEUP_CLASS",
  makeupMode: "REPLACE_LESSON",
  status: "APPROVED",
  targetDate: "2026-12-19",
  requesterId: "t01",
  requesterName: "김수학",
  partnerId: "t02",
  partnerName: "이영어",
  sourceCell: { className: "1-1", grade: 1, dayOfWeek: 6, period: 3, subject: "영어", teacherId: "t02", room: "1-1" },
  targetCell: { className: "1-1", grade: 1, dayOfWeek: 6, period: 3, subject: "수학", teacherId: "t01", room: "1-1" },
};

test("isRescheduleMakeupRequest와 isCancelledByReschedule이 재편성 신청과 재편성 취소 건을 구분한다", () => {
  assert.equal(isRescheduleMakeupRequest(ORIG_BLANK), false);
  assert.equal(isRescheduleMakeupRequest({ ...ORIG_BLANK, reschedulesMakeupId: "mk-orig-1" }), true);
  assert.equal(isRescheduleMakeupRequest({ requestType: "SUBSTITUTE", reschedulesMakeupId: "mk-orig-1" }), false);

  const cancelledByResched = {
    ...ORIG_BLANK,
    status: "CANCELLED",
    cancelHistory: [{ prevStatus: "APPROVED", newStatus: "CANCELLED", rescheduledToId: "mk-new-1" }],
  };
  const cancelledManual = {
    ...ORIG_BLANK,
    status: "CANCELLED",
    cancelHistory: [{ prevStatus: "APPROVED", newStatus: "CANCELLED", reason: "단순 취소" }],
  };
  assert.equal(isCancelledByReschedule(cancelledByResched), true);
  assert.equal(isCancelledByReschedule(cancelledManual), false);
});

test("canRescheduleApprovedMakeup은 승인 상태·실시 전(당일 포함)·중복 대기 1:1·관련 교사 권한을 검증한다", () => {
  const today = "2026-12-19";
  // 미래 보강: 관련 교사 가능, 무관 교사 불가, 일과계 가능
  assert.equal(canRescheduleApprovedMakeup(ORIG_BLANK, { userId: "t01", isAdmin: false, todayISO: today }).canReschedule, true);
  assert.equal(canRescheduleApprovedMakeup(ORIG_BLANK, { userId: "t03", isAdmin: false, todayISO: today }).canReschedule, false);
  assert.equal(canRescheduleApprovedMakeup(ORIG_BLANK, { userId: "t03", isAdmin: true, todayISO: today }).canReschedule, true);

  // 당일 보강: sameDay=true, 내어준 교사(t02)도 신청 가능
  const sameDayRes = canRescheduleApprovedMakeup(ORIG_REPLACE, { userId: "t02", isAdmin: false, todayISO: today });
  assert.equal(sameDayRes.canReschedule, true);
  assert.equal(sameDayRes.sameDay, true);

  // 날짜 경과: 불가
  const pastRes = canRescheduleApprovedMakeup({ ...ORIG_BLANK, targetDate: "2026-12-18" }, { userId: "t01", isAdmin: true, todayISO: today });
  assert.equal(pastRes.canReschedule, false);
  assert.equal(pastRes.datePassed, true);

  // 중복 대기 신청 1:1 차단
  const pending = {
    id: "mk-pending-1",
    requestType: "MAKEUP_CLASS",
    status: "STAGING",
    reschedulesMakeupId: "mk-orig-1",
    targetDate: "2026-12-23",
    targetCell: { period: 7 },
  };
  const dupRes = canRescheduleApprovedMakeup(ORIG_BLANK, { userId: "t01", isAdmin: true, requests: [pending], todayISO: today });
  assert.equal(dupRes.canReschedule, false);
  assert.equal(dupRes.hasPendingReschedule, true);
  assert.equal(findPendingRescheduleForOriginal("mk-orig-1", [pending])?.id, "mk-pending-1");
});

test("validateMakeupRescheduleInput은 동일 슬롯·지난 날짜·당일 미실시 확인·여유 시수 확인을 검증한다", () => {
  const today = "2026-12-19";
  // 기존 보강과 완전히 같으면 거부
  assert.equal(
    isSameMakeupSlot(ORIG_BLANK, { targetDate: "2026-12-22", period: 6, makeupMode: "", makeupTeacherIds: ["t01"] }),
    true
  );
  const sameErr = validateMakeupRescheduleInput({
    originalReq: ORIG_BLANK,
    nextMode: MAKEUP_MODE_BLANK,
    targetDate: "2026-12-22",
    period: 6,
    makeupTeacherId: "t01",
    todayISO: today,
  });
  assert.equal(sameErr.valid, false);
  assert.match(sameErr.error, /바꿀 내용이 없습니다/);

  // 지난 날짜 거부
  const pastErr = validateMakeupRescheduleInput({
    originalReq: ORIG_BLANK,
    nextMode: MAKEUP_MODE_BLANK,
    targetDate: "2026-12-18",
    period: 7,
    makeupTeacherId: "t01",
    todayISO: today,
  });
  assert.equal(pastErr.valid, false);
  assert.match(pastErr.error, /지난 날짜/);

  // 당일 기존 보강 즉시 반영 시 confirmOriginalSameDayNotHeld 필수
  const sameDayMissing = validateMakeupRescheduleInput({
    originalReq: ORIG_REPLACE,
    nextMode: MAKEUP_MODE_BLANK,
    targetDate: "2026-12-22",
    period: 7,
    makeupTeacherId: "t01",
    isAdmin: true,
    instantApply: true,
    originalSameDay: true,
    confirmOriginalSameDayNotHeld: false,
    todayISO: today,
  });
  assert.equal(sameDayMissing.valid, false);
  assert.ok(sameDayMissing.sameDayError);

  const sameDayOk = validateMakeupRescheduleInput({
    originalReq: ORIG_REPLACE,
    nextMode: MAKEUP_MODE_BLANK,
    targetDate: "2026-12-22",
    period: 7,
    makeupTeacherId: "t01",
    isAdmin: true,
    instantApply: true,
    originalSameDay: true,
    confirmOriginalSameDayNotHeld: true,
    todayISO: today,
  });
  assert.equal(sameDayOk.valid, true);
});

test("buildMakeupRescheduleSubmitPayload는 연결 대강 승계·rescheduleRecord 미전송·당일 확인값을 서버 계약대로 조립한다", () => {
  const payload = buildMakeupRescheduleSubmitPayload({
    originalReq: ORIG_BLANK,
    nextMode: MAKEUP_MODE_BLANK,
    targetDate: "2026-12-23",
    period: 7,
    makeupTeacherId: "t03",
    reason: "교시 조정",
    requesterId: "t01",
    requesterName: "김수학",
    teachersMap: TEACHERS_MAP,
    isAdmin: false,
    instantApply: false,
  });
  assert.equal(payload.requestType, "MAKEUP_CLASS");
  assert.equal(payload.reschedulesMakeupId, "mk-orig-1");
  assert.equal(payload.linkedSubstitutionId, "sub-1");
  assert.equal(payload.targetCell.className, "1-1");
  assert.equal(payload.targetCell.subject, "수학");
  assert.equal(payload.targetCell.period, 7);
  assert.equal(payload.targetCell.dayOfWeek, getIsoDayOfWeek("2026-12-23"));
  assert.equal(payload.partnerId, "t03");
  assert.equal(payload.partnerAgreed, false);
  assert.equal(payload.rescheduleRecord, undefined);
  assert.equal(payload.confirmOriginalSameDayNotHeld, undefined);

  // 일과계 즉시 반영 + 수업 대체형 + 당일 기존 보강 확인
  const candidate = {
    date: "2026-12-24",
    dayOfWeek: 4,
    period: 4,
    className: "1-1",
    lesson: { className: "1-1", grade: 1, dayOfWeek: 4, period: 4, subject: "국어", teacherId: "t03", room: "1-1" },
  };
  const instantPayload = buildMakeupRescheduleSubmitPayload({
    originalReq: ORIG_REPLACE,
    nextMode: MAKEUP_MODE_REPLACE_LESSON,
    makeupTeacherId: "t01",
    candidate,
    requesterId: "admin",
    requesterName: "일과계",
    teachersMap: TEACHERS_MAP,
    isAdmin: true,
    instantApply: true,
    donorSurplusConfirmed: true,
    donorSurplusNote: "국어 시수 여유 확인",
    originalSameDay: true,
    confirmOriginalSameDayNotHeld: true,
  });
  assert.equal(instantPayload.makeupMode, "REPLACE_LESSON");
  assert.equal(instantPayload.autoApprove, true);
  assert.equal(instantPayload.donorSurplusConfirmed, true);
  assert.equal(instantPayload.donorSurplusNote, "국어 시수 여유 확인");
  assert.equal(instantPayload.confirmOriginalSameDayNotHeld, true);
  assert.deepEqual(instantPayload.sourceCell, candidate.lesson);
});

test("getRescheduleOriginalSummary, getRescheduleChangedLabels, isRescheduleOriginalSameDay가 기존·신규 비교를 정확히 구성한다", () => {
  const staged = {
    id: "mk-resched-1",
    requestType: "MAKEUP_CLASS",
    makeupMode: "REPLACE_LESSON",
    status: "STAGING",
    targetDate: "2026-12-24",
    reschedulesMakeupId: "mk-orig-1",
    sourceCell: { className: "1-1", dayOfWeek: 4, period: 4, subject: "영어", teacherId: "t02" },
    targetCell: { className: "1-1", dayOfWeek: 4, period: 4, subject: "수학", teacherId: "t01" },
    rescheduleRecord: {
      originalId: "mk-orig-1",
      originalDate: "2026-12-19",
      originalMakeupMode: "",
      originalTargetCell: { className: "1-1", dayOfWeek: 6, period: 6, subject: "수학", teacherId: "t01" },
      originalLinkedSubstitutionId: "sub-1",
    },
  };
  const orig = getRescheduleOriginalSummary(staged, [], TEACHERS_MAP);
  const next = getRescheduleNextSummary(staged, TEACHERS_MAP);
  assert.equal(orig.date, "2026-12-19");
  assert.equal(orig.period, 6);
  assert.equal(orig.linkedSubstitutionId, "sub-1");
  assert.equal(isRescheduleOriginalSameDay(staged, [], "2026-12-19"), true);
  assert.equal(isRescheduleOriginalSameDay(staged, [], "2026-12-20"), false);
  const changes = getRescheduleChangedLabels(orig, next);
  assert.deepEqual(changes, ["날짜 변경", "교시 변경", "보강 방식 변경"]);
  assert.deepEqual(getMakeupInvolvedTeacherIds(ORIG_REPLACE), ["t01", "t02"]);
});

test("formatMakeupRescheduleError는 409 당일 확인 누락·중복 신청·충돌과 403/400 오류를 구분한다", () => {
  const sameDayErr = formatMakeupRescheduleError({
    status: 409,
    message: "당일 보강은 실제 미실시 확인이 필요합니다 (confirmOriginalSameDayNotHeld)",
  });
  assert.equal(sameDayErr.isConflict, true);
  assert.equal(sameDayErr.needsSameDayConfirm, true);

  const dupErr = formatMakeupRescheduleError({
    status: 409,
    message: "기존 보강(mk-1)에는 이미 승인 대기 중인 재편성 신청(mk-2)이 있습니다.",
  });
  assert.equal(dupErr.isConflict, true);
  assert.equal(dupErr.needsSameDayConfirm, false);
  assert.match(dupErr.title, /중복/);

  const forbidden = formatMakeupRescheduleError({ status: 403, message: "권한 없음" });
  assert.equal(forbidden.status, 403);
  assert.match(forbidden.title, /권한/);
});

test("getRescheduleParticipantIds는 기존·새 보강(협력 포함)과 새 내어주는 교사만 포함하고 신청자·기존 내어준 교사는 제외한다", () => {
  const origWithCo = {
    id: "mk-orig-co",
    requestType: "MAKEUP_CLASS",
    makeupMode: "REPLACE_LESSON",
    status: "APPROVED",
    targetDate: "2026-12-22",
    requesterId: "t01",
    partnerId: "t09",
    sourceCell: { className: "1-1", dayOfWeek: 2, period: 6, subject: "사회", teacherId: "t09", coTeacherId: "t10" },
    targetCell: { className: "1-1", dayOfWeek: 2, period: 6, subject: "수학", teacherId: "t01", coTeacherIds: ["t04"] },
  };
  // 기존 내어준 교사(t09)가 수업 대체형 재편성을 신청: 기존 보강(t01, t04) + 새 보강(t02, t05) + 새 내어주는 교사(t03, t06) 모두 동의 대상, 기존 내어준(t09, t10)은 제외
  const replaceReq = {
    requestType: "MAKEUP_CLASS",
    makeupMode: "REPLACE_LESSON",
    reschedulesMakeupId: "mk-orig-co",
    requesterId: "t09",
    partnerId: "t03",
    sourceCell: { className: "1-1", dayOfWeek: 4, period: 4, subject: "국어", teacherId: "t03", coTeacherId: "t06" },
    targetCell: { className: "1-1", dayOfWeek: 4, period: 4, subject: "수학", teacherId: "t02", coTeacherIds: ["t05"] },
    rescheduleRecord: {
      originalId: "mk-orig-co",
      originalMakeupMode: "REPLACE_LESSON",
      originalPartnerId: "t09",
      originalSourceCell: origWithCo.sourceCell,
      originalTargetCell: origWithCo.targetCell,
    },
  };
  const ids = getRescheduleParticipantIds(replaceReq);
  assert.deepEqual(ids.sort(), ["t01", "t02", "t03", "t04", "t05", "t06"]);
  assert.equal(ids.includes("t09"), false);
  assert.equal(ids.includes("t10"), false);

  // 빈 교시 재편성(모달 작성 중, rescheduleRecord 없이 originalReq 전달): 신청자(t02) 제외하고 기존 보강(t01, t04)이 동의 대상
  const blankDraft = {
    requestType: "MAKEUP_CLASS",
    makeupMode: "",
    reschedulesMakeupId: "mk-orig-co",
    requesterId: "t02",
    targetCell: { teacherId: "t02" },
  };
  assert.deepEqual(getRescheduleParticipantIds(blankDraft, origWithCo).sort(), ["t01", "t04"]);

  // 단독 본인 빈 교시 재편성(기존=새 보강=신청자, 협력 교사 없음): 동의 대상 없음
  const soloDraft = {
    requestType: "MAKEUP_CLASS",
    makeupMode: "",
    reschedulesMakeupId: "mk-orig-1",
    requesterId: "t01",
    targetCell: { teacherId: "t01" },
  };
  assert.deepEqual(getRescheduleParticipantIds(soloDraft, ORIG_BLANK), []);
});
