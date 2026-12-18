import React from "react";
import { CalendarCheck2, CheckCircle2, Lock, XCircle } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import {
  formatMakeupActionLabel,
  formatMakeupStatusMeta,
  isActionableLinkedMakeup,
  isExecutedLinkedMakeup,
  MAKEUP_ACTION_CANCEL,
  MAKEUP_ACTION_KEEP,
  normalizeMakeupAction,
} from "./makeupLinkUtils";

// LinkedMakeupsSection은 대강에 연결된 보강 목록을 표 형태로 보여 주고,
// 미인정→인정 변경 시 실시 전 보강별 유지(KEEP)/취소(CANCEL) 선택과 실시 완료 보강의 기록 유지 안내를 제공합니다.
export default function LinkedMakeupsSection({
  entries = [],
  selectionActive = false,
  makeupActions = {},
  onChangeAction,
  teachersMap = {},
  disabled = false,
  title = "연결된 보강",
  showSubstitutionColumn = false,
  validationError = "",
}) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  let actionableCount = 0;
  let executedCount = 0;
  let missingCount = 0;
  for (const entry of entries) {
    const mk = entry?.makeup || entry;
    if (isExecutedLinkedMakeup(mk)) executedCount += 1;
    else if (isActionableLinkedMakeup(mk)) {
      actionableCount += 1;
      if (selectionActive && !normalizeMakeupAction(makeupActions?.[mk.requestId])) {
        missingCount += 1;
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
        border: selectionActive && missingCount > 0 ? "1.5px solid #f59f00" : "1px solid #cbd5e1",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <CalendarCheck2 size={15} color="#3b5bdb" />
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
          {executedCount > 0 && (
            <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
              실시 완료 {executedCount}건 · 기록 유지
            </span>
          )}
          <HelpTip
            label="연결 보강 처리 기준"
            text="미인정 대강을 인정으로 바꿀 때 실시 전 보강은 유지 또는 취소(관련 교사 알림, 별도 동의 불필요) 중 하나를 선택합니다. 이미 실시한 보강은 실제 실시 기록을 유지하며, 보강 편성·시수 반영 세부 기준은 서버 운영 정책에 따릅니다."
          />
        </div>
      </div>

      <div style={{ maxHeight: 230, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8, background: "#fff" }}>
        <table className="table" style={{ margin: 0 }}>
          <thead>
            <tr>
              {showSubstitutionColumn && <th style={{ width: 150 }}>연결 대강</th>}
              <th style={{ width: 128 }}>보강 일시 · 학급</th>
              <th>과목 · 담당 교사</th>
              <th style={{ width: 132 }}>상태</th>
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
              const chosen = normalizeMakeupAction(makeupActions?.[mk.requestId]);
              const teacherName = teachersMap[mk.teacherId]?.name || mk.teacherId || "-";
              const needsChoice = selectionActive && actionable && !chosen;

              return (
                <tr
                  key={mk.requestId}
                  style={needsChoice ? { background: "#fffbeb" } : undefined}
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
                    <span className={`badge ${statusMeta.cls}`}>{statusMeta.label}</span>
                  </td>
                  <td>
                    {selectionActive ? (
                      executed ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          <span className="badge badge-green">
                            <Lock size={10} /> 실시 기록 자동 유지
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
                              disabled={disabled}
                              onClick={() => onChangeAction?.(mk.requestId, MAKEUP_ACTION_KEEP)}
                            >
                              <CheckCircle2 size={11} /> 유지
                            </button>
                            <button
                              type="button"
                              className={`segmented-btn ${chosen === MAKEUP_ACTION_CANCEL ? "active" : ""}`}
                              disabled={disabled}
                              onClick={() => onChangeAction?.(mk.requestId, MAKEUP_ACTION_CANCEL)}
                            >
                              <XCircle size={11} /> 취소
                            </button>
                          </div>
                          <span style={{ fontSize: 11, color: needsChoice ? "#b45309" : "#64748b", fontWeight: needsChoice ? 700 : 400 }}>
                            {chosen === MAKEUP_ACTION_KEEP
                              ? "유지: 연결 보강 기록 유지"
                              : chosen === MAKEUP_ACTION_CANCEL
                                ? "취소: CANCELLED 보존 · 교사 알림"
                                : "필수 선택 (유지 또는 취소)"}
                          </span>
                        </div>
                      ) : (
                        <span className="badge badge-gray">처리 대상 아님</span>
                      )
                    ) : mk.lastDecision ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                        <span className={`badge ${mk.lastDecision.action === MAKEUP_ACTION_CANCEL ? "badge-red" : "badge-blue"}`}>
                          {formatMakeupActionLabel(mk.lastDecision.action, mk.lastDecision.executed)}
                        </span>
                        <span style={{ color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                          {mk.lastDecision.decidedBy || "-"} · {mk.lastDecision.decidedAt || "-"}
                        </span>
                      </div>
                    ) : (
                      <span style={{ fontSize: 11.5, color: "#94a3b8" }}>이력 없음</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectionActive && validationError && (
        <div style={{ fontSize: 11.5, color: "#c92a2a", fontWeight: 700 }}>
          {validationError}
        </div>
      )}
    </div>
  );
}
