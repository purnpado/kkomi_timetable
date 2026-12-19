import test from "node:test";
import assert from "node:assert/strict";
import {
  OVERLAY_HOLD_CODE_LESSON_CHANGED,
  OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
  OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
  OVERLAY_HOLD_CODE_SOURCE_BLOCKED,
  OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
  OVERLAY_HOLD_KIND_SUBSTITUTION,
  buildOverlayHoldAlertItems,
  buildOverlayHoldMap,
  canCopyNeisItem,
  filterVisibleOverlayHoldItems,
  formatActualTeachersLabel,
  getLedgerAlertTitle,
  getLinkedSubstitutionHoldForRequest,
  getOverlayHoldCodeMeta,
  getOverlayHoldForRequest,
  getOverlayHoldKindLabel,
  getOverlayHoldStatusMeta,
  isExcludedOverlayHoldRequest,
  isHeldLinkedMakeupRequest,
  isOverlayHoldExcluded,
  isOverlayHoldHistoryMissing,
  isOverlayHoldPartialPast,
  isOverlayHoldPastReview,
  isOverlayHoldRecordedHold,
  isOverlayHoldRequest,
  isPastReviewOverlayHoldRequest,
  mergeNeisItemsWithFallback,
  resolveHeldLinkedMakeupItems,
  resolveOverlayHoldItems,
  summarizeOverlayHolds,
} from "./overlayHoldUtils.js";

test("summarizeOverlayHolds는 대강·주차 교환 보류를 집계하며 보강 보류(heldMakeupIds)와 혼동하지 않는다", () => {
  const report = {
    summary: {
      makeupHeldCount: 3,
      substitutionHeldCount: 2,
      crossWeekSwapHeldCount: 1,
      heldSubstitutionLinkedMakeupCount: 1,
    },
    rows: [
      { className: "1-1", subject: "국어", heldMakeupHours: 3, heldSubstitutionHours: 1 },
      { className: "1-2", subject: "수학", heldMakeupHours: 0, heldSubstitutionHours: 1 },
    ],
    heldMakeupIds: ["mk-1", "mk-2", "mk-3"],
    heldSubstitutionIds: ["sub-1", "sub-2"],
    overlayHolds: [
      {
        requestId: "sub-1",
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
        reason: "실제 수업 교사가 동의 대상이 아닙니다",
        date: "2026-04-06",
        className: "1-1",
        period: 2,
        actualTeacherIds: ["t-new"],
      },
      {
        requestId: "sub-2",
        requestType: "ABSENCE_SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_SOURCE_BLOCKED,
        reason: "확정 행사로 수업이 열리지 않습니다",
        date: "2026-04-07",
        className: "1-2",
        period: 3,
      },
      {
        requestId: "swap-1",
        requestType: "CROSS_WEEK_SWAP",
        kind: OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
        code: OVERLAY_HOLD_CODE_LESSON_CHANGED,
        reason: "교환할 칸의 실제 수업 과목이 달라 반영하지 않았습니다",
        date: "2026-04-13",
        className: "2-1",
        period: 4,
      },
    ],
  };

  const out = summarizeOverlayHolds(report);
  assert.equal(out.substitutionHeldCount, 2);
  assert.equal(out.crossWeekSwapHeldCount, 1);
  assert.equal(out.linkedMakeupCount, 1);
  assert.equal(out.rowHeldSubTotal, 2);
  assert.equal(out.totalHeldCount, 3);
  assert.equal(out.hasSubstitutionHold, true);
  assert.equal(out.hasCrossWeekSwapHold, true);
  assert.equal(out.hasOverlayHold, true);
  assert.deepEqual(out.heldSubstitutionIds, ["sub-1", "sub-2"]);
});

