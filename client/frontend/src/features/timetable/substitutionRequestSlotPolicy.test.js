import test from "node:test";
import assert from "node:assert/strict";
import {
  countSubstitutionEligibleCells,
  formatSubstitutionCellOptionLabel,
  getSubstitutionAgreementPreview,
  getSubstitutionSlotStatus,
  isAlreadySubstitutedSlot,
  isApprovedMakeupSlot,
  isEventBlockedSlot,
  pickDateSourceIdForDateChange,
  validateSubstitutionRequestInput,
} from "./substitutionRequestUtils.js";

const READY_WEEK_GATE = { ready: true, reason: "", message: "" };

const teachersMap = {
  t06: { name: "강국어" },
  t07: { name: "이수학" },
  t09: { name: "한과학" },
  t10: { name: "오역사" },
  t11: { name: "김대강" },
  t12: { name: "박재대강" },
};

const normalCell = {
  id: "pc-own",
  className: "9-9",
  dayOfWeek: 2,
  period: 4,
  lessonDate: "2026-12-22",
  subject: "국어",
  teacherId: "t06",
};

const coTaughtCell = {
  id: "pc-co",
  className: "9-9",
  dayOfWeek: 2,
  period: 1,
  lessonDate: "2026-12-22",
  subject: "과학",
  teacherId: "t09",
  coTeacherIds: ["t10"],
};

const eventBlockedCell = {
  id: "pc-ev",
  className: "9-9",
  dayOfWeek: 2,
  period: 2,
  lessonDate: "2026-12-22",
  subject: "수학",
  teacherId: "t07",
  blockedBy: "체육대회",
  changeNote: "[행사블록] 체육대회",
};

const emptyMakeupCellById = {
  id: "makeup-req-1",
  className: "9-9",
  dayOfWeek: 2,
  period: 7,
  lessonDate: "2026-12-22",
  subject: "수학",
  teacherId: "t07",
  changeNote: "[시수확보 보충] 결손 보충",
};

const emptyMakeupCellByNote = {
  id: "custom-slot-1",
  className: "9-9",
  dayOfWeek: 2,
  period: 7,
  lessonDate: "2026-12-22",
  subject: "수학",
  teacherId: "t07",
  changeNote: "[시수확보 보충] 커스텀 ID 보강",
};

const replaceMakeupCell = {
  id: "makeup-req-2",
  className: "9-9",
  dayOfWeek: 2,
  period: 3,
  lessonDate: "2026-12-22",
  subject: "수학",
  teacherId: "t07",
  changeNote: "[수업대체 보강] 원수업 국어(강국어) → 수학(이수학)",
};

const eventBlockedMakeupCell = {
  id: "makeup-req-3",
  className: "9-9",
  dayOfWeek: 2,
  period: 7,
  lessonDate: "2026-12-22",
  subject: "수학",
  teacherId: "t07",
  blockedBy: "학년조회",
  changeNote: "[보강 표시 보류] 행사(학년조회)로 승인된 보강을 진행할 수 없습니다",
};

const alreadySubstitutedCell = {
  id: "pc-sub",
  className: "9-9",
  dayOfWeek: 2,
  period: 5,
  lessonDate: "2026-12-22",
  subject: "국어",
  teacherId: "t11",
  changeNote: "[일일보강] 김대강(12-22)",
};

test("행사 막힘 칸은 라벨에 대강 불가를 표시하고 제출을 차단한다", () => {
  assert.equal(isEventBlockedSlot(eventBlockedCell), true);
  assert.equal(getSubstitutionSlotStatus(eventBlockedCell).code, "EVENT_BLOCKED");
  assert.equal(getSubstitutionSlotStatus(eventBlockedCell).allowed, false);
  assert.match(
    formatSubstitutionCellOptionLabel(eventBlockedCell, teachersMap),
    /\[행사 막힘: 체육대회 · 대강 불가\]/
  );

  const res = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [eventBlockedCell, normalCell],
    sourceCell: eventBlockedCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(res.valid, false);
  assert.equal(res.code, "EVENT_BLOCKED");
});

test("승인된 보강 칸(makeup- ID·시수확보 보충·수업대체 보강)은 서버 isMakeupSlot 계약대로 차단한다", () => {
  for (const cell of [emptyMakeupCellById, emptyMakeupCellByNote, replaceMakeupCell]) {
    assert.equal(isApprovedMakeupSlot(cell), true);
    const status = getSubstitutionSlotStatus(cell);
    assert.equal(status.allowed, false);
    assert.equal(status.code, "MAKEUP_SLOT_BLOCKED");

    const res = validateSubstitutionRequestInput({
      scope: "DATE_ONLY",
      targetDate: "2026-12-22",
      weekGate: READY_WEEK_GATE,
      dateCells: [cell, normalCell],
      sourceCell: cell,
      partnerId: "t11",
      todayISO: "2026-12-20",
    });
    assert.equal(res.valid, false);
    assert.equal(res.code, "MAKEUP_SLOT_BLOCKED");
  }

  assert.match(
    formatSubstitutionCellOptionLabel(emptyMakeupCellById, teachersMap),
    /\[승인 보강 · 대강 불가\]/
  );
  assert.match(
    formatSubstitutionCellOptionLabel(replaceMakeupCell, teachersMap),
    /\[수업대체 보강 · 대강 불가\]/
  );
  assert.match(
    formatSubstitutionCellOptionLabel(eventBlockedMakeupCell, teachersMap),
    /\[행사 막힘: 학년조회 · 대강 불가 · 보강 보류\]/
  );
  assert.equal(getSubstitutionSlotStatus(eventBlockedMakeupCell).code, "EVENT_BLOCKED");
});

