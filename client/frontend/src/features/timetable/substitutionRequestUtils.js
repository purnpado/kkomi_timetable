// 대강(SUBSTITUTE) 신청 화면의 실제 주차 시간표 셀 검증·선택·라벨 포맷 유틸리티
// 서버 계약(server/internal/modules/timetable/substitution_source_guard.go, multiweek.go)에 맞춰
// 일회성 대강(DATE_ONLY)은 정규 요일이 아니라 선택 날짜의 실제 주차 시간표 셀 ID 기준으로 검증합니다.

import { formatRequestCellTeachers } from "./agreementUiUtils.js";
import { collectCellTeacherIds, formatTeacherNames } from "./makeupReplaceUtils.js";
import {
  getLocalTodayISO,
  getWeekdayFromISO,
  getWeekdayLabelFromISO,
  isPastDateISO,
} from "./emptyMakeupUtils.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_LABELS = ["", "월", "화", "수", "목", "금"];
const EMPTY_MAKEUP_NOTE_TAG = "[시수확보 보충]";
const REPLACE_MAKEUP_NOTE_TAG = "[수업대체 보강]";
const SUBSTITUTED_NOTE_TAG = "[일일보강]";

// isEventBlockedSlot은 확정 행사·휴업일로 수업이 열리지 않는 칸인지 판별합니다.
// 서버 substitution_overlay_guard.go:applySubstitutionOverlay는 BlockedBy != "" 칸을 반영 보류(OverlayHoldSourceBlocked)합니다.
export function isEventBlockedSlot(cell) {
  return Boolean(String(cell?.blockedBy || "").trim());
}

// isApprovedMakeupSlot은 서버 overlay_hold_report.go:isMakeupSlot 계약과 동일하게
// 승인된 보강(빈 교시 추가·수업 대체)으로 채워진 칸인지 판별합니다.
// 서버 commit_tx.go(checkMakeupOverwriteTx·checkOverlayHoldOnApproveTx)는 이 칸의 대강 승인을 409로 거부합니다.
export function isApprovedMakeupSlot(cell) {
  if (!cell) return false;
  const id = String(cell.id || "").trim();
  const note = String(cell.changeNote || "");
  return (
    id.startsWith("makeup-") ||
    note.includes(EMPTY_MAKEUP_NOTE_TAG) ||
    note.includes(REPLACE_MAKEUP_NOTE_TAG)
  );
}

// isAlreadySubstitutedSlot은 주차 시간표에 이미 승인된 일회성 대강이 반영된 칸인지 판별합니다.
// 서버 week_engine.go는 대강 반영 시 ChangeNote에 "[일일보강]"을 기록하고 담당 교사를 대강 교사로 교체합니다.
export function isAlreadySubstitutedSlot(cell) {
  if (!cell) return false;
  return String(cell.changeNote || "").includes(SUBSTITUTED_NOTE_TAG);
}

// getSubstitutionSlotStatus는 실제 주차 시간표 셀의 대강 신청 가능 여부와 안내 문구를 반환합니다.
export function getSubstitutionSlotStatus(cell) {
  if (!cell) {
    return {
      status: "NONE",
      allowed: false,
      needsConfirm: false,
      code: "",
      tone: "gray",
      badge: "",
      title: "",
      message: "",
    };
  }
  if (isEventBlockedSlot(cell)) {
    const blockedBy = String(cell.blockedBy || "").trim();
    return {
      status: "EVENT_BLOCKED",
      allowed: false,
      needsConfirm: false,
      code: "EVENT_BLOCKED",
      tone: "red",
      badge: "행사 막힘",
      title: "확정 행사·휴업일로 막힌 칸은 대강을 신청할 수 없습니다",
      message: `이 교시는 '${blockedBy}' 행사(휴업일)로 수업이 열리지 않아 서버에서 대강이 시간표에 반영되지 않고 보류 처리됩니다. 불필요한 신청·동의를 막기 위해 차단했습니다.`,
    };
  }
  if (isApprovedMakeupSlot(cell)) {
    const isReplace = String(cell.changeNote || "").includes(REPLACE_MAKEUP_NOTE_TAG);
    return {
      status: "MAKEUP_SLOT",
      allowed: false,
      needsConfirm: false,
      code: "MAKEUP_SLOT_BLOCKED",
      tone: "red",
      badge: isReplace ? "수업대체 보강" : "승인 보강",
      title: "승인된 보강 수업 칸은 대강을 신청할 수 없습니다",
      message:
        "승인된 보강 칸을 대강으로 덮어쓰는 변경은 서버 승인 단계에서 충돌(409)로 거부됩니다. 보강을 먼저 취소하거나 일정을 재편성한 뒤 신청해 주세요.",
    };
  }
  if (isAlreadySubstitutedSlot(cell)) {
    const note = String(cell.changeNote || "").trim();
    return {
      status: "ALREADY_SUBSTITUTED",
      allowed: true,
      needsConfirm: true,
      code: "RE_SUBSTITUTE_UNCONFIRMED",
      tone: "amber",
      badge: "이미 대강 반영됨",
      title: "이미 대강이 반영된 칸입니다 (재대강 확인 필요)",
      message: `현재 주차 시간표에 이미 대강(${note})이 반영되어 있습니다. 재대강 신청 시 기존 승인 대강 기록은 자동 취소되지 않으며, 현재 표시된 대강 교사가 원수업 교사(동의 대상)로 처리됩니다.`,
    };
  }
  return {
    status: "ELIGIBLE",
    allowed: true,
    needsConfirm: false,
    code: "",
    tone: "green",
    badge: "",
    title: "",
    message: "",
  };
}

