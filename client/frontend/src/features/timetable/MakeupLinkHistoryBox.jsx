import React from "react";
import { Link2 } from "lucide-react";
import { formatMakeupLinkDecisionMeta, MAKEUP_ACTION_CANCEL } from "./makeupLinkUtils";

// MakeupLinkHistoryBox는 보강 요청에 누적된 연결 대강 처리 이력(makeupLinkHistory)과
// 재편성 승계(RESCHEDULE · inheritedFromId) 정보를 한글 뱃지·카드로 표시합니다.
export default function MakeupLinkHistoryBox({ history = [], isAdmin = false }) {
  const list = Array.isArray(history) ? [...history].reverse() : [];
  if (list.length === 0) return null;

  return (
    <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
        <Link2 size={14} color="#3b5bdb" /> 연결 대강 처리 · 승계 이력
        <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
          {list.length}건
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 180, overflowY: "auto" }}>
        {list.map((d, idx) => {
          const meta = formatMakeupLinkDecisionMeta(d);
          const isCancel = d.action === MAKEUP_ACTION_CANCEL;
          return (
            <div
              key={`${d.decidedAt || idx}-${idx}`}
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                background: meta.isRescheduleInherited ? "#edf2ff" : "#f8fafc",
                border: `1px solid ${meta.isRescheduleInherited ? "#91a7ff" : "#cbd5e1"}`,
                fontSize: 12,
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <span className={`badge ${isCancel ? "badge-red" : "badge-blue"}`}>{meta.actionLabel}</span>
                {meta.originLabel && (
                  <span className={`badge ${meta.isRescheduleInherited ? "badge-blue" : "badge-gray"}`}>
                    {meta.originLabel}
                  </span>
                )}
                {d.sameDay && <span className="badge badge-red">당일 취소</span>}
                {d.sameDayNotHeldConfirmed && <span className="badge badge-amber">실제 미실시 확인</span>}
                <span style={{ color: "#475569", fontVariantNumeric: "tabular-nums" }}>
                  {d.decidedBy || d.decidedById || (isAdmin ? "-" : "비공개")} · {d.decidedAt || "-"}
                </span>
              </div>
              {meta.inheritedLabel && (
                <div style={{ fontSize: 11.5, color: "#1d4ed8", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                  {meta.inheritedLabel}
                </div>
              )}
              {d.reason && <div style={{ color: "#1e293b" }}>{d.reason}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
