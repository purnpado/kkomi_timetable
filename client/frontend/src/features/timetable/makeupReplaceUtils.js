// 수업 대체형 보강(MAKEUP_CLASS + makeupMode=REPLACE_LESSON) 공통 유틸리티
// 서버 계약(pkg/protocol/models_makeup_replace.go, server/internal/modules/timetable/makeup_replace*.go)을 따릅니다.

export const MAKEUP_REQUEST_TYPE = "MAKEUP_CLASS";
export const MAKEUP_MODE_REPLACE_LESSON = "REPLACE_LESSON";
export const MAKEUP_SURPLUS_BASIS_MANUAL = "MANUAL";
export const MAX_CANDIDATE_RANGE_DAYS = 62;

export const DONOR_SURPLUS_NOTE_CHIPS = [
  "학기 말 예상 시수 여유 확인",
  "담당 교사 진도 여유 확인",
  "교육과정 기준 시수 초과분 활용",
];

// isMakeupRequest는 빈 교시 보강과 수업 대체형 보강을 포함한 보강(MAKEUP_CLASS) 요청인지 판별합니다.
export function isMakeupRequest(req) {
  if (!req) return false;
  return String(req.requestType || "").trim().toUpperCase() === MAKEUP_REQUEST_TYPE;
}

// isMakeupReplaceRequest는 원수업을 보강 과목으로 대체하는 수업 대체형 보강 요청인지 판별합니다.
export function isMakeupReplaceRequest(req) {
  if (!isMakeupRequest(req)) return false;
  return String(req.makeupMode || "").trim().toUpperCase() === MAKEUP_MODE_REPLACE_LESSON;
}

// isEmptyPeriodMakeupRequest는 원수업을 대체하지 않는 일반 빈 교시 보강(MAKEUP_CLASS, 재편성 제외)인지 판별합니다.
export function isEmptyPeriodMakeupRequest(req) {
  if (!isMakeupRequest(req)) return false;
  if (isMakeupReplaceRequest(req)) return false;
  if (String(req.reschedulesMakeupId || "").trim()) return false;
  return true;
}

// buildHeldMakeupIdSet은 원장 응답의 heldMakeupIds 배열을 조회용 Set으로 변환합니다.
export function buildHeldMakeupIdSet(heldMakeupIds = []) {
  const set = new Set();
  if (!Array.isArray(heldMakeupIds)) return set;
  for (const raw of heldMakeupIds) {
    const id = String(raw || "").trim();
    if (id) set.add(id);
  }
  return set;
}

// isHeldMakeupRequest는 승인된 보강 요청이 실제 주차 시간표에 적용되지 못한 보류 항목인지 판별합니다.
export function isHeldMakeupRequest(req, heldIdSet) {
  if (!isMakeupRequest(req)) return false;
  if (String(req.status || "").trim().toUpperCase() !== "APPROVED") return false;
  const id = String(req.id || "").trim();
  if (!id) return false;
  if (heldIdSet instanceof Set) return heldIdSet.has(id);
  if (Array.isArray(heldIdSet)) return buildHeldMakeupIdSet(heldIdSet).has(id);
  return false;
}

// getApprovedMakeupApplicationMeta는 승인된 보강 요청의 실제 시간표 적용 상태(보류/예정/일자 경과)를 반환합니다.
export function getApprovedMakeupApplicationMeta(req, heldIdSet, todayISO = "") {
  if (isHeldMakeupRequest(req, heldIdSet)) {
    return {
      state: "HELD",
      held: true,
      label: "적용 보류 (미반영)",
      shortLabel: "적용 보류",
      tone: "red",
      detail: "정규 시간표 변경·행사 확정 등으로 실제 주차 시간표에 들어가지 못해 원장 집계에서 제외되었습니다.",
    };
  }
  const targetDate = String(req?.targetDate || req?.sourceDate || "").trim();
  const today = String(todayISO || "").trim() || new Date().toISOString().slice(0, 10);
  if (targetDate && targetDate < today) {
    return {
      state: "DONE",
      held: false,
      label: "적용됨 (일자 경과)",
      shortLabel: "실시",
      tone: "green",
      detail: "실제 주차 시간표에 반영된 보강입니다.",
    };
  }
  return {
    state: "PLANNED",
    held: false,
    label: "적용 예정",
    shortLabel: "예정",
    tone: "blue",
    detail: "실제 주차 시간표에 반영 예정인 보강입니다.",
  };
}

