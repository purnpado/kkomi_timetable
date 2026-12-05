import React, { useEffect, useState } from "react";
import { CheckCircle2, CloudDownload, Loader2, RefreshCw, Sparkles, XCircle } from "lucide-react";

const UPDATE_STEPS = [
  { key: "download", label: "최신 릴리즈 파일 내려받기 및 검증" },
  { key: "apply", label: "프로그램 교체 및 안전 재시작 준비" },
  { key: "restart", label: "새 버전 서버 재기동 및 연결 확인" },
  { key: "done", label: "업데이트 완료 · 최신 화면 불러오기" },
];

// UpdateProgressModal은 서버·클라이언트 원격 업데이트 진행 상황을 단계별 로딩바로 시각적으로 표시합니다.
export default function UpdateProgressModal({ state, onClose }) {
  const [smoothPct, setSmoothPct] = useState(0);
  const [showManualReload, setShowManualReload] = useState(false);

  useEffect(() => {
    if (!state?.open) {
      setSmoothPct(0);
      setShowManualReload(false);
      return;
    }
    setSmoothPct((prev) => Math.max(prev, state.percent || 12));
    if (state.status === "done" || state.status === "error") {
      if (state.status === "done") setSmoothPct(100);
      setShowManualReload(false);
      return;
    }
    const maxCap = state.stepIndex === 0 ? 38 : state.stepIndex === 1 ? 66 : 92;
    const timer = setInterval(() => {
      setSmoothPct((prev) => (prev < maxCap ? Math.min(maxCap, prev + 2) : prev));
    }, 450);
    return () => clearInterval(timer);
  }, [state?.open, state?.stepIndex, state?.status, state?.percent]);

  useEffect(() => {
    if (!state?.open || state.status === "done" || state.status === "error" || (state.stepIndex ?? 0) < 2) {
      setShowManualReload(false);
      return;
    }
    const fallbackTimer = setTimeout(() => setShowManualReload(true), 12000);
    return () => clearTimeout(fallbackTimer);
  }, [state?.open, state?.status, state?.stepIndex]);

  if (!state?.open) return null;

  const isError = state.status === "error";
  const isDone = state.status === "done";
  const currentStep = state.stepIndex ?? 0;

  return (
    <div className="dialog-overlay" style={{ zIndex: 2000, display: "grid", placeItems: "center", padding: 16 }}>
      <div
        className="card"
        role="dialog"
        aria-modal="true"
        aria-label="업데이트 진행 상황"
        style={{
          width: "min(460px, 94vw)",
          padding: 24,
          borderRadius: 20,
          boxShadow: "0 24px 64px rgba(15, 23, 42, 0.28)",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <img
            src="./kkomi-pixel-study.jpg"
            alt="꼬미 업데이트"
            style={{ width: 54, height: 54, borderRadius: 15, objectFit: "cover", flexShrink: 0, border: "2px solid #e0e7ff" }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 800, fontSize: 17 }}>
                {isError ? "업데이트 확인이 필요해요" : isDone ? "업데이트가 완료되었어요!" : "꼬미시간 업데이트 진행 중"}
              </span>
              {state.targetVersion && (
                <span className={`badge ${isError ? "badge-red" : isDone ? "badge-green" : "badge-blue"}`}>
                  {state.targetVersion}
                </span>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 3 }}>
              {state.message || "잠시만 기다려 주세요. 완료되면 자동으로 새 화면이 열립니다."}
            </div>
          </div>
        </div>

        {/* 진행률 바 */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, fontWeight: 700 }}>
            <span style={{ color: isError ? "var(--red)" : isDone ? "var(--green)" : "var(--primary)", display: "inline-flex", alignItems: "center", gap: 5 }}>
              {isError ? <XCircle size={14} /> : isDone ? <Sparkles size={14} /> : <CloudDownload size={14} />}
              {isError ? "업데이트 중단" : isDone ? "최신 버전 준비 완료" : UPDATE_STEPS[currentStep]?.label}
            </span>
            <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--muted)" }}>{Math.round(smoothPct)}%</span>
          </div>
          <div style={{ height: 11, borderRadius: 999, background: "#eef2f7", overflow: "hidden", border: "1px solid #e2e8f0" }}>
            <div
              style={{
                width: `${smoothPct}%`,
                height: "100%",
                borderRadius: 999,
                background: isError
                  ? "linear-gradient(90deg, #ef4444, #f87171)"
                  : isDone
                    ? "linear-gradient(90deg, #129b6d, #34d399)"
                    : "linear-gradient(90deg, #ff8b59, #ffb347, #4ade80)",
                transition: "width 0.35s cubic-bezier(0.23, 1, 0.32, 1)",
              }}
            />
          </div>
        </div>

        {/* 단계 체크리스트 */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, background: "var(--surface-alt)", padding: "12px 14px", borderRadius: 12, border: "1px solid var(--border)" }}>
          {UPDATE_STEPS.map((st, idx) => {
            const done = isDone || idx < currentStep;
            const active = !isDone && !isError && idx === currentStep;
            return (
              <div
                key={st.key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 12.8,
                  fontWeight: active ? 700 : 500,
                  color: done ? "var(--green)" : active ? "var(--text)" : "var(--muted)",
                }}
              >
                {done ? (
                  <CheckCircle2 size={15} color="#099268" />
                ) : active ? (
                  <Loader2 size={15} color="#4f46e5" className="spin" />
                ) : (
                  <span style={{ width: 15, height: 15, borderRadius: "50%", border: "1.5px solid #cbd5e1", display: "inline-block" }} />
                )}
                <span>{st.label}</span>
              </div>
            );
          })}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {isError && (
            <button type="button" className="btn btn-sm" onClick={onClose}>
              닫기
            </button>
          )}
          {!isError && !isDone && showManualReload && (
            <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
              <RefreshCw size={13} /> 지금 새로고침
            </button>
          )}
          {isDone && (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => window.location.reload()}>
              <RefreshCw size={13} /> 지금 바로 새로고침
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
