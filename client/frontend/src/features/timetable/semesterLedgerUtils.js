// 학기 시수 원장 학기별 기준 주수 및 승인된 수업 대체형 보강 재확인 유틸리티

export const DEFAULT_LEDGER_WEEKS = 17;
export const MAX_LEDGER_WEEKS = 30;

export const RECHECK_STATUS = {
  SHORTAGE: "SHORTAGE",
  HELD: "HELD",
  MANUAL: "MANUAL",
  OK: "OK",
};

// 재확인 상태별 표시 규칙 (4가지 의미 색 + 텍스트·기호 병행, HELD와 SHORTAGE 명확 구분)
export const RECHECK_STATUS_META = {
  [RECHECK_STATUS.SHORTAGE]: {
    key: RECHECK_STATUS.SHORTAGE,
    label: "시수 여유 부족",
    shortLabel: "여유 부족",
    symbol: "!",
    tone: "red",
    badgeClass: "badge-red",
    summaryDesc: "실제 시간표에 적용 중이나, 내어준 과목의 학기 말 예상 시수가 기준보다 부족합니다.",
  },
  [RECHECK_STATUS.HELD]: {
    key: RECHECK_STATUS.HELD,
    label: "적용 보류 (미반영)",
    shortLabel: "적용 보류",
    symbol: "⊘",
    tone: "amber",
    badgeClass: "badge-amber",
    summaryDesc: "확정된 일정·시간표 변경과 겹쳐 실제 주차 시간표에 미반영(원장 집계 제외)되었습니다.",
  },
  [RECHECK_STATUS.MANUAL]: {
    key: RECHECK_STATUS.MANUAL,
    label: "수동 확인",
    shortLabel: "수동 확인",
    symbol: "?",
    tone: "blue",
    badgeClass: "badge-blue",
    summaryDesc: "학기 기간·편제·대강·분반 등으로 자동 계산할 수 없어 일과계의 직접 확인이 필요합니다.",
  },
  [RECHECK_STATUS.OK]: {
    key: RECHECK_STATUS.OK,
    label: "여유 충족",
    shortLabel: "여유 충족",
    symbol: "✓",
    tone: "green",
    badgeClass: "badge-green",
    summaryDesc: "최신 확정 자료 기준으로 내어준 과목의 학기 말 예상 시수가 기준 이상입니다.",
  },
};

export const RECHECK_STATUS_ORDER = [
  RECHECK_STATUS.SHORTAGE,
  RECHECK_STATUS.HELD,
  RECHECK_STATUS.MANUAL,
  RECHECK_STATUS.OK,
];

