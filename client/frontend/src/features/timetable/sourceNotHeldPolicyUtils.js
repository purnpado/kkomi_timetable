// 원수업 미실시 확인의 학기 원장 반영 기준(REFERENCE · DEDUCT · DEDUCT_WITH_DEBT) 및
// 행별 차감·미차감 호환 집계, 제외 사유 안내, 409 복구 유틸리티
// 서버 계약: pkg/protocol/models_source_lesson_ledger.go, server/internal/modules/timetable/ledger_source_not_held.go

import { toFriendlyApiError } from "../../utils/friendlyError.js";
import { countReasonChars, MAX_NOT_HELD_REASON_LEN } from "./makeupNotHeldUtils.js";

export const SOURCE_NOT_HELD_MODE = {
  REFERENCE: "REFERENCE",
  DEDUCT: "DEDUCT",
  DEDUCT_WITH_DEBT: "DEDUCT_WITH_DEBT",
};

export const SOURCE_NOT_HELD_MODE_META = {
  [SOURCE_NOT_HELD_MODE.REFERENCE]: {
    value: SOURCE_NOT_HELD_MODE.REFERENCE,
    label: "참고 표시 (미차감)",
    shortLabel: "참고 표시",
    tone: "gray",
    symbol: "ℹ",
    deducts: false,
    createsDebt: false,
    description:
      "원장 실제 시수·결손은 바꾸지 않고 미실시 확인 건수만 표시합니다(시간표·나이스 합계와 다를 수 있음).",
  },
  [SOURCE_NOT_HELD_MODE.DEDUCT]: {
    value: SOURCE_NOT_HELD_MODE.DEDUCT,
    label: "시수 차감",
    shortLabel: "시수 차감",
    tone: "amber",
    symbol: "−",
    deducts: true,
    createsDebt: false,
    description:
      "원수업 과목의 행사/결손에 더해 실제 시수를 줄입니다(결손 부채 목록은 만들지 않음).",
  },
  [SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT]: {
    value: SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT,
    label: "시수 차감 및 결손 관리",
    shortLabel: "차감 · 결손",
    tone: "red",
    symbol: "!",
    deducts: true,
    createsDebt: true,
    description:
      "실제 시수를 줄이고 원장 결손 부채 목록에 등록해 보충완료 표시로 관리합니다.",
  },
};

export const SOURCE_NOT_HELD_SKIP_META = {
  NOT_INCLUDED: {
    code: "NOT_INCLUDED",
    label: "현재 변동 미포함",
    tone: "gray",
    symbol: "·",
    description: "원장이 현재 변동을 포함하지 않는 설정이라 실제 시수에서 빼지 않습니다.",
  },
  OUTSIDE_SEMESTER: {
    code: "OUTSIDE_SEMESTER",
    label: "학기 기간 밖",
    tone: "gray",
    symbol: "⊘",
    description: "학교 설정의 현재 학기 기간 밖 날짜라 실제 시수에서 빼지 않습니다.",
  },
  TERM_UNKNOWN: {
    code: "TERM_UNKNOWN",
    label: "학기 기간 미설정",
    tone: "amber",
    symbol: "?",
    description: "현재 학기 기간이 설정되지 않아(다른 학기 기간만 있음) 학기를 판정할 수 없어 차감하지 않습니다. 학교 설정의 학기 기간을 확인해 주세요(수동 확인).",
  },
  NO_LEDGER_ROW: {
    code: "NO_LEDGER_ROW",
    label: "원장 행 없음",
    tone: "amber",
    symbol: "⊘",
    description: "원수업 학급·과목의 정규 시간표 원장 행이 없어 원장 실제 시수에서 빼지 않습니다.",
  },
  ALREADY_DEFICIT: {
    code: "ALREADY_DEFICIT",
    label: "기존 결손 중복",
    tone: "amber",
    symbol: "⊘",
    description: "같은 날짜·학급·교시·과목에 미인정 대강·미보강 결강 결손이 이미 있어 이중 차감을 방지합니다.",
  },
  SLOT_MISSING: {
    code: "SLOT_MISSING",
    label: "칸 없음 · 행사",
    tone: "amber",
    symbol: "⊘",
    description: "현재 시간표에 같은 원수업 칸이 없거나 행사·휴업일로 이미 막혀 이중 차감을 방지합니다.",
  },
  DUPLICATE: {
    code: "DUPLICATE",
    label: "같은 칸 중복",
    tone: "amber",
    symbol: "⊘",
    description: "같은 날짜·학급·교시를 다른 확인 건이 이미 차감해 중복 차감을 방지합니다.",
  },
  CONFLICT: {
    code: "CONFLICT",
    label: "실시 기록 충돌",
    tone: "red",
    symbol: "!",
    description: "같은 날짜·학급·교시에 실시(HELD) 확인 건이 함께 있어 모순을 막기 위해 차감하지 않습니다.",
  },
  REFERENCE_MODE: {
    code: "REFERENCE_MODE",
    label: "참고 표시 방식",
    tone: "gray",
    symbol: "ℹ",
    description: "참고 표시 방식이라 원장 실제 시수에서 빼지 않습니다.",
  },
};

