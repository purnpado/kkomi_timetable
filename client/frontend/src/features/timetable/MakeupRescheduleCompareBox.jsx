import React from "react";
import { ArrowRight, Link2 } from "lucide-react";
import { getRescheduleChangedLabels } from "./makeupRescheduleUtils";

const DAYS = ["일", "월", "화", "수", "목", "금", "토"];

function formatSlotLine(summary) {
  if (!summary || !summary.date) return "일정 미선택";
  const day = DAYS[summary.dayOfWeek] || "";
  const period = summary.period ? `${summary.period}교시` : "-";
  const cls = summary.className ? `${summary.className}반` : "";
  return `${summary.date}${day ? ` (${day})` : ""} ${period}${cls ? ` · ${cls}` : ""}`;
}

// MakeupRescheduleCompareBox는 보강 일정 재편성에서 '기존 승인 보강'과 '새 보강 일정'을
// 나란히 비교해 변경 항목과 기존 보강 유지 원칙을 한눈에 보여 줍니다.
export default function MakeupRescheduleCompareBox({
  originalSummary,
  nextSummary,
  originalSameDay = false,
  isApproved = false,
}) {
  const changes = getRescheduleChangedLabels(originalSummary, nextSummary);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: "#0f172a" }}>
          기존 보강 ↔ 새 보강 비교
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
          {changes.length > 0 ? (
            changes.map((label) => (
              <span key={label} className="badge badge-blue">
                {label}
              </span>
            ))
          ) : (
            <span className="badge badge-gray">변경 항목 선택 전</span>
          )}
          {originalSummary?.linkedSubstitutionId && (
            <span className="badge badge-amber">
              <Link2 size={10} /> 연결 대강 자동 승계
            </span>
          )}
        </div>
      </div>

      <div className="grid-2" style={{ gap: 10 }}>
        {/* 왼쪽: 기존 승인 보강 */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            background: originalSameDay ? "#fff5f5" : "#f8fafc",
            border: `1px solid ${originalSameDay ? "#fecaca" : "#cbd5e1"}`,
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
            <span className="badge badge-gray">
              {isApproved ? "기존 보강 (대체·취소됨)" : "기존 보강 (승인 유지 중)"}
            </span>
            <span className="badge badge-blue">
              {originalSummary?.isReplace ? "수업 대체형" : "빈 교시"}
            </span>
            {originalSameDay && <span className="badge badge-red">오늘(당일)</span>}
            {originalSummary?.originalWasHeld && (
              <span className="badge badge-amber">당시 적용 보류</span>
            )}
          </div>
          <div style={{ fontSize: 13, fontWeight: 800, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>
            {formatSlotLine(originalSummary)}
          </div>
          <div style={{ fontSize: 12.5, color: "#334155" }}>
            {originalSummary?.isReplace ? (
              <>
                원수업 {originalSummary.donorSubject || "-"}({originalSummary.donorTeacherNames || "-"}) →{" "}
                <b>보강 {originalSummary.subject || "-"}</b>({originalSummary.makeupTeacherNames || "-"})
              </>
            ) : (
              <>
                보강 <b>{originalSummary?.subject || "-"}</b> · 담당 {originalSummary?.makeupTeacherNames || "-"}
              </>
            )}
          </div>
          <div style={{ fontSize: 11.5, color: "#64748b" }}>
            {isApproved
              ? "재편성 승인으로 기존 보강은 CANCELLED로 보존되었습니다."
              : "새 신청이 승인되기 전까지 시간표·원장에 그대로 유지됩니다."}
          </div>
        </div>

        {/* 오른쪽: 새 보강 일정 */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            background: "#edf2ff",
            border: "1px solid #91a7ff",
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
            <span className="badge badge-blue">
              <ArrowRight size={10} /> {isApproved ? "새 보강 (승인 완료)" : "새 보강 (승인 시 대체)"}
            </span>
            <span className="badge badge-green">
              {nextSummary?.isReplace ? "수업 대체형" : "빈 교시"}
            </span>
          </div>
          <div style={{ fontSize: 13, fontWeight: 800, color: "#1e3a8a", fontVariantNumeric: "tabular-nums" }}>
            {formatSlotLine(nextSummary)}
          </div>
          <div style={{ fontSize: 12.5, color: "#1e293b" }}>
            {nextSummary?.isReplace ? (
              nextSummary.donorSubject ? (
                <>
                  원수업 {nextSummary.donorSubject}({nextSummary.donorTeacherNames || "-"}) →{" "}
                  <b>보강 {nextSummary.subject || "-"}</b>({nextSummary.makeupTeacherNames || "-"})
                </>
              ) : (
                <span style={{ color: "#64748b" }}>아래 후보 목록에서 대체할 원수업을 선택하세요.</span>
              )
            ) : (
              <>
                보강 <b>{nextSummary?.subject || "-"}</b> · 담당 {nextSummary?.makeupTeacherNames || "-"}
              </>
            )}
          </div>
          <div style={{ fontSize: 11.5, color: "#475569" }}>
            교실: {nextSummary?.room || "-"}
          </div>
        </div>
      </div>
    </div>
  );
}
