import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRowSourceNotHeldBadges,
  buildSourceNotHeldAlertItems,
  classifyImpactWarningMeta,
  formatSignedDelta,
  formatSourceNotHeldPolicyError,
  getRowSourceNotHeldBreakdown,
  getSourceNotHeldModeMeta,
  getSourceNotHeldSkipMeta,
  normalizeSourceNotHeldMode,
  SOURCE_NOT_HELD_MODE,
  summarizeImpactDebtWarnings,
  summarizeSourceNotHeldLedger,
  validateSourceNotHeldPolicySave,
} from "./sourceNotHeldPolicyUtils.js";
import { buildLedgerAlertItems } from "./overlayHoldUtils.js";

test("normalizeSourceNotHeldMode와 getSourceNotHeldSkipMeta는 서버 계약 코드를 한국어 메타로 정규화한다", () => {
  assert.equal(normalizeSourceNotHeldMode(""), SOURCE_NOT_HELD_MODE.REFERENCE);
  assert.equal(normalizeSourceNotHeldMode("UNKNOWN"), SOURCE_NOT_HELD_MODE.REFERENCE);
  assert.equal(normalizeSourceNotHeldMode("deduct"), SOURCE_NOT_HELD_MODE.DEDUCT);
  assert.equal(normalizeSourceNotHeldMode("DEDUCT_WITH_DEBT"), SOURCE_NOT_HELD_MODE.DEDUCT_WITH_DEBT);
  assert.equal(getSourceNotHeldModeMeta("DEDUCT_WITH_DEBT").createsDebt, true);

  for (const [code, expectedLabel] of [
    ["NOT_INCLUDED", "현재 변동 미포함"],
    ["OUTSIDE_SEMESTER", "학기 기간 밖"],
    ["TERM_UNKNOWN", "학기 기간 미설정"],
    ["NO_LEDGER_ROW", "원장 행 없음"],
    ["ALREADY_DEFICIT", "기존 결손 중복"],
    ["SLOT_MISSING", "칸 없음 · 행사"],
    ["DUPLICATE", "같은 칸 중복"],
    ["CONFLICT", "실시 기록 충돌"],
    ["REFERENCE_MODE", "참고 표시 방식"],
  ]) {
    const meta = getSourceNotHeldSkipMeta(code);
    assert.equal(meta.label, expectedLabel);
    assert.ok(meta.description.length > 0);
  }
  assert.equal(getSourceNotHeldSkipMeta("NEW_REASON").label, "제외 (확인 필요)");
});

test("getRowSourceNotHeldBreakdown과 buildRowSourceNotHeldBadges는 차감·미차감·구버전·includeCurrent=false를 오해 없이 표시한다", () => {
  // 1) DEDUCT 모드에서 전건 차감
  const deductedRow = {
    notHeldSourceNotHeldHours: 2,
    sourceNotHeldDeductedHours: 2,
    sourceNotHeldUndeductedHours: 0,
  };
  assert.deepEqual(buildRowSourceNotHeldBadges(deductedRow, "DEDUCT"), [
    { tone: "red", text: "원수업 미실시 2건 (차감 반영)" },
  ]);

  // 2) DEDUCT 모드에서 일부 차감 · 일부 미차감(예: 학기 밖)
  const mixedRow = {
    notHeldSourceNotHeldHours: 2,
    sourceNotHeldDeductedHours: 1,
    sourceNotHeldUndeductedHours: 1,
  };
  assert.deepEqual(buildRowSourceNotHeldBadges(mixedRow, "DEDUCT"), [
    { tone: "red", text: "원수업 미실시 2건" },
    { tone: "amber", text: "차감 1 · 미차감 1" },
  ]);

  // 3) includeCurrent=false: notHeldSourceNotHeldHours=0이지만 sourceNotHeldUndeductedHours=1
  const notIncludedRow = {
    notHeldSourceNotHeldHours: 0,
    sourceNotHeldDeductedHours: 0,
    sourceNotHeldUndeductedHours: 1,
  };
  const bNotIncluded = getRowSourceNotHeldBreakdown(notIncludedRow, "DEDUCT");
  assert.equal(bNotIncluded.hasAny, true);
  assert.equal(bNotIncluded.total, 1);
  assert.deepEqual(buildRowSourceNotHeldBadges(notIncludedRow, "DEDUCT"), [
    { tone: "red", text: "원수업 미실시 1건 (미차감)" },
  ]);

  // 4) 구버전 응답(sourceNotHeldDeductedHours/UndeductedHours 미포함): 모순된 '차감 0건 · 미차감 0건' 금지
  const legacyRow = { notHeldSourceNotHeldHours: 2 };
  assert.deepEqual(buildRowSourceNotHeldBadges(legacyRow, "REFERENCE"), [
    { tone: "red", text: "원수업 미실시 2건 (미차감)" },
  ]);
  assert.deepEqual(buildRowSourceNotHeldBadges(legacyRow, "DEDUCT"), [
    { tone: "red", text: "원수업 미실시 2건" },
  ]);
});