export const SOURCE_NOT_HELD_POLICY_REASON_CHIPS = [
  "학교 학사운영 기준에 따라 원장 반영 방식 변경",
  "시간표·나이스 합계와 원장 시수 일치를 위해 차감 반영",
  "보충 결손 추적을 위해 결손 관리 방식으로 전환",
];

// normalizeSourceNotHeldMode는 서버 계약과 동일하게 빈 값·미지원 값을 REFERENCE로 정규화합니다.
export function normalizeSourceNotHeldMode(raw) {
  const val = String(raw || "").trim().toUpperCase();
  if (val === SOURCE_NOT_HELD_MODE.DEDUCT || val === SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT) {
    return val;
  }
  return SOURCE_NOT_HELD_MODE.REFERENCE;
}

// getSourceNotHeldModeMeta는 반영 방식의 한글 라벨·색상·기호·설명을 반환합니다.
export function getSourceNotHeldModeMeta(mode) {
  return SOURCE_NOT_HELD_MODE_META[normalizeSourceNotHeldMode(mode)];
}

// getSourceNotHeldSkipMeta는 서버 skipReason 코드를 교사가 이해할 수 있는 한글 메타로 변환합니다.
export function getSourceNotHeldSkipMeta(skipReason) {
  const key = String(skipReason || "").trim().toUpperCase();
  return (
    SOURCE_NOT_HELD_SKIP_META[key] || {
      code: key,
      label: "제외 (확인 필요)",
      tone: "amber",
      symbol: "?",
      description: "차감 대상에서 제외되었습니다. 해당 확인 기록과 시간표를 확인해 주세요.",
    }
  );
}

// formatSignedDelta는 시수·결손 변화량을 부호(+/-) 포함 문자열로 반환합니다.
export function formatSignedDelta(value, unit = "") {
  const n = Number(value || 0);
  if (!Number.isFinite(n) || n === 0) return `0${unit}`;
  return `${n > 0 ? `+${n}` : String(n)}${unit}`;
}

// getRowSourceNotHeldBreakdown은 학기 원장 1개 행의 원수업 미실시 확인·차감·미차감 건수를 호환 계산합니다.
// - 서버가 sourceNotHeldDeductedHours/UndeductedHours를 내려주면(includeCurrent=false 포함) 그대로 반영합니다.
// - 두 필드가 모두 없는 구버전 응답에서는 모순된 "차감 0건 · 미차감 0건"을 만들지 않도록 안전 폴백합니다.
export function getRowSourceNotHeldBreakdown(row, ledgerMode = SOURCE_NOT_HELD_MODE.REFERENCE) {
  const reportedNotHeld = Math.max(0, Number(row?.notHeldSourceNotHeldHours || 0));
  const hasDeducted = row?.sourceNotHeldDeductedHours !== undefined && row?.sourceNotHeldDeductedHours !== null;
  const hasUndeducted = row?.sourceNotHeldUndeductedHours !== undefined && row?.sourceNotHeldUndeductedHours !== null;
  const hasSplitFields = hasDeducted || hasUndeducted;

  if (hasSplitFields) {
    const deducted = Math.max(0, Number(row?.sourceNotHeldDeductedHours || 0));
    const undeducted = Math.max(0, Number(row?.sourceNotHeldUndeductedHours || 0));
    const total = Math.max(reportedNotHeld, deducted + undeducted);
    return {
      total,
      deducted,
      undeducted,
      hasAny: total > 0,
      hasDeducted: deducted > 0,
      hasUndeducted: undeducted > 0,
      isLegacyFallback: false,
    };
  }

  const mode = normalizeSourceNotHeldMode(ledgerMode);
  if (reportedNotHeld > 0 && mode === SOURCE_NOT_HELD_MODE.REFERENCE) {
    return {
      total: reportedNotHeld,
      deducted: 0,
      undeducted: reportedNotHeld,
      hasAny: true,
      hasDeducted: false,
      hasUndeducted: true,
      isLegacyFallback: true,
    };
  }
  return {
    total: reportedNotHeld,
    deducted: null,
    undeducted: null,
    hasAny: reportedNotHeld > 0,
    hasDeducted: false,
    hasUndeducted: false,
    isLegacyFallback: reportedNotHeld > 0,
  };
}