// countSubstitutionEligibleCells는 선택일 실제 수업 목록 중 대강 신청 가능한 건수(행사 막힘·승인 보강 제외)를 셉니다.
export function countSubstitutionEligibleCells(dateCells = []) {
  return (dateCells || []).filter((c) => getSubstitutionSlotStatus(c).allowed).length;
}

// sameEffectiveLessonId는 서버 substitution_source_guard.go:sameEffectiveLesson 계약에 맞춰
// 실제 주차 셀 ID가 참조 원수업 ID와 같은 수업(요일 대체 복제 칸 포함)인지 판별합니다.
export function sameEffectiveLessonId(slotId = "", refId = "", targetDate = "") {
  const sId = String(slotId || "").trim();
  const rId = String(refId || "").trim();
  if (!sId || !rId) return false;
  if (sId === rId) return true;
  const date = String(targetDate || "").trim();
  return Boolean(date && sId === `dayswap-${date}-${rId}`);
}

// getSubstitutionWeekGate는 일회성 대강에서 선택 날짜의 주차 시간표 로딩·실패 상태를 검사해
// 이전 주나 정규 시간표로 폴백해 오판·오제출하는 것을 막습니다.
export function getSubstitutionWeekGate({
  scope = "DATE_ONLY",
  targetDate = "",
  targetMonday = "",
  weekLoadState = null,
} = {}) {
  if (scope !== "DATE_ONLY") {
    return { ready: true, reason: "", message: "" };
  }
  const date = String(targetDate || "").trim();
  if (!DATE_RE.test(date)) {
    return {
      ready: false,
      reason: "INVALID_DATE",
      message: "일회성 대강 날짜를 YYYY-MM-DD 형식으로 선택해 주세요.",
    };
  }
  if (getWeekdayFromISO(date) === 0 || !String(targetMonday || "").trim()) {
    const pickedLabel = getWeekdayLabelFromISO(date);
    return {
      ready: false,
      reason: "WEEKEND",
      message: `선택한 날짜(${date}, ${pickedLabel ? `${pickedLabel}요일` : "주말"})는 주말입니다. 평일(월~금) 날짜를 선택해 주세요.`,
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
        "선택한 주차의 실제 시간표를 불러오지 못했습니다. 다시 불러온 뒤 신청해 주세요.",
    };
  }
  if (status === "ready" && weekLoadState?.loadedMonday === mon) {
    return { ready: true, reason: "", message: "" };
  }
  return {
    ready: false,
    reason: "LOADING",
    message: "선택한 날짜의 실제 주차 시간표를 확인하는 중입니다. 완료 후 신청할 수 있습니다.",
  };
}

