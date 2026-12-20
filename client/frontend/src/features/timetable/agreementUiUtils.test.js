import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAgreementRespondPayload,
  buildManualTimetableRequestPayload,
  buildSubstitutionSubmitNotification,
  canUserRespondAgreement,
  formatApprovalCommitError,
  formatRequestCellTeachers,
  getManualRequestAgreementState,
  getPendingAgreementsForUser,
  getRequestParticipants,
  getStagingAgreementActions,
  hasPartnerAgreementMap,
  isRequestAllParticipantsAgreed,
  shouldSetCrossWeekPartnerAgreed,
} from "./agreementUiUtils.js";

test("일반 교사 수동 신청은 구두 합의 여부와 무관하게 partnerAgreed=false·autoApprove=false로 생성되고 참고 메모만 유지한다", () => {
  const payload = buildManualTimetableRequestPayload({
    reqType: "SWAP",
    scope: "DATE_ONLY",
    targetDate: "2026-04-20",
    user: { id: "t01", name: "김신청" },
    partnerId: "t02",
    partnerName: "이상대",
    agreementNote: "  쉬는 시간 구두 협의  ",
    sourceCell: { id: "c1", className: "1-1", dayOfWeek: 1, period: 2, subject: "국어", teacherId: "t01" },
    reason: "출장",
    isAdmin: false,
    instantApply: true,
  });

  assert.equal(payload.partnerAgreed, false);
  assert.equal(payload.autoApprove, false);
  assert.equal(payload.agreementNote, "쉬는 시간 구두 협의");
  assert.equal(payload.targetCell.teacherId, "t02");
});

test("일과계 즉시 반영 신청만 partnerAgreed=true·autoApprove=true로 생성되고 대기열 등록은 동의 대기로 시작한다", () => {
  const base = {
    reqType: "SUBSTITUTE",
    scope: "DATE_ONLY",
    targetDate: "2026-04-20",
    user: { id: "admin1", name: "박일과" },
    partnerId: "t02",
    partnerName: "이상대",
    agreementNote: "메신저 안내",
    sourceCell: { id: "c1", className: "1-1", dayOfWeek: 1, period: 2, subject: "수학", teacherId: "t01" },
    reason: "병가",
    isAdmin: true,
  };

  const queued = buildManualTimetableRequestPayload({ ...base, instantApply: false });
  assert.equal(queued.partnerAgreed, false);
  assert.equal(queued.autoApprove, false);

  const instant = buildManualTimetableRequestPayload({
    ...base,
    instantApply: true,
    isInstantSub: true,
    creditMode: "CREDIT",
    creditReason: "동교과 보강",
  });
  assert.equal(instant.partnerAgreed, true);
  assert.equal(instant.autoApprove, true);
  assert.equal(instant.creditMode, "CREDIT");
  assert.equal(instant.creditReason, "동교과 보강");
});

test("getManualRequestAgreementState는 일반 신청을 상대 동의 대기로 표시한다", () => {
  const normal = getManualRequestAgreementState({
    isAdmin: false,
    instantApply: false,
    requesterId: "t01",
    partnerId: "t02",
  });
  assert.equal(normal.tone, "amber");
  assert.equal(normal.badge, "상대 동의 대기");

  const instant = getManualRequestAgreementState({
    isAdmin: true,
    instantApply: true,
    requesterId: "admin1",
    partnerId: "t02",
  });
  assert.equal(instant.tone, "green");
  assert.equal(instant.badge, "일과계 즉시 반영");
});