// buildRowSourceNotHeldBadges는 원장 행의 실확보 칸에 표시할 간결한 뱃지 목록을 생성합니다.
export function buildRowSourceNotHeldBadges(row, ledgerMode = SOURCE_NOT_HELD_MODE.REFERENCE) {
  const b = getRowSourceNotHeldBreakdown(row, ledgerMode);
  if (!b.hasAny) return [];
  if (b.deducted === null || b.undeducted === null) {
    return [{ tone: "red", text: `원수업 미실시 ${b.total}건` }];
  }
  if (b.deducted > 0 && b.undeducted === 0) {
    return [{ tone: "red", text: `원수업 미실시 ${b.total}건 (차감 반영)` }];
  }
  if (b.deducted === 0 && b.undeducted > 0) {
    return [{ tone: "red", text: `원수업 미실시 ${b.total}건 (미차감)` }];
  }
  return [
    { tone: "red", text: `원수업 미실시 ${b.total}건` },
    { tone: "amber", text: `차감 ${b.deducted} · 미차감 ${b.undeducted}` },
  ];
}

// summarizeSourceNotHeldLedger는 학기 원장 응답에서 원수업 미실시 반영 방식·차감·미차감·제외 사유를 집계합니다.
export function summarizeSourceNotHeldLedger(report) {
  const summary = report?.summary || {};
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  const mode = normalizeSourceNotHeldMode(
    report?.sourceNotHeldLedgerMode || report?.config?.sourceNotHeldLedgerMode
  );
  const modeMeta = getSourceNotHeldModeMeta(mode);
  const deductedIds = Array.isArray(report?.sourceNotHeldDeductedIds)
    ? Array.from(new Set(report.sourceNotHeldDeductedIds.map((id) => String(id || "").trim()).filter(Boolean)))
    : [];

  const hasSummarySplit =
    summary.makeupNotHeldSourceDeductedCount !== undefined ||
    summary.makeupNotHeldSourceUndeductedCount !== undefined;
  const rowDeductedTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.sourceNotHeldDeductedHours || 0)),
    0
  );
  const rowUndeductedTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.sourceNotHeldUndeductedHours || 0)),
    0
  );
  const summaryNotHeldTotal = Math.max(0, Number(summary.makeupNotHeldSourceNotHeldCount || 0));
  const rowNotHeldTotal = rows.reduce(
    (acc, r) => acc + Math.max(0, Number(r?.notHeldSourceNotHeldHours || 0)),
    0
  );

  const deductedCount = Math.max(
    0,
    Number(summary.makeupNotHeldSourceDeductedCount || 0),
    deductedIds.length,
    rowDeductedTotal
  );
  let undeductedCount = Math.max(
    0,
    Number(summary.makeupNotHeldSourceUndeductedCount || 0),
    rowUndeductedTotal
  );
  const reportedTotal = Math.max(summaryNotHeldTotal, rowNotHeldTotal);
  if (!hasSummarySplit && rowDeductedTotal === 0 && rowUndeductedTotal === 0 && reportedTotal > 0 && mode === SOURCE_NOT_HELD_MODE.REFERENCE) {
    undeductedCount = reportedTotal;
  }

  const outsideSemesterCount = Math.max(0, Number(summary.makeupNotHeldSourceOutsideSemesterCount || 0));
  const termUnknownCount = Math.max(0, Number(summary.makeupNotHeldSourceTermUnknownCount || 0));
  const noRowCount = Math.max(0, Number(summary.makeupNotHeldSourceNoRowCount || 0));
  const alreadyDeficitCount = Math.max(0, Number(summary.makeupNotHeldSourceAlreadyDeficitCount || 0));
  const slotMissingCount = Math.max(0, Number(summary.makeupNotHeldSourceSlotMissingCount || 0));
  const duplicateCount = Math.max(0, Number(summary.makeupNotHeldSourceDuplicateCount || 0));
  const conflictCount = Math.max(0, Number(summary.makeupNotHeldSourceConflictCount || 0));
  const debtCount = Math.max(0, Number(summary.makeupNotHeldSourceDebtCount || 0));
  const totalCount = Math.max(reportedTotal, deductedCount + undeductedCount);

  const excludedReasons = [
    { key: "OUTSIDE_SEMESTER", label: "학기 기간 밖", count: outsideSemesterCount, tone: "gray" },
    { key: "TERM_UNKNOWN", label: "학기 기간 미설정", count: termUnknownCount, tone: "amber" },
    { key: "NO_LEDGER_ROW", label: "원장 행 없음", count: noRowCount, tone: "amber" },
    { key: "ALREADY_DEFICIT", label: "기존 결손 중복", count: alreadyDeficitCount, tone: "amber" },
    { key: "SLOT_MISSING", label: "칸 없음·행사", count: slotMissingCount, tone: "amber" },
    { key: "DUPLICATE", label: "같은 칸 중복", count: duplicateCount, tone: "amber" },
  ].filter((x) => x.count > 0);

  return {
    mode, modeMeta, deductedIds, totalCount, deductedCount, undeductedCount,
    outsideSemesterCount, termUnknownCount, noRowCount, alreadyDeficitCount,
    slotMissingCount, duplicateCount, conflictCount, debtCount, excludedReasons,
    hasAny: totalCount > 0 || conflictCount > 0 || excludedReasons.length > 0,
    hasDeducted: deductedCount > 0,
    hasUndeducted: undeductedCount > 0,
    hasConflict: conflictCount > 0,
    hasTermUnknown: termUnknownCount > 0,
  };
}