test("getOverlayHoldForRequest와 isOverlayHoldRequest는 /neis overlayHold와 원장 맵을 인식하고 보강은 제외한다", () => {
  const holdMap = buildOverlayHoldMap(
    [
      {
        requestId: "sub-1",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
        reason: "실제 수업이 없습니다",
        date: "2026-04-06",
        className: "1-1",
        period: 1,
      },
    ],
    ["sub-fallback"]
  );

  const approvedSub = { id: "sub-1", requestType: "SUBSTITUTE", status: "APPROVED" };
  const stagingSub = { id: "sub-1", requestType: "SUBSTITUTE", status: "STAGING" };
  const fallbackSub = { id: "sub-fallback", requestType: "SUBSTITUTE", status: "APPROVED" };
  const neisSwapWithHold = {
    id: "swap-neis",
    requestType: "CROSS_WEEK_SWAP",
    status: "APPROVED",
    overlayHold: {
      requestId: "swap-neis",
      kind: OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
      code: OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
      reason: "교사가 변경되었습니다",
      date: "2026-04-14",
      className: "1-3",
      period: 5,
    },
  };
  const makeupSameId = {
    id: "sub-1",
    requestType: "MAKEUP_CLASS",
    status: "APPROVED",
    overlayHold: { kind: OVERLAY_HOLD_KIND_SUBSTITUTION, code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON },
  };

  assert.equal(isOverlayHoldRequest(approvedSub, holdMap), true);
  assert.equal(isOverlayHoldRequest(stagingSub, holdMap), false);
  assert.equal(isOverlayHoldRequest(fallbackSub, holdMap), true);
  assert.equal(getOverlayHoldForRequest(neisSwapWithHold, null)?.code, OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH);
  assert.equal(getOverlayHoldForRequest(makeupSameId, holdMap), null);
});

test("canCopyNeisItem은 보류 대강·주차 교환과 보류/미실시 보강의 나이스 복사를 차단한다", () => {
  const heldMakeupSet = new Set(["mk-held"]);
  const overlayHoldMap = buildOverlayHoldMap([
    {
      requestId: "sub-held",
      kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
      code: OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
      reason: "교사 불일치",
    },
  ]);

  assert.equal(
    canCopyNeisItem({ id: "sub-ok", requestType: "SUBSTITUTE", status: "APPROVED" }, heldMakeupSet, overlayHoldMap),
    true
  );
  assert.equal(
    canCopyNeisItem({ id: "sub-held", requestType: "SUBSTITUTE", status: "APPROVED" }, heldMakeupSet, overlayHoldMap),
    false
  );
  assert.equal(
    canCopyNeisItem(
      {
        id: "swap-held",
        requestType: "CROSS_WEEK_SWAP",
        status: "APPROVED",
        overlayHold: { kind: OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP, code: OVERLAY_HOLD_CODE_LESSON_CHANGED },
      },
      heldMakeupSet,
      overlayHoldMap
    ),
    false
  );
  assert.equal(
    canCopyNeisItem({ id: "mk-held", requestType: "MAKEUP_CLASS", status: "APPROVED" }, heldMakeupSet, overlayHoldMap),
    false
  );
  assert.equal(
    canCopyNeisItem({ id: "mk-not-held", requestType: "MAKEUP_CLASS", status: "NOT_HELD" }, heldMakeupSet, overlayHoldMap),
    false
  );
  assert.equal(
    canCopyNeisItem({ id: "mk-ok", requestType: "MAKEUP_CLASS", status: "APPROVED" }, heldMakeupSet, overlayHoldMap),
    true
  );
});

