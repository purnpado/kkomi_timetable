import React, { useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { AlertBox } from "../../components/ui/SmartVisualKit";
import {
  buildHeldMakeupIdSet,
  isHeldMakeupRequest,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";
import {
  filterNeisEligibleRequests,
  isNotHeldMakeupRequest,
} from "./makeupNotHeldUtils";
import {
  getEffectiveSourceLessonResult,
  getSourceLessonStateMeta,
  partitionNotHeldSourceRequests,
  SOURCE_LESSON_HELD,
  SOURCE_LESSON_NOT_HELD,
} from "./makeupSourceLessonUtils";
import {
  OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP,
  OVERLAY_HOLD_KIND_SUBSTITUTION,
  buildOverlayHoldMap,
  canCopyNeisItem,
  formatActualTeachersLabel,
  getLinkedSubstitutionHoldForRequest,
  getOverlayHoldCodeMeta,
  getOverlayHoldForRequest,
  getOverlayHoldKindLabel,
  getOverlayHoldStatusMeta,
  isOverlayHoldPastReview,
  mergeNeisItemsWithFallback,
} from "./overlayHoldUtils";

// NeisHelperCard는 서버 /api/timetable/neis 목록을 기준으로 나이스(NEIS) 입력을 돕고,
// 보강 적용 보류·사후 미실시 정정(NOT_HELD) 및 미래 대강·주차 교환 반영 보류(!pastReview)의 복사를 차단합니다.
// 지난 날짜 실시 확인 필요(pastReview)는 미반영으로 단정하거나 자동 제외하지 않고 확인 안내와 함께 복사를 허용합니다.
export default function NeisHelperCard({
  serverUrl = "",
  user = null,
  approvedList = [],
  requests = [],
  heldMakeupIds = [],
  heldSubstitutionIds = [],
  heldLinkedMakeupIds = [],
  overlayHolds = [],
  teachersMap = {},
  onNotify,
}) {
  const [neisItems, setNeisItems] = useState(null);
  const [neisLoadError, setNeisLoadError] = useState("");

  useEffect(() => {
    let alive = true;
    if (!serverUrl || !user?.id) {
      setNeisItems(null);
      setNeisLoadError("");
      return () => { alive = false; };
    }
    setNeisLoadError("");
    apiFetch(serverUrl, "/api/timetable/neis", user.id)
      .then((list) => {
        if (alive && Array.isArray(list)) {
          setNeisItems(list);
          setNeisLoadError("");
        }
      })
      .catch((err) => {
        if (alive) {
          setNeisItems(null);
          setNeisLoadError(
            toFriendlyApiError(
              err,
              "나이스 입력 도우미 목록을 불러오지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요."
            )
          );
        }
      });
    return () => { alive = false; };
  }, [serverUrl, user?.id, approvedList, requests]);

  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);
  const heldLinkedIdSet = useMemo(() => buildHeldMakeupIdSet(heldLinkedMakeupIds), [heldLinkedMakeupIds]);
  const overlayHoldMap = useMemo(
    () => buildOverlayHoldMap(overlayHolds, heldSubstitutionIds),
    [overlayHolds, heldSubstitutionIds]
  );
  const baseList = useMemo(
    () => mergeNeisItemsWithFallback(neisItems, approvedList),
    [neisItems, approvedList]
  );
  const eligibleList = useMemo(() => filterNeisEligibleRequests(baseList), [baseList]);
  const heldMakeupCount = useMemo(
    () => eligibleList.filter((r) => isHeldMakeupRequest(r, heldIdSet)).length,
    [eligibleList, heldIdSet]
  );
  const { heldSubCount, heldSwapCount, reviewOverlayCount, linkedSubHoldCount } = useMemo(() => {
    let sub = 0;
    let swap = 0;
    let review = 0;
    let linkedSub = 0;
    for (const r of eligibleList) {
      const linkedHold = !isHeldMakeupRequest(r, heldIdSet)
        ? getLinkedSubstitutionHoldForRequest(r, overlayHoldMap, heldLinkedIdSet)
        : null;
      if (linkedHold) linkedSub += 1;
      const h = getOverlayHoldForRequest(r, overlayHoldMap);
      if (!h) continue;
      if (isOverlayHoldPastReview(h)) {
        review += 1;
        continue;
      }
      if (h.kind === OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP) swap += 1;
      else if (h.kind === OVERLAY_HOLD_KIND_SUBSTITUTION || h.requestId) sub += 1;
    }
    return { heldSubCount: sub, heldSwapCount: swap, reviewOverlayCount: review, linkedSubHoldCount: linkedSub };
  }, [eligibleList, overlayHoldMap, heldIdSet, heldLinkedIdSet]);
  const overlayHoldCount = heldSubCount + heldSwapCount;

  const notHeldCount = useMemo(
    () => (requests || []).filter((r) => isNotHeldMakeupRequest(r)).length,
    [requests]
  );
  const sourcePartition = useMemo(
    () => partitionNotHeldSourceRequests(requests),
    [requests]
  );
  const uncertainSourceList = sourcePartition.pending;
  const notHeldSourceList = sourcePartition.notHeld;
  const heldSourceList = sourcePartition.held;
  const allSourceLessonList = sourcePartition.all;

  const alertItems = [];
  if (heldSubCount > 0) {
    alertItems.push({
      badge: `대강 반영 보류 ${heldSubCount}건 · 복사 차단`,
      tone: "red",
      message: "원수업 없음·행사·담당 교사 변경 등으로 실제 시간표에 반영되지 못한 일회성 대강은 나이스 복사가 차단되었습니다. 원인을 확인해 재신청·재확인하세요.",
    });
  }
  if (heldSwapCount > 0) {
    alertItems.push({
      badge: `주차 교환 반영 보류 ${heldSwapCount}건 · 복사 차단`,
      tone: "red",
      message: "교환 칸 수업 변경·교사 불일치 등으로 양쪽 모두 미반영된 주차 교환은 나이스 복사가 차단되었습니다. 재확인·재신청이 필요합니다.",
    });
  }
  if (reviewOverlayCount > 0) {
    alertItems.push({
      badge: `지난 대강·교환 실시 확인 필요 ${reviewOverlayCount}건 (복사 가능)`,
      tone: "amber",
      message: "날짜가 지난 건은 당시 반영 기록 또는 판정 기록 부재로 미반영으로 단정하지 않았습니다. 실제 실시 여부를 확인한 뒤 나이스에 입력하세요.",
    });
  }
  if (linkedSubHoldCount > 0) {
    alertItems.push({
      badge: `보류 대강 연결 보강 ${linkedSubHoldCount}건 (결손 보충 미확정)`,
      tone: "amber",
      message: "연결된 대강이 반영 보류(집계 제외)되어 이 보강이 회복할 결손이 확정되지 않았습니다. 확정된 결손 보충으로 처리하지 말고 대강 반영 여부와 시수를 확인한 뒤 입력하세요.",
    });
  }
  if (heldMakeupCount > 0) {
    alertItems.push({
      badge: `보강 적용 보류 ${heldMakeupCount}건 · 미반영`,
      tone: "red",
      message: "실제 주차 시간표에 반영되지 못한 보류 보강은 실시·확정 수업이 아니므로 나이스에 입력하지 마세요.",
    });
  }
  if (notHeldCount > 0) {
    alertItems.push({
      badge: `미실시 정정 ${notHeldCount}건 · 입력 제외`,
      tone: "red",
      message: "사후 미실시로 정정(NOT_HELD)된 보강은 나이스 입력 목록에서 자동으로 제외되었습니다.",
    });
  }
  if (uncertainSourceList.length > 0) {
    alertItems.push({
      badge: `원수업 실시 확인 필요 ${uncertainSourceList.length}건`,
      tone: "amber",
      message:
        "미실시로 정정된 수업 대체 보강의 내어준 원수업은 실제 진행 여부가 확인되지 않아 나이스 일괄 자료·시수 합계에 실시 수업으로 집계되지 않습니다. 실제 진행 여부를 확인한 뒤 입력 여부를 판단하세요.",
    });
  }
  if (notHeldSourceList.length > 0) {
    alertItems.push({
      badge: `원수업 미실시 확인 ${notHeldSourceList.length}건 · 시수 제외`,
      tone: "red",
      message:
        "일과계가 미실시로 확인한 원수업은 나이스 일괄 자료·교사별 시수 합계에서 실시 수업으로 세지 않습니다.",
    });
  }
  if (heldSourceList.length > 0) {
    alertItems.push({
      badge: `원수업 실시 확인 ${heldSourceList.length}건 · 정상 수업`,
      tone: "green",
      message:
        "일과계가 실제 진행됨으로 확인한 원수업은 나이스 일괄 자료·교사별 시수 합계에서 정상 수업으로 집계됩니다.",
    });
  }

  const hasMakeupExclusion = heldMakeupCount > 0 || notHeldCount > 0 || notHeldSourceList.length > 0;
  const hasReviewNotice = reviewOverlayCount > 0 || linkedSubHoldCount > 0 || uncertainSourceList.length > 0;
  const alertTitle =
    overlayHoldCount > 0 && (hasMakeupExclusion || hasReviewNotice)
      ? "반영 보류·미실시 정정 복사 차단 및 확인 필요 안내"
      : overlayHoldCount > 0
        ? "대강·주차 교환 반영 보류 항목은 나이스 복사가 차단됩니다 (재확인 필요)"
        : hasReviewNotice && hasMakeupExclusion
          ? "적용 보류·미실시 정정 제외 및 확인 필요 안내"
          : linkedSubHoldCount > 0 && reviewOverlayCount === 0 && uncertainSourceList.length === 0
            ? "보류 대강 연결 보강 확인 필요 안내 (결손 보충 미확정)"
            : reviewOverlayCount > 0 && uncertainSourceList.length > 0
              ? "지난 대강·교환 및 원수업 실시 확인 필요 안내"
              : reviewOverlayCount > 0
                ? "지난 대강·주차 교환 실시 확인 필요 안내 (자동 제외 안 함)"
                : uncertainSourceList.length > 0
                  ? "원수업 실시 확인 필요 항목 안내 (실시 확정 아님)"
                  : "적용 보류·미실시 정정 보강은 나이스 입력 대상이 아닙니다";

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>나이스(NEIS) 입력 도우미 (확정 순 정렬)</h3>
      {neisLoadError && (
        <AlertBox
          tone="red"
          title="나이스 입력 도우미 조회 오류"
          items={[{ badge: "조회 실패", tone: "red", message: neisLoadError }]}
        />
      )}
      {alertItems.length > 0 && (
        <AlertBox
          tone="amber"
          title={alertTitle}
          items={alertItems}
        />
      )}
      {eligibleList.length === 0 ? (
        <div style={{ fontSize: 13, color: "#64748b" }}>확정된 수업 변경 내역이 없습니다.</div>
      ) : (
        <div style={{ maxHeight: 280, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr><th>구분/일자</th><th>교시</th><th>과목코드</th><th>변경 내역</th></tr>
            </thead>
            <tbody>
              {eligibleList.map((r) => {
                const makeupHeld = isHeldMakeupRequest(r, heldIdSet);
                const overlayHold = getOverlayHoldForRequest(r, overlayHoldMap);
                const linkedSubHold = !makeupHeld
                  ? getLinkedSubstitutionHoldForRequest(r, overlayHoldMap, heldLinkedIdSet)
                  : null;
                const isPastReview = isOverlayHoldPastReview(overlayHold);
                const isExcludedOverlayHold = Boolean(overlayHold) && !isPastReview;
                const copyAllowed = canCopyNeisItem(r, heldIdSet, overlayHoldMap);
                const isHeld = makeupHeld || isExcludedOverlayHold;
                const isReviewHighlight = isPastReview || Boolean(linkedSubHold);
                const holdMeta = overlayHold ? getOverlayHoldCodeMeta(overlayHold.code) : null;
                const holdStatusMeta = overlayHold ? getOverlayHoldStatusMeta(overlayHold) : null;
                const linkedHoldMeta = linkedSubHold ? getOverlayHoldCodeMeta(linkedSubHold.code) : null;
                const kindLabel = overlayHold ? getOverlayHoldKindLabel(overlayHold.kind) : "";
                const actualTeachers = overlayHold ? formatActualTeachersLabel(overlayHold, teachersMap) : "";
                const cell = r.targetCell?.className ? r.targetCell : r.sourceCell;
                const displayDate = overlayHold?.date || r.targetDate || r.sourceDate || "정규";
                const displayClass = overlayHold?.className || cell?.className || "-";
                const displayPeriod = overlayHold?.period || cell?.period || "-";

                return (
                  <tr
                    key={r.id}
                    style={
                      isHeld
                        ? { background: "#fff5f5", color: "#64748b" }
                        : isReviewHighlight
                          ? { background: "#fffbeb" }
                          : undefined
                    }
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>
                      <span
                        className={`badge ${
                          isHeld
                            ? "badge-red"
                            : isReviewHighlight
                              ? "badge-amber"
                              : r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP"
                                ? "badge-blue"
                                : "badge-amber"
                        }`}
                        style={{ marginRight: 4 }}
                      >
                        {isExcludedOverlayHold
                          ? holdStatusMeta?.shortBadge || `${overlayHold.kind === OVERLAY_HOLD_KIND_CROSS_WEEK_SWAP ? "교환" : "대강"} 보류`
                          : isPastReview
                            ? holdStatusMeta?.shortBadge || "실시 확인 필요"
                            : makeupHeld
                              ? "보강 보류(미반영)"
                              : linkedSubHold
                                ? "연결 대강 보류"
                                : r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP"
                                  ? "일회성"
                                  : "정규"}
                      </span>
                      {displayDate} · {displayClass}
                    </td>
                    <td>{displayPeriod}교시</td>
                    <td>
                      {!copyAllowed ? (
                        <span className="badge badge-red">
                          {isExcludedOverlayHold ? "복사 차단" : "입력 제외"}
                        </span>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-start" }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              navigator.clipboard?.writeText(r.sourceCell?.subjectCode || "");
                              onNotify?.("나이스 코드 복사", `과목코드 '${r.sourceCell?.subjectCode}'가 복사되었습니다.`);
                            }}
                          >
                            <Copy size={11} /> {r.sourceCell?.subjectCode || "코드"}
                          </button>
                          {isPastReview && (
                            <span style={{ fontSize: 10.5, color: "#92400e", fontWeight: 600 }}>실시 확인 후 입력</span>
                          )}
                          {linkedSubHold && (
                            <span style={{ fontSize: 10.5, color: "#92400e", fontWeight: 600 }}>결손 보충 미확정</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      {isExcludedOverlayHold && (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 3 }}>
                          <span className="badge badge-red">{kindLabel} {holdStatusMeta?.shortBadge || "반영 보류"}</span>
                          <span className={`badge badge-${holdMeta.tone}`}>{holdMeta.label}</span>
                          {(holdStatusMeta?.subBadges || []).map((sb, idx) => (
                            <span key={`${r.id}-esb-${idx}`} className={`badge badge-${sb.tone}`}>{sb.label}</span>
                          ))}
                          {actualTeachers && <span className="badge badge-gray">실제 칸: {actualTeachers}</span>}
                        </div>
                      )}
                      {isPastReview && (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 3 }}>
                          <span className="badge badge-amber">{kindLabel} 실시 확인 필요</span>
                          {(holdStatusMeta?.subBadges || []).map((sb, idx) => (
                            <span key={`${r.id}-psb-${idx}`} className={`badge badge-${sb.tone}`}>{sb.label}</span>
                          ))}
                          <span className="badge badge-gray">{holdMeta.label}</span>
                          {actualTeachers && <span className="badge badge-gray">실제 칸: {actualTeachers}</span>}
                        </div>
                      )}
                      {linkedSubHold && (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 3 }}>
                          <span className="badge badge-amber">연결 대강 반영 보류 · 결손 보충 미확정</span>
                          {linkedSubHold.code && <span className="badge badge-gray">{linkedHoldMeta.label}</span>}
                          {linkedSubHold.date && <span className="badge badge-gray">대강 {linkedSubHold.date}</span>}
                        </div>
                      )}
                      {makeupHeld && <span className="badge badge-red" style={{ marginRight: 4 }}>보강 적용 보류</span>}
                      <span style={isHeld ? { textDecoration: "line-through" } : undefined}>
                        {isMakeupReplaceRequest(r) ? (
                          <>
                            <span className={`badge ${isHeld ? "badge-gray" : "badge-blue"}`} style={{ marginRight: 4 }}>
                              수업대체 보강
                            </span>
                            {r.sourceCell?.subject} → {r.targetCell?.subject}
                          </>
                        ) : (
                          `${r.requesterName} → ${r.partnerName}`
                        )}
                      </span>
                      {overlayHold?.reason && (
                        <div style={{ fontSize: 11, color: isPastReview ? "#92400e" : "#b91c1c", marginTop: 2 }}>
                          {overlayHold.reason}
                        </div>
                      )}
                      {linkedSubHold && (
                        <div style={{ fontSize: 11, color: "#92400e", marginTop: 2 }}>
                          {linkedSubHold.reason || "연결된 대강이 반영 보류(집계 제외)되어 이 보강이 회복할 결손이 확정되지 않았습니다. 시수 확정 전 확인하세요."}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {allSourceLessonList.length > 0 && (
        <div
          style={{
            border: "1px dashed #d97706",
            borderRadius: 10,
            background: "#fffbeb",
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, fontWeight: 800, color: "#92400e" }}>
              미실시 보강 · 원수업 실시 확인 현황 (나이스 자료·합계 반영 기준)
            </span>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {uncertainSourceList.length > 0 && (
                <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>확인 필요 {uncertainSourceList.length}건</span>
              )}
              {notHeldSourceList.length > 0 && (
                <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>미실시 확인 {notHeldSourceList.length}건</span>
              )}
              {heldSourceList.length > 0 && (
                <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>실시 확인 {heldSourceList.length}건</span>
              )}
            </div>
          </div>
          <div style={{ maxHeight: 160, overflowY: "auto", background: "#ffffff", borderRadius: 8, border: "1px solid #fde68a" }}>
            <table className="table" style={{ margin: 0, fontSize: 12 }}>
              <thead>
                <tr>
                  <th>일자 · 학급</th>
                  <th>교시</th>
                  <th>원수업</th>
                  <th>미실시 보강</th>
                  <th>원수업 확인 상태</th>
                </tr>
              </thead>
              <tbody>
                {allSourceLessonList.map((r) => {
                  const src = r.sourceCell || {};
                  const tgt = r.targetCell || {};
                  const sr = getEffectiveSourceLessonResult(r);
                  const sm = getSourceLessonStateMeta(sr);
                  const rowBg = sr === SOURCE_LESSON_NOT_HELD ? "#fff5f5" : sr === SOURCE_LESSON_HELD ? "#f0fdf4" : "#fffbeb";
                  return (
                    <tr key={`source-lesson-${r.id}`} style={{ background: rowBg }}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        <b>{r.targetDate || r.sourceDate || "-"}</b> · {src.className || tgt.className || "-"}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{src.period || tgt.period || "-"}교시</td>
                      <td>
                        <b style={sr === SOURCE_LESSON_NOT_HELD ? { textDecoration: "line-through", color: "#c92a2a" } : undefined}>
                          {src.subject || "-"}
                        </b>
                      </td>
                      <td style={{ color: "#64748b", textDecoration: "line-through" }}>
                        {tgt.subject || "-"} (미실시)
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className={`badge badge-${sm.tone}`}>
                          {sm.symbol} {sm.label}{sr === SOURCE_LESSON_NOT_HELD ? " (시수 제외)" : sr === SOURCE_LESSON_HELD ? " (정상 집계)" : ""}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