test("summarizeSourceNotHeldLedger와 buildLedgerAlertItems는 차감·미차감·충돌·제외 사유를 정확히 분리 안내한다", () => {
  const report = {
    sourceNotHeldLedgerMode: "DEDUCT_WITH_DEBT",
    sourceNotHeldDeductedIds: ["req-1"],
    summary: {
      makeupNotHeldSourceNotHeldCount: 7,
      makeupNotHeldSourceDeductedCount: 1,
      makeupNotHeldSourceUndeductedCount: 6,
      makeupNotHeldSourceOutsideSemesterCount: 1,
      makeupNotHeldSourceTermUnknownCount: 1,
      makeupNotHeldSourceNoRowCount: 1,
      makeupNotHeldSourceAlreadyDeficitCount: 1,
      makeupNotHeldSourceSlotMissingCount: 0,
      makeupNotHeldSourceDuplicateCount: 1,
      makeupNotHeldSourceConflictCount: 1,
      makeupNotHeldSourceDebtCount: 1,
    },
    rows: [
      {
        notHeldSourceNotHeldHours: 6,
        sourceNotHeldDeductedHours: 1,
        sourceNotHeldUndeductedHours: 5,
      },
    ],
  };

  const ledger = summarizeSourceNotHeldLedger(report);
  assert.equal(ledger.mode, "DEDUCT_WITH_DEBT");
  assert.equal(ledger.totalCount, 7);
  assert.equal(ledger.deductedCount, 1);
  assert.equal(ledger.undeductedCount, 6);
  assert.equal(ledger.termUnknownCount, 1);
  assert.equal(ledger.noRowCount, 1);
  assert.equal(ledger.alreadyDeficitCount, 1);
  assert.equal(ledger.conflictCount, 1);
  assert.equal(ledger.hasUndeducted, true);
  assert.equal(ledger.hasTermUnknown, true);

  const alerts = buildLedgerAlertItems({
    notHeldSummary: { hasNotHeldSource: true, notHeldSourceCount: 7 },
    sourceNotHeldLedger: ledger,
  });
  assert.equal(alerts.length, 4);
  assert.match(alerts[0].badge, /차감 1건 · 미차감 6건/);
  assert.match(alerts[1].badge, /기록 충돌 1건/);
  assert.match(alerts[2].badge, /현재 학기 기간 미설정 1건 \(수동 확인\)/);
  assert.match(alerts[3].badge, /학기 기간 밖 1건 · 원장 행 없음 1건 · 기존 결손 중복 1건 · 같은 칸 중복 1건/);
  assert.doesNotMatch(alerts[3].badge, /학기 기간 미설정/);

  // 전건 차감 시 '(원장 미차감 · 참고)' 오표시 금지 및 hasUndeducted=false
  const fullDeduct = summarizeSourceNotHeldLedger({
    sourceNotHeldLedgerMode: "DEDUCT",
    sourceNotHeldDeductedIds: ["req-1", "req-2"],
    summary: {
      makeupNotHeldSourceNotHeldCount: 2,
      makeupNotHeldSourceDeductedCount: 2,
      makeupNotHeldSourceUndeductedCount: 0,
    },
    rows: [],
  });
  assert.equal(fullDeduct.hasUndeducted, false);
  const fullAlerts = buildSourceNotHeldAlertItems(fullDeduct);
  assert.equal(fullAlerts.length, 1);
  assert.match(fullAlerts[0].badge, /시수 차감 2건/);
  assert.doesNotMatch(fullAlerts[0].badge, /미차감/);
});