test("resolveOverlayHoldItems, filterVisibleOverlayHoldItems 및 레이블 유틸리티가 정확히 동작한다", () => {
  const holds = [
    {
      requestId: "swap-1",
      kind: OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
      code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
      reason: "교환할 칸에 실제 수업이 없습니다",
      date: "2026-04-10",
      className: "2-1",
      period: 4,
    },
    {
      requestId: "sub-1",
      kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
      code: OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
      reason: "실제 수업 교사 불일치",
      date: "2026-04-06",
      className: "1-1",
      period: 2,
      actualTeacherIds: ["t3"],
    },
  ];
  const reqs = [
    { id: "sub-1", requesterId: "t1", partnerId: "t2", status: "APPROVED", sourceCell: { teacherId: "t1" } },
    { id: "swap-1", requesterId: "t4", partnerId: "t5", status: "APPROVED", sourceCell: { teacherId: "t4" } },
  ];

  const items = resolveOverlayHoldItems(holds, [], reqs);
  assert.equal(items.length, 2);
  assert.equal(items[0].id, "sub-1");
  assert.equal(items[0].isSubstitution, true);
  assert.equal(items[1].id, "swap-1");
  assert.equal(items[1].isCrossWeekSwap, true);

  assert.equal(filterVisibleOverlayHoldItems(items, { id: "t1" }, false).length, 1);
  assert.equal(filterVisibleOverlayHoldItems(items, { id: "t3" }, false).length, 1);
  assert.equal(filterVisibleOverlayHoldItems(items, { id: "t99" }, false).length, 0);
  assert.equal(filterVisibleOverlayHoldItems(items, { id: "t99" }, true).length, 2);

  assert.equal(getOverlayHoldKindLabel(OVERLAY_HOLD_KIND_SUBSTITUTION), "일회성 대강");
  assert.equal(getOverlayHoldKindLabel(OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP), "주차 교환");
  assert.equal(getOverlayHoldCodeMeta(OVERLAY_HOLD_CODE_SOURCE_BLOCKED).tone, "amber");
  assert.equal(formatActualTeachersLabel(holds[0], {}), "수업 없음");
  assert.equal(formatActualTeachersLabel(holds[1], { t3: { name: "박교사" } }), "박교사");
  assert.deepEqual(mergeNeisItemsWithFallback([{ id: "a" }], [{ id: "b" }]), [{ id: "a" }]);
  assert.deepEqual(mergeNeisItemsWithFallback(null, [{ id: "b" }]), [{ id: "b" }]);
});

test("pastReview(지난 날짜 실시 확인 필요)는 미래 보류(미반영)와 구분되며 나이스 복사를 차단하지 않는다", () => {
  const report = {
    summary: {
      substitutionHeldCount: 1,
      crossWeekSwapHeldCount: 0,
      overlayHoldReviewCount: 2,
      heldSubstitutionLinkedMakeupCount: 0,
    },
    rows: [{ className: "1-1", subject: "국어", heldSubstitutionHours: 1 }],
    heldSubstitutionIds: ["sub-future"],
    overlayHolds: [
      {
        requestId: "sub-future",
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
        reason: "실제 수업 없음",
        date: "2026-05-04",
        className: "1-1",
        period: 1,
        pastReview: false,
      },
      {
        requestId: "sub-past",
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
        reason: "실제 수업 없음 · 날짜가 지난 건이라 현재 시간표 기준 판정입니다",
        date: "2026-03-04",
        className: "1-1",
        period: 2,
        pastReview: true,
      },
      {
        requestId: "swap-past",
        requestType: "CROSS_WEEK_SWAP",
        kind: OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
        code: OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
        reason: "교사 불일치 · 날짜가 지난 건이라 현재 시간표 기준 판정입니다",
        date: "2026-03-05",
        className: "2-1",
        period: 3,
        pastReview: true,
      },
    ],
  };

  const summary = summarizeOverlayHolds(report);
  assert.equal(summary.substitutionHeldCount, 1);
  assert.equal(summary.crossWeekSwapHeldCount, 0);
  assert.equal(summary.totalHeldCount, 1);
  assert.equal(summary.reviewCount, 2);
  assert.equal(summary.hasOverlayHold, true);
  assert.equal(summary.hasOverlayReview, true);

  const holdMap = buildOverlayHoldMap(report.overlayHolds, report.heldSubstitutionIds);
  const futureReq = { id: "sub-future", requestType: "SUBSTITUTE", status: "APPROVED" };
  const pastReq = { id: "sub-past", requestType: "SUBSTITUTE", status: "APPROVED" };
  const pastNeisSwap = {
    id: "swap-past",
    requestType: "CROSS_WEEK_SWAP",
    status: "APPROVED",
    overlayHold: report.overlayHolds[2],
  };

  assert.equal(isOverlayHoldExcluded(holdMap.get("sub-future")), true);
  assert.equal(isOverlayHoldPastReview(holdMap.get("sub-future")), false);
  assert.equal(isOverlayHoldExcluded(holdMap.get("sub-past")), false);
  assert.equal(isOverlayHoldPastReview(holdMap.get("sub-past")), true);

  assert.equal(isExcludedOverlayHoldRequest(futureReq, holdMap), true);
  assert.equal(isPastReviewOverlayHoldRequest(pastReq, holdMap), true);
  assert.equal(canCopyNeisItem(futureReq, new Set(), holdMap), false);
  assert.equal(canCopyNeisItem(pastReq, new Set(), holdMap), true);
  assert.equal(canCopyNeisItem(pastNeisSwap, new Set(), null), true);

  const resolved = resolveOverlayHoldItems(report.overlayHolds, report.heldSubstitutionIds, [futureReq, pastReq]);
  assert.equal(resolved.find((it) => it.id === "sub-future")?.isExcluded, true);
  assert.equal(resolved.find((it) => it.id === "sub-past")?.isPastReview, true);

  const alerts = buildOverlayHoldAlertItems(summary);
  assert.equal(alerts.some((a) => a.badge.includes("실시 확인 필요 2건")), true);
  assert.equal(
    getLedgerAlertTitle({ hasOverlayReview: true }),
    "지난 대강·주차 교환 실시 확인 필요 안내 (집계 유지)"
  );
});

