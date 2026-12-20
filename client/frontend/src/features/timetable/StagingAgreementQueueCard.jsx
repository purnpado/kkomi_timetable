import React from "react";
import { AlertTriangle, Check, CheckSquare, Handshake, RotateCcw, Trash2, X } from "lucide-react";
import { getRequestParticipants, isRequestAllParticipantsAgreed } from "../../components/ui/PartnerAgreementBanner";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import {
  collectCellTeacherIds,
  formatEmptyMakeupSummary,
  formatMakeupReplaceSummary,
  isEmptyPeriodMakeupRequest,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";
import {
  getRescheduleNextSummary,
  getRescheduleOriginalSummary,
  isRescheduleMakeupRequest,
} from "./makeupRescheduleUtils";
import { formatRequestCellTeachers, getStagingAgreementActions } from "./agreementUiUtils";

// StagingAgreementQueueCard는 승인 대기 중인 수업 변경·결보강 요청의 참여 교사별 동의 현황을 표시하고,
// 참여자 본인의 동의·거절·내 동의 취소와 일과계의 사유 필수 예외 승인 검토 흐름을 구분해 제공합니다.
export default function StagingAgreementQueueCard({
  items = [],
  allRequests = [],
  user,
  isAdmin = false,
  teachersMap = {},
  onAgreeAction,
  onOpenApproval,
  onCancelRequest,
}) {
  const readyCount = items.filter((r) => isRequestAllParticipantsAgreed(r, getRequestParticipants(r, teachersMap))).length;
  const waitingCount = items.length - readyCount;

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}>
            <Handshake size={15} color="#3b5bdb" /> 대기 중인 수업 변경 · 참여 교사 동의 현황
          </h3>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>{items.length}건</span>
          {waitingCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>동의 대기 {waitingCount}건</span>
          )}
          {readyCount > 0 && (
            <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>전원 동의 {readyCount}건</span>
          )}
          <HelpTip
            label="동의·예외 승인 구분"
            text="참여 교사 본인만 직접 동의·거절·내 동의 취소를 처리할 수 있습니다. 미동의 건을 일과계가 승인해야 할 때는 대리 동의 대신 [예외 승인 검토]에서 사유를 입력해 예외 확정합니다."
          />
        </div>
      </div>

      {items.length === 0 ? (
        <div style={{ fontSize: 13, color: "#64748b" }}>현재 승인 대기 중인 수업교환·결보강 요청이 없습니다.</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {items.map((r) => {
            const participants = getRequestParticipants(r, teachersMap);
            const allAgreed = isRequestAllParticipantsAgreed(r, participants);
            const actions = getStagingAgreementActions({
              request: r,
              userId: user?.id,
              isAdmin,
              participants,
              allAgreed,
            });
            const isMakeupReplace = isMakeupReplaceRequest(r);
            const isReschedule = isRescheduleMakeupRequest(r);
            const isEmptyMakeup = isEmptyPeriodMakeupRequest(r);
            const mrInfo = isMakeupReplace ? formatMakeupReplaceSummary(r, teachersMap) : null;
            const emInfo = isEmptyMakeup ? formatEmptyMakeupSummary(r, teachersMap) : null;
            const rsOrig = isReschedule ? getRescheduleOriginalSummary(r, allRequests, teachersMap) : null;
            const rsNext = isReschedule ? getRescheduleNextSummary(r, teachersMap) : null;
            const srcTeacherIds = collectCellTeacherIds(r.sourceCell);
            const showSrcTeachers =
              !isMakeupReplace &&
              !isReschedule &&
              !isEmptyMakeup &&
              (srcTeacherIds.length > 1 || (srcTeacherIds.length === 1 && srcTeacherIds[0] !== String(r.requesterId || "").trim()));
            const srcTeacherLabel = showSrcTeachers ? formatRequestCellTeachers(r.sourceCell, teachersMap, "") : "";
            const tgtTeacherLabel =
              !isMakeupReplace && !isReschedule && !isEmptyMakeup
                ? formatRequestCellTeachers(r.targetCell, teachersMap, r.partnerName || "")
                : "";
            const memoText = String(r.agreementNote || "").trim();
            const reasonText = String(r.reason || "").trim();

            return (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 10,
                  padding: "10px 12px",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: 8,
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, minWidth: 0, flex: "1 1 320px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span className={`badge ${r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? "badge-blue" : "badge-amber"}`}>
                      {r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? `일회성(${r.targetDate || "해당 주"})` : "정규"}
                    </span>
                    {(r.chainSteps || []).length >= 2 && (
                      <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>{r.chainSteps.length}단계 연쇄</span>
                    )}
                    {isReschedule && (
                      <>
                        <span className="badge badge-blue">보강 재편성</span>
                        <span className="badge badge-amber">기존 보강 유지 중</span>
                      </>
                    )}
                    {isMakeupReplace && (
                      <>
                        <span className="badge badge-blue">수업 대체 보강</span>
                        <span className="badge badge-amber">여유 수동확인 필요</span>
                      </>
                    )}
                    {isEmptyMakeup && (
                      <span className="badge badge-blue">빈 교시 보강</span>
                    )}
                    {isReschedule ? (
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>
                        기존 {rsOrig.date || "-"} {rsOrig.period}교시({rsOrig.makeupTeacherNames}) → <b>새 {rsNext.date || "-"} {rsNext.period}교시 {rsNext.className}반 {rsNext.subject}</b>({rsNext.makeupTeacherNames})
                        {rsNext.isReplace ? ` · 원수업 ${rsNext.donorSubject}(${rsNext.donorTeacherNames}) 대체` : ""}
                      </span>
                    ) : isMakeupReplace ? (
                      <span>
                        <b>{mrInfo.className}반 {mrInfo.period}교시</b>{" "}
                        원수업 {mrInfo.donorSubject}({mrInfo.donorTeacherNames}) → <b>보강 {mrInfo.makeupSubject}({mrInfo.makeupTeacherNames})</b>
                      </span>
                    ) : isEmptyMakeup ? (
                      <span style={{ fontVariantNumeric: "tabular-nums" }}>
                        <b>{emInfo.className}반 {emInfo.period}교시 {emInfo.subject}</b> · 보강 교사 <b>{emInfo.makeupTeacherNames}</b>
                        {r.requesterName && r.requesterName !== emInfo.makeupTeacherNames ? ` (신청: ${r.requesterName})` : ""}
                      </span>
                    ) : (
                      <span>
                        <b>{r.requesterName}</b> ↔ <b>{tgtTeacherLabel || r.partnerName}</b> ({r.sourceCell?.className} {r.sourceCell?.period}교시 {r.sourceCell?.subject}
                        {srcTeacherLabel ? ` · 원수업 ${srcTeacherLabel}` : ""})
                      </span>
                    )}
                  </div>

                  {(reasonText || memoText) && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12, color: "#475569" }}>
                      {reasonText && <span>{reasonText}</span>}
                      {memoText && memoText !== reasonText && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <span className="badge badge-gray">참고 메모</span>
                          <span style={{ color: "#64748b" }}>{memoText}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {participants.length > 0 && (
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                      {participants.map((p) => (
                        <span key={p.id} className={`badge ${p.agreed ? "badge-green" : "badge-red"}`}>
                          {p.name}{p.id === user?.id ? " (나)" : ""}: {p.agreed ? "동의 완료" : "동의 대기"}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge badge-${actions.statusBadge.tone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    {actions.statusBadge.label}
                    {actions.totalParticipants > 1 ? ` (${actions.agreedCount}/${actions.totalParticipants})` : ""}
                  </span>

                  {actions.canAgree && (
                    <button type="button" className="btn btn-sm btn-green" onClick={() => onAgreeAction?.(r, true, false)}>
                      <Check size={12} /> 동의
                    </button>
                  )}
                  {actions.canDecline && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => onAgreeAction?.(r, false, true)}>
                      <X size={12} /> 거절
                    </button>
                  )}
                  {actions.canCancelMyAgreement && (
                    <button type="button" className="btn btn-sm" onClick={() => onAgreeAction?.(r, false, false)}>
                      <RotateCcw size={12} /> 내 동의 취소
                    </button>
                  )}

                  {actions.canOpenApproval && onOpenApproval && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpenApproval(r.id)}>
                      <CheckSquare size={12} /> 승인 검토
                    </button>
                  )}
                  {actions.canOpenExceptionApproval && onOpenApproval && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ borderColor: "#f59f00", color: "#9c4221", background: "#fff9db" }}
                      title="참여 교사 미동의 건은 비교 승인 창에서 사유를 입력해 예외 확정합니다"
                      onClick={() => onOpenApproval(r.id)}
                    >
                      <AlertTriangle size={12} /> 예외 승인 검토
                    </button>
                  )}

                  {actions.canCancelRequest && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => onCancelRequest?.(r)}>
                      <Trash2 size={12} /> 신청 취소
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
