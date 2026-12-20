import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEmptyMakeupSubmitPayload,
  evaluateEmptyMakeupSlots,
  extractResolvedSubstitutionIds,
  findLinkableSubstitutions,
  getEmptyMakeupAgreementState,
  getEmptyMakeupWeekGate,
  getLocalTodayISO,
  getWeekdayFromISO,
  isPastDateISO,
  resolveEmptyMakeupSubject,
  validateEmptyMakeupInput,
} from "./emptyMakeupUtils.js";

test("getWeekdayFromISO는 평일(월1~금5)만 반환하고 주말·오류 형식은 0을 반환한다", () => {
  assert.equal(getWeekdayFromISO("2026-12-21"), 1); // 월
  assert.equal(getWeekdayFromISO("2026-12-25"), 5); // 금
  assert.equal(getWeekdayFromISO("2026-12-20"), 0); // 일
  assert.equal(getWeekdayFromISO("2026-12-19"), 0); // 토
  assert.equal(getWeekdayFromISO("invalid"), 0);
});

test("evaluateEmptyMakeupSlots는 학급 수업·행사·교사 수업·빈 교시를 정확히 구분한다", () => {
  const weekCells = [
    { lessonDate: "2026-12-21", dayOfWeek: 1, period: 1, className: "1-1", subject: "국어", teacherId: "t01" },
    { lessonDate: "2026-12-21", dayOfWeek: 1, period: 2, className: "1-1", subject: "영어", teacherId: "t02", blockedBy: "학년조회" },
    { lessonDate: "2026-12-21", dayOfWeek: 1, period: 3, className: "1-2", subject: "수학", teacherId: "t03" },
    { lessonDate: "2026-12-21", dayOfWeek: 1, period: 4, className: "1-3", subject: "수학", teacherId: "t09", coTeacherIds: ["t03"] },
  ];
  const slots = evaluateEmptyMakeupSlots({
    weekCells,
    targetDate: "2026-12-21",
    className: "1-1",
    teacherId: "t03",
    maxPeriod: 5,
  });
  assert.equal(slots.length, 5);
  assert.equal(slots[0].status, "CLASS_BUSY");
  assert.equal(slots[1].status, "EVENT_BLOCKED");
  assert.equal(slots[2].status, "TEACHER_BUSY");
  assert.equal(slots[3].status, "TEACHER_BUSY"); // 협력 교사 수업 중
  assert.equal(slots[4].status, "AVAILABLE");
});

test("findLinkableSubstitutions는 같은 학급·과목의 미인정 승인 대강 중 활성 연결 보강이 없는 건만 반환한다", () => {
  const teachersMap = {
    t01: { id: "t01", name: "김국어", subject: "국어" },
    t02: { id: "t02", name: "이수학", subject: "수학" },
  };
  const requests = [
    {
      id: "sub-ok",
      requestType: "SUBSTITUTE",
      status: "APPROVED",
      partnerId: "t02",
      sourceCell: { className: "1-1", subject: "국어", teacherId: "t01" },
      creditDecision: { mode: "NO_CREDIT", credited: false },
    },
    {
      id: "sub-already-linked",
      requestType: "SUBSTITUTE",
      status: "APPROVED",
      partnerId: "t02",
      sourceCell: { className: "1-1", subject: "국어", teacherId: "t01" },
      creditDecision: { mode: "NO_CREDIT", credited: false },
    },
    {
      id: "mk-active",
      requestType: "MAKEUP_CLASS",
      status: "STAGING",
      linkedSubstitutionId: "sub-already-linked",
    },
    {
      id: "sub-credited",
      requestType: "SUBSTITUTE",
      status: "APPROVED",
      partnerId: "t01",
      sourceCell: { className: "1-1", subject: "국어", teacherId: "t01" },
      creditDecision: { mode: "CREDIT", credited: true },
    },
    {
      id: "sub-other-class",
      requestType: "SUBSTITUTE",
      status: "APPROVED",
      partnerId: "t02",
      sourceCell: { className: "1-2", subject: "국어", teacherId: "t01" },
      creditDecision: { mode: "NO_CREDIT", credited: false },
    },
  ];
  const found = findLinkableSubstitutions({
    requests,
    className: "1-1",
    subject: "국어",
    teachersMap,
    crossSubjectSubCredit: false,
  });
  assert.deepEqual(
    found.map((r) => r.id),
    ["sub-ok"]
  );
});