test("getStagingAgreementActions는 참여자 본인의 동의·거절·동의 취소와 일과계의 예외 승인 검토 흐름을 엄격히 구분한다", () => {
  const req = { id: "r1", requesterId: "t01" };
  const participantsWaiting = [
    { id: "t02", name: "김참여", agreed: false },
    { id: "t03", name: "이참여", agreed: true },
  ];

  // 1) 미동의 참여자 본인: 동의·거절 가능, 동의 취소·일과계 승인 불가
  const waitingParticipant = getStagingAgreementActions({
    request: req,
    userId: "t02",
    isAdmin: false,
    participants: participantsWaiting,
    allAgreed: false,
  });
  assert.equal(waitingParticipant.canAgree, true);
  assert.equal(waitingParticipant.canDecline, true);
  assert.equal(waitingParticipant.canCancelMyAgreement, false);
  assert.equal(waitingParticipant.canOpenApproval, false);
  assert.equal(waitingParticipant.canOpenExceptionApproval, false);
  assert.equal(waitingParticipant.canCancelRequest, false);

  // 2) 이미 동의한 참여자 본인(다른 참여자는 아직 미동의): 내 동의 취소만 가능
  const agreedParticipant = getStagingAgreementActions({
    request: req,
    userId: "t03",
    isAdmin: false,
    participants: participantsWaiting,
    allAgreed: false,
  });
  assert.equal(agreedParticipant.canAgree, false);
  assert.equal(agreedParticipant.canDecline, false);
  assert.equal(agreedParticipant.canCancelMyAgreement, true);
  assert.equal(agreedParticipant.canOpenApproval, false);
  assert.equal(agreedParticipant.canOpenExceptionApproval, false);

  // 3) 참여자가 아닌 일과계(미동의 건): 대리 동의 불가, 사유 필수 예외 승인 검토만 제공
  const adminWaiting = getStagingAgreementActions({
    request: req,
    userId: "admin1",
    isAdmin: true,
    participants: participantsWaiting,
    allAgreed: false,
  });
  assert.equal(adminWaiting.canAgree, false);
  assert.equal(adminWaiting.canDecline, false);
  assert.equal(adminWaiting.canCancelMyAgreement, false);
  assert.equal(adminWaiting.canOpenApproval, false);
  assert.equal(adminWaiting.canOpenExceptionApproval, true);
  assert.equal(adminWaiting.canCancelRequest, true);

  // 4) 참여자가 아닌 일과계(전원 동의 완료 건): 일반 승인 검토만 제공
  const adminReady = getStagingAgreementActions({
    request: req,
    userId: "admin1",
    isAdmin: true,
    participants: [
      { id: "t02", name: "김참여", agreed: true },
      { id: "t03", name: "이참여", agreed: true },
    ],
    allAgreed: true,
  });
  assert.equal(adminReady.canAgree, false);
  assert.equal(adminReady.canCancelMyAgreement, false);
  assert.equal(adminReady.canOpenApproval, true);
  assert.equal(adminReady.canOpenExceptionApproval, false);

  // 5) 일과계 본인이 참여자인 경우: 본인 동의/거절과 예외 승인 검토를 모두 구분해 제공
  const adminParticipant = getStagingAgreementActions({
    request: req,
    userId: "t02",
    isAdmin: true,
    participants: participantsWaiting,
    allAgreed: false,
  });
  assert.equal(adminParticipant.canAgree, true);
  assert.equal(adminParticipant.canDecline, true);
  assert.equal(adminParticipant.canOpenExceptionApproval, true);
});

test("buildAgreementRespondPayload와 shouldSetCrossWeekPartnerAgreed가 의도대로 동작한다", () => {
  assert.deepEqual(
    buildAgreementRespondPayload({ requestId: "r1", userName: "김교사", agreed: true, decline: false }),
    { requestId: "r1", agreed: true, decline: false, note: "김교사 직접 동의" }
  );
  assert.deepEqual(
    buildAgreementRespondPayload({ requestId: "r1", userName: "김교사", agreed: false, decline: false }),
    { requestId: "r1", agreed: false, decline: false, note: "김교사 동의 취소" }
  );
  assert.deepEqual(
    buildAgreementRespondPayload({ requestId: "r1", userName: "김교사", agreed: false, decline: true }),
    { requestId: "r1", agreed: false, decline: true, note: "김교사 요청 거절" }
  );

  assert.equal(shouldSetCrossWeekPartnerAgreed({ requesterId: "t01", partnerId: "t02" }), false);
  assert.equal(shouldSetCrossWeekPartnerAgreed({ requesterId: "t01", partnerId: "t01" }), true);
});

const SAMPLE_TEACHERS = {
  t06: { id: "t06", name: "강국어" },
  t07: { id: "t07", name: "조수학" },
  t08: { id: "t08", name: "윤영어" },
  t09: { id: "t09", name: "한과학" },
  t10: { id: "t10", name: "오역사" },
  t11: { id: "t11", name: "배체육" },
};

