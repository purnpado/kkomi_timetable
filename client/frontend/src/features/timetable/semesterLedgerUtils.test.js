import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateSemesterWeeksFromSchoolConfig,
  computeEffectiveWeeksForSemester,
  DEFAULT_LEDGER_WEEKS,
  filterRecheckItems,
  formatRecheckTeacherNames,
  formatRecheckTimestamp,
  normalizeLedgerConfigForm,
  normalizeRecheckReport,
  RECHECK_STATUS,
  RECHECK_STATUS_META,
  validateAndBuildLedgerConfigPayload,
} from "./semesterLedgerUtils.js";

test("normalizeLedgerConfigForm은 학기별 주수(1·2), 현재 학기, 적용 주수를 정규화한다", () => {
  const form = normalizeLedgerConfigForm({
    semesterName: "2026학년도 2학기",
    totalWeeks: 17,
    minRatioPct: 95,
    includeCurrent: true,
    semesterWeeks: { "1": 16, "2": 18 },
    activeSemester: 2,
    effectiveWeeks: 18,
  });

  assert.equal(form.semester1Weeks, "16");
  assert.equal(form.semester2Weeks, "18");
  assert.equal(form.activeSemester, 2);
  assert.equal(form.effectiveWeeks, 18);
});

test("normalizeLedgerConfigForm은 학기별 주수가 없을 때 빈 칸과 공통 주수를 사용한다", () => {
  const form = normalizeLedgerConfigForm(
    { totalWeeks: 16, minRatioPct: 90 },
    { academicYear: 2026, semester: 1 }
  );

  assert.equal(form.semester1Weeks, "");
  assert.equal(form.semester2Weeks, "");
  assert.equal(form.activeSemester, 1);
  assert.equal(form.effectiveWeeks, 16);
});

test("computeEffectiveWeeksForSemester는 학기별 → 공통 → 기본 17주 우선순위를 따른다", () => {
  assert.deepEqual(
    computeEffectiveWeeksForSemester({ totalWeeks: 17, semester1Weeks: "16", semester2Weeks: "" }, 1),
    { weeks: 16, source: "semester" }
  );
  assert.deepEqual(
    computeEffectiveWeeksForSemester({ totalWeeks: 17, semester1Weeks: "16", semester2Weeks: "" }, 2),
    { weeks: 17, source: "common" }
  );
  assert.deepEqual(
    computeEffectiveWeeksForSemester({ totalWeeks: "", semester1Weeks: "", semester2Weeks: "" }, 2),
    { weeks: DEFAULT_LEDGER_WEEKS, source: "default" }
  );
});

test("validateAndBuildLedgerConfigPayload는 빈 학기 주수를 0으로 보내고 범위를 검증한다", () => {
  const ok = validateAndBuildLedgerConfigPayload({
    semesterName: "2026학년도 1학기",
    totalWeeks: "17",
    minRatioPct: "95",
    includeCurrent: true,
    semester1Weeks: "16",
    semester2Weeks: "",
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.payload, {
    semesterName: "2026학년도 1학기",
    totalWeeks: 17,
    minRatioPct: 95,
    includeCurrent: true,
    semesterWeeks: { 1: 16, 2: 0 },
  });
  // 응답 전용 필드(activeSemester, effectiveWeeks)는 저장 본문에 포함하지 않음
  assert.equal("activeSemester" in ok.payload, false);
  assert.equal("effectiveWeeks" in ok.payload, false);

  const badSem1 = validateAndBuildLedgerConfigPayload({
    semesterName: "1학기",
    totalWeeks: 17,
    minRatioPct: 95,
    semester1Weeks: 31,
    semester2Weeks: "",
  });
  assert.equal(badSem1.valid, false);

  const badSem2 = validateAndBuildLedgerConfigPayload({
    semesterName: "1학기",
    totalWeeks: 17,
    minRatioPct: 95,
    semester1Weeks: "",
    semester2Weeks: -1,
  });
  assert.equal(badSem2.valid, false);
});

test("calculateSemesterWeeksFromSchoolConfig는 2학기 겨울방학 중복 기간을 차감한다", () => {
  const school = {
    semester1Start: "2026-03-02",
    semester1End: "2026-07-17",
    semester2Start: "2026-08-17",
    semester2End: "2027-02-05",
    winterBreakStart: "2027-01-04",
    winterBreakEnd: "2027-01-31",
  };
  const s1 = calculateSemesterWeeksFromSchoolConfig(school, 1);
  const s2 = calculateSemesterWeeksFromSchoolConfig(school, 2);
  assert.equal(s1.hasDates, true);
  assert.equal(s1.deductedBreak, false);
  assert.equal(s1.weeks, 20);
  assert.equal(s2.hasDates, true);
  assert.equal(s2.deductedBreak, true);
  assert.equal(s2.weeks, 21);
});

test("normalizeRecheckReport와 filterRecheckItems는 상태별 집계와 필터링을 정확히 처리한다", () => {
  const sample = {
    checkedAt: "2026-12-19T15:10:00+09:00",
    summary: { total: 4, OK: 1, SHORTAGE: 1, HELD: 1, MANUAL: 1 },
    items: [
      { requestId: "r1", status: RECHECK_STATUS.SHORTAGE, past: false },
      { requestId: "r2", status: RECHECK_STATUS.HELD, past: true },
      { requestId: "r3", status: RECHECK_STATUS.MANUAL, past: false },
      { requestId: "r4", status: RECHECK_STATUS.OK, past: true },
    ],
  };

  const normalized = normalizeRecheckReport(sample);
  assert.equal(normalized.summary.total, 4);
  assert.equal(normalized.summary.SHORTAGE, 1);
  assert.equal(normalized.summary.HELD, 1);
  assert.equal(normalized.summary.MANUAL, 1);
  assert.equal(normalized.summary.OK, 1);

  assert.equal(filterRecheckItems(normalized.items, "ALL").length, 4);
  assert.deepEqual(
    filterRecheckItems(normalized.items, RECHECK_STATUS.SHORTAGE).map((i) => i.requestId),
    ["r1"]
  );
  assert.deepEqual(
    filterRecheckItems(normalized.items, RECHECK_STATUS.HELD).map((i) => i.requestId),
    ["r2"]
  );

  // HELD와 SHORTAGE는 색상·라벨·기호가 서로 명확히 구분되어야 한다
  assert.notEqual(RECHECK_STATUS_META.HELD.label, RECHECK_STATUS_META.SHORTAGE.label);
  assert.notEqual(RECHECK_STATUS_META.HELD.tone, RECHECK_STATUS_META.SHORTAGE.tone);
  assert.notEqual(RECHECK_STATUS_META.HELD.symbol, RECHECK_STATUS_META.SHORTAGE.symbol);
});

test("formatRecheckTeacherNames와 formatRecheckTimestamp는 빈 값과 매핑을 안전하게 처리한다", () => {
  assert.equal(
    formatRecheckTeacherNames(["t01", "t02"], { t01: { name: "김교사" } }),
    "김교사, t02"
  );
  assert.equal(formatRecheckTeacherNames([], {}), "-");
  assert.equal(formatRecheckTimestamp(""), "-");
  assert.match(formatRecheckTimestamp("2026-12-19T15:10:00+09:00"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});