// buildSourceNotHeldAlertItems는 원장 상단 AlertBox에 들어갈 원수업 미실시 반영·충돌·제외 경고 항목을 만듭니다.
export function buildSourceNotHeldAlertItems(sourceNotHeldLedger, notHeldSummary = null) {
  const s = sourceNotHeldLedger;
  if (!s) {
    if (!notHeldSummary?.hasNotHeldSource) return [];
    return [
      {
        badge: `원수업 미실시 확인 ${notHeldSummary.notHeldSourceCount}건 (원장 기준 적용)`,
        tone: "red",
        message:
          "일과계가 미실시로 확인한 원수업은 시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 제외됩니다. 원장 시수와 결손은 일과계가 정한 반영 기준에 따라 처리합니다.",
      },
    ];
  }
  if (!s.hasAny) return [];

  const items = [];
  if (s.totalCount > 0) {
    let badge = `원수업 미실시 ${s.totalCount}건`;
    let message = "";
    if (s.mode === SOURCE_NOT_HELD_MODE.REFERENCE) {
      badge = `원수업 미실시 ${s.totalCount}건 · 원장 미차감 (참고 표시)`;
      message =
        "현재 원장 기준이 '참고 표시'라 실제 시수·결손을 바꾸지 않았습니다. 시간표·나이스 자료·교사별 합계와 원장 시수가 다를 수 있습니다.";
    } else if (s.deductedCount > 0 && s.undeductedCount === 0) {
      badge =
        s.mode === SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT
          ? `원수업 미실시 ${s.totalCount}건 · 차감 ${s.deductedCount}건 · 결손 ${s.debtCount}건`
          : `원수업 미실시 ${s.totalCount}건 · 시수 차감 ${s.deductedCount}건`;
      message =
        s.mode === SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT
          ? "현재 '시수 차감 및 결손 관리' 기준에 따라 원장 실제 시수에서 차감하고 미보충 결손 목록에 반영했습니다."
          : "현재 '시수 차감' 기준에 따라 원장 실제 시수(행사/결손)에 반영했습니다(결손 부채 목록은 생성하지 않음).";
    } else {
      badge = `원수업 미실시 ${s.totalCount}건 · 차감 ${s.deductedCount}건 · 미차감 ${s.undeductedCount}건`;
      message =
        "차감 대상 건은 원장 실제 시수에 반영되었으나, 학기 기간 밖·학기 기간 미설정·원장 행 없음·기존 결손 중복·칸 없음·중복·충돌 등으로 제외된 미차감 건은 원장 시수에 반영되지 않아 시간표·나이스 합계와 다를 수 있습니다.";
    }
    items.push({ badge, tone: "red", message });
  }

  if (s.conflictCount > 0) {
    items.push({
      badge: `원수업 실시·미실시 기록 충돌 ${s.conflictCount}건 (차감 제외)`,
      tone: "red",
      message:
        "같은 날짜·학급·교시에 실시(HELD)와 미실시(NOT_HELD) 확인 기록이 함께 있어 모순을 막기 위해 원장에서 차감하지 않았습니다. 아래 원수업 확인 목록에서 두 기록을 확인해 정리해 주세요.",
    });
  }

  if (s.termUnknownCount > 0) {
    items.push({
      badge: `현재 학기 기간 미설정 ${s.termUnknownCount}건 (수동 확인)`,
      tone: "amber",
      message:
        "현재 학기 기간이 설정되지 않아(다른 학기 기간만 있음) 학기를 판정할 수 없어 원장에서 차감하지 않았습니다. 학교 설정의 학기 기간을 확인해 주세요.",
    });
  }

  const generalExcluded = s.excludedReasons.filter((r) => r.key !== "TERM_UNKNOWN");
  if (generalExcluded.length > 0) {
    const summaryText = generalExcluded.map((r) => `${r.label} ${r.count}건`).join(" · ");
    items.push({
      badge: `원수업 미실시 차감 제외 (${summaryText})`,
      tone: "amber",
      message:
        "학기 기간 밖·원장 행 없음·기존 결손 중복(미인정 대강·미보강 결강)·현재 시간표에 원수업 칸 없음(행사 포함)·같은 칸 중복 건은 이중 차감 방지 및 집계 기준에 따라 차감 방식에서도 원장 실제 시수에서 빼지 않습니다.",
    });
  }
  return items;
}

