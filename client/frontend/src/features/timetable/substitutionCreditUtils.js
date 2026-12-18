// 대강 건별 시수 인정 판정·사후 변경·권한별 열람 유틸리티
// 서버 계약(pkg/protocol/models_substitution.go, server/internal/modules/timetable/substitution_credit.go)과 동일한 규칙을 따릅니다.

export const CREDIT_MODE_DEFAULT = "DEFAULT";
export const CREDIT_MODE_CREDIT = "CREDIT";
export const CREDIT_MODE_NO_CREDIT = "NO_CREDIT";

export const CREDIT_STAGE_APPROVAL = "APPROVAL";
export const CREDIT_STAGE_CHANGE = "CHANGE";
export const CREDIT_STAGE_POLICY = "POLICY";

export const MAX_CREDIT_REASON_RUNES = 200;

export const SUBSTITUTION_REQUEST_TYPES = new Set([
  "SUBSTITUTE",
  "ABSENCE_SUBSTITUTE",
  "EXTERNAL_TRIP",
  "EVENT_TRIP",
]);

export const CREDIT_REASON_CHIPS_APPROVAL = [
  "학습지 제공 자율학습",
  "원교과 교사 자료 연계 수업",
  "단순 감독·자습(시수 미인정)",
];

export const CREDIT_REASON_CHIPS_CHANGE = [
  "학습지 제공 자율학습 확인",
  "실제 교과 수업 진행 확인",
  "단순 자습으로 확인되어 미인정 정정",
  "학교 기본 기준으로 복원",
];

const REQUEST_TYPE_LABELS = {
  SUBSTITUTE: "대강(보강)",
  ABSENCE_SUBSTITUTE: "결근 대강",
  EXTERNAL_TRIP: "외부감독 대강",
  EVENT_TRIP: "행사출장 대강",
};

// isSubstitutionCreditTarget은 대강 교사가 지정된 시수 인정 판정 대상인지 판별합니다.
export function isSubstitutionCreditTarget(req) {
  if (!req) return false;
  const type = String(req.requestType || "").trim();
  const partnerId = String(req.partnerId || "").trim();
  return SUBSTITUTION_REQUEST_TYPES.has(type) && partnerId.length > 0;
}

// getOriginalTeacherId는 대리 신청자가 아닌 원수업 교사 ID를 반환합니다.
export function getOriginalTeacherId(req) {
  const srcId = String(req?.sourceCell?.teacherId || "").trim();
  if (srcId) return srcId;
  return String(req?.requesterId || "").trim();
}

// canViewSubstitutionCredit은 일과계 담당자, 원수업 교사, 대강 교사에게만 열람을 허용합니다.
export function canViewSubstitutionCredit(req, user, isAdmin) {
  if (!req) return false;
  if (isAdmin) return true;
  const actorId = String(user?.id || "").trim();
  if (!actorId) return false;
  return actorId === getOriginalTeacherId(req) || actorId === String(req.partnerId || "").trim();
}

// getViewerRoleLabel은 현재 사용자가 해당 대강 건에서 맡은 역할을 반환합니다.
export function getViewerRoleLabel(req, user, isAdmin) {
  const actorId = String(user?.id || "").trim();
  const roles = [];
  if (actorId && actorId === getOriginalTeacherId(req)) roles.push("원수업 교사");
  if (actorId && actorId === String(req?.partnerId || "").trim()) roles.push("대강 교사");
  if (roles.length === 0 && isAdmin) roles.push("일과계 담당자");
  return roles.join(" · ");
}

// autoSameSubjectSubstitution은 서버의 과목 비교 로직과 동일하게 동교과 대강 여부를 판별합니다.
export function autoSameSubjectSubstitution(req, teachersMap = {}) {
  const srcSubj = String(req?.sourceCell?.subject || "").trim();
  if (!srcSubj) return true;
  const tgtSubj = String(req?.targetCell?.subject || "").trim();
  if (tgtSubj && tgtSubj !== srcSubj) return false;
  const partner = teachersMap[req?.partnerId];
  if (!partner) {
    return !tgtSubj || tgtSubj === srcSubj;
  }
  const candidates = [partner.subject, ...(Array.isArray(partner.subSubjects) ? partner.subSubjects : [])];
  for (const cand of candidates) {
    const c = String(cand || "").trim();
    if (c && (c === srcSubj || c.includes(srcSubj) || srcSubj.includes(c))) {
      return true;
    }
  }
  return false;
}

// getDefaultSubstitutionCredit은 학교 기본 정책(동교과 인정, 타교과는 학교 설정) 결과를 반환합니다.
export function getDefaultSubstitutionCredit(req, teachersMap = {}, crossSubjectSubCredit = false) {
  return Boolean(crossSubjectSubCredit) || autoSameSubjectSubstitution(req, teachersMap);
}