test("partnerAgreements 키를 정본으로 사용하고 verifiedParticipantIds·sourceCell/targetCell/chainSteps 서버 값을 존중한다", () => {
  // 다른 교사(t09+협력 t10) 수업을 t06이 t07과 교환 신청한 서버 응답
  const req = {
    id: "req-swap-1",
    status: "STAGING",
    requestType: "SWAP",
    requesterId: "t06",
    requesterName: "강국어",
    partnerId: "t07",
    partnerName: "조수학",
    partnerAgreed: false,
    partnerAgreements: { t07: true, t09: false, t10: false },
    verifiedParticipantIds: ["t07", "t09", "t10"],
    sourceCell: { id: "pc-src", className: "9-9", dayOfWeek: 2, period: 1, subject: "과학", teacherId: "t09", coTeacherId: "t10" },
    targetCell: { id: "pc-tgt", className: "9-9", dayOfWeek: 2, period: 2, subject: "수학", teacherId: "t07" },
  };

  assert.equal(hasPartnerAgreementMap(req), true);
  const participants = getRequestParticipants(req, SAMPLE_TEACHERS);
  assert.deepEqual(
    participants.map((p) => ({ id: p.id, name: p.name, agreed: p.agreed, verified: p.verified })),
    [
      { id: "t07", name: "조수학", agreed: true, verified: true },
      { id: "t09", name: "한과학", agreed: false, verified: true },
      { id: "t10", name: "오역사", agreed: false, verified: true },
    ]
  );
  assert.equal(isRequestAllParticipantsAgreed(req, participants), false);
  assert.equal(formatRequestCellTeachers(req.sourceCell, SAMPLE_TEACHERS), "한과학·오역사");
  assert.equal(formatRequestCellTeachers(req.targetCell, SAMPLE_TEACHERS), "조수학");

  // 미동의 원수업·협력 교사에게만 대기 배너 노출, 이미 동의한 t07과 무관한 t11에게는 미노출
  assert.equal(getPendingAgreementsForUser([req], "t09").length, 1);
  assert.equal(getPendingAgreementsForUser([req], "t10").length, 1);
  assert.equal(getPendingAgreementsForUser([req], "t07").length, 0);
  assert.equal(getPendingAgreementsForUser([req], "t11").length, 0);
});

test("내 ID가 partnerAgreements 맵에 있는 경우에만 동의·거절·취소 버튼을 노출한다", () => {
  // 본인(t09) 수업 대강: sourceCell에 협력 교사 t10이 있어도 서버 partnerAgreements에는 대강 교사 t07만 포함
  const selfSub = {
    id: "req-self-sub",
    status: "STAGING",
    requestType: "SUBSTITUTE",
    requesterId: "t09",
    requesterName: "한과학",
    partnerId: "t07",
    partnerName: "조수학",
    partnerAgreed: false,
    partnerAgreements: { t07: false },
    sourceCell: { id: "pc-src", className: "9-9", dayOfWeek: 2, period: 1, subject: "과학", teacherId: "t09", coTeacherId: "t10" },
    targetCell: { id: "pc-src", className: "9-9", dayOfWeek: 2, period: 1, subject: "과학", teacherId: "t07" },
  };

  const participants = getRequestParticipants(selfSub, SAMPLE_TEACHERS);
  assert.deepEqual(participants.map((p) => p.id), ["t07"]);
  assert.equal(canUserRespondAgreement(selfSub, "t07", participants), true);
  assert.equal(canUserRespondAgreement(selfSub, "t10", participants), false);
  assert.equal(getPendingAgreementsForUser([selfSub], "t10").length, 0);

  // 외부에서 잘못된 participants 배열을 넘겨도 partnerAgreements에 없는 t10은 동의 버튼 불가
  const coTeacherActions = getStagingAgreementActions({
    request: selfSub,
    userId: "t10",
    isAdmin: false,
    participants: [...participants, { id: "t10", name: "오역사", agreed: false }],
    allAgreed: false,
  });
  assert.equal(coTeacherActions.canAgree, false);
  assert.equal(coTeacherActions.canDecline, false);
  assert.equal(coTeacherActions.canCancelMyAgreement, false);
});