// summarizeImpactDebtWarnings는 미리보기 항목 중 보충완료 표시 및 주요 차감 제외 사유의 주의 안내를 반환합니다.
export function summarizeImpactDebtWarnings(impact) {
  if (!impact) return [];
  const items = Array.isArray(impact.items) ? impact.items : [];
  const cur = normalizeSourceNotHeldMode(impact.currentMode);
  const next = normalizeSourceNotHeldMode(impact.nextMode);
  const resolvedDeductible = items.filter((it) => Boolean(it?.deductible) && Boolean(it?.debtResolved)).length;
  const warnings = [];
  if (next === SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT && resolvedDeductible > 0) {
    warnings.push(
      `예전에 보충완료로 표시한 원수업 미실시 결손 ${resolvedDeductible}건이 다시 보충된 것으로 집계됩니다. 실제로 보충되지 않았다면 전환 후 표시를 해제하세요.`
    );
  } else if (cur === SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT && next !== SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT && resolvedDeductible > 0) {
    warnings.push(
      `보충완료로 표시된 원수업 미실시 결손 ${resolvedDeductible}건이 원장 결손 목록에서 빠집니다(기록은 보존되어 다시 결손 관리로 전환하면 반영됩니다).`
    );
  }
  const countSkip = (code) =>
    items.filter((it) => !it?.deductible && String(it?.skipReason || "").toUpperCase() === code).length;
  const conflictCount = countSkip("CONFLICT");
  if (conflictCount > 0) {
    warnings.push(`같은 칸에 실시(HELD) 확인 기록과 충돌하는 ${conflictCount}건은 차감 방식에서도 제외됩니다. 두 기록을 먼저 확인해 주세요.`);
  }
  const termUnknownCount = countSkip("TERM_UNKNOWN");
  if (termUnknownCount > 0) {
    warnings.push(`현재 학기 기간이 설정되지 않아 학기를 판정할 수 없는 ${termUnknownCount}건은 차감 방식에서도 제외됩니다. 학교 설정의 학기 기간을 확인해 주세요(수동 확인).`);
  }
  const alreadyDeficitCount = countSkip("ALREADY_DEFICIT");
  if (alreadyDeficitCount > 0) {
    warnings.push(`같은 칸에 미인정 대강·미보강 결강 결손이 이미 있는 ${alreadyDeficitCount}건은 이중 차감을 막기 위해 차감 방식에서도 제외됩니다.`);
  }
  const noRowCount = countSkip("NO_LEDGER_ROW");
  if (noRowCount > 0) {
    warnings.push(`정규 시간표 원장 행이 없는 ${noRowCount}건은 차감할 원장 행이 없어 차감 방식에서도 제외됩니다.`);
  }
  return warnings;
}