test("validateEmptyMakeupInput은 주말·빈 값·교시 범위를 검증한다", () => {
  assert.equal(validateEmptyMakeupInput({ targetDate: "2026-12-20", className: "1-1", period: 7, subject: "수학", teacherId: "t01" }).valid, false);
  assert.equal(validateEmptyMakeupInput({ targetDate: "2026-12-21", className: "", period: 7, subject: "수학", teacherId: "t01" }).valid, false);
  assert.equal(validateEmptyMakeupInput({ targetDate: "2026-12-21", className: "1-1", period: 0, subject: "수학", teacherId: "t01" }).valid, false);
  assert.equal(validateEmptyMakeupInput({ targetDate: "2026-12-21", className: "1-1", period: 7, subject: "  ", teacherId: "t01" }).valid, false);
  assert.equal(validateEmptyMakeupInput({ targetDate: "2026-12-21", className: "1-1", period: 7, subject: "수학", teacherId: "t01" }).valid, true);
});

test("buildEmptyMakeupSubmitPayload는 서버 MAKEUP_CLASS 계약을 정확히 맞춘다", () => {
  const payload = buildEmptyMakeupSubmitPayload({
    targetDate: "2026-12-21",
    className: "2-3",
    period: 7,
    subject: "수학",
    room: "2-3교실",
    teacherId: "t02",
    reason: "결손 보강",
    linkedSubstitutionId: "sub-1",
    user: { id: "t02", name: "이수학" },
    teachersMap: { t02: { id: "t02", name: "이수학" } },
    isAdmin: false,
    instantApply: true, // 일반 교사는 무시
  });
  assert.equal(payload.requestType, "MAKEUP_CLASS");
  assert.equal(payload.makeupMode, "");
  assert.equal(payload.scope, "DATE_ONLY");
  assert.equal(payload.targetDate, "2026-12-21");
  assert.equal(payload.autoApprove, false);
  assert.equal(payload.partnerAgreed, true); // 본인 보강
  assert.equal(payload.linkedSubstitutionId, "sub-1");
  assert.deepEqual(payload.targetCell, {
    className: "2-3",
    grade: 2,
    dayOfWeek: 1,
    period: 7,
    subject: "수학",
    teacherId: "t02",
    room: "2-3교실",
  });

  const proxyPayload = buildEmptyMakeupSubmitPayload({
    targetDate: "2026-12-21",
    className: "2-3",
    period: 7,
    subject: "수학",
    teacherId: "t03",
    user: { id: "t02", name: "이수학" },
    teachersMap: { t03: { id: "t03", name: "박수학" } },
    isAdmin: false,
    instantApply: false,
  });
  assert.equal(proxyPayload.partnerAgreed, false);
  assert.equal(proxyPayload.partnerId, "t03");
  assert.equal(proxyPayload.partnerName, "박수학");
  assert.equal("linkedSubstitutionId" in proxyPayload, false);
});

test("getEmptyMakeupAgreementState는 본인/타인/즉시반영 상태를 구분한다", () => {
  assert.equal(getEmptyMakeupAgreementState({ isAdmin: true, instantApply: true, requesterId: "a", teacherId: "b" }).tone, "green");
  assert.equal(getEmptyMakeupAgreementState({ isAdmin: false, instantApply: false, requesterId: "t1", teacherId: "t1" }).tone, "blue");
  assert.equal(getEmptyMakeupAgreementState({ isAdmin: false, instantApply: false, requesterId: "t1", teacherId: "t2" }).tone, "amber");
});

test("evaluateEmptyMakeupSlots는 보강 교사의 다른 반 수업이 행사로 막혀 있어도 서버처럼 바쁨 처리한다", () => {
  const weekCells = [
    { lessonDate: "2026-12-21", dayOfWeek: 1, period: 1, className: "1-2", subject: "수학", teacherId: "t03", blockedBy: "체험학습" },
    { lessonDate: "2026-12-21", dayOfWeek: 1, period: 2, className: "1-3", subject: "과학", teacherId: "t09", coTeacherIds: ["t03"], blockedBy: "학년행사" },
  ];
  const slots = evaluateEmptyMakeupSlots({
    weekCells,
    targetDate: "2026-12-21",
    className: "1-1",
    teacherId: "t03",
    maxPeriod: 3,
  });
  assert.equal(slots[0].status, "TEACHER_BUSY");
  assert.equal(slots[0].label, "교사 행사·수업");
  assert.match(slots[0].detail, /체험학습/);
  assert.equal(slots[1].status, "TEACHER_BUSY");
  assert.match(slots[1].detail, /학년행사/);
  assert.equal(slots[2].status, "AVAILABLE");
});

