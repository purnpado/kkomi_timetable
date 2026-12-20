import React from "react";
import { Ban, RefreshCw } from "lucide-react";
import { AlertBox } from "../../components/ui/SmartVisualKit";
import { AUTO_TRIP_REVIEW_REASON } from "./autoTripReviewUtils";

const FILTER_TONE_STYLE = {
  ALL: { border: "#94a3b8", bg: "#f1f5f9", color: "#0f172a" },
  [AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED]: { border: "#e03131", bg: "#fff5f5", color: "#c92a2a" },
  [AUTO_TRIP_REVIEW_REASON.NOT_TARGET]: { border: "#f59f00", bg: "#fff9db", color: "#b86e00" },
};

// AutoTripReviewsSection은 원본 변경된 승인 자동 출장 대강 확인 목록의 필터·경고·표 및 조치 버튼을 렌더링합니다.
export default function AutoTripReviewsSection({
  filteredItems = [],
  summary = { total: 0, sourceRemoved: 0, notTarget: 0, doubleApplied: 0, linkedMakeupBlocked: 0 },
  alertItems = [],
  reasonFilter = "ALL",
  onChangeReasonFilter,
  loading = false,
  loadedOnce = false,
  error = "",
  onReload,
  onSelectCancel,
}) {
  return (
    <>
      {/* 건수 요약은 필터 버튼 줄 한 곳에만 표시해 숫자 중복을 방지합니다. */}
      <div
        role="group"
        aria-label="확인 사유 필터"
        style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
      >
        {[
          { key: "ALL", label: "전체", count: summary.total },
          { key: AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED, label: "✕ 원본 삭제", count: summary.sourceRemoved },
          { key: AUTO_TRIP_REVIEW_REASON.NOT_TARGET, label: "! 대상 제외", count: summary.notTarget },
        ].map((tab) => {
          const active = reasonFilter === tab.key;
          const styleTone = FILTER_TONE_STYLE[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              className="btn btn-sm"
              aria-pressed={active}
              onClick={() => onChangeReasonFilter?.(tab.key)}
              style={{
                fontVariantNumeric: "tabular-nums",
                fontWeight: active ? 700 : 500,
                borderColor: active ? styleTone.border : "#cbd5e1",
                background: active ? styleTone.bg : "#ffffff",
                color: active ? styleTone.color : "#334155",
              }}
            >
              <span>{tab.label}</span>
              <span style={{ marginLeft: 4, fontWeight: 800 }}>{tab.count}건</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <AlertBox
            tone="red"
            title="확인 목록 조회 실패"
            items={[{ badge: "조회 오류", tone: "red", message: error }]}
          />
          <div>
            <button type="button" className="btn btn-sm" disabled={loading} onClick={() => onReload?.(true)}>
              <RefreshCw size={12} aria-hidden="true" /> 다시 시도
            </button>
          </div>
        </div>
      )}

      {!error && loading && !loadedOnce && (
        <div
          role="status"
          aria-live="polite"
          style={{
            fontSize: 12.5,
            color: "#475569",
            padding: "10px 12px",
            borderRadius: 8,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
          }}
        >
          원본이 변경된 승인 출장 대강 확인 목록을 불러오는 중입니다...
        </div>
      )}

      {!error && loadedOnce && summary.total === 0 && (
        <div
          role="status"
          style={{
            fontSize: 12.5,
            color: "#475569",
            padding: "10px 12px",
            borderRadius: 8,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            lineHeight: 1.5,
          }}
        >
          <div style={{ fontWeight: 700, color: "#0f172a" }}>
            현재 확인이 필요한 승인 출장 대강이 없습니다.
          </div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            행사·외부 시험감독이 삭제되거나 대상이 바뀌어도 이미 승인된 출장 대강은 자동 취소되지 않으며, 일과계 확인이 필요한 건이 생기면 이곳에 표시됩니다.
          </div>
        </div>
      )}

      {!error && summary.total > 0 && (
        <>
          <AlertBox
            tone={summary.doubleApplied > 0 || summary.sourceRemoved > 0 ? "red" : "amber"}
            title="자동 취소되지 않은 승인 출장 대강이 있습니다 · 일과계 직접 확인·조치 필요"
            items={alertItems}
          />

          {filteredItems.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b", padding: "6px 2px" }}>
              선택한 사유에 해당하는 확인 필요 건이 없습니다.
            </div>
          ) : (
            <div
              style={{
                maxHeight: 320,
                overflowY: "auto",
                border: `1px solid ${summary.doubleApplied > 0 || summary.sourceRemoved > 0 ? "#fecaca" : "#fde68a"}`,
                borderRadius: 8,
              }}
            >
              <table className="table" style={{ margin: 0 }} aria-label="원본 변경된 승인 출장 대강 확인 목록">
                <thead>
                  <tr>
                    <th scope="col">확인 사유 · 시점</th>
                    <th scope="col">날짜 · 학급 · 교시</th>
                    <th scope="col">출장 · 대강 교사</th>
                    <th scope="col">원본 · 연관 경고</th>
                    <th scope="col">상태 · 감지</th>
                    <th scope="col" style={{ width: 126 }}>조치</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((item) => {
                    const isRemoved = item.reason === AUTO_TRIP_REVIEW_REASON.SOURCE_REMOVED;
                    const slotParts = [];
                    if (item.className) slotParts.push(`${item.className}반`);
                    if (item.period > 0) slotParts.push(`${item.period}교시`);
                    const slotLabel = slotParts.join(" ");
                    const hasLinkedMakeups = item.linkedMakeups.length > 0;

                    return (
                      <tr
                        key={item.key}
                        style={{ background: item.doubleApplied || isRemoved ? "#fff5f5" : "#fffbeb" }}
                      >
                        <td style={{ minWidth: 145 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <span className={`badge ${item.reasonMeta.badgeClass}`}>
                              {item.reasonMeta.symbol} {item.reasonMeta.shortLabel}
                            </span>
                            <span className={`badge ${item.executionMeta.badgeClass}`}>
                              {item.executionMeta.symbol} {item.executionMeta.label}
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: "#475569", marginTop: 3, lineHeight: 1.4 }}>
                            {item.reasonMeta.description}
                          </div>
                        </td>
                        <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          <div><b>{item.date || "-"}</b></div>
                          <div style={{ fontSize: 12, color: "#334155", marginTop: 2 }}>
                            {slotLabel || "학급·교시 정보 없음"}
                            {item.subject ? ` · ${item.subject}` : ""}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: 12.5, color: "#0f172a" }}>
                            <span style={{ color: "#64748b" }}>출장:</span> <b>{item.tripTeacherName}</b>
                          </div>
                          <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>
                            <span style={{ color: "#64748b" }}>대강:</span> {item.substituteTeacherName || "정보 없음"}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <span className={`badge ${item.kindMeta.badgeClass}`}>{item.kindMeta.label}</span>
                            {item.doubleApplied && <span className="badge badge-red">이중 반영</span>}
                            {hasLinkedMakeups && (
                              <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
                                연결 보강 {item.linkedMakeups.length}건
                              </span>
                            )}
                          </div>
                          <div
                            style={{
                              fontSize: 12,
                              color: isRemoved && !item.sourceTitle ? "#b91c1c" : "#0f172a",
                              fontWeight: 600,
                              marginTop: 3,
                            }}
                          >
                            {item.sourceDisplayTitle}
                          </div>
                          {hasLinkedMakeups && (
                            <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                              <span style={{ fontSize: 11, color: "#991b1b", fontWeight: 600 }}>보강:</span>
                              {(item.linkedMakeupItems || []).map((mk) => (
                                <span
                                  key={mk.requestId}
                                  className="badge badge-red"
                                  style={{ fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}
                                >
                                  {mk.summaryLabel}
                                </span>
                              ))}
                            </div>
                          )}
                          {item.replacements.length > 0 && (
                            <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                              <span style={{ fontSize: 11, color: "#475569" }}>새 날짜:</span>
                              {item.replacements.map((rep) => (
                                <span
                                  key={`${rep.requestId}-${rep.date}`}
                                  className={`badge ${rep.status === "APPROVED" ? "badge-red" : "badge-amber"}`}
                                  style={{ fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}
                                >
                                  {rep.date} ({rep.statusMeta.label})
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 3 }}>
                            <span className={`badge ${item.statusMeta.badgeClass}`}>
                              {item.statusMeta.symbol} {item.statusMeta.label}
                            </span>
                            {item.snapshotStatusMeta && (
                              <span className="badge badge-gray" style={{ fontSize: 10.5 }}>
                                감지: {item.snapshotStatusMeta.label}
                              </span>
                            )}
                            <span style={{ fontSize: 11, color: "#64748b" }}>감지: {item.detectedAtLabel}</span>
                          </div>
                        </td>
                        <td>
                          {item.currentStatus === "APPROVED" ? (
                            <button
                              type="button"
                              className={`btn btn-sm ${hasLinkedMakeups ? "" : "btn-danger"}`}
                              onClick={() => onSelectCancel?.(item)}
                              title={
                                hasLinkedMakeups
                                  ? "진행 중 보강이 연결되어 있어 먼저 보강을 취소·정리해야 합니다."
                                  : `${item.date} 출장 대강 ${item.executionMeta.actionLabel}`
                              }
                            >
                              <Ban size={12} aria-hidden="true" />
                              {hasLinkedMakeups ? "보강 확인" : item.executionMeta.actionLabel}
                            </button>
                          ) : (
                            <span style={{ fontSize: 11.5, color: "#64748b" }}>{item.statusMeta.label}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
