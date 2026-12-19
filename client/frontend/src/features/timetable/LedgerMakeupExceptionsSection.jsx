import React, { useMemo, useState } from "react";
import { AlertTriangle, CalendarX2, ClipboardCheck, History, RotateCcw } from "lucide-react";
import { FoldCard } from "../../components/ui/SmartVisualKit";
import MakeupNotHeldModal from "./MakeupNotHeldModal";
import MakeupSourceLessonModal from "./MakeupSourceLessonModal";
import { formatMakeupReplaceSummary } from "./makeupReplaceUtils";
import { getEffectiveSourceLessonResult, getSourceLessonStateMeta } from "./makeupSourceLessonUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// LedgerMakeupExceptionsSection은 학기 시수 원장에서 제외된
// 적용 보류 보강(heldMakeupIds)과 사후 미실시 정정 보강(notHeldMakeupIds) 목록을 각각 접기 카드로 보여 줍니다.
export default function LedgerMakeupExceptionsSection({
  heldItems = [],
  notHeldItems = [],
  heldMakeupIds = [],
  requests = [],
  teachersMap = {},
  serverUrl = "",
  user = null,
  isAdmin = false,
  onChanged,
  onNotify,
}) {
  const [selectedId, setSelectedId] = useState("");
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const selectedRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedId) || null,
    [requests, selectedId]
  );
  const selectedSourceRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedSourceId) || null,
    [requests, selectedSourceId]
  );

  if (heldItems.length === 0 && notHeldItems.length === 0) {
    return null;
  }

  return (
    <>
      {heldItems.length > 0 && (
        <FoldCard
          defaultOpen
          title="적용 보류 보강 목록 (시간표 미반영 · 집계 제외)"
          subtitle="승인 기록은 보존되지만 실제 주차 시간표에 적용되지 않아 실제 실시·확정 시수에 포함되지 않습니다."
          badge={`보류 ${heldItems.length}건`}
        >
          <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid #fecaca", borderRadius: 8 }}>
            <table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>일자 · 교시 · 학급</th>
                  <th>보강 유형</th>
                  <th>보강 내용 (미반영)</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {heldItems.map(({ id, request, isReplace }) => {
                  const mr = isReplace ? formatMakeupReplaceSummary(request, teachersMap) : null;
                  const tgt = request?.targetCell || {};
                  const src = request?.sourceCell || {};
                  const dateLabel = request?.targetDate || request?.sourceDate || "-";
                  const dayLabel = DAYS[tgt.dayOfWeek || src.dayOfWeek] || "-";
                  const periodLabel = tgt.period || src.period ? `${tgt.period || src.period}교시` : "-";
                  const classLabel = tgt.className || src.className ? `${tgt.className || src.className}반` : "-";
                  return (
                    <tr key={id} style={{ background: "#fff5f5", color: "#64748b" }}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {request ? (
                          <><b>{dateLabel}</b> ({dayLabel}) {periodLabel} · {classLabel}</>
                        ) : (
                          <span>요청 ID: {id}</span>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="badge badge-gray">{isReplace ? "수업 대체 보강" : "보강"}</span>
                      </td>
                      <td>
                        <div style={{ textDecoration: "line-through", color: "#64748b" }}>
                          {isReplace
                            ? `${mr.donorSubject}(${mr.donorTeacherNames}) → ${mr.makeupSubject}(${mr.makeupTeacherNames})`
                            : request
                              ? `${tgt.subject || src.subject || "-"} (${teachersMap[tgt.teacherId]?.name || request.partnerName || "-"})`
                              : `보강 요청 ${id}`}
                        </div>
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                          <AlertTriangle size={11} /> 실제 시간표 미반영 · 보충/예정/실시 집계 제외
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="badge badge-red">적용 보류 (미반영)</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </FoldCard>
      )}

      {notHeldItems.length > 0 && (
        <FoldCard
          defaultOpen
          title="사후 미실시 정정 보강 목록 (NOT_HELD · 집계 제외)"
          subtitle="날짜 경과 후 일과계가 미실시로 정정한 보강입니다. 이력은 보존되며 원장 추가 시수·예정·실시·연결 대강 보충·나이스 입력에서 제외됩니다."
          badge={`미실시 정정 ${notHeldItems.length}건`}
        >
          <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #fecaca", borderRadius: 8 }}>
            <table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>일자 · 교시 · 학급</th>
                  <th>보강 유형 · 내용 (미실시)</th>
                  <th>정정 사유 · 처리자</th>
                  <th>상태</th>
                  <th style={{ width: 118 }}>복원 · 이력</th>
                </tr>
              </thead>
              <tbody>
                {notHeldItems.map(({ id, request, isReplace, latestCorrection }) => {
                  const mr = isReplace ? formatMakeupReplaceSummary(request, teachersMap) : null;
                  const tgt = request?.targetCell || {};
                  const src = request?.sourceCell || {};
                  const dateLabel = request?.targetDate || request?.sourceDate || "-";
                  const dayLabel = DAYS[tgt.dayOfWeek || src.dayOfWeek] || "-";
                  const periodLabel = tgt.period || src.period ? `${tgt.period || src.period}교시` : "-";
                  const classLabel = tgt.className || src.className ? `${tgt.className || src.className}반` : "-";
                  return (
                    <tr key={id} style={{ background: "#fff5f5", color: "#64748b" }}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {request ? (
                          <><b>{dateLabel}</b> ({dayLabel}) {periodLabel} · {classLabel}</>
                        ) : (
                          <span>요청 ID: {id}</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          <span className="badge badge-gray">{isReplace ? "수업 대체" : "빈 교시"}</span>
                          <span style={{ textDecoration: "line-through", color: "#64748b" }}>
                            {isReplace
                              ? `${mr.donorSubject}(${mr.donorTeacherNames}) → ${mr.makeupSubject}(${mr.makeupTeacherNames})`
                              : request
                                ? `${tgt.subject || src.subject || "-"} (${teachersMap[tgt.teacherId]?.name || request.partnerName || "-"})`
                                : `보강 요청 ${id}`}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          <CalendarX2 size={11} /> 미실시 정정 · 원장 시수·나이스 제외
                          {isReplace && (() => {
                            const sm = getSourceLessonStateMeta(getEffectiveSourceLessonResult(request));
                            return (
                              <span className={`badge badge-${sm.tone}`} style={{ fontSize: 10 }}>
                                {sm.symbol} {sm.label}
                              </span>
                            );
                          })()}
                        </div>
                      </td>
                      <td style={{ fontSize: 12, maxWidth: 220 }}>
                        {latestCorrection ? (
                          <>
                            <div style={{ color: latestCorrection.reason ? "#1e293b" : "#64748b" }}>
                              {latestCorrection.reason || (isAdmin ? "-" : "일과계 전용 비공개")}
                            </div>
                            <div style={{ fontSize: 11, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                              {latestCorrection.decidedBy || (isAdmin ? "-" : "비공개")} · {latestCorrection.decidedAt || "-"}
                            </div>
                          </>
                        ) : (
                          <span style={{ color: "#94a3b8" }}>-</span>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="badge badge-red">미실시 정정 (NOT_HELD)</span>
                      </td>
                      <td>
                        {request ? (
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                            {isReplace && isAdmin && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setSelectedSourceId(request.id)}
                              >
                                <ClipboardCheck size={12} /> 원수업 확인
                              </button>
                            )}
                            <button
                              type="button"
                              className={`btn btn-sm ${isAdmin ? "btn-primary" : ""}`}
                              onClick={() => setSelectedId(request.id)}
                            >
                              {isAdmin ? <><RotateCcw size={12} /> 복원 · 이력</> : <><History size={12} /> 이력 보기</>}
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: 11.5, color: "#94a3b8" }}>-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </FoldCard>
      )}

      <MakeupNotHeldModal
        open={Boolean(selectedId)}
        onOpenChange={(open) => { if (!open) setSelectedId(""); }}
        request={selectedRequest}
        heldMakeupIds={heldMakeupIds}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        onChanged={onChanged}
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
        onChanged={onChanged}
        onNotify={onNotify}
      />
    </>
  );
}
