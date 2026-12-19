import React from "react";
import { AlertTriangle, CheckCircle2, ClipboardCheck } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import {
  DONOR_SURPLUS_NOTE_CHIPS,
  MAKEUP_SURPLUS_BASIS_MANUAL,
  validateDonorSurplusInput,
} from "./makeupReplaceUtils";

// MakeupDonorSurplusBox는 수업 대체형 보강 승인 또는 일과계 즉시 반영 시
// 내어주는 과목의 여유 시수를 수동으로 확인하고 근거 메모를 남기는 공통 입력 상자입니다.
export default function MakeupDonorSurplusBox({
  className = "",
  donorSubject = "",
  donorTeacherNames = "",
  confirmed = false,
  note = "",
  onChangeConfirmed,
  onChangeNote,
  disabled = false,
}) {
  const validation = validateDonorSurplusInput({ confirmed, note });

  return (
    <div
      style={{
        padding: "12px 14px",
        borderRadius: 12,
        background: validation.valid ? "#f8fafc" : "#fffdf5",
        border: `1.5px solid ${validation.valid ? "#8ce99a" : "#f59f00"}`,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 800, color: "#0f172a" }}>
          <ClipboardCheck size={14} color="#b86e00" />
          <span>내어주는 과목 여유 시수 확인</span>
          <HelpTip
            label="여유 시수 수동 확인 기준"
            text="교육과정 편제·학사일정 기반 여유 시수 자동 계산 기준이 아직 확정되지 않아 서버가 추정값을 제공하지 않습니다. 일과계 담당자가 확인 후 근거를 남기면 요청에 영구 기록됩니다."
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
          <span className="badge badge-amber">
            <AlertTriangle size={11} /> 자동 계산 불가 · 수동 확인 필수
          </span>
          <span className={`badge ${validation.valid ? "badge-green" : "badge-red"}`}>
            {validation.valid ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
            {" "}{validation.valid ? "확인 입력 완료" : "미확인"}
          </span>
        </div>
      </div>

      {/* 이름표 줄: 대상 원수업 및 판정 방식 */}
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
        <span style={{ fontWeight: 700, color: "#475569" }}>내어주는 수업</span>
        <span style={{ color: "#cbd5e1" }}>|</span>
        <span className="badge badge-blue">{className ? `${className}반` : "-"} {donorSubject || "-"}</span>
        {donorTeacherNames && <span className="badge badge-gray">담당: {donorTeacherNames}</span>}
        <span className="badge badge-amber">판정 방식: 수동 확인({MAKEUP_SURPLUS_BASIS_MANUAL})</span>
      </div>

      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          fontSize: 12.5,
          fontWeight: 700,
          color: "#1e293b",
          cursor: disabled ? "not-allowed" : "pointer",
        }}
      >
        <input
          type="checkbox"
          disabled={disabled}
          checked={Boolean(confirmed)}
          onChange={(e) => onChangeConfirmed?.(e.target.checked)}
        />
        <span>
          내어주는 과목({className ? `${className}반 ` : ""}{donorSubject || "원수업"})의 시수 여유를 직접 확인했습니다 (필수)
        </span>
      </label>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
          여유 확인 근거 메모 <span style={{ color: "#c92a2a" }}>(필수)</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
          {DONOR_SURPLUS_NOTE_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={disabled}
              className="btn btn-sm"
              style={
                note === chip
                  ? { borderColor: "#3b5bdb", color: "#3b5bdb", background: "#edf2ff" }
                  : { fontSize: 11.5 }
              }
              onClick={() => onChangeNote?.(chip)}
            >
              {chip}
            </button>
          ))}
        </div>
        <input
          className="input"
          disabled={disabled}
          value={note}
          onChange={(e) => onChangeNote?.(e.target.value)}
          placeholder="예: 사회 학기 말 예상 시수 여유 2시간 확인"
        />
        {!validation.valid && (
          <div style={{ fontSize: 12, color: "#c92a2a", fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
            <AlertTriangle size={13} />
            <span>{validation.error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
