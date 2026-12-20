// 빈 교시 보강(MAKEUP_CLASS, makeupMode="") 신청 검증·슬롯 판정·대강 연결·페이로드 생성 유틸리티
// 서버 계약(server/internal/modules/timetable/makeup_slot.go, makeup_link.go, agreement.go)과 동일한 규칙을 따릅니다.

import { collectCellTeacherIds, MAKEUP_REQUEST_TYPE } from "./makeupReplaceUtils.js";
import {
  getEffectiveSubstitutionCredit,
  isSubstitutionCreditTarget,
} from "./substitutionCreditUtils.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FULL_DAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

export const SUBSTITUTION_DEBT_PREFIX = "debt-diffsub-";

// getLocalTodayISO는 브라우저 현지 시간대 기준 오늘 날짜(YYYY-MM-DD)를 반환합니다.
export function getLocalTodayISO(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// getDefaultMakeupWeekdayISO는 선호 주차 시작일 또는 오늘 날짜 기준으로 가장 가까운 평일(YYYY-MM-DD)을 반환합니다.
export function getDefaultMakeupWeekdayISO(preferredWeekStart = "", now = new Date()) {
  const today = now instanceof Date ? now : new Date(now);
  const wd = today.getDay();
  const base =
    preferredWeekStart && DATE_RE.test(preferredWeekStart)
      ? preferredWeekStart
      : getLocalTodayISO(today);
  if (getWeekdayFromISO(base) > 0) return base;
  const d = new Date(today);
  d.setDate(d.getDate() + (wd === 0 ? 1 : wd === 6 ? 2 : 0));
  return getLocalTodayISO(d);
}

// isPastDateISO는 YYYY-MM-DD 날짜가 기준일(기본: 오늘)보다 지난 날짜인지 판별합니다.
export function isPastDateISO(dateStr = "", todayISO = getLocalTodayISO()) {
  const d = String(dateStr || "").trim();
  const t = String(todayISO || "").trim();
  if (!DATE_RE.test(d) || !DATE_RE.test(t)) return false;
  return d < t;
}

// getWeekdayFromISO는 YYYY-MM-DD 날짜의 요일(월=1..금=5)을 반환하며, 주말이나 잘못된 형식은 0을 반환합니다.
export function getWeekdayFromISO(dateStr = "") {
  const s = String(dateStr || "").trim();
  if (!DATE_RE.test(s)) return 0;
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 0;
  const wd = d.getDay();
  return wd >= 1 && wd <= 5 ? wd : 0;
}

// getWeekdayLabelFromISO는 YYYY-MM-DD 날짜의 한글 요일(일~토)을 반환하며, 잘못된 형식은 빈 문자열을 반환합니다.
export function getWeekdayLabelFromISO(dateStr = "") {
  const s = String(dateStr || "").trim();
  if (!DATE_RE.test(s)) return "";
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return FULL_DAY_LABELS[d.getDay()] || "";
}

// extractResolvedSubstitutionIds는 GET /api/timetable/ledger 응답의 debts 목록에서
// 수동 보충완료(status="RESOLVED") 표시된 시수 미인정 대강 ID 목록을 추출합니다.
// 서버 계약(makeup_slot.go, ledger.go): 결손 ID는 "debt-diffsub-<대강요청ID>" 형식입니다.
export function extractResolvedSubstitutionIds(debts = []) {
  const ids = [];
  const seen = new Set();
  (debts || []).forEach((item) => {
    if (!item || String(item.status || "").trim().toUpperCase() !== "RESOLVED") return;
    const rawId = String(item.id || "").trim();
    if (!rawId.startsWith(SUBSTITUTION_DEBT_PREFIX)) return;
    const subId = rawId.slice(SUBSTITUTION_DEBT_PREFIX.length).trim();
    if (subId && !seen.has(subId)) {
      seen.add(subId);
      ids.push(subId);
    }
  });
  return ids;
}

// getEmptyMakeupWeekGate는 선택한 날짜의 주차 시간표 로딩·실패 상태를 검사해
// 이전 주나 정규 시간표로 폴백해 빈 교시를 오판하는 것을 막습니다.
export function getEmptyMakeupWeekGate({
  targetDate = "",
  targetMonday = "",
  weekLoadState = null,
} = {}) {
  if (getWeekdayFromISO(targetDate) === 0 || !String(targetMonday || "").trim()) {
    return {
      ready: false,
      reason: "INVALID_DATE",
      message: "평일(월~금) 날짜를 선택하면 해당 주차의 실제 시간표를 확인합니다.",
    };
  }
  const mon = String(targetMonday).trim();
  const status = weekLoadState?.status || "idle";
  if (status === "error" && weekLoadState?.requestedMonday === mon) {
    return {
      ready: false,
      reason: "ERROR",
      message:
        weekLoadState?.error ||
        "선택한 주차의 시간표를 불러오지 못했습니다. 다시 불러온 뒤 신청해 주세요.",
    };
  }
  if (status === "ready" && weekLoadState?.loadedMonday === mon) {
    return { ready: true, reason: "", message: "" };
  }
  return {
    ready: false,
    reason: "LOADING",
    message: "선택한 주차의 실제 시간표를 확인하는 중입니다. 완료 후 신청할 수 있습니다.",
  };
}

// resolveEmptyMakeupSubject는 교사 목록이 늦게 로드되거나 보강 교사를 바꿀 때
// 사용자가 직접 입력한 과목은 보존하고, 미입력 상태일 때만 교사의 담당 과목 기본값을 채웁니다.
export function resolveEmptyMakeupSubject({
  currentSubject = "",
  teacherSubject = "",
  userEdited = false,
  teacherChanged = false,
} = {}) {
  if (userEdited) return String(currentSubject ?? "");
  const nextSubj = String(teacherSubject || "").trim();
  if (teacherChanged) return nextSubj;
  if (!String(currentSubject || "").trim() && nextSubj) return nextSubj;
  return String(currentSubject ?? "");
}

// evaluateEmptyMakeupSlots는 해당 주차의 실제 시간표 셀(weekCells)을 기준으로
// 선택한 일자·학급·보강 교사의 교시별 빈 교시 보강 가능 상태를 계산합니다.
export function evaluateEmptyMakeupSlots({
  weekCells = [],
  targetDate = "",
  className = "",
  teacherId = "",
  maxPeriod = 7,
} = {}) {
  const date = String(targetDate || "").trim();
  const cls = String(className || "").trim();
  const tid = String(teacherId || "").trim();
  const wd = getWeekdayFromISO(date);
  const limit = Math.max(1, Math.min(8, Number(maxPeriod) || 7));

  const slots = [];
  for (let period = 1; period <= limit; period += 1) {
    if (!wd) {
      slots.push({
        period,
        status: "WEEKEND",
        label: "주말",
        detail: "평일(월~금) 날짜를 선택해 주세요.",
      });
      continue;
    }

    const dayCells = (weekCells || []).filter((c) => {
      if (!c || Number(c.period) !== period) return false;
      if (c.lessonDate) return c.lessonDate === date;
      return Number(c.dayOfWeek) === wd;
    });

    const classCell = dayCells.find((c) => c.className === cls) || null;
    if (classCell) {
      if (classCell.blockedBy) {
        slots.push({
          period,
          status: "EVENT_BLOCKED",
          label: "행사",
          detail: `${classCell.blockedBy}`,
        });
      } else {
        slots.push({
          period,
          status: "CLASS_BUSY",
          label: "학급 수업",
          detail: `${classCell.subject || "수업"} 있음`,
        });
      }
      continue;
    }

    // 서버 계약(makeup_slot.go:makeupSlotConflict)과 동일하게 보강 교사의 수업이
    // 행사로 막혀(blockedBy) 있어도 공강으로 보지 않고 바쁨 처리합니다.
    const teacherCell =
      tid
        ? dayCells.find((c) => collectCellTeacherIds(c).includes(tid)) || null
        : null;
    if (teacherCell) {
      const blockedNote = teacherCell.blockedBy ? ` (${teacherCell.blockedBy})` : "";
      slots.push({
        period,
        status: "TEACHER_BUSY",
        label: teacherCell.blockedBy ? "교사 행사·수업" : "교사 수업",
        detail: `${teacherCell.className}반 ${teacherCell.subject || "수업"}${blockedNote}`.trim(),
      });
      continue;
    }

    slots.push({
      period,
      status: "AVAILABLE",
      label: "빈 교시",
      detail: "학급 빈 교시 · 보강 교사 공강",
    });
  }
  return slots;
}

// findLinkableSubstitutions는 빈 교시 보강에 연결할 수 있는 시수 미인정 승인 대강 목록을 반환합니다.
// 조건: 승인된 대강 + 같은 학급·과목 + 현재 시수 미인정 + 대기·승인 중인 연결 보강 없음 + 수동 보충완료 미표시.
export function findLinkableSubstitutions({
  requests = [],
  className = "",
  subject = "",
  teachersMap = {},
  crossSubjectSubCredit = false,
  resolvedSubstitutionIds = [],
} = {}) {
  const cls = String(className || "").trim();
  const subj = String(subject || "").trim();
  if (!cls || !subj) return [];

  const resolvedSet = new Set(
    (resolvedSubstitutionIds || []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  const activeLinkedSubIds = new Set();
  (requests || []).forEach((rq) => {
    if (!rq || String(rq.requestType || "").trim().toUpperCase() !== MAKEUP_REQUEST_TYPE) return;
    if (rq.status !== "STAGING" && rq.status !== "APPROVED") return;
    const subId = String(rq.linkedSubstitutionId || "").trim();
    if (subId) activeLinkedSubIds.add(subId);
  });

  return (requests || []).filter((rq) => {
    if (!rq || rq.status !== "APPROVED") return false;
    if (!isSubstitutionCreditTarget(rq)) return false;
    if (activeLinkedSubIds.has(rq.id)) return false;
    if (resolvedSet.has(rq.id)) return false;
    const srcCls = String(rq.sourceCell?.className || "").trim();
    const srcSubj = String(rq.sourceCell?.subject || "").trim();
    if (srcCls !== cls || srcSubj !== subj) return false;
    return !getEffectiveSubstitutionCredit(rq, teachersMap, crossSubjectSubCredit);
  });
}

// validateEmptyMakeupInput은 빈 교시 보강 신청 전 필수 입력값과 평일 날짜 여부를 검사합니다.
export function validateEmptyMakeupInput({
  targetDate = "",
  className = "",
  period = 0,
  subject = "",
  teacherId = "",
} = {}) {
  const date = String(targetDate || "").trim();
  if (!DATE_RE.test(date)) {
    return { valid: false, error: "보강 날짜를 YYYY-MM-DD 형식으로 선택해 주세요." };
  }
  if (getWeekdayFromISO(date) === 0) {
    return { valid: false, error: "빈 교시 보강은 평일(월~금) 날짜에만 신청할 수 있습니다." };
  }
  if (!String(className || "").trim()) {
    return { valid: false, error: "대상 학급을 선택해 주세요." };
  }
  const p = Number(period);
  if (!Number.isInteger(p) || p < 1 || p > 8) {
    return { valid: false, error: "보강 교시(1~8교시)를 선택해 주세요." };
  }
  if (!String(subject || "").trim()) {
    return { valid: false, error: "보강 과목명을 입력해 주세요." };
  }
  if (!String(teacherId || "").trim()) {
    return { valid: false, error: "보강 교사를 선택해 주세요." };
  }
  return { valid: true, error: "" };
}

// getEmptyMakeupAgreementState는 빈 교시 보강 등록 후 동의 상태를 반환합니다.
export function getEmptyMakeupAgreementState({
  isAdmin = false,
  instantApply = false,
  requesterId = "",
  teacherId = "",
} = {}) {
  if (isAdmin && instantApply) {
    return {
      tone: "green",
      badge: "일과계 즉시 반영",
      summary: "승인 대기를 생략하고 해당 주 시간표에 바로 반영합니다.",
    };
  }
  const reqId = String(requesterId || "").trim();
  const tid = String(teacherId || "").trim();
  if (reqId && tid && reqId === tid) {
    return {
      tone: "blue",
      badge: "본인 보강 신청",
      summary: "별도 상대 동의 없이 일과계 승인 대기열로 등록됩니다.",
    };
  }
  return {
    tone: "amber",
    badge: "보강 교사 동의 대기",
    summary: "등록 후 지정한 보강 교사가 직접 동의해야 일반 승인됩니다.",
  };
}

// buildEmptyMakeupSubmitPayload는 POST /api/timetable/requests 용 빈 교시 보강 요청 본문을 생성합니다.
export function buildEmptyMakeupSubmitPayload({
  targetDate = "",
  className = "",
  period = 7,
  subject = "",
  room = "",
  teacherId = "",
  reason = "",
  linkedSubstitutionId = "",
  user = null,
  teachersMap = {},
  isAdmin = false,
  instantApply = false,
} = {}) {
  const date = String(targetDate || "").trim();
  const cls = String(className || "").trim();
  const subj = String(subject || "").trim();
  const tid = String(teacherId || "").trim();
  const wd = getWeekdayFromISO(date);
  const gradeNum = Number(cls.split("-")[0]) || 0;
  const instant = Boolean(isAdmin && instantApply);
  const requesterId = String(user?.id || "").trim();
  const requesterName = String(user?.name || "").trim();
  const teacherName = teachersMap[tid]?.name || tid;
  const linkedSub = String(linkedSubstitutionId || "").trim();
  const isSelf = Boolean(requesterId && tid && requesterId === tid);

  return {
    requestType: MAKEUP_REQUEST_TYPE,
    makeupMode: "",
    scope: "DATE_ONLY",
    sourceDate: date,
    targetDate: date,
    requesterId,
    requesterName,
    partnerId: tid,
    partnerName: teacherName,
    partnerAgreed: instant || isSelf,
    autoApprove: instant,
    targetCell: {
      className: cls,
      grade: gradeNum,
      dayOfWeek: wd,
      period: Number(period),
      subject: subj,
      teacherId: tid,
      room: String(room || "").trim(),
    },
    ...(linkedSub ? { linkedSubstitutionId: linkedSub } : {}),
    reason: String(reason || "").trim() || "빈 교시 보강",
  };
}