test("최신 보류 이력(recorded, historyMissing, partialPast)은 집계 제외/유지 의미와 상태 메타를 정확히 구분한다", () => {
  const report = {
    summary: {
      substitutionHeldCount: 1,
      crossWeekSwapHeldCount: 1,
      overlayHoldReviewCount: 2,
      overlayHoldRecordedCount: 1,
      overlayHoldHistoryMissingCount: 2,
      overlayHoldPartialPastCount: 1,
      heldSubstitutionLinkedMakeupCount: 1,
    },
    rows: [
      { className: "1-1", subject: "국어", heldSubstitutionHours: 1, heldLinkedMakeupHours: 1 },
    ],
    heldSubstitutionIds: ["sub-recorded-hold"],
    heldLinkedMakeupIds: ["mk-linked-1"],
    overlayHolds: [
      {
        requestId: "sub-recorded-hold",
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_PARTICIPANT_MISMATCH,
        reason: "교사 불일치 · 2026-04-01 판정 기록 기준으로 보류를 유지합니다",
        date: "2026-04-02",
        className: "1-1",
        period: 2,
        pastReview: false,
        recorded: true,
        recordedOn: "2026-04-01",
      },
      {
        requestId: "swap-partial",
        requestType: "CROSS_WEEK_SWAP",
        kind: OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
        code: OVERLAY_HOLD_CODE_LESSON_CHANGED,
        reason: "과목 변경 · 한쪽 날짜는 이미 지났습니다",
        date: "2026-04-20",
        className: "2-1",
        period: 3,
        pastReview: false,
        partialPast: true,
        historyMissing: true,
      },
      {
        requestId: "sub-past-recorded",
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
        reason: "날짜 전 반영 기록 있음",
        date: "2026-03-10",
        className: "1-2",
        period: 1,
        pastReview: true,
        recorded: true,
        recordedOn: "2026-03-09",
      },
      {
        requestId: "sub-past-missing",
        requestType: "SUBSTITUTE",
        kind: OVERLAY_HOLD_KIND_SUBSTITUTION,
        code: OVERLAY_HOLD_CODE_NO_SOURCE_LESSON,
        reason: "당시 판정 기록 없음",
        date: "2026-03-05",
        className: "1-3",
        period: 4,
        pastReview: true,
        historyMissing: true,
      },
    ],
  };

  const summary = summarizeOverlayHolds(report);
  assert.equal(summary.recordedHoldCount, 1);
  assert.equal(summary.partialPastCount, 1);
  assert.equal(summary.historyMissingCount, 2);
  assert.equal(summary.linkedMakeupCount, 1);
  assert.equal(summary.rowHeldLinkedMakeupTotal, 1);
  assert.equal(summary.hasLinkedMakeupHold, true);
  assert.deepEqual(summary.heldLinkedMakeupIds, ["mk-linked-1"]);

  const holdMap = buildOverlayHoldMap(report.overlayHolds, report.heldSubstitutionIds);
  const recHold = holdMap.get("sub-recorded-hold");
  const partialHold = holdMap.get("swap-partial");
  const pastRec = holdMap.get("sub-past-recorded");
  const pastMissing = holdMap.get("sub-past-missing");

  assert.equal(isOverlayHoldRecordedHold(recHold), true);
  assert.equal(isOverlayHoldExcluded(recHold), true);
  assert.equal(isOverlayHoldPartialPast(partialHold), true);
  assert.equal(isOverlayHoldExcluded(partialHold), true);
  assert.equal(isOverlayHoldHistoryMissing(partialHold), true);
  assert.equal(isOverlayHoldExcluded(pastRec), false);
  assert.equal(isOverlayHoldHistoryMissing(pastMissing), true);

  assert.equal(getOverlayHoldStatusMeta(recHold).badge, "기록 유지 보류 (집계 제외)");
  assert.equal(getOverlayHoldStatusMeta(partialHold).badge, "한쪽 경과 보류 (집계 제외)");
  assert.equal(getOverlayHoldStatusMeta(pastRec).subBadges[0].label, "2026-03-09 반영 기록");
  assert.equal(getOverlayHoldStatusMeta(pastMissing).subBadges[0].label, "당시 판정 기록 없음");

  assert.equal(canCopyNeisItem({ id: "sub-recorded-hold", requestType: "SUBSTITUTE", status: "APPROVED" }, new Set(), holdMap), false);
  assert.equal(canCopyNeisItem({ id: "swap-partial", requestType: "CROSS_WEEK_SWAP", status: "APPROVED" }, new Set(), holdMap), false);
  assert.equal(canCopyNeisItem({ id: "sub-past-recorded", requestType: "SUBSTITUTE", status: "APPROVED" }, new Set(), holdMap), true);
  assert.equal(canCopyNeisItem({ id: "sub-past-missing", requestType: "SUBSTITUTE", status: "APPROVED" }, new Set(), holdMap), true);

  // 보류 대강 연결 보강: /neis의 linkedSubstitutionHold 및 원장 heldLinkedMakeupIds 양쪽 모두 인식
  const mkFromNeis = {
    id: "mk-linked-1",
    requestType: "MAKEUP_CLASS",
    status: "APPROVED",
    linkedSubstitutionId: "sub-recorded-hold",
    linkedSubstitutionHold: report.overlayHolds[0],
  };
  const mkFromLedger = {
    id: "mk-linked-2",
    requestType: "MAKEUP_CLASS",
    status: "APPROVED",
    linkedSubstitutionId: "sub-recorded-hold",
  };
  assert.equal(isHeldLinkedMakeupRequest(mkFromNeis), true);
  assert.equal(getLinkedSubstitutionHoldForRequest(mkFromNeis)?.recordedOn, "2026-04-01");
  assert.equal(isHeldLinkedMakeupRequest(mkFromLedger, holdMap), true);
  assert.equal(isHeldLinkedMakeupRequest({ id: "mk-linked-only-id", requestType: "MAKEUP_CLASS", status: "APPROVED" }, null, new Set(["mk-linked-only-id"])), true);

  const linkedItems = resolveHeldLinkedMakeupItems(["mk-linked-1"], [mkFromNeis, mkFromLedger], holdMap);
  assert.equal(linkedItems.length, 2);

  const alerts = buildOverlayHoldAlertItems(summary);
  assert.equal(alerts.some((a) => a.badge.includes("결손 보충 미확정")), true);
  assert.equal(
    getLedgerAlertTitle({ hasLinkedMakeupHold: true }),
    "보류 대강 연결 보강 확인 필요 안내 (결손 보충 미확정)"
  );
});
