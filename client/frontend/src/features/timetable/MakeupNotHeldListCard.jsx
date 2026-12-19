import React, { useMemo, useState } from "react";
import { Ban, CalendarClock, CalendarX2, ClipboardCheck, History, RotateCcw } from "lucide-react";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import MakeupNotHeldModal from "./MakeupNotHeldModal";
import MakeupCancelModal from "./MakeupCancelModal";
import MakeupRescheduleModal from "./MakeupRescheduleModal";
import MakeupSourceLessonModal from "./MakeupSourceLessonModal";
import {
  buildHeldMakeupIdSet,
  formatMakeupReplaceSummary,
  getApprovedMakeupApplicationMeta,
  isMakeupReplaceRequest,
  isMakeupRequest,
} from "./makeupReplaceUtils";
import {
  canCorrectMakeupNotHeld,
  getLatestNotHeldCorrection,
  getLocalTodayISO,
  isNotHeldMakeupRequest,
} from "./makeupNotHeldUtils";
import {
  canCancelApprovedMakeup,
  getLatestMakeupCancellation,
  isCancelledMakeupRequest,
} from "./makeupCancelUtils";
import {
  canRescheduleApprovedMakeup,
  isCancelledByReschedule,
} from "./makeupRescheduleUtils";
import { buildOverlayHoldMap, getLinkedSubstitutionHoldForRequest } from "./overlayHoldUtils";
import {
  getEffectiveSourceLessonResult,
  getSourceLessonStateMeta,
  SOURCE_LESSON_HELD,
  SOURCE_LESSON_NOT_HELD,
} from "./makeupSourceLessonUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

const FILTER_OPTIONS = [
  { id: "ALL", label: "전체" },
  { id: "PLANNED", label: "예정 (실시 전)" },
  { id: "CORRECTABLE", label: "일자 경과" },
  { id: "NOT_HELD", label: "미실시 정정" },
  { id: "CANCELLED", label: "취소됨" },
];