test("이미 대강 반영된 칸은 라벨과 재대강 확인을 요구하고, 동일 교사 지정은 차단한다", () => {
  assert.equal(isAlreadySubstitutedSlot(alreadySubstitutedCell), true);
  const status = getSubstitutionSlotStatus(alreadySubstitutedCell);
  assert.equal(status.allowed, true);
  assert.equal(status.needsConfirm, true);
  assert.match(
    formatSubstitutionCellOptionLabel(alreadySubstitutedCell, teachersMap),
    /김대강.*\[이미 대강 반영됨\]/
  );

  // 이미 대강 맡은 교사(t11)를 다시 대강 교사로 지정 -> 차단
  const sameTeacher = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [alreadySubstitutedCell],
    sourceCell: alreadySubstitutedCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
    reSubstituteConfirmed: true,
  });
  assert.equal(sameTeacher.valid, false);
  assert.equal(sameTeacher.code, "SAME_TEACHER");

  // 다른 교사(t12) 지정 + 재대강 미확인 -> 차단
  const unconfirmed = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [alreadySubstitutedCell],
    sourceCell: alreadySubstitutedCell,
    partnerId: "t12",
    todayISO: "2026-12-20",
    reSubstituteConfirmed: false,
  });
  assert.equal(unconfirmed.valid, false);
  assert.equal(unconfirmed.code, "RE_SUBSTITUTE_UNCONFIRMED");

  // 다른 교사(t12) 지정 + 재대강 확인 -> 허용
  const confirmed = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [alreadySubstitutedCell],
    sourceCell: alreadySubstitutedCell,
    partnerId: "t12",
    todayISO: "2026-12-20",
    reSubstituteConfirmed: true,
  });
  assert.equal(confirmed.valid, true);
});

test("협력 교사 포함 현재 담당 교사를 대강 교사로 지정하거나 과목이 어긋나면 차단한다", () => {
  const coTeacherSame = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [coTaughtCell],
    sourceCell: coTaughtCell,
    partnerId: "t10",
    todayISO: "2026-12-20",
  });
  assert.equal(coTeacherSame.valid, false);
  assert.equal(coTeacherSame.code, "SAME_TEACHER");

  const staleSubject = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [normalCell],
    sourceCell: { ...normalCell, subject: "수학" },
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(staleSubject.valid, false);
  assert.equal(staleSubject.code, "SOURCE_NOT_IN_DATE");
});

test("pickDateSourceIdForDateChange·countSubstitutionEligibleCells는 행사 막힘·승인 보강을 기본 선택에서 피한다", () => {
  const mixed = [eventBlockedCell, replaceMakeupCell, alreadySubstitutedCell, normalCell];
  assert.equal(countSubstitutionEligibleCells(mixed), 2);

  // 초기 선택: 행사 막힘·보강·재대강보다 일반 대강 가능 셀(normalCell)을 우선 선택
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: mixed,
      currentId: "",
      preferredId: eventBlockedCell.id,
      targetDate: "2026-12-22",
    }),
    normalCell.id
  );

  // 사용자가 이미 선택한 칸(currentId)은 안내를 확인할 수 있도록 유지
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: mixed,
      currentId: replaceMakeupCell.id,
      targetDate: "2026-12-22",
    }),
    replaceMakeupCell.id
  );

  // 모든 칸이 차단되어도 첫 칸을 반환해 차단 사유를 표시할 수 있게 함
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: [eventBlockedCell, replaceMakeupCell],
      currentId: "",
      targetDate: "2026-12-22",
    }),
    eventBlockedCell.id
  );
});

test("getSubstitutionAgreementPreview는 서버 request_participants.go 계약대로 실제 동의 대상을 안내한다", () => {
  // 다른 교사 수업에 본인이 대강 교사로 지원(requesterId === partnerId): 원수업 교사 동의 필요
  const volunteer = getSubstitutionAgreementPreview({
    isAdmin: false,
    instantApply: false,
    requesterId: "t11",
    partnerId: "t11",
    sourceCell: normalCell,
    teachersMap,
  });
  assert.equal(volunteer.tone, "amber");
  assert.equal(volunteer.badge, "원수업 교사 동의 대기");
  assert.match(volunteer.summary, /강국어/);

  // 이미 대강 반영된 칸(현재 t11)을 원교사 t06이 t12로 재대강 신청: t11 + t12 모두 동의 필요
  const reSub = getSubstitutionAgreementPreview({
    isAdmin: false,
    instantApply: false,
    requesterId: "t06",
    partnerId: "t12",
    sourceCell: alreadySubstitutedCell,
    teachersMap,
  });
  assert.equal(reSub.badge, "참여 교사 2명 동의 대기");
  assert.match(reSub.summary, /김대강.*박재대강/);

  // 일과계 일반 등록: 원수업 교사 확인은 일과계 등록으로 갈음, 대강 교사 동의 대기
  const adminWait = getSubstitutionAgreementPreview({
    isAdmin: true,
    instantApply: false,
    requesterId: "admin",
    partnerId: "t11",
    sourceCell: coTaughtCell,
    teachersMap,
  });
  assert.equal(adminWait.badge, "대강 교사 동의 대기");
  assert.match(adminWait.summary, /김대강/);
});