// getDateEffectiveCells는 주차 시간표 응답(weekCells)에서 선택 날짜(targetDate)에 실제로 열리는 셀만 추출합니다.
// 서버 /api/timetable/cells?weekStart=... 응답의 lessonDate를 우선 기준으로 삼고, 정렬하여 반환합니다.
export function getDateEffectiveCells(weekCells = [], targetDate = "") {
  const date = String(targetDate || "").trim();
  const wd = getWeekdayFromISO(date);
  if (!DATE_RE.test(date) || wd === 0) return [];

  return (weekCells || [])
    .filter((c) => {
      if (!c || !String(c.id || "").trim()) return false;
      if (c.lessonDate) return String(c.lessonDate).trim() === date;
      return Number(c.dayOfWeek) === wd;
    })
    .sort((a, b) => {
      const clsCmp = String(a.className || "").localeCompare(String(b.className || ""), "ko");
      if (clsCmp !== 0) return clsCmp;
      const periodCmp = (Number(a.period) || 0) - (Number(b.period) || 0);
      if (periodCmp !== 0) return periodCmp;
      const subjCmp = String(a.subject || "").localeCompare(String(b.subject || ""), "ko");
      if (subjCmp !== 0) return subjCmp;
      return String(a.id || "").localeCompare(String(b.id || ""));
    });
}

// resolveEffectiveSubstitutionSourceCell은 선택 날짜의 실제 주차 셀 목록(dateCells)에서
// selectedId와 일치하는 실제 셀만 반환합니다(분반 오인을 막기 위해 학급·교시만으로 추정하지 않음).
export function resolveEffectiveSubstitutionSourceCell({
  dateCells = [],
  selectedId = "",
  targetDate = "",
} = {}) {
  const id = String(selectedId || "").trim();
  if (!id) return null;
  const list = Array.isArray(dateCells) ? dateCells : [];
  const exact = list.find((c) => c && String(c.id || "").trim() === id);
  if (exact) return exact;
  return list.find((c) => c && sameEffectiveLessonId(c.id, id, targetDate)) || null;
}

// pickDateSourceIdForDateChange는 날짜나 주차 목록이 바뀌었을 때
// 현재 선택 ID와 일치하는 실제 셀이 있으면 그 실제 셀 ID를 유지하고,
// 없으면 preferredId(대강 가능 우선) → 일반 대강 가능 첫 셀 → 재대강 가능 첫 셀 → 전체 첫 셀 순으로 선택합니다.
export function pickDateSourceIdForDateChange({
  dateCells = [],
  currentId = "",
  preferredId = "",
  targetDate = "",
} = {}) {
  const list = Array.isArray(dateCells) ? dateCells : [];
  if (list.length === 0) return "";
  const matchedCurrent = resolveEffectiveSubstitutionSourceCell({
    dateCells: list,
    selectedId: currentId,
    targetDate,
  });
  if (matchedCurrent) return matchedCurrent.id;
  const matchedPreferred = resolveEffectiveSubstitutionSourceCell({
    dateCells: list,
    selectedId: preferredId,
    targetDate,
  });
  if (matchedPreferred && getSubstitutionSlotStatus(matchedPreferred).allowed) {
    return matchedPreferred.id;
  }
  const firstNormal = list.find((c) => getSubstitutionSlotStatus(c).status === "ELIGIBLE");
  if (firstNormal) return firstNormal.id;
  const firstAllowed = list.find((c) => getSubstitutionSlotStatus(c).allowed);
  if (firstAllowed) return firstAllowed.id;
  if (matchedPreferred) return matchedPreferred.id;
  return list[0]?.id || "";
}

// formatSubstitutionCellOptionLabel은 대강 원수업 드롭다운 항목에 학급·요일·교시·과목·교사(협력 포함)와
// 분반·요일대체·행사 막힘·승인 보강·이미 대강 반영됨 구분 정보를 함께 표시해 오인을 방지합니다.
export function formatSubstitutionCellOptionLabel(cell, teachersMap = {}) {
  if (!cell) return "";
  const dayNum = Number(cell.dayOfWeek) || 0;
  const dayLabel = WEEKDAY_LABELS[dayNum] ? `${WEEKDAY_LABELS[dayNum]}요일` : `${dayNum || "-"}`;
  const teachersLabel = formatRequestCellTeachers(cell, teachersMap, cell.teacherId || "-");
  const tags = [];
  if (String(cell.electiveGroup || "").trim()) {
    tags.push(`분반 ${String(cell.electiveGroup).trim()}`);
  }
  if (String(cell.id || "").startsWith("dayswap-")) {
    tags.push("요일 대체");
  }
  const eventBlocked = isEventBlockedSlot(cell);
  const approvedMakeup = isApprovedMakeupSlot(cell);
  if (eventBlocked) {
    tags.push(`행사 막힘: ${String(cell.blockedBy).trim()} · 대강 불가`);
  }
  if (approvedMakeup) {
    if (eventBlocked) {
      tags.push("보강 보류");
    } else if (String(cell.changeNote || "").includes(REPLACE_MAKEUP_NOTE_TAG)) {
      tags.push("수업대체 보강 · 대강 불가");
    } else {
      tags.push("승인 보강 · 대강 불가");
    }
  } else if (!eventBlocked && isAlreadySubstitutedSlot(cell)) {
    tags.push("이미 대강 반영됨");
  }
  const tagText = tags.length > 0 ? ` [${tags.join(" · ")}]` : "";
  return `${cell.className}반 ${dayLabel} ${cell.period}교시 · ${cell.subject} (${teachersLabel})${tagText}`;
}