test("기존 동의 기록 없는 옛 데이터와 수업 대체형 보강·보강 재편성 호환을 보존한다", () => {
  // 1) partnerAgreements 없는 옛 SWAP 요청 (partnerAgreed=true)
  const legacyAgreed = {
    id: "req-legacy-1",
    status: "STAGING",
    requestType: "SWAP",
    requesterId: "t06",
    requesterName: "강국어",
    partnerId: "t07",
    partnerName: "조수학",
    partnerAgreed: true,
    sourceCell: { className: "9-9", dayOfWeek: 2, period: 4, subject: "국어", teacherId: "t06" },
    targetCell: { className: "9-9", dayOfWeek: 2, period: 2, subject: "수학", teacherId: "t07" },
  };
  assert.equal(hasPartnerAgreementMap(legacyAgreed), false);
  const legacyParts = getRequestParticipants(legacyAgreed, SAMPLE_TEACHERS);
  assert.deepEqual(legacyParts.map((p) => ({ id: p.id, agreed: p.agreed })), [{ id: "t07", agreed: true }]);
  assert.equal(isRequestAllParticipantsAgreed(legacyAgreed, legacyParts), true);
  assert.equal(canUserRespondAgreement(legacyAgreed, "t07", legacyParts), true);

  // 2) partnerAgreements 없는 옛 미동의 요청
  const legacyPending = { ...legacyAgreed, id: "req-legacy-2", partnerAgreed: false };
  assert.equal(getPendingAgreementsForUser([legacyPending], "t07").length, 1);

  // 3) 보강 일정 재편성: partnerAgreements가 비어 있으면 partnerAgreed=true여도 미동의로 처리
  const rescheduleLegacy = {
    id: "req-rs-1",
    status: "STAGING",
    requestType: "MAKEUP_CLASS",
    makeupMode: "REPLACE_LESSON",
    reschedulesMakeupId: "orig-1",
    requesterId: "t06",
    partnerId: "t07",
    partnerAgreed: true,
    sourceCell: { className: "1-1", dayOfWeek: 3, period: 2, subject: "수학", teacherId: "t07" },
    targetCell: { className: "1-1", dayOfWeek: 3, period: 2, subject: "국어", teacherId: "t08" },
    rescheduleRecord: {
      originalId: "orig-1",
      originalTargetCell: { className: "1-1", dayOfWeek: 1, period: 1, subject: "국어", teacherId: "t09" },
    },
  };
  const rsParts = getRequestParticipants(rescheduleLegacy, SAMPLE_TEACHERS);
  assert.deepEqual(rsParts.map((p) => p.id), ["t07", "t08", "t09"]);
  assert.equal(rsParts.every((p) => !p.agreed), true);
  assert.equal(isRequestAllParticipantsAgreed(rescheduleLegacy, rsParts), false);
  assert.equal(getPendingAgreementsForUser([rescheduleLegacy], "t09").length, 1);

  // 4) 수업 대체형 보강(partnerAgreements 있음): 맵 정본 기준 전원 동의 판정
  const makeupReplace = {
    id: "req-mr-1",
    status: "STAGING",
    requestType: "MAKEUP_CLASS",
    makeupMode: "REPLACE_LESSON",
    requesterId: "t06",
    partnerId: "t09",
    partnerAgreed: true,
    partnerAgreements: { t09: true, t10: true },
    sourceCell: { className: "9-9", dayOfWeek: 2, period: 1, subject: "과학", teacherId: "t09", coTeacherId: "t10" },
    targetCell: { className: "9-9", dayOfWeek: 2, period: 1, subject: "국어", teacherId: "t06" },
  };
  const mrParts = getRequestParticipants(makeupReplace, SAMPLE_TEACHERS);
  assert.deepEqual(mrParts.map((p) => ({ id: p.id, agreed: p.agreed })), [
    { id: "t09", agreed: true },
    { id: "t10", agreed: true },
  ]);
  assert.equal(isRequestAllParticipantsAgreed(makeupReplace, mrParts), true);
});