function readSemesterWeekValue(semesterWeeks, semester) {
  if (!semesterWeeks || typeof semesterWeeks !== "object") return 0;
  const raw = semesterWeeks[String(semester)] ?? semesterWeeks[semester];
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function parsePositiveIntOrZero(raw) {
  if (raw === "" || raw === null || raw === undefined) return { ok: true, value: 0 };
  const str = String(raw).trim();
  if (str === "") return { ok: true, value: 0 };
  const n = Number(str);
  if (!Number.isInteger(n)) return { ok: false, value: NaN };
  return { ok: true, value: n };
}

// computeEffectiveWeeksForSemester는 서버 WeeksForSemester 규칙(학기별 → 공통 → 기본 17주)을 그대로 계산합니다.
export function computeEffectiveWeeksForSemester(form, semester) {
  const sem = Number(semester) === 2 ? 2 : 1;
  const semRaw = sem === 2 ? form?.semester2Weeks : form?.semester1Weeks;
  const semParsed = parsePositiveIntOrZero(semRaw);
  if (semParsed.ok && semParsed.value >= 1 && semParsed.value <= MAX_LEDGER_WEEKS) {
    return { weeks: semParsed.value, source: "semester" };
  }
  const commonParsed = parsePositiveIntOrZero(form?.totalWeeks);
  if (commonParsed.ok && commonParsed.value >= 1 && commonParsed.value <= MAX_LEDGER_WEEKS) {
    return { weeks: commonParsed.value, source: "common" };
  }
  return { weeks: DEFAULT_LEDGER_WEEKS, source: "default" };
}

// normalizeLedgerConfigForm은 서버 SemesterLedgerConfig 응답을 화면 입력 상태로 정규화합니다.
export function normalizeLedgerConfigForm(config, schoolConfig = null) {
  const cfg = config || {};
  const sem1 = readSemesterWeekValue(cfg.semesterWeeks, 1);
  const sem2 = readSemesterWeekValue(cfg.semesterWeeks, 2);
  const totalWeeks = Number(cfg.totalWeeks) > 0 ? Number(cfg.totalWeeks) : DEFAULT_LEDGER_WEEKS;
  const activeSemester =
    Number(cfg.activeSemester) === 2
      ? 2
      : Number(cfg.activeSemester) === 1
        ? 1
        : Number(schoolConfig?.semester) === 2
          ? 2
          : 1;

  const baseForm = {
    semesterName: cfg.semesterName || `${schoolConfig?.academicYear || 2026}학년도 ${activeSemester}학기`,
    totalWeeks,
    minRatioPct: Number(cfg.minRatioPct) > 0 ? Number(cfg.minRatioPct) : 95,
    includeCurrent: cfg.includeCurrent !== undefined ? Boolean(cfg.includeCurrent) : true,
    semester1Weeks: sem1 > 0 ? String(sem1) : "",
    semester2Weeks: sem2 > 0 ? String(sem2) : "",
    activeSemester,
  };

  const serverEffective = Number(cfg.effectiveWeeks);
  const computed = computeEffectiveWeeksForSemester(baseForm, activeSemester);
  return {
    ...baseForm,
    effectiveWeeks: serverEffective > 0 ? serverEffective : computed.weeks,
  };
}

// validateAndBuildLedgerConfigPayload는 학기별 기준 주수 입력을 검증하고 POST 본문을 생성합니다.
// 비어 있거나 0인 학기는 0으로 전송해 서버에서 "공통 값 사용"으로 정리되도록 합니다.
export function validateAndBuildLedgerConfigPayload(form) {
  const totalParsed = parsePositiveIntOrZero(form?.totalWeeks);
  if (!totalParsed.ok || totalParsed.value < 1 || totalParsed.value > MAX_LEDGER_WEEKS) {
    return {
      valid: false,
      error: `공통 기준 주수는 1~${MAX_LEDGER_WEEKS} 사이의 정수여야 합니다.`,
      payload: null,
    };
  }

  const ratioParsed = parsePositiveIntOrZero(form?.minRatioPct);
  if (!ratioParsed.ok || ratioParsed.value < 50 || ratioParsed.value > 100) {
    return {
      valid: false,
      error: "최소 확보율(%)은 50~100 사이의 정수여야 합니다.",
      payload: null,
    };
  }

  const sem1Parsed = parsePositiveIntOrZero(form?.semester1Weeks);
  if (!sem1Parsed.ok || sem1Parsed.value < 0 || sem1Parsed.value > MAX_LEDGER_WEEKS) {
    return {
      valid: false,
      error: `1학기 기준 주수는 비워 두거나(공통 사용) 1~${MAX_LEDGER_WEEKS} 사이의 정수여야 합니다.`,
      payload: null,
    };
  }

  const sem2Parsed = parsePositiveIntOrZero(form?.semester2Weeks);
  if (!sem2Parsed.ok || sem2Parsed.value < 0 || sem2Parsed.value > MAX_LEDGER_WEEKS) {
    return {
      valid: false,
      error: `2학기 기준 주수는 비워 두거나(공통 사용) 1~${MAX_LEDGER_WEEKS} 사이의 정수여야 합니다.`,
      payload: null,
    };
  }

  return {
    valid: true,
    error: "",
    payload: {
      semesterName: String(form?.semesterName || "").trim(),
      totalWeeks: totalParsed.value,
      minRatioPct: ratioParsed.value,
      includeCurrent: Boolean(form?.includeCurrent),
      semesterWeeks: {
        1: sem1Parsed.value,
        2: sem2Parsed.value,
      },
    },
  };
}

// calculateSemesterWeeksFromSchoolConfig는 학교 초기설정의 학기 시작·종료일로 예상 주수를 계산합니다.
export function calculateSemesterWeeksFromSchoolConfig(schoolConfig, semester) {
  const sem = Number(semester) === 2 ? 2 : 1;
  const sDate = sem === 2 ? schoolConfig?.semester2Start : schoolConfig?.semester1Start;
  const eDate = sem === 2 ? schoolConfig?.semester2End : schoolConfig?.semester1End;
  if (!sDate || !eDate) {
    return { hasDates: false, weeks: DEFAULT_LEDGER_WEEKS, deductedBreak: false };
  }
  const sMs = new Date(`${sDate}T00:00:00`).getTime();
  const eMs = new Date(`${eDate}T00:00:00`).getTime();
  if (Number.isNaN(sMs) || Number.isNaN(eMs) || eMs < sMs) {
    return { hasDates: false, weeks: DEFAULT_LEDGER_WEEKS, deductedBreak: false };
  }
  let days = Math.round((eMs - sMs) / 86400000) + 1;
  let deductedBreak = false;
  if (sem === 2 && schoolConfig?.winterBreakStart && schoolConfig?.winterBreakEnd) {
    const bs = new Date(`${schoolConfig.winterBreakStart}T00:00:00`).getTime();
    const be = new Date(`${schoolConfig.winterBreakEnd}T00:00:00`).getTime();
    const ovS = Math.max(sMs, bs);
    const ovE = Math.min(eMs, be);
    if (!Number.isNaN(ovS) && !Number.isNaN(ovE) && ovE >= ovS) {
      days = Math.max(7, days - (Math.round((ovE - ovS) / 86400000) + 1));
      deductedBreak = true;
    }
  }
  const weeks =
    Number.isFinite(days) && days >= 7
      ? Math.min(MAX_LEDGER_WEEKS, Math.max(1, Math.round(days / 7)))
      : DEFAULT_LEDGER_WEEKS;
  return { hasDates: true, weeks, deductedBreak };
}

// normalizeRecheckReport는 GET /api/timetable/makeup-replace-recheck 응답을 안전하게 정규화합니다.
export function normalizeRecheckReport(report) {
  const items = Array.isArray(report?.items) ? report.items : [];
  const rawSummary = report?.summary && typeof report.summary === "object" ? report.summary : null;
  const counted = {
    total: items.length,
    [RECHECK_STATUS.OK]: 0,
    [RECHECK_STATUS.SHORTAGE]: 0,
    [RECHECK_STATUS.HELD]: 0,
    [RECHECK_STATUS.MANUAL]: 0,
  };
  for (const item of items) {
    if (Object.prototype.hasOwnProperty.call(counted, item?.status)) {
      counted[item.status] += 1;
    }
  }
  const readCount = (key) => {
    const v = rawSummary?.[key];
    return typeof v === "number" && Number.isFinite(v) ? v : counted[key];
  };
  return {
    checkedAt: typeof report?.checkedAt === "string" ? report.checkedAt : "",
    summary: {
      total: readCount("total"),
      [RECHECK_STATUS.OK]: readCount(RECHECK_STATUS.OK),
      [RECHECK_STATUS.SHORTAGE]: readCount(RECHECK_STATUS.SHORTAGE),
      [RECHECK_STATUS.HELD]: readCount(RECHECK_STATUS.HELD),
      [RECHECK_STATUS.MANUAL]: readCount(RECHECK_STATUS.MANUAL),
    },
    items,
  };
}

// filterRecheckItems는 선택된 상태 필터(ALL, SHORTAGE, HELD, MANUAL, OK)로 재확인 목록을 거릅니다.
export function filterRecheckItems(items, statusFilter = "ALL") {
  const list = Array.isArray(items) ? items : [];
  if (!statusFilter || statusFilter === "ALL") return list;
  return list.filter((item) => item?.status === statusFilter);
}

// formatRecheckTeacherNames는 교사 ID 배열을 teachersMap 기준 이름 문자열로 변환합니다.
export function formatRecheckTeacherNames(teacherIds, teachersMap = {}) {
  if (!Array.isArray(teacherIds) || teacherIds.length === 0) return "-";
  const names = teacherIds
    .map((id) => {
      const key = String(id || "").trim();
      if (!key) return "";
      return teachersMap?.[key]?.name || key;
    })
    .filter(Boolean);
  return names.length > 0 ? names.join(", ") : "-";
}

// formatRecheckTimestamp는 RFC3339 문자열을 읽기 쉬운 로컬 시각(YYYY-MM-DD HH:mm)으로 바꿉니다.
export function formatRecheckTimestamp(isoString) {
  if (!isoString || typeof isoString !== "string") return "-";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