// getSubstitutionAgreementPreview는 서버 request_participants.go 계약에 맞춰
// 신청자·일과계 여부·실제 원수업 교사·대강 교사 기준의 실제 동의 대상 안내를 반환합니다.
export function getSubstitutionAgreementPreview({
  isAdmin = false,
  instantApply = false,
  requesterId = "",
  partnerId = "",
  sourceCell = null,
  teachersMap = {},
} = {}) {
  if (isAdmin && instantApply) {
    return {
      tone: "green",
      badge: "일과계 즉시 반영",
      summary: "승인 대기를 생략하고 시간표에 바로 반영합니다.",
    };
  }
  const reqId = String(requesterId || "").trim();
  const partId = String(partnerId || "").trim();
  const partnerName = partId ? teachersMap[partId]?.name || partId : "";
  const srcTeachers = collectCellTeacherIds(sourceCell);
  const requesterInSource = Boolean(reqId && srcTeachers.includes(reqId));
  const otherSourceTeachers = requesterInSource ? [] : srcTeachers.filter((id) => id !== reqId);

  if (isAdmin) {
    if (partId && partId !== reqId) {
      return {
        tone: "amber",
        badge: "대강 교사 동의 대기",
        summary: `대강 교사(${partnerName})가 직접 동의해야 일반 승인됩니다. (원수업 교사 확인은 일과계 등록으로 갈음)`,
      };
    }
    return {
      tone: "blue",
      badge: "승인 대기 등록",
      summary: "상대 교사 동의 없이 승인 대기열로 등록됩니다.",
    };
  }

  const consentIds = [];
  for (const id of [...otherSourceTeachers, ...(partId && partId !== reqId ? [partId] : [])]) {
    if (id && !consentIds.includes(id)) consentIds.push(id);
  }
  if (consentIds.length === 0) {
    return {
      tone: "blue",
      badge: "본인 수업 변경",
      summary: "상대 교사 동의 없이 승인 대기열로 등록됩니다.",
    };
  }
  const srcNames = formatTeacherNames(otherSourceTeachers, teachersMap, "");
  if (otherSourceTeachers.length > 0 && partId && partId !== reqId) {
    return {
      tone: "amber",
      badge: `참여 교사 ${consentIds.length}명 동의 대기`,
      summary: `원수업 교사(${srcNames})와 대강 교사(${partnerName}) 모두 직접 동의해야 일반 승인됩니다.`,
    };
  }
  if (otherSourceTeachers.length > 0) {
    return {
      tone: "amber",
      badge: "원수업 교사 동의 대기",
      summary: `원수업 교사(${srcNames})가 직접 동의해야 일반 승인됩니다.`,
    };
  }
  return {
    tone: "amber",
    badge: "상대 동의 대기",
    summary: `대강 교사(${partnerName})가 직접 동의해야 일반 승인됩니다.`,
  };
}

