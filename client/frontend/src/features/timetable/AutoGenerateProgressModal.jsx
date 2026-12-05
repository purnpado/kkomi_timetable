import React, { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Sparkles, XCircle } from "lucide-react";

const GEN_STEPS = [
  { key: "analyze", label: "시수표 · 공강 제약 · 특별실 조건 분석" },
  { key: "place", label: "동시수업 선택 블록 및 교사 시수 우선 배치" },
  { key: "repair", label: "FET 다단계 연쇄 복구 및 충돌 검증" },
  { key: "balance", label: "교사 3·4연강 및 요일 균등 분산 최적화" },
];

// AutoGenerateProgressModal은 시수표 기반 시간표 자동 편성 진행 상황을
// 단계별 체크리스트와 진행률 바로 시각화하여 실행 여부를 명확히 안내합니다.
export default function AutoGenerateProgressModal({ state, onClose }) {
  const [pct, setPct] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!state?.open) {
      setPct(0);
      setStepIdx(0);
      setElapsedSec(0);
      return;
    }
    if (state.status === "done") {
      setPct(100);
      setStepIdx(GEN_STEPS.length);
      return;
    }
    if (state.status === "error") {
      return;
    }
    const started = Date.now();
    setPct(14);
    setStepIdx(0);
    setElapsedSec(0);
    const timer = setInterval(() => {
      const sec = (Date.now() - started) / 1000;
      setElapsedSec(sec);
      setPct((prev) => (prev < 92 ? Math.min(92, prev + (prev < 55 ? 6 : 3)) : prev));
      setStepIdx(sec < 0.4 ? 0 : sec < 1.1 ? 1 : sec < 2.2 ? 2 : 3);
    }, 220);
    return () => clearInterval(timer);
  }, [state?.open, state?.status]);

  if (!state?.open) return null;

  const isError = state.status === "error";
  const isDone = state.status === "done";
  const res = state.result || null;

  return (
    <div className="dialog-overlay" style={{ zIndex: 2000, display: "grid", placeItems: "center", padding: 16 }}>
      <div
        className="card"
        role="dialog"
        aria-modal="true"
        aria-label="자동 편성 진행 상황"
        style={{
          width: "min(460px, 94vw)",
          padding: 24,
          borderRadius: 20,
          boxShadow: "0 24px 64px rgba(15, 23, 42, 0.28)",
          display: "flex",
          flexDirection: "column",
          gap: 15,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <img
            src="./kkomi-pixel-study.jpg"
            alt="꼬미 자동 편성"
            style={{ width: 52, height: 52, borderRadius: 14, objectFit: "cover", flexShrink: 0, border: "2px solid #e0e7ff" }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 800, fontSize: 16.5 }}>
                {isError ? "자동 편성 확인이 필요해요" : isDone ? "자동 편성이 완료되었어요!" : "시수표 기준 자동 편성 진행 중"}
              </span>
              {!isError && (
                <span className={`badge ${isDone ? "badge-green" : "badge-blue"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                  {elapsedSec.toFixed(1)}초
                </span>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 3 }}>
              {isError
                ? state.error || "자동 편성 중 오류가 발생했습니다."
                : isDone
                  ? "모든 교시 배치와 연강·요일 분산 최적화가 끝났습니다."
                  : "잠시만 기다려 주세요. 교사 연강과 요일 편중을 최소화하며 배치하고 있습니다..."}
            </div>
          </div>
        </div>

        {/* 진행률 바 */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, fontWeight: 700 }}>
            <span style={{ color: isError ? "var(--red)" : isDone ? "var(--green)" : "var(--primary)", display: "inline-flex", alignItems: "center", gap: 5 }}>
              {isError ? <XCircle size={14} /> : isDone ? <Sparkles size={14} /> : <Loader2 size={14} className="spin" />}
              {isError ? "편성 중단" : isDone ? "최적 시간표 생성 완료" : GEN_STEPS[Math.min(stepIdx, GEN_STEPS.length - 1)]?.label}
            </span>
            <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--muted)" }}>{Math.round(pct)}%</span>
          </div>
          <div style={{ height: 11, borderRadius: 999, background: "#eef2f7", overflow: "hidden", border: "1px solid #e2e8f0" }}>
            <div
              style={{
                width: `${pct}%`,
                height: "100%",
                borderRadius: 999,
                background: isError
                  ? "linear-gradient(90deg, #ef4444, #f87171)"
                  : isDone
                    ? "linear-gradient(90deg, #129b6d, #34d399)"
                    : "linear-gradient(90deg, #ff8b59, #ffb347, #4ade80)",
                transition: "width 0.25s cubic-bezier(0.23, 1, 0.32, 1)",
              }}
            />
          </div>
        </div>

        {/* 단계 체크리스트 */}
        <div style={{ display: "flex", flexDirection: "column", gap: 7, background: "var(--surface-alt)", padding: "12px 14px", borderRadius: 12, border: "1px solid var(--border)" }}>
          {GEN_STEPS.map((st, idx) => {
            const done = isDone || idx < stepIdx;
            const active = !isDone && !isError && idx === stepIdx;
            return (
              <div
                key={st.key}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  fontSize: 12.6,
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

        {isDone && res && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <span className="badge badge-blue">배치 {res.createdCount || 0}교시</span>
            <span className={`badge ${Number(res.unplacedCount || 0) === 0 ? "badge-green" : "badge-amber"}`}>
              미배정 {res.unplacedCount || 0}건
            </span>
            {Number(res.ejectionRepairedCount || 0) > 0 && (
              <span className="badge badge-gray">FET 연쇄 복구 {res.ejectionRepairedCount}건</span>
            )}
          </div>
        )}

        {(isDone || isError || elapsedSec >= 15) && (
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            {!isDone && !isError && elapsedSec >= 15 && (
              <span style={{ fontSize: 11.5, color: "#64748b", alignSelf: "center" }}>
                응답이 지연되면 닫고 새로고침해 보세요.
              </span>
            )}
            <button type="button" className={`btn btn-sm ${isDone ? "btn-primary" : ""}`} onClick={onClose}>
              {isDone ? "확인" : "닫기"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