// getSubstitutionCreditMode는 요청 객체에서 현재 시수 인정 방식(DEFAULT/CREDIT/NO_CREDIT)을 추출합니다.
export function getSubstitutionCreditMode(req) {
  const decisionMode = String(req?.creditDecision?.mode || "").trim().toUpperCase();
  if (
    decisionMode === CREDIT_MODE_DEFAULT ||
    decisionMode === CREDIT_MODE_CREDIT ||
    decisionMode === CREDIT_MODE_NO_CREDIT
  ) {
    return decisionMode;
  }
  if (req?.sameSubjectSub === true) return CREDIT_MODE_CREDIT;
  if (req?.sameSubjectSub === false) return CREDIT_MODE_NO_CREDIT;
  return CREDIT_MODE_DEFAULT;
}

// getEffectiveSubstitutionCredit은 건별 판정 또는 학교 기본 정책을 적용한 실제 인정 여부를 반환합니다.
export function getEffectiveSubstitutionCredit(req, teachersMap = {}, crossSubjectSubCredit = false) {
  if (req?.creditDecision && typeof req.creditDecision.credited === "boolean") {
    return req.creditDecision.credited;
  }
  if (typeof req?.sameSubjectSub === "boolean") {
    return req.sameSubjectSub;
  }
  return getDefaultSubstitutionCredit(req, teachersMap, crossSubjectSubCredit);
}

// resolveCreditPreview는 선택한 판정 방식에 따른 최종 인정 여부와 기본 정책 대비 예외 여부를 계산합니다.
export function resolveCreditPreview(mode, defaultCredited) {
  const normalized = String(mode || CREDIT_MODE_DEFAULT).trim().toUpperCase();
  let credited = Boolean(defaultCredited);
  if (normalized === CREDIT_MODE_CREDIT) credited = true;
  else if (normalized === CREDIT_MODE_NO_CREDIT) credited = false;
  return {
    mode: normalized,
    credited,
    defaultCredited: Boolean(defaultCredited),
    overridden: credited !== Boolean(defaultCredited),
  };
}

// countRunes는 Go의 utf8.RuneCountInString과 동일하게 유니코드 코드포인트 기준 글자 수를 셉니다.
export function countRunes(text) {
  return Array.from(String(text || "")).length;
}

// validateSubstitutionCreditInput은 승인 판정 또는 사후 변경 입력의 유효성을 서버 계약에 맞춰 검증합니다.
export function validateSubstitutionCreditInput({
  mode,
  reason,
  defaultCredited,
  stage = CREDIT_STAGE_APPROVAL,
  currentMode = "",
  currentCredited = null,
}) {
  const preview = resolveCreditPreview(mode, defaultCredited);
  const trimmed = String(reason || "").trim();
  const charCount = countRunes(trimmed);
  const isChange = stage === CREDIT_STAGE_CHANGE;
  const reasonRequired = isChange || preview.overridden;

  if (charCount > MAX_CREDIT_REASON_RUNES) {
    return {
      ...preview,
      valid: false,
      reasonRequired,
      charCount,
      error: `사유 메모는 ${MAX_CREDIT_REASON_RUNES}자 이하로 입력해 주세요.`,
    };
  }
  if (isChange && currentMode && preview.mode === currentMode && preview.credited === Boolean(currentCredited)) {
    return {
      ...preview,
      valid: false,
      reasonRequired,
      charCount,
      error: "현재 판정과 달라진 내용이 없습니다. 다른 판정 방식을 선택해 주세요.",
    };
  }
  if (reasonRequired && trimmed.length === 0) {
    return {
      ...preview,
      valid: false,
      reasonRequired,
      charCount,
      error: isChange
        ? "사후 변경 시에는 기본 기준으로 되돌릴 때도 변경 사유 메모가 필수입니다."
        : "학교 기본 기준과 다르게 판정할 때는 사유 메모를 반드시 입력해야 합니다.",
    };
  }
  return {
    ...preview,
    valid: true,
    reasonRequired,
    charCount,
    error: "",
  };
}

export function formatCreditModeLabel(mode) {
  switch (String(mode || "").toUpperCase()) {
    case CREDIT_MODE_CREDIT:
      return "건별 인정";
    case CREDIT_MODE_NO_CREDIT:
      return "건별 미인정";
    case CREDIT_MODE_DEFAULT:
    default:
      return "학교 기본 기준";
  }
}

export function formatCreditedLabel(credited) {
  return credited ? "시수 인정" : "시수 미인정";
}

export function formatCreditStageLabel(stage) {
  const normalized = String(stage || "").toUpperCase();
  if (normalized === CREDIT_STAGE_CHANGE) return "사후 변경";
  if (normalized === CREDIT_STAGE_POLICY) return "기준 변경";
  return "승인 판정";
}

export function formatSubRequestTypeLabel(type) {
  return REQUEST_TYPE_LABELS[String(type || "").toUpperCase()] || "대강";
}
