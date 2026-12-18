import React from "react";
import { AlertTriangle, CheckCircle2, Scale, XCircle } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import {
  CREDIT_MODE_CREDIT,
  CREDIT_MODE_DEFAULT,
  CREDIT_MODE_NO_CREDIT,
  CREDIT_REASON_CHIPS_APPROVAL,
  CREDIT_REASON_CHIPS_CHANGE,
  CREDIT_STAGE_APPROVAL,
  CREDIT_STAGE_CHANGE,
  MAX_CREDIT_REASON_RUNES,
  validateSubstitutionCreditInput,
} from "./substitutionCreditUtils";

const MODE_OPTIONS = [
  { value: CREDIT_MODE_DEFAULT, label: "학교 기본 기준" },
  { value: CREDIT_MODE_CREDIT, label: "시수 인정" },
  { value: CREDIT_MODE_NO_CREDIT, label: "시수 미인정" },
];

// SubstitutionCreditSelector는 대강 승인 시 최초 판정과 승인 후 사후 변경에서
// 학교 기본 기준·건별 인정·건별 미인정 선택 및 필수 사유 메모 입력을 공통 제공합니다.
export default function SubstitutionCreditSelector({
  stage = CREDIT_STAGE_APPROVAL,
  sameSubject = true,
  defaultCredited = true,
  crossSubjectSubCredit = false,
  currentMode = "",
  currentCredited = null,
  mode = CREDIT_MODE_DEFAULT,
  reason = "",
  onChangeMode,
  onChangeReason,
  disabled = false,
}) {
  const isChange = stage === CREDIT_STAGE_CHANGE;
  const validation = validateSubstitutionCreditInput({
    mode,
    reason,
    defaultCredited,
    stage,
    currentMode,
    currentCredited,
  });
  const chips = isChange ? CREDIT_REASON_CHIPS_CHANGE : CREDIT_REASON_CHIPS_APPROVAL;

  return (
    <div
      style={{
        padding: "12px 14px",
        borderRadius: 12,
        background: validation.overridden || isChange ? "#fffdf5" : "#f8fafc",
        border: `1.5px solid ${validation.overridden ? "#f59f00" : "#cbd5e1"}`,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 800, color: "#0f172a" }}>
          <Scale size={14} color="#3b5bdb" />
          <span>{isChange ? "대강 시수 인정 사후 변경" : "대강 시수 인정 판정"}</span>
          <HelpTip
            label="대강 시수 인정 기준"
            text="동교과 대강은 기본 인정되며, 타교과 대강은 학교 초기설정에 따릅니다. 기본 기준과 다르게 판정하거나 승인 후 사후 변경할 때는 짧은 사유 메모를 필수로 남깁니다."
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
          <span className={`badge ${validation.credited ? "badge-green" : "badge-red"}`}>
            {validation.credited ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
            {" "}판정 결과: {validation.credited ? "시수 인정" : "시수 미인정"}
          </span>
          {validation.overridden && (
            <span className="badge badge-amber">
              <AlertTriangle size={11} /> 예외 판정 · 사유 필수
            </span>
          )}
          {isChange && !validation.overridden && (
            <span className="badge badge-blue">사후 변경 · 사유 필수</span>
          )}
        </div>
      </div>

      {/* 이름표 줄: 학교 기본 정책 안내 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          flexWrap: "wrap",
          fontSize: 12,
          padding: "6px 10px",
          borderRadius: 8,
          background: "#ffffff",
          border: "1px solid #e2e8f0",
        }}
      >
        <span style={{ fontWeight: 700, color: "#475569" }}>학교 기본 기준</span>
        <span style={{ color: "#cbd5e1" }}>|</span>
        <span className={`badge ${sameSubject ? "badge-blue" : "badge-gray"}`}>
          {sameSubject ? "동교과 대강" : "타교과 대강"}
        </span>
        <span className={`badge ${defaultCredited ? "badge-green" : "badge-red"}`}>
          기본: {defaultCredited ? "시수 인정" : "시수 미인정"}
        </span>
        {!sameSubject && (
          <span style={{ fontSize: 11.5, color: "#64748b" }}>
            (학교 설정: 타교과 대강 {crossSubjectSubCredit ? "인정" : "미인정"})
          </span>
        )}
      </div>

      {/* 3단계 판정 방식 선택 */}
      <div className="segmented-control" role="radiogroup" aria-label="대강 시수 인정 방식">
        {MODE_OPTIONS.map((opt) => {
          const active = mode === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              className={`segmented-btn ${active ? "active" : ""}`}
              onClick={() => onChangeMode?.(opt.value)}
            >
              {opt.label}
              {opt.value === CREDIT_MODE_DEFAULT && (
                <span style={{ fontSize: 11, opacity: 0.8, marginLeft: 4 }}>
                  ({defaultCredited ? "인정" : "미인정"})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 사유 메모 입력 영역 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
            판정 사유 메모 {validation.reasonRequired ? <span style={{ color: "#c92a2a" }}>(필수)</span> : <span style={{ color: "#64748b", fontWeight: 500 }}>(선택)</span>}
          </span>
          <span
            style={{
              fontSize: 11.5,
              fontVariantNumeric: "tabular-nums",
              color: validation.charCount > MAX_CREDIT_REASON_RUNES ? "#c92a2a" : "#64748b",
              fontWeight: validation.charCount > MAX_CREDIT_REASON_RUNES ? 700 : 500,
            }}
          >
            {validation.charCount} / {MAX_CREDIT_REASON_RUNES}자
          </span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
          {chips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={disabled}
              className="btn btn-sm"
              style={
                reason === chip
                  ? { borderColor: "#3b5bdb", color: "#3b5bdb", background: "#edf2ff" }
                  : { fontSize: 11.5 }
              }
              onClick={() => onChangeReason?.(chip)}
            >
              {chip}
            </button>
          ))}
        </div>

        <input
          className="input"
          disabled={disabled}
          value={reason}
          onChange={(e) => onChangeReason?.(e.target.value)}
          placeholder={
            isChange
              ? "사후 변경 사유를 짧게 입력하세요 (예: 학습지 자율학습 확인, 기본 기준 복원)"
              : validation.overridden
                ? "기본 기준과 다르게 판정하는 사유를 입력하세요 (예: 학습지 제공 자율학습)"
                : "필요 시 판정 참고 메모를 입력하세요 (선택)"
          }
        />

        {validation.error && (
          <div style={{ fontSize: 12, color: "#c92a2a", fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
            <AlertTriangle size={13} />
            <span>{validation.error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