// classifyImpactWarningMeta는 미리보기 경고 문구에 맞는 AlertBox 뱃지 라벨과 색상을 반환합니다.
export function classifyImpactWarningMeta(message) {
  const msg = String(message || "");
  if (msg.includes("충돌")) return { badge: "기록 충돌", tone: "red" };
  if (msg.includes("학기 기간")) return { badge: "학기 기간 미설정", tone: "amber" };
  if (msg.includes("이중 차감") || msg.includes("결손이 이미")) return { badge: "기존 결손 중복", tone: "amber" };
  if (msg.includes("원장 행")) return { badge: "원장 행 없음", tone: "amber" };
  return { badge: "보충완료 기록", tone: "amber" };
}

// validateSourceNotHeldPolicySave는 POST /api/timetable/ledger/source-not-held-policy 전송 전 입력을 검증합니다.
export function validateSourceNotHeldPolicySave({ currentMode, selectedMode, impact, reason }) {
  const cur = normalizeSourceNotHeldMode(currentMode);
  const next = normalizeSourceNotHeldMode(selectedMode);
  const trimmedReason = String(reason || "").trim();
  const charCount = countReasonChars(trimmedReason);

  if (cur === next) {
    return { valid: false, error: "현재 적용 중인 기준과 다른 기준을 선택해 주세요.", charCount };
  }
  if (
    !impact ||
    !String(impact.impactKey || "").trim() ||
    normalizeSourceNotHeldMode(impact.currentMode) !== cur ||
    normalizeSourceNotHeldMode(impact.nextMode) !== next
  ) {
    return { valid: false, error: "변경할 기준의 영향 미리보기를 먼저 실행해 주세요.", charCount };
  }
  if (!trimmedReason) {
    return { valid: false, error: "반영 기준 변경 사유를 필수로 입력해 주세요.", charCount };
  }
  if (charCount > MAX_NOT_HELD_REASON_LEN) {
    return {
      valid: false,
      error: `사유는 ${MAX_NOT_HELD_REASON_LEN}자 이하로 입력해 주세요. (현재 ${charCount}자)`,
      charCount,
    };
  }
  return { valid: true, error: "", charCount };
}

// formatSourceNotHeldPolicyError는 미리보기·저장 API 오류(특히 409 충돌)를 사용자 안내 구조로 변환합니다.
export function formatSourceNotHeldPolicyError(err, phase = "save") {
  const status = Number(err?.status || 0);
  const fallback =
    phase === "preview"
      ? "원수업 미실시 반영 영향을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
      : "원수업 미실시 반영 기준을 저장하지 못했습니다. 영향을 다시 확인해 주세요.";
  const friendly = toFriendlyApiError(err, fallback);

  if (status === 409) {
    const isAlreadySameMode = friendly.includes("이미");
    return {
      status,
      isConflict: true,
      isAlreadySameMode,
      needsRePreview: !isAlreadySameMode,
      title: isAlreadySameMode
        ? "이미 같은 기준으로 변경되었습니다"
        : "미리보기 이후 자료가 변경되었습니다 (409 충돌)",
      message: friendly,
      hint: isAlreadySameMode
        ? "다른 창이나 담당자가 이미 같은 기준으로 저장했습니다. 원장을 새로고침해 최신 상태를 확인하세요."
        : "입력하신 변경 사유는 유지됩니다. [최신 영향 다시 미리보기]를 눌러 변경된 영향 건수를 확인한 뒤 다시 저장해 주세요.",
    };
  }
  if (status === 403) {
    return {
      status,
      isConflict: false,
      isAlreadySameMode: false,
      needsRePreview: false,
      title: "일과계 권한 필요",
      message: friendly,
      hint: "원수업 미실시 원장 반영 기준은 일과계 담당자만 조회·변경할 수 있습니다.",
    };
  }
  return {
    status,
    isConflict: false,
    isAlreadySameMode: false,
    needsRePreview: false,
    title: phase === "preview" ? "영향 미리보기 실패" : "반영 기준 저장 실패",
    message: friendly,
    hint: "",
  };
}