// MakeupNotHeldListCard는 승인(APPROVED)·취소(CANCELLED)·미실시 정정(NOT_HELD) 보강(빈 교시·수업 대체형 전체)의
// 실시 전 개별 취소, 사후 미실시 정정·복원 및 이력 조회 진입점을 제공합니다.
export default function MakeupNotHeldListCard({
  serverUrl,
  user,
  isAdmin = false,
  requests = [],
  heldMakeupIds = [],
  heldLinkedMakeupIds = [],
  overlayHolds = [],
  teachers = [],
  teachersMap = {},
  onRefresh,
  onNotify,
}) {
  const [filter, setFilter] = useState("ALL");
  const [selectedNotHeldId, setSelectedNotHeldId] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [selectedCancelId, setSelectedCancelId] = useState("");
  const [selectedRescheduleId, setSelectedRescheduleId] = useState("");
  const todayISO = useMemo(() => getLocalTodayISO(), []);
  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);
  const heldLinkedIdSet = useMemo(() => buildHeldMakeupIdSet(heldLinkedMakeupIds), [heldLinkedMakeupIds]);
  const overlayHoldMap = useMemo(() => buildOverlayHoldMap(overlayHolds), [overlayHolds]);

  const items = useMemo(() => {
    return (requests || [])
      .filter((r) => {
        if (!isMakeupRequest(r)) return false;
        const st = String(r.status || "").trim().toUpperCase();
        return st === "APPROVED" || st === "NOT_HELD" || st === "CANCELLED";
      })
      .map((r) => {
        const notHeld = isNotHeldMakeupRequest(r);
        const cancelled = isCancelledMakeupRequest(r);
        const isReplace = isMakeupReplaceRequest(r);
        const appMeta = notHeld || cancelled ? null : getApprovedMakeupApplicationMeta(r, heldIdSet, todayISO);
        const linkedSubHold =
          !notHeld && !cancelled && !appMeta?.held
            ? getLinkedSubstitutionHoldForRequest(r, overlayHoldMap, heldLinkedIdSet)
            : null;
        const elig = canCorrectMakeupNotHeld(r, isAdmin, todayISO);
        const cancelElig = canCancelApprovedMakeup(r, isAdmin, todayISO);
        const rescheduleElig = canRescheduleApprovedMakeup(r, { userId: user?.id, isAdmin, requests, todayISO });
        const cancelledByReschedule = isCancelledByReschedule(r);
        const latest = cancelled ? getLatestMakeupCancellation(r) : getLatestNotHeldCorrection(r);
        return { req: r, notHeld, cancelled, linkedSubHold, cancelledByReschedule, isReplace, appMeta, elig, cancelElig, rescheduleElig, latest };
      })
      .sort((a, b) => {
        if (a.notHeld !== b.notHeld) return a.notHeld ? -1 : 1;
        if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1;
        return String(b.req.targetDate || b.req.sourceDate || "").localeCompare(
          String(a.req.targetDate || a.req.sourceDate || "")
        );
      });
  }, [requests, heldIdSet, heldLinkedIdSet, overlayHoldMap, todayISO, isAdmin, user?.id]);

  const counts = useMemo(() => {
    let notHeld = 0;
    let sourcePending = 0;
    let sourceNotHeld = 0;
    let sourceHeld = 0;
    let cancelled = 0;
    let passed = 0;
    let planned = 0;
    for (const item of items) {
      if (item.notHeld) {
        notHeld += 1;
        if (item.isReplace) {
          const sr = getEffectiveSourceLessonResult(item.req);
          if (sr === SOURCE_LESSON_HELD) sourceHeld += 1;
          else if (sr === SOURCE_LESSON_NOT_HELD) sourceNotHeld += 1;
          else sourcePending += 1;
        }
      } else if (item.cancelled) {
        cancelled += 1;
      } else if (item.elig.canMark || (item.appMeta && item.appMeta.state === "DONE")) {
        passed += 1;
      } else {
        planned += 1;
      }
    }
    return { total: items.length, notHeld, sourcePending, sourceNotHeld, sourceHeld, cancelled, passed, planned };
  }, [items]);

  const filteredItems = useMemo(() => {
    switch (filter) {
      case "NOT_HELD":
        return items.filter((i) => i.notHeld);
      case "CANCELLED":
        return items.filter((i) => i.cancelled);
      case "CORRECTABLE":
        return items.filter((i) => !i.notHeld && !i.cancelled && (i.elig.canMark || i.appMeta?.state === "DONE"));
      case "PLANNED":
        return items.filter((i) => !i.notHeld && !i.cancelled && i.appMeta?.state !== "DONE" && !i.elig.canMark);
      case "ALL":
      default:
        return items;
    }
  }, [items, filter]);

  const selectedNotHeldRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedNotHeldId) || null,
    [requests, selectedNotHeldId]
  );
  const selectedSourceRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedSourceId) || null,
    [requests, selectedSourceId]
  );
  const selectedCancelRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedCancelId) || null,
    [requests, selectedCancelId]
  );
  const selectedRescheduleRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedRescheduleId) || null,
    [requests, selectedRescheduleId]
  );

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}>
            <CalendarX2 size={15} color="#3b5bdb" /> 보강 실시 현황 · 취소 · 사후 미실시 정정
          </h3>
          <HelpTip
            label="보강 취소·미실시 정정 기준"
            text="실시 전(당일 포함) 승인 보강은 일과계만 사유와 함께 개별 취소(CANCELLED)할 수 있으며 기록은 보존됩니다. 날짜가 지난 승인 보강은 자동 실시 처리되며, 실제 미실시 확인 시 일과계가 NOT_HELD로 정정할 수 있습니다."
          />
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>전체 {counts.total}건</span>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            예정 {counts.planned}건
          </span>
          <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
            일자 경과 {counts.passed}건
          </span>
          {counts.notHeld > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
              미실시 정정 {counts.notHeld}건
            </span>
          )}
          {counts.cancelled > 0 && (
            <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
              취소됨 {counts.cancelled}건
            </span>
          )}
        </div>

        <div className="segmented-control" role="tablist" aria-label="보강 미실시 정정 필터">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={filter === opt.id}
              className={`segmented-btn ${filter === opt.id ? "active" : ""}`}
              style={{ padding: "4px 10px", fontSize: 12 }}
              onClick={() => setFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {counts.notHeld > 0 && (
        <AlertBox
          tone="amber"
          title="사후 미실시로 정정된 보강이 있습니다"
          items={[
            {
              badge: `미실시 정정 ${counts.notHeld}건 (NOT_HELD)`,
              tone: "red",
              message:
                "미실시 정정 보강은 이력이 보존되며 학기 원장 시수·연결 대강 보충·나이스 입력 도우미에서 자동 제외됩니다.",
            },
            ...(counts.sourcePending > 0
              ? [
                  {
                    badge: `원수업 실시 확인 필요 ${counts.sourcePending}건`,
                    tone: "amber",
                    message:
                      "수업 대체 보강이 미실시로 정정된 교시는 내어준 원수업의 실제 진행 여부가 확인되지 않아 시간표·원장·나이스에서 확인 필요로 구분됩니다.",
                  },
                ]
              : []),
            ...(counts.sourceNotHeld > 0
              ? [
                  {
                    badge: `원수업 미실시 확인 ${counts.sourceNotHeld}건`,
                    tone: "red",
                    message: "원수업도 진행되지 않음으로 확인된 교시는 시간표·나이스·시수 합계에서 제외됩니다(원장은 설정된 기준에 따라 반영).",
                  },
                ]
              : []),
            ...(counts.sourceHeld > 0
              ? [
                  {
                    badge: `원수업 실시 확인 ${counts.sourceHeld}건`,
                    tone: "green",
                    message: "원수업이 실제 진행된 것으로 확인된 교시는 정상 수업으로 집계됩니다.",
                  },
                ]
              : []),
          ]}
        />
      )}

      {filteredItems.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          {items.length === 0
            ? "승인·취소되거나 미실시 정정된 보강(MAKEUP_CLASS) 내역이 없습니다."
            : "선택한 조건에 해당하는 보강 내역이 없습니다."}
        </div>
      ) : (
        <div style={{ maxHeight: 280, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>일자 · 교시 · 학급</th>
                <th>보강 유형 · 내용</th>
                <th>상태</th>
                <th>최근 취소 · 정정 사유</th>
                <th style={{ width: 176 }}>재편성 · 취소 · 정정</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map(({ req, notHeld, cancelled, linkedSubHold, cancelledByReschedule, isReplace, appMeta, elig, cancelElig, rescheduleElig, latest }) => {
                const mr = isReplace ? formatMakeupReplaceSummary(req, teachersMap) : null;
                const tgt = req.targetCell || {};
                const src = req.sourceCell || {};
                const dateLabel = req.targetDate || req.sourceDate || "-";
                const dayLabel = DAYS[tgt.dayOfWeek || src.dayOfWeek] || "-";
                const periodLabel = tgt.period || src.period ? `${tgt.period || src.period}교시` : "-";
                const classLabel = tgt.className || src.className ? `${tgt.className || src.className}반` : "-";
                const teacherName = teachersMap[tgt.teacherId]?.name || req.partnerName || req.requesterName || "-";
                const rowDimmed = notHeld || cancelled;
                const isPlannedAction = !notHeld && !cancelled && !cancelElig.datePassed;
                return (
                  <tr
                    key={req.id}
                    style={
                      notHeld
                        ? { background: "#fff5f5", color: "#64748b" }
                        : cancelled
                          ? { background: "#f8fafc", color: "#64748b" }
                          : undefined
                    }
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <b>{dateLabel}</b> ({dayLabel}) {periodLabel} · {classLabel}
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                        <span className="badge badge-gray">{isReplace ? "수업 대체" : "빈 교시"}</span>
                        {req.linkedSubstitutionId && (
                          <span className="badge badge-amber" style={{ fontSize: 10 }}>
                            {linkedSubHold ? "연결 대강 보류 · 결손 보충 미확정" : "대강 연결"}
                          </span>
                        )}
                        <span style={rowDimmed ? { textDecoration: "line-through" } : undefined}>
                          {isReplace
                            ? `${mr.donorSubject}(${mr.donorTeacherNames}) → ${mr.makeupSubject}(${mr.makeupTeacherNames})`
                            : `${tgt.subject || src.subject || "-"} (${teacherName})`}
                        </span>
                      </div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {notHeld ? (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 3 }}>
                          <span className="badge badge-red">미실시 정정 (NOT_HELD)</span>
                          {isReplace && (() => {
                            const sm = getSourceLessonStateMeta(getEffectiveSourceLessonResult(req));
                            return (
                              <span className={`badge badge-${sm.tone}`} style={{ fontSize: 10 }}>
                                {sm.symbol} {sm.label}
                              </span>
                            );
                          })()}
                        </div>
                      ) : cancelled ? (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 3 }}>
                          <span className={`badge ${cancelledByReschedule ? "badge-blue" : "badge-gray"}`}>
                            {cancelledByReschedule ? "재편성 대체 (CANCELLED)" : "취소됨 (CANCELLED)"}
                          </span>
                          {latest?.sameDay && (
                            <span className="badge badge-red" style={{ fontSize: 10 }}>당일 취소</span>
                          )}
                        </div>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          <span className={`badge badge-${appMeta.tone}`}>{appMeta.label}</span>
                          {cancelElig.sameDay && (
                            <span className="badge badge-red" style={{ fontSize: 10 }}>당일</span>
                          )}
                          {rescheduleElig.hasPendingReschedule && (
                            <span className="badge badge-amber" style={{ fontSize: 10 }}>재편성 대기 중</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: 12, maxWidth: 220 }}>
                      {latest ? (
                        <div>
                          <div style={{ color: latest.reason ? "#1e293b" : "#64748b" }}>
                            {latest.reason || (isAdmin ? "-" : "일과계 전용 비공개")}
                          </div>
                          <div style={{ fontSize: 11, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                            {latest.decidedBy || (isAdmin ? "-" : "비공개")} · {latest.decidedAt || "-"}
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: "#94a3b8" }}>-</span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                        {rescheduleElig.canReschedule && (
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => setSelectedRescheduleId(req.id)}>
                            <CalendarClock size={12} /> 재편성
                          </button>
                        )}
                        {cancelled ? (
                          <button type="button" className="btn btn-sm" onClick={() => setSelectedCancelId(req.id)}>
                            <History size={12} /> 취소 이력
                          </button>
                        ) : cancelElig.canCancel ? (
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => setSelectedCancelId(req.id)}>
                            <Ban size={12} /> 취소
                          </button>
                        ) : isPlannedAction ? (
                          <button type="button" className="btn btn-sm" onClick={() => setSelectedCancelId(req.id)}>
                            <History size={12} /> 이력
                          </button>
                        ) : (
                          <>
                            {notHeld && isReplace && isAdmin && (
                              <button type="button" className="btn btn-sm" onClick={() => setSelectedSourceId(req.id)}>
                                <ClipboardCheck size={12} /> 원수업 확인
                              </button>
                            )}
                            <button
                              type="button"
                              className={`btn btn-sm ${notHeld && elig.canRestore ? "btn-primary" : elig.canMark ? "btn-danger" : ""}`}
                              onClick={() => setSelectedNotHeldId(req.id)}
                            >
                              {notHeld && elig.canRestore ? (
                                <><RotateCcw size={12} /> 복원 · 이력</>
                              ) : elig.canMark ? (
                                <><CalendarX2 size={12} /> 미실시 정정</>
                              ) : (
                                <><History size={12} /> 이력 보기</>
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <MakeupNotHeldModal
        open={Boolean(selectedNotHeldId)}
        onOpenChange={(open) => { if (!open) setSelectedNotHeldId(""); }}
        request={selectedNotHeldRequest}
        heldMakeupIds={heldMakeupIds}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        onChanged={onRefresh}
        onNotify={onNotify}
      />

      <MakeupSourceLessonModal
        open={Boolean(selectedSourceId)}
        onOpenChange={(open) => { if (!open) setSelectedSourceId(""); }}
        request={selectedSourceRequest}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        onChanged={onRefresh}
        onNotify={onNotify}
      />

      <MakeupCancelModal
        open={Boolean(selectedCancelId)}
        onOpenChange={(open) => { if (!open) setSelectedCancelId(""); }}
        request={selectedCancelRequest}
        requests={requests}
        heldMakeupIds={heldMakeupIds}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        onChanged={onRefresh}
        onNotify={onNotify}
      />

      <MakeupRescheduleModal
        open={Boolean(selectedRescheduleId)}
        onOpenChange={(open) => { if (!open) setSelectedRescheduleId(""); }}
        request={selectedRescheduleRequest}
        requests={requests}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachers={teachers}
        teachersMap={teachersMap}
        onChanged={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}