test("formatApprovalCommitError는 서버 승인 실패 메시지와 예외 확정 필요 여부를 정확히 변환한다", () => {
  const changedErr = formatApprovalCommitError({
    status: 400,
    message: "신청 뒤 원수업 교사가 바뀌어 새 참여 교사(t09)의 동의가 없습니다. 다시 신청하거나 사유를 입력해 예외 확정해 주세요",
  });
  assert.equal(changedErr.status, 400);
  assert.equal(changedErr.needsForceApprove, true);
  assert.match(changedErr.title, /원수업 교사 변경/);
  assert.match(changedErr.message, /새 참여 교사\(t09\)/);
  assert.ok(changedErr.hint.length > 0);

  const conflictErr = formatApprovalCommitError({ status: 409, message: "동시간대 수업이 이미 존재합니다" });
  assert.equal(conflictErr.status, 409);
  assert.equal(conflictErr.needsForceApprove, false);
  assert.equal(conflictErr.message, "동시간대 수업이 이미 존재합니다");
});

test("buildSubstitutionSubmitNotification은 서버 응답 정본에 맞춰 관리자 본인 대강·대리 신청·상대 미동의·즉시 반영 완료 안내를 구분한다", () => {
  const teachers = { admin: { name: "이수업" }, t05: { name: "최사회" }, t06: { name: "강국어" }, t08: { name: "박영어" } };
  const korCell = { id: "c-1-1-1", className: "1-1", dayOfWeek: 1, period: 1, subject: "국어", teacherId: "t06" };
  const noticeOf = (savedRequest, instantApply = false) =>
    buildSubstitutionSubmitNotification({ savedRequest, instantApply, teachersMap: teachers });

  // 1) 관리자(일과계) 본인 대강 대기 등록: 원수업 교사는 일과계 등록으로 갈음되어 전원 동의 완료
  const adminSelf = noticeOf({
    id: "treq-admin-self", status: "STAGING", requestType: "SUBSTITUTE", scope: "DATE_ONLY", targetDate: "2026-12-21",
    requesterId: "admin", requesterName: "이수업", partnerId: "admin", partnerName: "이수업",
    partnerAgreed: true, verifiedParticipantIds: ["t06"], partnerAgreements: { t06: true }, sourceCell: korCell,
  });
  assert.equal(adminSelf.title, "대강 승인 대기 등록 완료");
  assert.match(adminSelf.message, /전원 동의 완료/);
  assert.doesNotMatch(adminSelf.message, /동의 대기/);

  // 2) 참여 교사 없이 동의 완료된 대기 등록
  const noParticipant = noticeOf({
    id: "treq-no-part", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "admin", partnerId: "admin",
    partnerAgreed: true, sourceCell: { id: "c-empty", className: "1-1", dayOfWeek: 1, period: 2, subject: "국어", teacherId: "" },
  });
  assert.equal(noParticipant.title, "대강 승인 대기 등록 완료");
  assert.match(noParticipant.message, /추가 동의 없이/);
  assert.doesNotMatch(noParticipant.message, /동의 대기/);

  // 3) 관리자 타인 대강 대기 등록: 원수업 교사(강국어)는 갈음 완료, 대강 교사(박영어)만 미동의
  const adminOtherPartner = noticeOf({
    id: "treq-admin-other", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "admin", partnerId: "t08",
    partnerName: "박영어", partnerAgreed: false, verifiedParticipantIds: ["t06"], partnerAgreements: { t06: true, t08: false }, sourceCell: korCell,
  });
  assert.equal(adminOtherPartner.title, "대강 신청 완료");
  assert.match(adminOtherPartner.message, /박영어 교사 동의 대기/);
  assert.doesNotMatch(adminOtherPartner.message, /강국어/);

  // 4) 일반 교사 본인 수업 대강 신청: 대강 교사(박영어) 상대 미동의
  const selfLesson = noticeOf({
    id: "treq-self-lesson", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "t06", partnerId: "t08",
    partnerName: "박영어", partnerAgreed: false, partnerAgreements: { t08: false }, sourceCell: korCell,
  });
  assert.equal(selfLesson.title, "대강 신청 완료");
  assert.match(selfLesson.message, /박영어 교사 동의 대기/);

  // 5) 일반 교사 대리 신청(대강 교사=본인): 원수업 교사(강국어) 미동의
  const proxySelfPartner = noticeOf({
    id: "treq-proxy-self", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "t08", partnerId: "t08",
    partnerAgreed: false, verifiedParticipantIds: ["t06"], partnerAgreements: { t06: false }, sourceCell: korCell,
  });
  assert.equal(proxySelfPartner.title, "대강 신청 완료");
  assert.match(proxySelfPartner.message, /강국어 교사 동의 대기/);

  // 6) 일반 교사 대리 신청(대강 교사=제3자): 원수업 교사(강국어)·대강 교사(박영어) 2명 모두 미동의
  const proxyThirdParty = noticeOf({
    id: "treq-proxy-third", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "t05", partnerId: "t08",
    partnerName: "박영어", partnerAgreed: false, verifiedParticipantIds: ["t06"], partnerAgreements: { t06: false, t08: false }, sourceCell: korCell,
  });
  assert.equal(proxyThirdParty.title, "대강 신청 완료");
  assert.match(proxyThirdParty.message, /박영어/);
  assert.match(proxyThirdParty.message, /강국어/);
  assert.match(proxyThirdParty.message, /\(2명\) 동의 대기/);

  // 7) 실 서버 계약: 일과계 즉시 반영(APPROVED)은 즉시 반영 완료로 처리(instantApply 값과 무관하게 응답 정본 우선)
  const instantApproved = noticeOf({
    id: "treq-instant-approved", status: "APPROVED", requestType: "SUBSTITUTE", requesterId: "admin", partnerId: "t08",
    partnerAgreed: true, committedAt: "2026-12-20T09:00:00+09:00", sourceCell: korCell,
  }, true);
  assert.equal(instantApproved.title, "대강 즉시 반영 완료");
  assert.match(instantApproved.message, /일과계 즉시 반영/);

  const approvedWithoutFlag = noticeOf({
    id: "treq-approved-no-flag", status: "APPROVED", requestType: "SUBSTITUTE", requesterId: "admin", partnerId: "t08",
    partnerAgreed: true, sourceCell: korCell,
  }, false);
  assert.equal(approvedWithoutFlag.title, "대강 즉시 반영 완료");

  // 8) STAGING 응답은 instantApply 플래그보다 응답 정본을 우선(미동의·전원 동의 대기 모두 즉시 반영으로 오인하지 않음)
  const stagingOverridesInstant = noticeOf({
    id: "treq-staging-override", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "t06", partnerId: "t08",
    partnerAgreed: false, partnerAgreements: { t08: false }, sourceCell: korCell,
  }, true);
  assert.equal(stagingOverridesInstant.title, "대강 신청 완료");
  assert.match(stagingOverridesInstant.message, /박영어 교사 동의 대기/);

  const stagingAgreedOverridesInstant = noticeOf({
    id: "treq-staging-agreed-override", status: "STAGING", requestType: "SUBSTITUTE", requesterId: "admin", partnerId: "admin",
    partnerAgreed: true, verifiedParticipantIds: ["t06"], partnerAgreements: { t06: true }, sourceCell: korCell,
  }, true);
  assert.equal(stagingAgreedOverridesInstant.title, "대강 승인 대기 등록 완료");
  assert.match(stagingAgreedOverridesInstant.message, /전원 동의 완료/);

  // 9) 구버전 호환: COMMITTED 상태 및 status 누락/응답 부재 시 instantApply 폴백 유지
  const legacyCommitted = noticeOf({
    id: "treq-legacy-committed", status: "COMMITTED", requestType: "SUBSTITUTE", requesterId: "admin", partnerId: "t08",
    partnerAgreed: true, sourceCell: korCell,
  }, true);
  assert.equal(legacyCommitted.title, "대강 즉시 반영 완료");

  const legacyMissingStatusInstant = noticeOf({ id: "treq-legacy-empty-status" }, true);
  assert.equal(legacyMissingStatusInstant.title, "대강 즉시 반영 완료");

  const nullResponseInstant = noticeOf(null, true);
  assert.equal(nullResponseInstant.title, "대강 즉시 반영 완료");

  const nullResponseStaging = noticeOf(null, false);
  assert.equal(nullResponseStaging.title, "대강 승인 대기 등록 완료");
  assert.match(nullResponseStaging.message, /승인 대기열에 등록/);
});