test("getEmptyMakeupWeekGate는 로딩 중·실패·이전 주 잔존 데이터 시 제출을 차단한다", () => {
  const loading = getEmptyMakeupWeekGate({
    targetDate: "2026-12-21",
    targetMonday: "2026-12-21",
    weekLoadState: { status: "loading", requestedMonday: "2026-12-21", loadedMonday: "" },
  });
  assert.equal(loading.ready, false);
  assert.equal(loading.reason, "LOADING");

  const stalePrevWeek = getEmptyMakeupWeekGate({
    targetDate: "2026-12-28",
    targetMonday: "2026-12-28",
    weekLoadState: { status: "ready", requestedMonday: "2026-12-21", loadedMonday: "2026-12-21" },
  });
  assert.equal(stalePrevWeek.ready, false);
  assert.equal(stalePrevWeek.reason, "LOADING");

  const failed = getEmptyMakeupWeekGate({
    targetDate: "2026-12-21",
    targetMonday: "2026-12-21",
    weekLoadState: { status: "error", requestedMonday: "2026-12-21", loadedMonday: "", error: "네트워크 오류" },
  });
  assert.equal(failed.ready, false);
  assert.equal(failed.reason, "ERROR");
  assert.equal(failed.message, "네트워크 오류");

  const ready = getEmptyMakeupWeekGate({
    targetDate: "2026-12-21",
    targetMonday: "2026-12-21",
    weekLoadState: { status: "ready", requestedMonday: "2026-12-21", loadedMonday: "2026-12-21" },
  });
  assert.equal(ready.ready, true);
});

test("extractResolvedSubstitutionIds와 findLinkableSubstitutions는 수동 보충완료된 대강을 후보에서 제외한다", () => {
  const resolvedIds = extractResolvedSubstitutionIds([
    { id: "debt-diffsub-sub-resolved", status: "RESOLVED" },
    { id: "debt-diffsub-sub-open", status: "UNRESOLVED" },
    { id: "debt-event-1", status: "RESOLVED" },
    { id: "debt-diffsub-sub-resolved", status: "RESOLVED" },
  ]);
  assert.deepEqual(resolvedIds, ["sub-resolved"]);

  const teachersMap = {
    t01: { id: "t01", name: "김국어", subject: "국어" },
    t02: { id: "t02", name: "이수학", subject: "수학" },
  };
  const requests = [
    {
      id: "sub-resolved",
      requestType: "SUBSTITUTE",
      status: "APPROVED",
      partnerId: "t02",
      sourceCell: { className: "1-1", subject: "국어", teacherId: "t01" },
      creditDecision: { mode: "NO_CREDIT", credited: false },
    },
    {
      id: "sub-open",
      requestType: "SUBSTITUTE",
      status: "APPROVED",
      partnerId: "t02",
      sourceCell: { className: "1-1", subject: "국어", teacherId: "t01" },
      creditDecision: { mode: "NO_CREDIT", credited: false },
    },
  ];
  const found = findLinkableSubstitutions({
    requests,
    className: "1-1",
    subject: "국어",
    teachersMap,
    crossSubjectSubCredit: false,
    resolvedSubstitutionIds: resolvedIds,
  });
  assert.deepEqual(found.map((r) => r.id), ["sub-open"]);
});

test("isPastDateISO와 getLocalTodayISO는 현지 날짜 기준으로 지난 날짜를 판별한다", () => {
  assert.equal(getLocalTodayISO(new Date(2026, 11, 20, 1, 30, 0)), "2026-12-20");
  assert.equal(isPastDateISO("2026-12-19", "2026-12-20"), true);
  assert.equal(isPastDateISO("2026-12-20", "2026-12-20"), false);
  assert.equal(isPastDateISO("2026-12-21", "2026-12-20"), false);
  assert.equal(isPastDateISO("invalid", "2026-12-20"), false);
});

test("resolveEmptyMakeupSubject는 교사 데이터 늦은 로딩 시 기본값을 채우고 사용자 입력은 보존한다", () => {
  // 1) 늦은 로딩으로 담당 과목이 도착했고 사용자가 아직 입력하지 않았으면 자동 채움
  assert.equal(
    resolveEmptyMakeupSubject({ currentSubject: "", teacherSubject: "수학", userEdited: false, teacherChanged: false }),
    "수학"
  );
  // 2) 사용자가 직접 과목을 입력했다면 늦은 로딩이나 교사 변경에도 덮어쓰지 않음
  assert.equal(
    resolveEmptyMakeupSubject({ currentSubject: "심화수학", teacherSubject: "국어", userEdited: true, teacherChanged: false }),
    "심화수학"
  );
  assert.equal(
    resolveEmptyMakeupSubject({ currentSubject: "창체", teacherSubject: "영어", userEdited: true, teacherChanged: true }),
    "창체"
  );
  // 3) 사용자가 직접 수정하지 않은 상태에서 교사를 바꾸면 새 교사 담당 과목으로 갱신
  assert.equal(
    resolveEmptyMakeupSubject({ currentSubject: "국어", teacherSubject: "영어", userEdited: false, teacherChanged: true }),
    "영어"
  );
});