test("validateSourceNotHeldPolicySave와 formatSourceNotHeldPolicyError는 409 충돌 복구와 사유 길이를 검증한다", () => {
  const impact = {
    currentMode: "REFERENCE",
    nextMode: "DEDUCT",
    impactKey: "abc12345",
  };
  assert.equal(
    validateSourceNotHeldPolicySave({ currentMode: "REFERENCE", selectedMode: "DEDUCT", impact: null, reason: "사유" }).valid,
    false
  );
  assert.equal(
    validateSourceNotHeldPolicySave({ currentMode: "REFERENCE", selectedMode: "DEDUCT", impact, reason: "   " }).valid,
    false
  );
  assert.equal(
    validateSourceNotHeldPolicySave({ currentMode: "REFERENCE", selectedMode: "DEDUCT", impact, reason: "가".repeat(501) }).valid,
    false
  );
  assert.equal(
    validateSourceNotHeldPolicySave({ currentMode: "REFERENCE", selectedMode: "DEDUCT", impact, reason: "학교 기준 변경" }).valid,
    true
  );

  const staleErr = formatSourceNotHeldPolicyError(
    { status: 409, message: "원수업 미실시 반영 방식을 바꿀 수 없습니다: 미리보기 뒤 원수업 확인·시간표·설정이 바뀌었습니다." },
    "save"
  );
  assert.equal(staleErr.isConflict, true);
  assert.equal(staleErr.needsRePreview, true);
  assert.equal(staleErr.isAlreadySameMode, false);

  const sameErr = formatSourceNotHeldPolicyError(
    { status: 409, message: "원수업 미실시 반영 방식을 바꿀 수 없습니다: 이미 DEDUCT 방식입니다" },
    "save"
  );
  assert.equal(sameErr.isConflict, true);
  assert.equal(sameErr.isAlreadySameMode, true);
  assert.equal(sameErr.needsRePreview, false);

  assert.equal(formatSignedDelta(-2, "시간"), "-2시간");
  assert.equal(formatSignedDelta(2, "건"), "+2건");
  assert.equal(formatSignedDelta(0, "시간"), "0시간");
});

test("summarizeImpactDebtWarnings와 classifyImpactWarningMeta는 보충완료·충돌·신규 제외 사유를 경고하고 분류한다", () => {
  const toDebt = summarizeImpactDebtWarnings({
    currentMode: "REFERENCE",
    nextMode: "DEDUCT_WITH_DEBT",
    items: [
      { requestId: "r1", deductible: true, debtResolved: true },
      { requestId: "r2", deductible: false, skipReason: "CONFLICT", debtResolved: true },
      { requestId: "r3", deductible: false, skipReason: "TERM_UNKNOWN", debtResolved: false },
      { requestId: "r4", deductible: false, skipReason: "ALREADY_DEFICIT", debtResolved: false },
      { requestId: "r5", deductible: false, skipReason: "NO_LEDGER_ROW", debtResolved: false },
    ],
  });
  assert.equal(toDebt.length, 5);
  assert.match(toDebt[0], /1건이 다시 보충된 것으로 집계/);
  assert.match(toDebt[1], /충돌하는 1건/);
  assert.match(toDebt[2], /학기 기간이 설정되지 않아/);
  assert.match(toDebt[3], /이중 차감을 막기 위해/);
  assert.match(toDebt[4], /원장 행이 없는 1건/);

  assert.deepEqual(classifyImpactWarningMeta(toDebt[0]), { badge: "보충완료 기록", tone: "amber" });
  assert.deepEqual(classifyImpactWarningMeta(toDebt[1]), { badge: "기록 충돌", tone: "red" });
  assert.deepEqual(classifyImpactWarningMeta(toDebt[2]), { badge: "학기 기간 미설정", tone: "amber" });
  assert.deepEqual(classifyImpactWarningMeta(toDebt[3]), { badge: "기존 결손 중복", tone: "amber" });
  assert.deepEqual(classifyImpactWarningMeta(toDebt[4]), { badge: "원장 행 없음", tone: "amber" });

  const fromDebt = summarizeImpactDebtWarnings({
    currentMode: "DEDUCT_WITH_DEBT",
    nextMode: "DEDUCT",
    items: [{ requestId: "r1", deductible: true, debtResolved: true }],
  });
  assert.equal(fromDebt.length, 1);
  assert.match(fromDebt[0], /결손 목록에서 빠집니다/);
});
