import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

// MakeupSameDayConfirmBox는 당일 승인 보강을 취소할 때
// 서버 계약(confirmSameDayNotHeld)에 따라 '실제로 보강을 실시하지 않았음'을 명시적으로 확인받는 상자입니다.
export default function MakeupSameDayConfirmBox({
  idPrefix = "makeup-cancel-same-day",
  checked = false,
  onChange,
  disabled = false,
  dateLabel = "-",
  classLabel = "-",
  periodLabel = "-",
}) {
  const isConfirmed = Boolean(checked);
  const safePrefix = String(idPrefix || "makeup-cancel-same-day").replace(/[^a-zA-Z0-9_-]/g, "-");
  const inputId = `${safePrefix}-confirm`;
  const descId = `${safePrefix}-desc`;

  return (
    <div
      style={{
        padding: "11px 13px",
        borderRadius: 10,
        background: isConfirmed ? "#f8fafc" : "#fff5f5",
        border: `1.5px solid ${isConfirmed ? "#8ce99a" : "#f03e3e"}`,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 800, color: "#0f172a" }}>
          당일 보강 실제 미실시 확인
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
          <span className="badge badge-red">
            <AlertTriangle size={11} aria-hidden="true" /> 당일 취소 필수
          </span>
          <span className={`badge ${isConfirmed ? "badge-green" : "badge-red"}`}>
            {isConfirmed ? (
              <CheckCircle2 size={11} aria-hidden="true" />
            ) : (
              <AlertTriangle size={11} aria-hidden="true" />
            )}{" "}
            {isConfirmed ? "미실시 확인 완료" : "미확인"}
          </span>
        </div>
      </div>

      <label
        htmlFor={inputId}
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 8,
          fontSize: 12.5,
          fontWeight: 700,
          color: "#1e293b",
          cursor: disabled ? "not-allowed" : "pointer",
          lineHeight: 1.45,
        }}
      >
        <input
          id={inputId}
          type="checkbox"
          checked={isConfirmed}
          disabled={disabled}
          required
          aria-required="true"
          aria-invalid={!isConfirmed}
          aria-describedby={descId}
          onChange={(e) => onChange?.(e.target.checked)}
          style={{ marginTop: 2, flexShrink: 0 }}
        />
        <span>
          실제로 보강을 실시하지 않았음을 확인합니다{" "}
          <span style={{ color: "#475569", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
            ({dateLabel} {classLabel} {periodLabel} · 필수)
          </span>
        </span>
      </label>

      <div id={descId} style={{ fontSize: 12, color: isConfirmed ? "#475569" : "#b91c1c", lineHeight: 1.45 }}>
        {isConfirmed
          ? "당일 미실시 확인이 체크되었습니다. 취소 시 기록은 CANCELLED로 보존되며 복원할 수 없습니다."
          : "이미 실시한 보강이라면 취소하지 말고 실시 기록을 유지하세요. 미체크 상태에서는 취소할 수 없습니다."}
      </div>
    </div>
  );
}
