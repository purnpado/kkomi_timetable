import React, { useState } from "react";
import { ArrowRight, Check, Handshake, X } from "lucide-react";
import {
  collectCellTeacherIds,
  formatEmptyMakeupSummary,
  formatMakeupReplaceSummary,
  isEmptyPeriodMakeupRequest,
  isMakeupReplaceRequest,
} from "../../features/timetable/makeupReplaceUtils";
import {
  getRescheduleNextSummary,
  getRescheduleOriginalSummary,
  isRescheduleMakeupRequest,
} from "../../features/timetable/makeupRescheduleUtils";
import {
  formatRequestCellTeachers,
  getPendingAgreementsForUser,
  getRequestParticipants,
  isRequestAllParticipantsAgreed,
} from "../../features/timetable/agreementUiUtils";

export { getRequestParticipants, isRequestAllParticipantsAgreed, getPendingAgreementsForUser };

const DAYS = ["", "월", "화", "수", "목", "금"];

// PartnerAgreementBanner는 상대(참여) 교사 로그인 시 상단 또는 대시보드에서
// 수업교환·연쇄교환 요청을 원클릭으로 [동의] 또는 [거절]할 수 있게 노출하는 알림 배너입니다.
export default function PartnerAgreementBanner({
  requests = [],
  user,
  teachersMap = {},
  onRespond,
  variant = "banner",
}) {
  const [busyId, setBusyId] = useState("");
  const pending = getPendingAgreementsForUser(requests, user?.id);
  if (pending.length === 0) return null;

  const handleAction = async (reqItem, agreed, decline) => {
    if (!onRespond || busyId) return;
    setBusyId(`${reqItem.id}-${decline ? "decline" : "agree"}`);
    try {
      await onRespond(reqItem, agreed, decline);
    } finally {
      setBusyId("");
    }
  };

  const renderSummary = (r) => {
    const steps = r.chainSteps || [];
    if (steps.length >= 2) {
      const myStep = steps.find((st) => st.teacherId === user.id);
      if (myStep) {
        return (
          <span>
            <b>{myStep.className}반 {myStep.subject}</b> ({DAYS[myStep.fromDay]}{myStep.fromPeriod}교시{" "}
            <ArrowRight size={11} style={{ verticalAlign: "middle" }} /> {DAYS[myStep.toDay]}{myStep.toPeriod}교시)
          </span>
        );
      }
      return <span>{steps.length}단계 연쇄 교환 ({r.sourceCell?.className}반 {r.sourceCell?.subject})</span>;
    }
    if (isRescheduleMakeupRequest(r)) {
      const orig = getRescheduleOriginalSummary(r, requests, teachersMap);
      const next = getRescheduleNextSummary(r, teachersMap);
      return (
        <span>
          기존 <b>{orig.date || "-"} {orig.period}교시</b>({orig.makeupTeacherNames}){" "}
          <ArrowRight size={11} style={{ verticalAlign: "middle" }} />{" "}
          새 <b>{next.date || "-"} {next.period}교시 {next.className}반 {next.subject}</b>({next.makeupTeacherNames})
          {next.isReplace ? ` · 원수업 ${next.donorSubject}(${next.donorTeacherNames}) 대체` : ""}
        </span>
      );
    }
    if (isMakeupReplaceRequest(r)) {
      const info = formatMakeupReplaceSummary(r, teachersMap);
      return (
        <span>
          <b>{info.className}반 {DAYS[info.dayOfWeek] || ""}{info.period}교시</b>{" "}
          원수업 {info.donorSubject}({info.donorTeacherNames}){" "}
          <ArrowRight size={11} style={{ verticalAlign: "middle" }} />{" "}
          <b>보강 {info.makeupSubject}({info.makeupTeacherNames})</b>
        </span>
      );
    }
    if (isEmptyPeriodMakeupRequest(r)) {
      const info = formatEmptyMakeupSummary(r, teachersMap);
      return (
        <span>
          <b>{info.date ? `${info.date} ` : ""}{info.className}반 {DAYS[info.dayOfWeek] || ""}{info.period}교시 {info.subject}</b>{" "}
          · 보강 교사 <b>{info.makeupTeacherNames}</b>
        </span>
      );
    }
    const src = r.sourceCell || {};
    const tgt = r.targetCell || {};
    const srcTeacherIds = collectCellTeacherIds(src);
    const showSrcTeachers =
      srcTeacherIds.length > 1 || (srcTeacherIds.length === 1 && srcTeacherIds[0] !== String(r.requesterId || "").trim());
    const srcTeacherLabel = showSrcTeachers ? formatRequestCellTeachers(src, teachersMap, "") : "";
    return (
      <span>
        <b>{src.className}반 {src.subject}</b>
        {srcTeacherLabel ? `(${srcTeacherLabel})` : ""} ({DAYS[src.dayOfWeek] || ""}{src.period}교시
        {tgt.dayOfWeek && tgt.period && (tgt.dayOfWeek !== src.dayOfWeek || tgt.period !== src.period) ? (
          <>
            {" "}
            <ArrowRight size={11} style={{ verticalAlign: "middle" }} /> {DAYS[tgt.dayOfWeek] || ""}{tgt.period}교시
          </>
        ) : null}
        )
      </span>
    );
  };

  if (variant === "card") {
    return (
      <div className="card" style={{ borderColor: "#f59f00", background: "#fffbeb" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800, fontSize: 15, color: "#92400e" }}>
            <Handshake size={16} />{" "}
            {pending.some((r) => isRescheduleMakeupRequest(r) || isMakeupReplaceRequest(r) || isEmptyPeriodMakeupRequest(r))
              ? "내 동의가 필요한 수업교환·보강 요청"
              : "내 동의가 필요한 수업교환 요청"}
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>{pending.length}건</span>
          </div>
          <span style={{ fontSize: 12, color: "#78350f" }}>동의 시 일과계 최종 승인 대기열로 전달되며, 거절 시 신청자에게 즉시 안내됩니다.</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {pending.map((r) => {
            const participants = getRequestParticipants(r, teachersMap);
            const agreedCount = participants.filter((p) => p.agreed).length;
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
                  borderRadius: 10,
                  background: "#ffffff",
                  border: "1px solid #fcd34d",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 13 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span className={`badge ${r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? "badge-blue" : "badge-amber"}`}>
                      {r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? `일회성(${r.targetDate || "해당 주"})` : "정규"}
                    </span>
                    {(r.chainSteps || []).length >= 2 && (
                      <span className="badge badge-amber">{r.chainSteps.length}단계 연쇄</span>
                    )}
                    {isRescheduleMakeupRequest(r) && (
                      <span className="badge badge-blue">보강 재편성</span>
                    )}
                    {isMakeupReplaceRequest(r) && (
                      <span className="badge badge-blue">수업 대체 보강</span>
                    )}
                    {isEmptyPeriodMakeupRequest(r) && (
                      <span className="badge badge-blue">빈 교시 보강</span>
                    )}
                    <b>
                      {r.requesterName} 선생님의{" "}
                      {isRescheduleMakeupRequest(r)
                        ? "보강 일정 재편성 요청"
                        : isMakeupReplaceRequest(r)
                          ? "수업 대체형 보강 요청"
                          : isEmptyPeriodMakeupRequest(r)
                            ? "빈 교시 보강 요청"
                            : "수업교환 요청"}
                    </b>
                    {participants.length > 1 && (
                      <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                        동의 {agreedCount}/{participants.length}명
                      </span>
                    )}
                  </div>
                  <div style={{ color: "#334155", fontSize: 12.5 }}>
                    {renderSummary(r)}
                    {r.reason ? <span style={{ color: "#64748b", marginLeft: 8 }}>· {r.reason}</span> : null}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-green"
                    disabled={Boolean(busyId)}
                    onClick={() => handleAction(r, true, false)}
                  >
                    <Check size={13} /> 동의
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={Boolean(busyId)}
                    onClick={() => handleAction(r, false, true)}
                  >
                    <X size={13} /> 거절
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className="no-print"
      style={{
        background: "#fff9db",
        borderBottom: "1px solid #fcc419",
        padding: "8px 18px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      {pending.slice(0, 3).map((r) => {
        const participants = getRequestParticipants(r, teachersMap);
        const agreedCount = participants.filter((p) => p.agreed).length;
        return (
        <div
          key={r.id}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            fontSize: 12.5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", color: "#78350f" }}>
            <Handshake size={14} color="#d97706" />
            <span className={`badge ${r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? "badge-blue" : "badge-amber"}`}>
              {r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? `일회성(${r.targetDate || "해당 주"})` : "정규"}
            </span>
            {(r.chainSteps || []).length >= 2 && (
              <span className="badge badge-amber">{r.chainSteps.length}단계 연쇄</span>
            )}
            {isRescheduleMakeupRequest(r) && (
              <span className="badge badge-blue">보강 재편성</span>
            )}
            {isMakeupReplaceRequest(r) && (
              <span className="badge badge-blue">수업 대체 보강</span>
            )}
            {isEmptyPeriodMakeupRequest(r) && (
              <span className="badge badge-blue">빈 교시 보강</span>
            )}
            {participants.length > 1 && (
              <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                동의 {agreedCount}/{participants.length}명
              </span>
            )}
            <span>
              <b>
                {r.requesterName} 선생님의{" "}
                {isRescheduleMakeupRequest(r)
                  ? "보강 일정 재편성 요청"
                  : isMakeupReplaceRequest(r)
                    ? "수업 대체형 보강 요청"
                    : isEmptyPeriodMakeupRequest(r)
                      ? "빈 교시 보강 요청"
                      : "수업교환 요청"}
              </b>{" "}
              · {renderSummary(r)}
            </span>
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button
              type="button"
              className="btn btn-sm btn-green"
              disabled={Boolean(busyId)}
              onClick={() => handleAction(r, true, false)}
            >
              <Check size={12} /> 동의
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={Boolean(busyId)}
              onClick={() => handleAction(r, false, true)}
            >
              <X size={12} /> 거절
            </button>
          </div>
        </div>
        );
      })}
      {pending.length > 3 && (
        <div style={{ fontSize: 11.5, color: "#92400e", fontWeight: 600 }}>
          외 {pending.length - 3}건의 동의 대기 요청이 더 있습니다. 대시보드 또는 [결보강 · 시간표 운영]에서 확인하세요.
        </div>
      )}
    </div>
  );
}