// validateSubstitutionRequestInput은 대강 신청 제출 전
// 일회성 주차 조회 게이트·해당일 실제 셀 일치·행사/보강 차단·동일 교사 차단·재대강/지난 날짜 확인·즉시 반영 시수 사유를 검증합니다.
export function validateSubstitutionRequestInput({
  scope = "DATE_ONLY",
  targetDate = "",
  weekGate = null,
  dateCells = null,
  sourceCell = null,
  partnerId = "",
  isInstantSub = false,
  instantCreditValidation = null,
  todayISO = getLocalTodayISO(),
  pastDateConfirmed = false,
  reSubstituteConfirmed = false,
} = {}) {
  let effectiveSource = sourceCell;
  let slotStatus = null;

  if (scope === "DATE_ONLY") {
    const date = String(targetDate || "").trim();
    if (!DATE_RE.test(date)) {
      return {
        valid: false,
        code: "INVALID_DATE",
        error: "일회성 대강 날짜를 YYYY-MM-DD 형식으로 선택해 주세요.",
      };
    }
    if (getWeekdayFromISO(date) === 0) {
      const pickedLabel = getWeekdayLabelFromISO(date);
      return {
        valid: false,
        code: "WEEKEND",
        error: `선택한 날짜(${date}, ${pickedLabel ? `${pickedLabel}요일` : "주말"})는 주말입니다. 평일(월~금) 날짜를 선택해 주세요.`,
      };
    }
    if (!weekGate || !weekGate.ready) {
      const reason = weekGate?.reason || "LOADING";
      return {
        valid: false,
        code: reason === "ERROR" ? "WEEK_LOAD_ERROR" : "WEEK_LOADING",
        error:
          weekGate?.message ||
          "선택한 날짜의 실제 주차 시간표를 확인하는 중입니다. 완료 후 신청할 수 있습니다.",
      };
    }
    const list = Array.isArray(dateCells) ? dateCells : [];
    if (list.length === 0) {
      return {
        valid: false,
        code: "NO_DATE_LESSONS",
        error: `선택한 날짜(${date})의 실제 시간표에 대강 신청할 수업이 없습니다.`,
      };
    }
    const matched = resolveEffectiveSubstitutionSourceCell({
      dateCells: list,
      selectedId: sourceCell?.id || "",
      targetDate: date,
    });
    const isExactActualCell = Boolean(
      matched &&
        sourceCell &&
        matched.id === sourceCell.id &&
        String(matched.className || "") === String(sourceCell.className || "") &&
        Number(matched.dayOfWeek) === Number(sourceCell.dayOfWeek) &&
        Number(matched.period) === Number(sourceCell.period) &&
        String(matched.subject || "") === String(sourceCell.subject || "") &&
        (!matched.lessonDate || String(sourceCell.lessonDate || "") === String(matched.lessonDate))
    );
    if (!isExactActualCell) {
      return {
        valid: false,
        code: "SOURCE_NOT_IN_DATE",
        error: `선택한 원수업이 ${date} 실제 주차 시간표의 수업과 일치하지 않습니다. 해당 날짜의 실제 수업을 다시 선택해 주세요.`,
      };
    }
    effectiveSource = matched;
    slotStatus = getSubstitutionSlotStatus(matched);
    if (!slotStatus.allowed) {
      return {
        valid: false,
        code: slotStatus.code,
        error: slotStatus.message,
      };
    }
  } else if (!sourceCell) {
    return { valid: false, code: "NO_SOURCE", error: "대상 원수업을 선택해 주세요." };
  }

  const trimmedPartnerId = String(partnerId || "").trim();
  if (!trimmedPartnerId) {
    return { valid: false, code: "NO_PARTNER", error: "대강 교사를 선택해 주세요." };
  }
  if (collectCellTeacherIds(effectiveSource).includes(trimmedPartnerId)) {
    return {
      valid: false,
      code: "SAME_TEACHER",
      error: "선택한 대강 교사가 이미 해당 수업의 담당 교사입니다. 다른 대강 교사를 선택해 주세요.",
    };
  }
  if (scope === "DATE_ONLY" && slotStatus?.needsConfirm && !reSubstituteConfirmed) {
    return {
      valid: false,
      code: "RE_SUBSTITUTE_UNCONFIRMED",
      error: "이미 대강이 반영된 칸입니다. 아래 재대강 확인란을 체크한 뒤 등록해 주세요.",
    };
  }
  if (scope === "DATE_ONLY" && isPastDateISO(targetDate, todayISO) && !pastDateConfirmed) {
    return {
      valid: false,
      code: "PAST_DATE_UNCONFIRMED",
      error: "지난 날짜 대강 사후 신청입니다. 아래 확인란을 체크한 뒤 등록해 주세요.",
    };
  }
  if (isInstantSub && instantCreditValidation && !instantCreditValidation.valid) {
    return {
      valid: false,
      code: "INVALID_CREDIT",
      error: instantCreditValidation.error || "시수 인정 예외 사유를 입력해 주세요.",
    };
  }
  return { valid: true, code: "", error: "" };
}
