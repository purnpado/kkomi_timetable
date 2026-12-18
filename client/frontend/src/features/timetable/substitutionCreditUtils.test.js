import test from "node:test";
import assert from "node:assert/strict";
import {
  autoSameSubjectSubstitution,
  canViewSubstitutionCredit,
  CREDIT_MODE_CREDIT,
  CREDIT_MODE_DEFAULT,
  CREDIT_MODE_NO_CREDIT,
  CREDIT_STAGE_APPROVAL,
  CREDIT_STAGE_CHANGE,
  getDefaultSubstitutionCredit,
  getOriginalTeacherId,
  isSubstitutionCreditTarget,
  validateSubstitutionCreditInput,
} from "./substitutionCreditUtils.js";

test("대강 시수 인정 대상 판별은 대강류 유형과 대강 교사 지정 여부를 함께 확인한다", () => {
  assert.equal(isSubstitutionCreditTarget({ requestType: "SUBSTITUTE", partnerId: "t2" }), true);
  assert.equal(isSubstitutionCreditTarget({ requestType: "ABSENCE_SUBSTITUTE", partnerId: "t2" }), true);
  assert.equal(isSubstitutionCreditTarget({ requestType: "EXTERNAL_TRIP", partnerId: "t2" }), true);
  assert.equal(isSubstitutionCreditTarget({ requestType: "EVENT_TRIP", partnerId: "t2" }), true);
  assert.equal(isSubstitutionCreditTarget({ requestType: "SUBSTITUTE", partnerId: "" }), false);
  assert.equal(isSubstitutionCreditTarget({ requestType: "SWAP", partnerId: "t2" }), false);
});

test("열람 권한은 일과계 담당자, 원수업 교사, 대강 교사에게만 허용된다", () => {
  const proxyReq = {
    requestType: "SUBSTITUTE",
    requesterId: "admin-1",
    partnerId: "t-sub",
    sourceCell: { teacherId: "t-orig", subject: "수학" },
  };
  assert.equal(getOriginalTeacherId(proxyReq), "t-orig");
  assert.equal(canViewSubstitutionCredit(proxyReq, { id: "other" }, true), true);
  assert.equal(canViewSubstitutionCredit(proxyReq, { id: "t-orig" }, false), true);
  assert.equal(canViewSubstitutionCredit(proxyReq, { id: "t-sub" }, false), true);
  assert.equal(canViewSubstitutionCredit(proxyReq, { id: "t-third" }, false), false);
  // 대리 신청자라도 관리자가 아니고 원수업·대강 교사가 아니면 열람 불가
  assert.equal(canViewSubstitutionCredit(proxyReq, { id: "admin-1" }, false), false);
});

test("동교과·타교과 기본 판정이 학교 설정 및 겸임 과목과 일치한다", () => {
  const teachersMap = {
    tMath: { id: "tMath", subject: "수학", subSubjects: [] },
    tEng: { id: "tEng", subject: "영어", subSubjects: ["독서"] },
  };
  const sameReq = { partnerId: "tMath", sourceCell: { subject: "수학" }, targetCell: { subject: "수학" } };
  const diffReq = { partnerId: "tEng", sourceCell: { subject: "수학" }, targetCell: { subject: "수학" } };
  const subSubjReq = { partnerId: "tEng", sourceCell: { subject: "독서" }, targetCell: { subject: "독서" } };

  assert.equal(autoSameSubjectSubstitution(sameReq, teachersMap), true);
  assert.equal(autoSameSubjectSubstitution(diffReq, teachersMap), false);
  assert.equal(autoSameSubjectSubstitution(subSubjReq, teachersMap), true);

  assert.equal(getDefaultSubstitutionCredit(diffReq, teachersMap, false), false);
  assert.equal(getDefaultSubstitutionCredit(diffReq, teachersMap, true), true);
});

test("승인 판정 검증: 기본 기준과 다르면 사유 필수, 200자 초과 차단", () => {
  const okDefault = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_DEFAULT,
    reason: "",
    defaultCredited: false,
    stage: CREDIT_STAGE_APPROVAL,
  });
  assert.equal(okDefault.valid, true);
  assert.equal(okDefault.overridden, false);

  const missingReason = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_CREDIT,
    reason: "   ",
    defaultCredited: false,
    stage: CREDIT_STAGE_APPROVAL,
  });
  assert.equal(missingReason.valid, false);
  assert.equal(missingReason.overridden, true);

  const okOverride = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_CREDIT,
    reason: "학습지 제공 자율학습",
    defaultCredited: false,
    stage: CREDIT_STAGE_APPROVAL,
  });
  assert.equal(okOverride.valid, true);
  assert.equal(okOverride.credited, true);

  const tooLong = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_CREDIT,
    reason: "가".repeat(201),
    defaultCredited: false,
    stage: CREDIT_STAGE_APPROVAL,
  });
  assert.equal(tooLong.valid, false);
});

test("사후 변경 검증: 동일 판정 차단 및 기본 기준 복원 시에도 사유 필수", () => {
  const sameChoice = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_CREDIT,
    reason: "사유 있음",
    defaultCredited: false,
    stage: CREDIT_STAGE_CHANGE,
    currentMode: CREDIT_MODE_CREDIT,
    currentCredited: true,
  });
  assert.equal(sameChoice.valid, false);

  const revertNoReason = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_DEFAULT,
    reason: "",
    defaultCredited: false,
    stage: CREDIT_STAGE_CHANGE,
    currentMode: CREDIT_MODE_CREDIT,
    currentCredited: true,
  });
  assert.equal(revertNoReason.valid, false);

  const revertWithReason = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_DEFAULT,
    reason: "단순 자습 확인으로 학교 기본 기준 복원",
    defaultCredited: false,
    stage: CREDIT_STAGE_CHANGE,
    currentMode: CREDIT_MODE_CREDIT,
    currentCredited: true,
  });
  assert.equal(revertWithReason.valid, true);
  assert.equal(revertWithReason.credited, false);

  const flipToNoCredit = validateSubstitutionCreditInput({
    mode: CREDIT_MODE_NO_CREDIT,
    reason: "자습 감독만 진행",
    defaultCredited: true,
    stage: CREDIT_STAGE_CHANGE,
    currentMode: CREDIT_MODE_DEFAULT,
    currentCredited: true,
  });
  assert.equal(flipToNoCredit.valid, true);
  assert.equal(flipToNoCredit.credited, false);
});
