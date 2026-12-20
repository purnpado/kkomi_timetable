import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCandidateQueryString,
  buildHeldMakeupIdSet,
  buildMakeupReplaceSubmitPayload,
  canSubmitMakeupReplaceCandidate,
  collectCellTeacherIds,
  formatEmptyMakeupSummary,
  formatMakeupReplaceSummary,
  getApprovedMakeupApplicationMeta,
  getMakeupReplaceParticipantIds,
  isEmptyPeriodMakeupRequest,
  isHeldMakeupRequest,
  isMakeupReplaceRequest,
  isMakeupRequest,
  MAKEUP_MODE_REPLACE_LESSON,
  MAKEUP_REQUEST_TYPE,
  resolveHeldMakeupItems,
  summarizeHeldMakeups,
  validateCandidateQuery,
  validateDonorSurplusInput,
} from "./makeupReplaceUtils.js";

test("isMakeupReplaceRequest는 MAKEUP_CLASS + REPLACE_LESSON만 대소문자 무관하게 판별한다", () => {
  assert.equal(
    isMakeupReplaceRequest({ requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON" }),
    true
  );
  assert.equal(
    isMakeupReplaceRequest({ requestType: "makeup_class", makeupMode: "replace_lesson" }),
    true
  );
  assert.equal(isMakeupReplaceRequest({ requestType: "MAKEUP_CLASS", makeupMode: "" }), false);
  assert.equal(isMakeupReplaceRequest({ requestType: "SWAP", makeupMode: "REPLACE_LESSON" }), false);
  assert.equal(isMakeupReplaceRequest(null), false);
});

test("collectCellTeacherIds와 getMakeupReplaceParticipantIds는 보강·내어주는 교사(협력 교사 포함) 중 신청자 본인을 제외한다", () => {
  assert.deepEqual(
    collectCellTeacherIds({ teacherId: "t05", coTeacherId: "t06", coTeacherIds: ["t05", "t09"] }),
    ["t05", "t06", "t09"]
  );

  // 보강 교사(t07)가 신청하면 내어주는 교사(t05, 협력 t06)가 동의 대상
  const reqByMakeup = {
    requestType: MAKEUP_REQUEST_TYPE,
    makeupMode: MAKEUP_MODE_REPLACE_LESSON,
    requesterId: "t07",
    partnerId: "t05",
    sourceCell: { teacherId: "t05", coTeacherId: "t06" },
    targetCell: { teacherId: "t07" },
  };
  assert.deepEqual(getMakeupReplaceParticipantIds(reqByMakeup), ["t05", "t06"]);

  // 내어주는 교사(t05)가 신청하면 보강 교사(t07)와 협력 교사(t06)가 동의 대상
  const reqByDonor = { ...reqByMakeup, requesterId: "t05" };
  assert.deepEqual(getMakeupReplaceParticipantIds(reqByDonor), ["t07", "t06"]);

  // 일과계(t02) 대리 신청이면 보강 교사·내어주는 교사 전원이 동의 대상
  const reqByAdmin = { ...reqByMakeup, requesterId: "t02" };
  assert.deepEqual(getMakeupReplaceParticipantIds(reqByAdmin), ["t05", "t07", "t06"]);
});

test("validateCandidateQuery와 buildCandidateQueryString은 필수값과 62일 제한을 검증한다", () => {
  assert.equal(validateCandidateQuery({ teacherId: "", className: "1-1", from: "2026-12-21", to: "2026-12-28" }).valid, false);
  assert.equal(validateCandidateQuery({ teacherId: "t07", className: "", from: "2026-12-21", to: "2026-12-28" }).valid, false);
  assert.equal(validateCandidateQuery({ teacherId: "t07", className: "1-1", from: "2026-12-28", to: "2026-12-21" }).valid, false);
  assert.equal(validateCandidateQuery({ teacherId: "t07", className: "1-1", from: "2026-10-01", to: "2026-12-10" }).valid, false);
  assert.equal(validateCandidateQuery({ teacherId: "t07", className: "1-1", from: "2026-12-21", to: "2027-01-17" }).valid, true);

  const qs = buildCandidateQueryString({
    teacherId: "t07",
    className: "1-1",
    subject: "수학",
    from: "2026-12-21",
    to: "2026-12-28",
  });
  assert.equal(
    qs,
    "teacherId=t07&className=1-1&subject=%EC%88%98%ED%95%99&from=2026-12-21&to=2026-12-28"
  );
});

test("validateDonorSurplusInput은 여유 확인 체크와 근거 메모를 모두 필수로 요구한다", () => {
  assert.equal(validateDonorSurplusInput({ confirmed: false, note: "여유 확인" }).valid, false);
  assert.equal(validateDonorSurplusInput({ confirmed: true, note: "   " }).valid, false);
  assert.equal(validateDonorSurplusInput({ confirmed: true, note: "사회 학기 말 예상 여유 확인" }).valid, true);
});

test("canSubmitMakeupReplaceCandidate는 일반 교사의 본인 관련 여부를 판별한다", () => {
  const candidate = { donorTeacherIds: ["t05"] };
  assert.equal(canSubmitMakeupReplaceCandidate({ candidate, makeupTeacherId: "t07", userId: "t07", isAdmin: false }), true);
  assert.equal(canSubmitMakeupReplaceCandidate({ candidate, makeupTeacherId: "t07", userId: "t05", isAdmin: false }), true);
  assert.equal(canSubmitMakeupReplaceCandidate({ candidate, makeupTeacherId: "t07", userId: "t08", isAdmin: false }), false);
  assert.equal(canSubmitMakeupReplaceCandidate({ candidate, makeupTeacherId: "t07", userId: "t02", isAdmin: true }), true);
});

test("buildMakeupReplaceSubmitPayload는 일반 신청과 일과계 즉시 반영 페이로드를 서버 계약대로 생성한다", () => {
  const candidate = {
    date: "2026-12-21",
    dayOfWeek: 1,
    period: 2,
    className: "1-1",
    lesson: { id: "c1", className: "1-1", grade: 1, dayOfWeek: 1, period: 2, subject: "사회", teacherId: "t05", room: "1-1교실" },
    donorTeacherIds: ["t05"],
    surplusBasis: "MANUAL",
  };

  // 일반 교사 신청: autoApprove·partnerAgreed·donorSurplus를 보내지 않음
  const normal = buildMakeupReplaceSubmitPayload({
    candidate,
    makeupTeacherId: "t07",
    subject: "수학",
    reason: "수학 시수 확보",
    isAdmin: false,
    instantApply: true, // 일반 교사는 무시
  });
  assert.equal(normal.requestType, "MAKEUP_CLASS");
  assert.equal(normal.makeupMode, "REPLACE_LESSON");
  assert.equal(normal.scope, "DATE_ONLY");
  assert.equal(normal.targetDate, "2026-12-21");
  assert.equal(normal.sourceCell.subject, "사회");
  assert.equal(normal.targetCell.subject, "수학");
  assert.equal(normal.targetCell.teacherId, "t07");
  assert.equal("autoApprove" in normal, false);
  assert.equal("partnerAgreed" in normal, false);
  assert.equal("donorSurplusConfirmed" in normal, false);

  // 일과계 즉시 반영: autoApprove + partnerAgreed + donorSurplusConfirmed + donorSurplusNote 포함
  const instant = buildMakeupReplaceSubmitPayload({
    candidate,
    makeupTeacherId: "t07",
    subject: "수학",
    room: "수학실",
    reason: "일과계 즉시 보강",
    requesterId: "t02",
    requesterName: "이수업",
    isAdmin: true,
    instantApply: true,
    donorSurplusConfirmed: true,
    donorSurplusNote: "  사회 학기 말 예상 여유 확인  ",
  });
  assert.equal(instant.autoApprove, true);
  assert.equal(instant.partnerAgreed, true);
  assert.equal(instant.donorSurplusConfirmed, true);
  assert.equal(instant.donorSurplusNote, "사회 학기 말 예상 여유 확인");
  assert.equal(instant.targetCell.room, "수학실");
});

test("formatMakeupReplaceSummary는 원수업과 보강 수업 정보를 구조화해 반환한다", () => {
  const summary = formatMakeupReplaceSummary(
    {
      targetDate: "2026-12-21",
      sourceCell: { className: "1-1", dayOfWeek: 1, period: 2, subject: "사회", teacherId: "t05", room: "1-1" },
      targetCell: { className: "1-1", dayOfWeek: 1, period: 2, subject: "수학", teacherId: "t07" },
    },
    { t05: { name: "정행사" }, t07: { name: "조수학" } }
  );
  assert.equal(summary.donorSubject, "사회");
  assert.equal(summary.donorTeacherNames, "정행사");
  assert.equal(summary.makeupSubject, "수학");
  assert.equal(summary.makeupTeacherNames, "조수학");
  assert.equal(summary.room, "1-1");
});

test("isMakeupRequest와 isHeldMakeupRequest는 승인된 보강 중 heldMakeupIds에 포함된 항목만 보류로 판별한다", () => {
  const heldSet = buildHeldMakeupIdSet([" mk-1 ", "mk-2", ""]);
  assert.equal(heldSet.size, 2);
  assert.equal(isMakeupRequest({ requestType: "MAKEUP_CLASS" }), true);
  assert.equal(isMakeupRequest({ requestType: "makeup_class" }), true);
  assert.equal(isMakeupRequest({ requestType: "SUBSTITUTE" }), false);

  assert.equal(
    isHeldMakeupRequest({ id: "mk-1", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "APPROVED" }, heldSet),
    true
  );
  assert.equal(
    isHeldMakeupRequest({ id: "mk-2", requestType: "MAKEUP_CLASS", status: "APPROVED" }, ["mk-2"]),
    true
  );
  assert.equal(
    isHeldMakeupRequest({ id: "mk-1", requestType: "MAKEUP_CLASS", status: "STAGING" }, heldSet),
    false
  );
  assert.equal(
    isHeldMakeupRequest({ id: "mk-1", requestType: "SWAP", status: "APPROVED" }, heldSet),
    false
  );
  assert.equal(
    isHeldMakeupRequest({ id: "mk-3", requestType: "MAKEUP_CLASS", status: "APPROVED" }, heldSet),
    false
  );
});

test("getApprovedMakeupApplicationMeta는 보류 보강이 날짜가 지나도 실시/확정이 아닌 적용 보류로 표시한다", () => {
  const heldSet = buildHeldMakeupIdSet(["mk-held-past"]);
  const heldMeta = getApprovedMakeupApplicationMeta(
    { id: "mk-held-past", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "APPROVED", targetDate: "2026-12-01" },
    heldSet,
    "2026-12-19"
  );
  assert.equal(heldMeta.state, "HELD");
  assert.equal(heldMeta.held, true);
  assert.equal(heldMeta.tone, "red");
  assert.match(heldMeta.label, /보류/);

  const doneMeta = getApprovedMakeupApplicationMeta(
    { id: "mk-done", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "APPROVED", targetDate: "2026-12-10" },
    heldSet,
    "2026-12-19"
  );
  assert.equal(doneMeta.state, "DONE");
  assert.equal(doneMeta.held, false);
  assert.equal(doneMeta.tone, "green");

  const plannedMeta = getApprovedMakeupApplicationMeta(
    { id: "mk-plan", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "APPROVED", targetDate: "2026-12-22" },
    heldSet,
    "2026-12-19"
  );
  assert.equal(plannedMeta.state, "PLANNED");
  assert.equal(plannedMeta.held, false);
  assert.equal(plannedMeta.tone, "blue");
});

test("resolveHeldMakeupItems와 summarizeHeldMakeups는 원장 보류 계약(heldMakeupHours, makeupHeldCount, heldMakeupIds)을 집계한다", () => {
  const requests = [
    { id: "mk-r1", requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON", status: "APPROVED", targetDate: "2026-12-21" },
    { id: "mk-e1", requestType: "MAKEUP_CLASS", status: "APPROVED", targetDate: "2026-12-22" },
  ];
  const resolved = resolveHeldMakeupItems(["mk-r1", "mk-e1", "mk-missing", "mk-r1"], requests);
  assert.equal(resolved.length, 3);
  assert.equal(resolved[0].isReplace, true);
  assert.equal(resolved[1].isReplace, false);
  assert.equal(resolved[2].request, null);

  const emptySummary = summarizeHeldMakeups({ summary: { makeupHeldCount: 0 }, rows: [{ heldMakeupHours: 0 }] });
  assert.equal(emptySummary.hasHeld, false);
  assert.equal(emptySummary.heldCount, 0);

  const heldSummary = summarizeHeldMakeups({
    summary: { makeupHeldCount: 2 },
    rows: [{ heldMakeupHours: 1 }, { heldMakeupHours: 1 }],
    heldMakeupIds: ["mk-r1", "mk-e1"],
  });
  assert.equal(heldSummary.hasHeld, true);
  assert.equal(heldSummary.heldCount, 2);
  assert.equal(heldSummary.rowHeldTotal, 2);
  assert.deepEqual(heldSummary.heldIds, ["mk-r1", "mk-e1"]);
});

test("isEmptyPeriodMakeupRequest는 빈 교시 보강만 판별하고 수업 대체형·재편성·교환·대강을 제외한다", () => {
  assert.equal(isEmptyPeriodMakeupRequest({ requestType: "MAKEUP_CLASS", makeupMode: "" }), true);
  assert.equal(isEmptyPeriodMakeupRequest({ requestType: "MAKEUP_CLASS" }), true);
  assert.equal(
    isEmptyPeriodMakeupRequest({ requestType: "MAKEUP_CLASS", makeupMode: "REPLACE_LESSON" }),
    false
  );
  assert.equal(
    isEmptyPeriodMakeupRequest({ requestType: "MAKEUP_CLASS", reschedulesMakeupId: "mk-1" }),
    false
  );
  assert.equal(isEmptyPeriodMakeupRequest({ requestType: "SUBSTITUTE" }), false);
  assert.equal(isEmptyPeriodMakeupRequest({ requestType: "SWAP" }), false);
  assert.equal(isEmptyPeriodMakeupRequest(null), false);
});

test("formatEmptyMakeupSummary는 sourceCell이 비어 있어도 targetCell 기준으로 날짜·학급·교시·과목·교사를 반환한다", () => {
  const teachersMap = {
    t02: { id: "t02", name: "김수학" },
    t03: { id: "t03", name: "박협력" },
  };
  const info = formatEmptyMakeupSummary(
    {
      requestType: "MAKEUP_CLASS",
      targetDate: "2026-12-21",
      requesterId: "t01",
      requesterName: "이국어",
      sourceCell: { className: "", period: 0, subject: "" },
      targetCell: { className: "1-1", dayOfWeek: 0, period: 7, subject: "수학", teacherId: "t02", coTeacherId: "t03", room: "1-1" },
    },
    teachersMap
  );
  assert.equal(info.date, "2026-12-21");
  assert.equal(info.dayOfWeek, 1); // 2026-12-21 월요일 자동 추론
  assert.equal(info.period, 7);
  assert.equal(info.className, "1-1");
  assert.equal(info.subject, "수학");
  assert.equal(info.makeupTeacherNames, "김수학·박협력");
  assert.equal(info.room, "1-1");
});