// resolveHeldMakeupItems는 원장의 heldMakeupIds를 요청 목록과 매칭해 표시용 항목 배열로 변환합니다.
export function resolveHeldMakeupItems(heldMakeupIds = [], requests = []) {
  const reqMap = new Map();
  for (const r of requests || []) {
    const id = String(r?.id || "").trim();
    if (id) reqMap.set(id, r);
  }
  const seen = new Set();
  const items = [];
  for (const raw of heldMakeupIds || []) {
    const id = String(raw || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const req = reqMap.get(id) || null;
    items.push({
      id,
      request: req,
      isReplace: Boolean(req && isMakeupReplaceRequest(req)),
    });
  }
  return items;
}

// summarizeHeldMakeups는 학기 원장 응답에서 보류 보강 건수와 ID 목록을 집계합니다.
export function summarizeHeldMakeups(report) {
  const summary = report?.summary || {};
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  const heldIds = Array.isArray(report?.heldMakeupIds)
    ? report.heldMakeupIds.map((id) => String(id || "").trim()).filter(Boolean)
    : [];
  const summaryCount = Math.max(0, Number(summary.makeupHeldCount || 0));
  const rowHeldTotal = rows.reduce((acc, r) => acc + Math.max(0, Number(r?.heldMakeupHours || 0)), 0);
  const heldCount = Math.max(summaryCount, heldIds.length, rowHeldTotal);
  return {
    heldIds,
    heldCount,
    rowHeldTotal,
    hasHeld: heldCount > 0,
  };
}

// collectCellTeacherIds는 수업 셀의 주담당 교사와 협력 교사 ID를 중복 없이 반환합니다.
export function collectCellTeacherIds(cell) {
  if (!cell) return [];
  const seen = new Set();
  const out = [];
  const add = (id) => {
    const trimmed = String(id || "").trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  add(cell.teacherId);
  add(cell.coTeacherId);
  if (Array.isArray(cell.coTeacherIds)) {
    cell.coTeacherIds.forEach(add);
  }
  return out;
}

// getMakeupReplaceParticipantIds는 수업 대체형 보강에서 신청자 본인을 제외한 동의 대상 교사 ID 목록을 반환합니다.
export function getMakeupReplaceParticipantIds(req) {
  if (!isMakeupReplaceRequest(req)) return [];
  const reqId = String(req.requesterId || "").trim();
  const seen = new Set();
  const out = [];
  const add = (id) => {
    const trimmed = String(id || "").trim();
    if (!trimmed || trimmed === reqId || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  add(req.partnerId);
  collectCellTeacherIds(req.targetCell).forEach(add);
  collectCellTeacherIds(req.sourceCell).forEach(add);
  return out;
}

// parseISODateUTC는 YYYY-MM-DD 문자열을 UTC 자정 타임스탬프로 변환합니다. 형식이 잘못되면 NaN을 반환합니다.
function parseISODateUTC(str) {
  const s = String(str || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return Number.NaN;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return Number.NaN;
  }
  return dt.getTime();
}

// validateCandidateQuery는 수업 대체형 보강 후보 조회 조건을 서버 규칙(최대 62일)과 동일하게 검증합니다.
export function validateCandidateQuery({ teacherId, className, from, to }) {
  if (!String(teacherId || "").trim()) {
    return { valid: false, error: "보강 교사를 선택해 주세요." };
  }
  if (!String(className || "").trim()) {
    return { valid: false, error: "대상 학급을 선택해 주세요." };
  }
  const fromMs = parseISODateUTC(from);
  if (Number.isNaN(fromMs)) {
    return { valid: false, error: "조회 시작일(YYYY-MM-DD)을 올바르게 입력해 주세요." };
  }
  const toMs = parseISODateUTC(to);
  if (Number.isNaN(toMs)) {
    return { valid: false, error: "조회 종료일(YYYY-MM-DD)을 올바르게 입력해 주세요." };
  }
  const diffDays = Math.round((toMs - fromMs) / 86400000);
  if (diffDays < 0 || diffDays > MAX_CANDIDATE_RANGE_DAYS) {
    return {
      valid: false,
      error: `후보 조회 기간은 시작일부터 최대 ${MAX_CANDIDATE_RANGE_DAYS}일까지 선택할 수 있습니다.`,
    };
  }
  return { valid: true, error: "" };
}

// buildCandidateQueryString은 GET /api/timetable/makeup-replace-candidates 쿼리 문자열을 생성합니다.
export function buildCandidateQueryString({ teacherId, className, subject, from, to }) {
  const params = new URLSearchParams();
  if (String(teacherId || "").trim()) params.set("teacherId", String(teacherId).trim());
  if (String(className || "").trim()) params.set("className", String(className).trim());
  if (String(subject || "").trim()) params.set("subject", String(subject).trim());
  if (String(from || "").trim()) params.set("from", String(from).trim());
  if (String(to || "").trim()) params.set("to", String(to).trim());
  return params.toString();
}

// validateDonorSurplusInput은 수업 대체형 보강 승인·즉시 반영 시 일과계의 여유 시수 수동 확인 입력을 검증합니다.
export function validateDonorSurplusInput({ confirmed, note }) {
  if (!confirmed) {
    return {
      valid: false,
      error: "내어주는 과목의 여유 시수는 자동 계산되지 않습니다. 확인 체크 후 진행해 주세요.",
    };
  }
  if (!String(note || "").trim()) {
    return {
      valid: false,
      error: "내어주는 과목의 여유 시수 확인 근거 메모를 필수로 입력해 주세요.",
    };
  }
  return { valid: true, error: "" };
}

// canSubmitMakeupReplaceCandidate는 현재 사용자가 해당 후보를 신청할 수 있는지(일과계 또는 보강·내어주는 교사 본인) 판별합니다.
export function canSubmitMakeupReplaceCandidate({ candidate, makeupTeacherId, userId, isAdmin }) {
  if (isAdmin) return true;
  const uid = String(userId || "").trim();
  if (!uid) return false;
  if (String(makeupTeacherId || "").trim() === uid) return true;
  const donors = Array.isArray(candidate?.donorTeacherIds)
    ? candidate.donorTeacherIds
    : collectCellTeacherIds(candidate?.lesson);
  return donors.includes(uid);
}

// buildMakeupReplaceSubmitPayload는 POST /api/timetable/requests 요청 본문을 서버 계약에 맞게 조립합니다.
export function buildMakeupReplaceSubmitPayload({
  candidate,
  makeupTeacherId,
  subject,
  room = "",
  reason = "",
  requesterId = "",
  requesterName = "",
  isAdmin = false,
  instantApply = false,
  donorSurplusConfirmed = false,
  donorSurplusNote = "",
}) {
  const lesson = candidate?.lesson || {};
  const trimmedSubject = String(subject || "").trim();
  const trimmedRoom = String(room || "").trim();
  const trimmedReason = String(reason || "").trim() || "보강 시수 확보";
  const instant = Boolean(isAdmin && instantApply);

  const targetCell = {
    className: candidate?.className || lesson.className || "",
    grade: lesson.grade || 0,
    dayOfWeek: candidate?.dayOfWeek || lesson.dayOfWeek || 0,
    period: candidate?.period || lesson.period || 0,
    subject: trimmedSubject,
    teacherId: String(makeupTeacherId || "").trim(),
    ...(trimmedRoom ? { room: trimmedRoom } : {}),
  };

  const payload = {
    requestType: MAKEUP_REQUEST_TYPE,
    makeupMode: MAKEUP_MODE_REPLACE_LESSON,
    scope: "DATE_ONLY",
    sourceDate: candidate?.date || "",
    targetDate: candidate?.date || "",
    sourceCell: lesson,
    targetCell,
    reason: trimmedReason,
  };

  if (isAdmin && requesterId) {
    payload.requesterId = requesterId;
    payload.requesterName = requesterName || requesterId;
  }

  if (instant) {
    payload.autoApprove = true;
    payload.partnerAgreed = true;
    payload.donorSurplusConfirmed = Boolean(donorSurplusConfirmed);
    payload.donorSurplusNote = String(donorSurplusNote || "").trim();
  }

  return payload;
}

// formatTeacherNames는 교사 ID 배열을 teachersMap 기준 이름 문자열로 변환합니다.
export function formatTeacherNames(ids = [], teachersMap = {}, fallback = "-") {
  const names = (ids || [])
    .map((id) => teachersMap[id]?.name || id)
    .filter(Boolean);
  return names.length > 0 ? names.join("·") : fallback;
}

// formatMakeupReplaceSummary는 수업 대체형 보강 요청의 핵심 변경 전·후 정보를 반환합니다.
export function formatMakeupReplaceSummary(req, teachersMap = {}) {
  const src = req?.sourceCell || {};
  const tgt = req?.targetCell || {};
  const donorIds = collectCellTeacherIds(src);
  const makeupIds = collectCellTeacherIds(tgt);
  return {
    date: req?.targetDate || req?.sourceDate || "",
    dayOfWeek: tgt.dayOfWeek || src.dayOfWeek || 0,
    period: tgt.period || src.period || 0,
    className: tgt.className || src.className || "",
    donorSubject: src.subject || "-",
    donorTeacherNames: formatTeacherNames(donorIds, teachersMap, req?.partnerName || "-"),
    makeupSubject: tgt.subject || "-",
    makeupTeacherNames: formatTeacherNames(makeupIds, teachersMap, "-"),
    room: tgt.room || src.room || "-",
  };
}

// formatEmptyMakeupSummary는 빈 교시 보강(MAKEUP_CLASS) 요청의 날짜·학급·교시·과목·보강 교사 정보를 targetCell 기준으로 반환합니다.
export function formatEmptyMakeupSummary(req, teachersMap = {}) {
  const tgt = req?.targetCell || {};
  const src = req?.sourceCell || {};
  const date = String(req?.targetDate || req?.sourceDate || "").trim();
  const parsedMs = parseISODateUTC(date);
  const isoDay = Number.isNaN(parsedMs) ? 0 : new Date(parsedMs).getUTCDay();
  const makeupIds = collectCellTeacherIds(tgt);
  const partnerId = String(req?.partnerId || "").trim();
  const fallbackTeacher =
    String(req?.partnerName || "").trim() ||
    (partnerId ? teachersMap[partnerId]?.name || partnerId : "") ||
    String(req?.requesterName || "").trim() ||
    "-";
  return {
    date,
    dayOfWeek: Number(tgt.dayOfWeek || src.dayOfWeek || isoDay || 0),
    period: Number(tgt.period || src.period || 0),
    className: String(tgt.className || src.className || "").trim(),
    subject: String(tgt.subject || src.subject || "").trim() || "-",
    makeupTeacherNames: formatTeacherNames(makeupIds, teachersMap, fallbackTeacher),
    room: String(tgt.room || src.room || "").trim() || "-",
  };
}
