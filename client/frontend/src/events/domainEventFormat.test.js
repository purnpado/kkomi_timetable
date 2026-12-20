import test from "node:test";
import assert from "node:assert/strict";
import { formatIncomingDomainEvent } from "./domainEventFormat.js";

const TEACHERS = {
  t01: { id: "t01", name: "이국어" },
  t02: { id: "t02", name: "김수학" },
  t03: { id: "t03", name: "박영어" },
};

const EMPTY_MAKEUP_REQ = {
  id: "req-mk-1",
  requestType: "MAKEUP_CLASS",
  makeupMode: "",
  scope: "DATE_ONLY",
  targetDate: "2026-12-21",
  requesterId: "t01",
  requesterName: "이국어",
  partnerId: "t02",
  partnerName: "김수학",
  sourceCell: { className: "", period: 0, subject: "", teacherId: "" },
  targetCell: { className: "1-1", dayOfWeek: 1, period: 7, subject: "수학", teacherId: "t02", room: "1-1" },
  reason: "보강 시수 확보",
};

test("formatIncomingDomainEvent는 빈 교시 보강 신청 등록 이벤트의 '반 0교시'를 targetCell 정보로 보정한다", () => {
  const res = formatIncomingDomainEvent(
    {
      type: "TimetableRequested",
      title: "[이국어] 수업 변경 승인 대기 등록",
      message: "2026-12-21 반 0교시 (보강 시수 확보)",
      urgent: false,
      payload: EMPTY_MAKEUP_REQ,
    },
    TEACHERS
  );
  assert.equal(res.title, "[이국어] 수업 변경 승인 대기 등록");
  assert.equal(res.message, "2026-12-21 1-1반 7교시 수학 · 보강 교사 김수학 (보강 시수 확보)");
  assert.equal(res.urgent, false);
});

test("formatIncomingDomainEvent는 빈 교시 보강 동의·취소·반려 이벤트의 '반 0교시'와 빈 괄호를 보정한다", () => {
  const agreed = formatIncomingDomainEvent(
    {
      type: "TimetableRequested",
      title: "[김수학] 수업 교환 동의 상태 변경",
      message: "반 0교시 (참여 교사 전원 동의 완료)",
      payload: EMPTY_MAKEUP_REQ,
    },
    TEACHERS
  );
  assert.equal(agreed.message, "2026-12-21 1-1반 7교시 수학 · 보강 교사 김수학 (참여 교사 전원 동의 완료)");

  const cancelled = formatIncomingDomainEvent(
    {
      type: "TimetableRejected",
      title: "[이국어] 수업 변경 신청 취소",
      message: "2026-12-21 반 0교시 () 신청이 취소되었습니다.",
      payload: EMPTY_MAKEUP_REQ,
    },
    TEACHERS
  );
  assert.equal(cancelled.message, "2026-12-21 1-1반 7교시 수학 · 보강 교사 김수학 신청이 취소되었습니다.");

  const rejected = formatIncomingDomainEvent(
    {
      type: "TimetableRejected",
      title: "수업 변경 신청 반려",
      message: "반 0교시 요청이 반려되었습니다. (사유: 학년 행사 중복)",
      payload: EMPTY_MAKEUP_REQ,
    },
    TEACHERS
  );
  assert.equal(rejected.message, "2026-12-21 1-1반 7교시 수학 · 보강 교사 김수학 요청이 반려되었습니다. (사유: 학년 행사 중복)");
});

test("formatIncomingDomainEvent는 빈 교시 보강 일정 재편성 신청의 '반 0교시'도 targetCell 기준으로 보정한다", () => {
  const res = formatIncomingDomainEvent(
    {
      type: "TimetableRequested",
      title: "[이국어] 수업 변경 승인 대기 등록",
      message: "2026-12-22 반 0교시 (일정 변경)",
      payload: {
        ...EMPTY_MAKEUP_REQ,
        targetDate: "2026-12-22",
        reschedulesMakeupId: "req-mk-old",
        targetCell: { className: "1-1", dayOfWeek: 2, period: 6, subject: "수학", teacherId: "t02" },
        reason: "일정 변경",
      },
    },
    TEACHERS
  );
  assert.equal(res.message, "2026-12-22 1-1반 6교시 수학 · 보강 교사 김수학 (일정 변경)");
});

test("formatIncomingDomainEvent는 수업 대체형 보강, 일반 교환·대강, 승인 완료, 정상 문구는 원본을 유지한다", () => {
  const replaceEvt = {
    type: "TimetableRequested",
    title: "[이국어] 수업 변경 승인 대기 등록",
    message: "2026-12-21 1-1반 3교시 (보강 시수 확보)",
    payload: {
      ...EMPTY_MAKEUP_REQ,
      makeupMode: "REPLACE_LESSON",
      sourceCell: { className: "1-1", period: 3, subject: "사회", teacherId: "t03" },
    },
  };
  assert.equal(formatIncomingDomainEvent(replaceEvt, TEACHERS).message, replaceEvt.message);

  const swapEvt = {
    type: "TimetableRequested",
    title: "[이국어] 수업 변경 승인 대기 등록",
    message: "2026-12-21 1-1반 2교시 (맞교환)",
    payload: {
      requestType: "SWAP",
      sourceCell: { className: "1-1", period: 2, subject: "국어", teacherId: "t01" },
      targetCell: { className: "1-1", period: 4, subject: "수학", teacherId: "t02" },
    },
  };
  assert.equal(formatIncomingDomainEvent(swapEvt, TEACHERS).message, swapEvt.message);

  const alreadyFixedEvt = {
    type: "TimetableRequested",
    title: "[이국어] 수업 변경 승인 대기 등록",
    message: "2026-12-21 1-1반 7교시 수학 (보강 시수 확보)",
    payload: EMPTY_MAKEUP_REQ,
  };
  assert.equal(formatIncomingDomainEvent(alreadyFixedEvt, TEACHERS).message, alreadyFixedEvt.message);

  const approvedEvt = {
    type: "TimetableApproved",
    title: "[1-1반 7교시] 보강 확정 반영",
    message: "2026-12-21 빈 교시에 보강 수학(보강 교사 김수학)이 추가됩니다. (신청: 이국어)",
    payload: EMPTY_MAKEUP_REQ,
  };
  assert.equal(formatIncomingDomainEvent(approvedEvt, TEACHERS).message, approvedEvt.message);
});
