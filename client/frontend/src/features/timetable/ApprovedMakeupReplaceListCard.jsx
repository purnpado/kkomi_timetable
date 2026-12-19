import React, { useMemo, useState } from "react";
import { AlertTriangle, Ban, CalendarCheck2, CalendarClock, CalendarX2, ClipboardCheck, History, RotateCcw } from "lucide-react";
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
import { getEffectiveSourceLessonResult, getSourceLessonStateMeta } from "./makeupSourceLessonUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// ApprovedMakeupReplaceListCard는 승인된 수업 대체형 보강의 실제 시간표 적용 상태,
// 적용 보류(미반영), 사후 미실시 정정(NOT_HELD) 상태를 구분해 보여 줍니다.
export default function ApprovedMakeupReplaceListCard({
  serverUrl = "",
  user = null,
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
        if (!isMakeupReplaceRequest(r)) return false;
        const st = String(r.status || "").toUpperCase();
        return st === "APPROVED" || st === "NOT_HELD" || st === "CANCELLED";
      })
      .map((r) => {
        const notHeld = isNotHeldMakeupRequest(r);
        const cancelled = isCancelledMakeupRequest(r);
        const appMeta = notHeld
          ? { state: "NOT_HELD", held: false, label: "미실시 정정 (NOT_HELD)", tone: "red" }
          : cancelled
            ? { state: "CANCELLED", held: false, label: "취소됨 (CANCELLED)", tone: "gray" }
            : getApprovedMakeupApplicationMeta(r, heldIdSet, todayISO);
        const linkedSubHold =
          !notHeld && !cancelled && !appMeta.held
            ? getLinkedSubstitutionHoldForRequest(r, overlayHoldMap, heldLinkedIdSet)
            : null;
        return {
          req: r,
          notHeld,
          cancelled,
          linkedSubHold,
          info: formatMakeupReplaceSummary(r, teachersMap),
          meta: appMeta,
          elig: canCorrectMakeupNotHeld(r, isAdmin, todayISO),
          cancelElig: canCancelApprovedMakeup(r, isAdmin, todayISO),
          rescheduleElig: canRescheduleApprovedMakeup(r, { userId: user?.id, isAdmin, requests, todayISO }),
          cancelledByReschedule: isCancelledByReschedule(r),
          latest: cancelled ? getLatestMakeupCancellation(r) : getLatestNotHeldCorrection(r),
        };
      })
      .sort((a, b) => {
        if (a.notHeld !== b.notHeld) return a.notHeld ? -1 : 1;
        if (a.cancelled !== b.cancelled) return a.cancelled ? 1 : -1;
        if (a.meta.held !== b.meta.held) return a.meta.held ? -1 : 1;
        return String(b.info.date || "").localeCompare(String(a.info.date || ""));
      });
  }, [requests, teachersMap, heldIdSet, heldLinkedIdSet, overlayHoldMap, todayISO, isAdmin, user?.id]);

  const notHeldCount = items.filter((item) => item.notHeld).length;
  const cancelledCount = items.filter((item) => item.cancelled).length;
  const heldCount = items.filter((item) => !item.notHeld && !item.cancelled && item.meta.held).length;
  const activeCount = items.length - heldCount - notHeldCount - cancelledCount;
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
            <CalendarCheck2 size={15} color="#3b5bdb" /> 승인된 수업 대체형 보강 적용 현황
          </h3>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            적용 중 {activeCount}건
          </span>
          {heldCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
              적용 보류 {heldCount}건 (미반영)
            </span>
          )}
          {notHeldCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
              미실시 정정 {notHeldCount}건
            </span>
          )}
          {cancelledCount > 0 && (
            <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
              취소됨 {cancelledCount}건
            </span>
          )}
          <HelpTip
            label="적용 보류·미실시 정정 기준"
            text="적용 보류는 정규 시간표 수정·행사로 실제 시간표에 미반영된 건이며, 미실시 정정(NOT_HELD)은 날짜가 지난 뒤 일과계가 실제 미실시를 확인해 정정한 건입니다. 두 경우 모두 원장 보충·예정·실시·내어준 수업 집계와 나이스 입력에서 제외됩니다."
          />
        </div>
      </div>

      {(heldCount > 0 || notHeldCount > 0) && (
        <AlertBox
          tone="amber"
          title="원장 집계·나이스 입력에서 제외된 수업 대체형 보강이 있습니다"
          items={[
            ...(heldCount > 0
              ? [
                  {
                    badge: `적용 보류 ${heldCount}건 · 미반영`,
                    tone: "red",
                    message:
                      "실제 시간표에 반영되지 못한 보류 항목은 학기 원장의 추가 시수·예정·실시 및 내어준 수업 참고 집계에서 제외되었습니다.",
                  },
                ]
              : []),
            ...(notHeldCount > 0
              ? [
                  {
                    badge: `미실시 정정 ${notHeldCount}건 · 원수업 실시 확인 필요`,
                    tone: "amber",
                    message:
                      "날짜 경과 후 일과계가 미실시로 정정한 항목은 원장 시수·나이스 입력에서 제외되며, 내어준 원수업은 실제 진행 여부가 미확정이라 '원수업 실시 확인 필요'로 표시됩니다.",
                  },
                ]
              : []),
          ]}
        />
      )}

      {items.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          아직 승인된 수업 대체형 보강 내역이 없습니다.
        </div>
      ) : (
        <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>일자 · 교시 · 학급</th>
                <th>원수업 → 보강</th>
                <th>실제 적용 상태</th>
                <th>메모 · 취소 · 정정 사유</th>
                {serverUrl && <th style={{ width: 170 }}>재편성 · 취소 · 정정</th>}
              </tr>
            </thead>
            <tbody>
              {items.map(({ req, notHeld, cancelled, linkedSubHold, cancelledByReschedule, info, meta, elig, cancelElig, rescheduleElig, latest }) => {
                const surplusNote = req?.donorSurplus?.note || "";
                const dimmed = meta.held || notHeld || cancelled;
                const isPlannedAction = !notHeld && !cancelled && !cancelElig.datePassed;
                return (
                  <tr
                    key={req.id}
                    style={
                      notHeld || meta.held
                        ? { background: "#fff5f5", color: "#64748b" }
                        : cancelled
                          ? { background: "#f8fafc", color: "#64748b" }
                          : undefined
                    }
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <b>{info.date || "-"}</b> ({DAYS[info.dayOfWeek] || "-"}) {info.period}교시 · {info.className}반
                    </td>
                    <td>
                      <div
                        style={
                          dimmed
                            ? { textDecoration: "line-through", color: "#64748b" }
                            : undefined
                        }
                      >
                        {info.donorSubject}({info.donorTeacherNames}) → <b>{info.makeupSubject}</b>({info.makeupTeacherNames})
                      </div>
                      {meta.held && (
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                          <AlertTriangle size={11} /> 시간표 미반영 · 원장 집계 제외
                        </div>
                      )}
                      {linkedSubHold && (
                        <div style={{ fontSize: 11, color: "#92400e", marginTop: 2, display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          <span className="badge badge-amber" style={{ fontSize: 10 }}>
                            연결 대강 보류 · 결손 보충 미확정
                          </span>
                          <span>회복할 결손이 확정되지 않아 시수 확인 필요</span>
                        </div>
                      )}
                      {notHeld && (() => {
                        const sm = getSourceLessonStateMeta(getEffectiveSourceLessonResult(req));
                        return (
                          <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <CalendarX2 size={11} /> 사후 미실시 정정 · 원장·나이스 제외
                            <span className={`badge badge-${sm.tone}`} style={{ fontSize: 10 }}>
                              {sm.symbol} {sm.label}
                            </span>
                          </div>
                        );
                      })()}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                        <span className={`badge badge-${cancelledByReschedule ? "blue" : meta.tone}`}>
                          {cancelledByReschedule ? "재편성 대체 (CANCELLED)" : meta.label}
                        </span>
                        {!cancelled && !notHeld && cancelElig.sameDay && (
                          <span className="badge badge-red" style={{ fontSize: 10 }}>당일</span>
                        )}
                        {!cancelled && !notHeld && rescheduleElig.hasPendingReschedule && (
                          <span className="badge badge-amber" style={{ fontSize: 10 }}>재편성 대기 중</span>
                        )}
                        {cancelled && latest?.sameDay && (
                          <span className="badge badge-red" style={{ fontSize: 10 }}>당일 취소</span>
                        )}
                      </div>
                    </td>
                    <td style={{ fontSize: 12, color: "#475569" }}>
                      {latest?.reason
                        ? latest.reason
                        : latest && !isAdmin
                          ? "일과계 전용 비공개"
                          : surplusNote || <span style={{ color: "#94a3b8" }}>-</span>}
                    </td>
                    {serverUrl && (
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
                              {notHeld && isAdmin && (
                                <button type="button" className="btn btn-sm" onClick={() => setSelectedSourceId(req.id)}>
                                  <ClipboardCheck size={12} /> 원수업
                                </button>
                              )}
                              <button
                                type="button"
                                className={`btn btn-sm ${notHeld && elig.canRestore ? "btn-primary" : elig.canMark ? "btn-danger" : ""}`}
                                onClick={() => setSelectedNotHeldId(req.id)}
                              >
                                {notHeld && elig.canRestore ? (
                                  <><RotateCcw size={12} /> 복원</>
                                ) : elig.canMark ? (
                                  <><CalendarX2 size={12} /> 미실시</>
                                ) : (
                                  <><History size={12} /> 이력</>
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {serverUrl && (
        <>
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
        </>
      )}
    </div>
  );
}
