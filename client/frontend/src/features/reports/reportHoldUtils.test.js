import test from "node:test";
import assert from "node:assert/strict";
import {
  formatReportChangeDate,
  formatReportChangeDetail,
  formatReportChangeSlot,
  formatReportChangeType,
  summarizeReportHolds,
} from "./reportHoldUtils.js";

test("summarizeReportHolds는 heldChanges, reviewChangeIds, heldReasons, holdIndexError를 정확히 구분 집계한다", () => {
  const report = {
    totalHeldChanges: 2,
    heldChanges: [
      {
        id: "req-held-1",
        requestType: "SUBSTITUTE",
        targetDate: "2026-05-04",
        requesterName: "김교사",
        partnerName: "이교사",
        sourceCell: { className: "1-1", period: 2, subject: "국어", teacherId: "t1" },
        partnerId: "t2",
      },
      {
        id: "req-held-2",
        requestType: "MAKEUP_CLASS",
        makeupMode: "REPLACE_LESSON",
        targetDate: "2026-05-05",
        requesterName: "박교사",
        partnerName: "최교사",
        sourceCell: { className: "1-2", period: 3, subject: "수학", teacherId: "t4" },
        targetCell: { className: "1-2", period: 3, subject: "영어", teacherId: "t3" },
      },
    ],
    heldReasons: {
      "req-held-1": "확정 행사로 수업이 열리지 않습니다",
      "req-held-2": "보강 칸이 정규 시간표 변경으로 반영되지 않았습니다",
    },
    approvedChanges: [
      {
        id: "req-ok-1",
        requestType: "SUBSTITUTE",
        targetDate: "2026-04-01",
      },
      {
        id: "req-past-review",
        requestType: "SUBSTITUTE",
        targetDate: "2026-03-10",
        requesterName: "김교사",
        partnerName: "정교사",
        sourceCell: { className: "1-1", period: 4, subject: "국어", teacherId: "t1" },
        partnerId: "t5",
      },
      {
        id: "req-linked-makeup",
        requestType: "MAKEUP_CLASS",
        targetDate: "2026-05-08",
        linkedSubstitutionId: "req-held-1",
        requesterName: "김교사",
        targetCell: { className: "1-1", period: 5, subject: "국어", teacherId: "t1" },
      },
    ],
    reviewChangeIds: ["req-past-review", "req-linked-makeup", "req-missing-from-approved"],
    holdIndexError: "",
  };

  const out = summarizeReportHolds(report);
  assert.equal(out.hasHoldIndexError, false);
  assert.equal(out.hasHeldChanges, true);
  assert.equal(out.hasReviewChanges, true);
  assert.equal(out.hasPastReviewChanges, true);
  assert.equal(out.hasLinkedMakeupReviewChanges, true);
  assert.equal(out.hasAnyNotice, true);
  assert.equal(out.totalHeldChanges, 2);
  assert.equal(out.reviewCount, 3);
  assert.equal(out.pastReviewCount, 2);
  assert.equal(out.linkedMakeupReviewCount, 1);
  assert.equal(out.heldItems[0].reason, "확정 행사로 수업이 열리지 않습니다");
  assert.equal(out.heldItems[0].typeLabel, "대강");
  assert.equal(out.reviewItems[0].id, "req-past-review");
  assert.equal(out.reviewItems[0].isLinkedMakeupReview, false);
  assert.equal(out.reviewItems[0].request?.targetDate, "2026-03-10");
  assert.equal(out.reviewItems[1].id, "req-linked-makeup");
  assert.equal(out.reviewItems[1].isLinkedMakeupReview, true);
  assert.match(out.reviewItems[1].reason, /결손이 확정되지 않았습니다/);
  assert.equal(out.reviewItems[2].id, "req-missing-from-approved");
  assert.equal(out.reviewItems[2].request, null);

  const teachersMap = {
    t1: { name: "김교사" },
    t2: { name: "이교사" },
    t3: { name: "박교사" },
    t4: { name: "최교사" },
  };
  assert.equal(formatReportChangeType("CROSS_WEEK_SWAP"), "주차 교환");
  assert.equal(formatReportChangeDate(report.heldChanges[0]), "2026-05-04");
  assert.equal(formatReportChangeSlot(report.heldChanges[0]), "1-1반 2교시");
  assert.equal(formatReportChangeDetail(report.heldChanges[0], teachersMap), "국어 · 김교사 → 이교사");
  assert.equal(
    formatReportChangeDetail(report.heldChanges[1], teachersMap),
    "수업 대체 보강 · 수학(최교사) → 영어(박교사)"
  );
});

test("summarizeReportHolds는 holdIndexError가 있으면 숨기지 않고 내부 오류 문구를 사용자 친화적 일반 안내로 치환한다", () => {
  const out = summarizeReportHolds({
    totalHeldChanges: 0,
    heldChanges: [],
    reviewChangeIds: [],
    holdIndexError: "시간표 반영 보류 여부를 계산하지 못해 보류 건도 실적에 포함했습니다: db timeout",
  });
  assert.equal(out.hasHoldIndexError, true);
  assert.equal(out.hasHeldChanges, false);
  assert.equal(out.hasReviewChanges, false);
  assert.equal(out.hasAnyNotice, true);
  assert.doesNotMatch(out.holdIndexError, /db timeout/i);
  assert.match(out.holdIndexError, /잠시 후 다시 시도/);
});
