import React from "react";
import { AlertTriangle, CalendarCheck2, CheckCircle2, Lock, XCircle } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import MakeupSameDayConfirmBox from "./MakeupSameDayConfirmBox";
import {
  formatMakeupLinkDecisionMeta,
  formatMakeupStatusMeta,
  isActionableLinkedMakeup,
  isExecutedLinkedMakeup,
  isSameDayConfirmRequiredMakeup,
  MAKEUP_ACTION_CANCEL,
  MAKEUP_ACTION_KEEP,
  normalizeMakeupAction,
} from "./makeupLinkUtils";

// LinkedMakeupsSection은 대강에 연결된 보강 목록을 표 형태로 보여 주고,
// 미인정→인정 변경 시 실시 전 보강별 유지(KEEP)/취소(CANCEL) 선택과
// 당일 승인 보강 CANCEL 시 실제 미실시 확인 체크, 실시 완료 보강의 기록 유지 안내를 제공합니다.
export default function LinkedMakeupsSection({
  entries = [],
  selectionActive = false,
  makeupActions = {},
  onChangeAction,
  sameDayConfirmIds = [],
  onToggleSameDayConfirm,
  teachersMap = {},
  disabled = false,
  title = "연결된 보강",
  showSubstitutionColumn = false,
  validationError = "",
}) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  const confirmedSet = new Set(
    (Array.isArray(sameDayConfirmIds) ? sameDayConfirmIds : []).map((id) => String(id || "").trim()).filter(Boolean)
  );
  const totalCols = showSubstitutionColumn ? 5 : 4;

  let actionableCount = 0;
  let executedCount = 0;
  let missingCount = 0;
  let requiredSameDayCount = 0;
  let missingSameDayCount = 0;
  for (const entry of entries) {
    const mk = entry?.makeup || entry;
    if (isExecutedLinkedMakeup(mk)) executedCount += 1;
    else if (isActionableLinkedMakeup(mk)) {
      actionableCount += 1;
      const chosen = normalizeMakeupAction(makeupActions?.[mk.requestId]);
      if (selectionActive && !chosen) {
        missingCount += 1;
      } else if (selectionActive && chosen === MAKEUP_ACTION_CANCEL && isSameDayConfirmRequiredMakeup(mk)) {
        requiredSameDayCount += 1;
        if (!confirmedSet.has(String(mk.requestId || "").trim())) {
          missingSameDayCount += 1;
        }
      }
    }
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "10px 12px",
        borderRadius: 10,
        background: selectionActive ? "#f8fafc" : "#ffffff",
        border:
          selectionActive && missingSameDayCount > 0
            ? "1.5px solid #f03e3e"
            : selectionActive && missingCount > 0
              ? "1.5px solid #f59f00"
              : "1px solid #cbd5e1",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <CalendarCheck2 size={15} color="#3b5bdb" aria-hidden="true" />
          <span style={{ fontSize: 13, fontWeight: 800, color: "#0f172a" }}>{title}</span>
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
            {entries.length}건
          </span>
          {selectionActive && actionableCount > 0 && (
            <span
              className={`badge ${missingCount > 0 ? "badge-red" : "badge-green"}`}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {missingCount > 0 ? `실시 전 ${missingCount}건 선택 필요` : `실시 전 ${actionableCount}건 선택 완료`}
            </span>
          )}
          {selectionActive && requiredSameDayCount > 0 && (
            <span
              className={`badge ${missingSameDayCount > 0 ? "badge-red" : "badge-green"}`}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {missingSameDayCount > 0 ? (
                <>
                  <AlertTriangle size={11} aria-hidden="true" /> 당일 미실시 확인 {missingSameDayCount}건 필요
                </>
              ) : (
                <>
                  <CheckCircle2 size={11} aria-hidden="true" /> 당일 미실시 확인 완료 ({requiredSameDayCount}건)
                </>
              )}
            </span>
          )}
          {executedCount > 0 && (
            <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
              실시 완료 {executedCount}건 · 기록 유지
            </span>
          )}
          <HelpTip
            label="연결 보강 처리 기준"
            text="미인정 대강을 인정으로 바꿀 때 실시 전 보강은 유지 또는 취소(관련 교사 알림, 별도 동의 불필요) 중 하나를 선택합니다. 당일 승인 보강을 취소할 때는 실제로 실시하지 않았음을 건별로 확인해야 하며, 이미 실시한 보강은 실제 실시 기록을 유지합니다."
          />
        </div>
      </div>

      <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8, background: "#fff" }}>
        <table className="table" style={{ margin: 0 }}>
          <thead>
            <tr>
              {showSubstitutionColumn && <th style={{ width: 150 }}>연결 대강</th>}
              <th style={{ width: 128 }}>보강 일시 · 학급</th>
              <th>과목 · 담당 교사</th>
              <th style={{ width: 140 }}>상태</th>
              <th style={{ width: selectionActive ? 205 : 175 }}>
                {selectionActive ? "처리 선택" : "최근 처리 이력"}
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const mk = entry?.makeup || entry;
              const subLabel = entry?.substitutionLabel || "";
              const statusMeta = formatMakeupStatusMeta(mk);
              const actionable = isActionableLinkedMakeup(mk);
              const executed = isExecutedLinkedMakeup(mk);
              const sameDayRequired = isSameDayConfirmRequiredMakeup(mk);
              const chosen = normalizeMakeupAction(makeupActions?.[mk.requestId]);
              const teacherName = teachersMap[mk.teacherId]?.name || mk.teacherId || "-";
              const needsChoice = selectionActive && actionable && !chosen;
              const showSameDayBox = selectionActive && actionable && chosen === MAKEUP_ACTION_CANCEL && sameDayRequired;
              const isSameDayConfirmed = confirmedSet.has(String(mk.requestId || "").trim());

              return (
                <React.Fragment key={mk.requestId}>
                  <tr
                    style={
                      showSameDayBox && !isSameDayConfirmed
                        ? { background: "#fff5f5" }
                        : needsChoice
                          ? { background: "#fffbeb" }
                          : undefined
                    }
                  >
                    {showSubstitutionColumn && (
                      <td style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums", color: "#334155" }}>
                        {subLabel}
                      </td>
                    )}
                    <td style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                      <div style={{ fontWeight: 700, color: "#0f172a" }}>{mk.targetDate || "-"}</div>
                      <div style={{ color: "#475569" }}>
                        {mk.className}반 {mk.period}교시
                      </div>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <div style={{ fontWeight: 700, color: "#0f172a" }}>{mk.subject || "-"}</div>
                      <div style={{ fontSize: 11.5, color: "#64748b" }}>{teacherName}</div>
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                        <span className={`badge ${statusMeta.cls}`}>{statusMeta.label}</span>
                        {sameDayRequired && (
                          <span className="badge badge-red">
                            <AlertTriangle size={10} aria-hidden="true" /> 오늘(당일) 보강
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      {selectionActive ? (
                        executed ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                            <span className="badge badge-green">
                              <Lock size={10} aria-hidden="true" /> 실시 기록 자동 유지
                            </span>
                            <span style={{ fontSize: 11, color: "#64748b" }}>취소 불가 · 실시 기록 보존</span>
                          </div>
                        ) : actionable ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div
                              className="segmented-control"
                              role="group"
                              aria-label={`${mk.targetDate || ""} ${mk.className}반 ${mk.period}교시 연결 보강 처리`}
                            >
                              <button
                                type="button"
                                className={`segmented-btn ${chosen === MAKEUP_ACTION_KEEP ? "active" : ""}`}
                                aria-pressed={chosen === MAKEUP_ACTION_KEEP}
                                disabled={disabled}
                                onClick={() => onChangeAction?.(mk.requestId, MAKEUP_ACTION_KEEP)}
                              >
                                <CheckCircle2 size={11} aria-hidden="true" /> 유지
                              </button>
                              <button
                                type="button"
                                className={`segmented-btn ${chosen === MAKEUP_ACTION_CANCEL ? "active" : ""}`}
                                aria-pressed={chosen === MAKEUP_ACTION_CANCEL}
                                disabled={disabled}
                                onClick={() => onChangeAction?.(mk.requestId, MAKEUP_ACTION_CANCEL)}
                              >
                                <XCircle size={11} aria-hidden="true" /> 취소
                              </button>
                            </div>
                            <span
                              style={{
                                fontSize: 11,
                                color:
                                  showSameDayBox && !isSameDayConfirmed
                                    ? "#c92a2a"
                                    : needsChoice
                                      ? "#b45309"
                                      : "#64748b",
                                fontWeight: needsChoice || (showSameDayBox && !isSameDayConfirmed) ? 700 : 400,
                              }}
                            >
                              {chosen === MAKEUP_ACTION_KEEP
                                ? "유지: 연결 보강 기록 유지"
                                : chosen === MAKEUP_ACTION_CANCEL
                                  ? showSameDayBox
                                    ? isSameDayConfirmed
                                      ? "당일 취소 · 실제 미실시 확인 완료"
                                      : "아래 당일 실제 미실시 확인 체크 필수"
                                    : "취소: CANCELLED 보존 · 교사 알림"
                                  : "필수 선택 (유지 또는 취소)"}
                            </span>
                          </div>
                        ) : (
                          <span className="badge badge-gray">처리 대상 아님</span>
                        )
                      ) : mk.lastDecision ? (
                        (() => {
                          const meta = formatMakeupLinkDecisionMeta(mk.lastDecision);
                          return (
                            <div style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                                <span className={`badge ${mk.lastDecision.action === MAKEUP_ACTION_CANCEL ? "badge-red" : "badge-blue"}`}>
                                  {meta.actionLabel}
                                </span>
                                {meta.originLabel && (
                                  <span className={`badge ${meta.isRescheduleInherited ? "badge-blue" : "badge-gray"}`}>
                                    {meta.originLabel}
                                  </span>
                                )}
                                {mk.lastDecision.sameDay && <span className="badge badge-red">당일 취소</span>}
                                {mk.lastDecision.sameDayNotHeldConfirmed && (
                                  <span className="badge badge-amber">미실시 확인</span>
                                )}
                              </div>
                              {meta.inheritedLabel && (
                                <span style={{ color: "#1d4ed8", fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
                                  {meta.inheritedLabel}
                                </span>
                              )}
                              <span style={{ color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                                {mk.lastDecision.decidedBy || "-"} · {mk.lastDecision.decidedAt || "-"}
                              </span>
                            </div>
                          );
                        })()
                      ) : (
                        <span style={{ fontSize: 11.5, color: "#94a3b8" }}>이력 없음</span>
                      )}
                    </td>
                  </tr>
                  {showSameDayBox && (
                    <tr style={{ background: isSameDayConfirmed ? "#f8fafc" : "#fff5f5" }}>
                      <td colSpan={totalCols} style={{ padding: "6px 10px 10px" }}>
                        <MakeupSameDayConfirmBox
                          idPrefix={`linked-makeup-sameday-${mk.requestId}`}
                          checked={isSameDayConfirmed}
                          onChange={(checked) => onToggleSameDayConfirm?.(mk.requestId, checked)}
                          disabled={disabled}
                          dateLabel={mk.targetDate || "-"}
                          classLabel={mk.className ? `${mk.className}반` : "-"}
                          periodLabel={mk.period ? `${mk.period}교시` : "-"}
                        />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectionActive && validationError && (
        <div role="alert" style={{ fontSize: 11.5, color: "#c92a2a", fontWeight: 700 }}>
          {validationError}
        </div>
      )}
    </div>
  );
}
