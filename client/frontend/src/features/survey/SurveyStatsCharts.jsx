// Motion Prompt #007 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#007
// Motion Prompt #227 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#227
// Motion Prompt #229 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#229
// Motion Prompt #232 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#232
import React, { useEffect, useState } from "react";

export const CHART_PALETTE = [
  "#2563eb", "#0ea5e9", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#64748b",
];

function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// #007 Count-up: value = target * (1 - (1 - p)^4) 곡선으로 빠르게 올라가 부드럽게 안착
export function MotionCountUp({ value = 0, decimals = 0, suffix = "", durationMs = 750 }) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(() => (prefersReducedMotion() ? target : 0));

  useEffect(() => {
    if (prefersReducedMotion() || target === 0) {
      setDisplay(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 4);
      setDisplay(target * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else setDisplay(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);

  const formatted = decimals > 0 ? display.toFixed(decimals) : Math.round(display).toLocaleString("ko-KR");
  return <span style={{ fontVariantNumeric: "tabular-nums" }}>{formatted}{suffix}</span>;
}

// #229 Gauge chart (계기판 풀스윕 변형): 모달 등장 직후 0% -> 100% 끝까지 스윕한 뒤 실제 응답률로 부드럽게 되돌아와 안착
export function ResponseGaugeChart({ pct = 0, label = "응답률", subLabel = "" }) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const [animPct, setAnimPct] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);

  useEffect(() => {
    let raf = 0;
    const delayMs = 220; // 모달 열림(320ms)과 자연스럽게 이어지도록 시작 지연
    const sweepUpMs = 560; // 0% -> 100% 풀스윕
    const settleMs = 880; // 100% -> 실제 값으로 부드럽게 되돌아와 스프링 안착
    const totalMs = delayMs + sweepUpMs + settleMs;
    const start = performance.now();

    const tick = (now) => {
      const elapsed = now - start;
      if (elapsed < delayMs) {
        setAnimPct(0);
        raf = requestAnimationFrame(tick);
        return;
      }
      const t = elapsed - delayMs;
      if (t < sweepUpMs) {
        // 1단계: 0% -> 100% (easeOutCubic)
        const p = t / sweepUpMs;
        const eased = 1 - Math.pow(1 - p, 3);
        setAnimPct(100 * eased);
        raf = requestAnimationFrame(tick);
        return;
      }
      const st = (t - sweepUpMs) / settleMs;
      if (st < 1) {
        // 2단계: 100% -> clamped (감쇠 스프링 오버슈트 안착)
        const sec = (t - sweepUpMs) / 1000;
        const spring = 1 - Math.exp(-5.0 * sec) * Math.cos(8.5 * sec);
        const val = 100 + (clamped - 100) * spring;
        setAnimPct(Math.max(0, Math.min(100, val)));
        raf = requestAnimationFrame(tick);
        return;
      }
      setAnimPct(clamped);
    };

    if (totalMs > 0) raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clamped, replayNonce]);

  const cx = 92;
  const cy = 84;
  const r = 64;
  const ratio = Math.max(0, Math.min(1, animPct / 100));
  const angle = Math.PI + Math.PI * ratio;
  const needleLen = r - 12;
  const nx = cx + Math.cos(angle) * needleLen;
  const ny = cy + Math.sin(angle) * needleLen;
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - ratio);

  return (
    <div
      style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}
      title="클릭하면 게이지 애니메이션을 다시 재생합니다"
      onClick={() => setReplayNonce((n) => n + 1)}
    >
      <svg width="184" height="104" viewBox="0 0 184 104" role="img" aria-label={`${label} ${clamped}%`}>
        <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="#e2e8f0" strokeWidth="14" strokeLinecap="butt" />
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="#2563eb"
          strokeWidth="14"
          strokeLinecap="butt"
          strokeDasharray={arcLen}
          strokeDashoffset={dashOffset}
        />
        {Array.from({ length: 11 }, (_, i) => {
          const a = Math.PI + (Math.PI * i) / 10;
          const r0 = r - 11;
          const r1 = r - (i % 5 === 0 ? 19 : 15);
          return (
            <line
              key={i}
              x1={cx + Math.cos(a) * r0}
              y1={cy + Math.sin(a) * r0}
              x2={cx + Math.cos(a) * r1}
              y2={cy + Math.sin(a) * r1}
              stroke="#94a3b8"
              strokeWidth={i % 5 === 0 ? 2 : 1.2}
            />
          );
        })}
        <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#0f172a" strokeWidth="3" strokeLinecap="round" />
        <circle cx={cx} cy={cy} r="6" fill="#0f172a" />
        <circle cx={cx} cy={cy} r="2.5" fill="#ffffff" />
        <text x={cx} y={cy + 18} textAnchor="middle" fontSize="14" fontWeight="900" fill="#0f172a" style={{ fontVariantNumeric: "tabular-nums" }}>
          {animPct.toFixed(1)}%
        </text>
      </svg>
      {subLabel && (
        <div style={{ fontSize: 11.5, color: "#475569", lineHeight: 1.45 }}>
          <div style={{ fontWeight: 800, color: "#0f172a", fontSize: 12.5 }}>{label}</div>
          <div>{subLabel}</div>
        </div>
      )}
    </div>
  );
}

// 선언적 SVG 도넛 차트 (단일 선택·드롭다운 문항용 + 호버 인터랙션)
export function DonutChoiceChart({ options = [], totalAnswered = 0 }) {
  const [hoverIdx, setHoverIdx] = useState(-1);
  const sum = options.reduce((s, o) => s + (o.count || 0), 0);
  const size = 166;
  const cx = size / 2;
  const cy = size / 2;
  const r = 58;
  const circ = 2 * Math.PI * r;

  let acc = 0;
  const slices = options.map((opt, idx) => {
    const frac = sum > 0 ? (opt.count || 0) / sum : 0;
    const len = frac * circ;
    const offset = -acc * circ;
    acc += frac;
    return { ...opt, idx, frac, len, offset, color: CHART_PALETTE[idx % CHART_PALETTE.length] };
  });

  const active = hoverIdx >= 0 ? slices[hoverIdx] : slices.reduce((best, cur) => ((cur.count || 0) > (best?.count || 0) ? cur : best), slices[0]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "172px minmax(0, 1fr)", gap: 16, alignItems: "center" }}>
      <div style={{ position: "relative", width: size, height: size, margin: "0 auto" }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="항목별 응답 비율 도넛 차트">
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="#f1f5f9" strokeWidth="22" />
          {sum > 0 && slices.map((sl) => (
            sl.count > 0 ? (
              <circle
                key={sl.label}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={sl.color}
                strokeWidth={hoverIdx === sl.idx ? 26 : 22}
                strokeDasharray={`${sl.len} ${circ - sl.len}`}
                strokeDashoffset={sl.offset}
                transform={`rotate(-90 ${cx} ${cy})`}
                className="mp-donut-slice"
                style={{ cursor: "pointer", transition: "stroke-width 180ms ease, opacity 180ms ease", opacity: hoverIdx >= 0 && hoverIdx !== sl.idx ? 0.45 : 1 }}
                onMouseEnter={() => setHoverIdx(sl.idx)}
                onMouseLeave={() => setHoverIdx(-1)}
              />
            ) : null
          ))}
        </svg>
        <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none", textAlign: "center", padding: 18 }}>
          <div style={{ fontSize: 18, fontWeight: 900, color: "#0f172a", fontVariantNumeric: "tabular-nums", lineHeight: 1.1 }}>
            {active ? `${active.pct}%` : `${totalAnswered}건`}
          </div>
          <div style={{ fontSize: 10.5, color: "#64748b", marginTop: 2, maxWidth: 92, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {active ? active.label : "총 응답"}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {slices.map((sl) => {
          const isFocus = hoverIdx === sl.idx;
          return (
            <div
              key={sl.label}
              onMouseEnter={() => setHoverIdx(sl.idx)}
              onMouseLeave={() => setHoverIdx(-1)}
              style={{
                display: "flex", flexDirection: "column", gap: 3, padding: "4px 7px", borderRadius: 8,
                background: isFocus ? "#f8fafc" : "transparent", transition: "background 150ms ease",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: isFocus ? 800 : 600 }}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: sl.color, flexShrink: 0 }} />
                  {sl.label}
                </span>
                <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 700, color: "#334155", whiteSpace: "nowrap" }}>
                  {sl.count}명 ({sl.pct}%)
                </span>
              </div>
              <div style={{ height: 7, borderRadius: 999, background: "#f1f5f9", overflow: "hidden" }}>
                <div
                  className="mp-bar-grow"
                  style={{ width: `${Math.min(100, sl.pct || 0)}%`, height: "100%", background: sl.color, borderRadius: 999, animationDelay: `${sl.idx * 70}ms` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// 5점 척도 세로 막대 분포 히스토그램 + 평균 점수 강조 카드
export function ScaleHistogramChart({ scaleDist = [], scaleAvg = 0 }) {
  const maxPct = Math.max(10, ...scaleDist.map((d) => Number(d.pct || 0)));
  const maxCnt = Math.max(0, ...scaleDist.map((d) => Number(d.count || 0)));

  return (
    <div style={{ display: "grid", gridTemplateColumns: "136px minmax(0, 1fr)", gap: 14, alignItems: "center" }}>
      <div style={{ padding: "12px 10px", borderRadius: 12, background: "linear-gradient(145deg, #eff6ff 0%, #f0fdf4 100%)", border: "1px solid #bfdbfe", textAlign: "center" }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>평균 만족도</div>
        <div style={{ fontSize: 28, fontWeight: 900, color: "#1d4ed8", lineHeight: 1.15, marginTop: 2 }}>
          <MotionCountUp value={scaleAvg} decimals={2} />
        </div>
        <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>/ 5.00점 만점</div>
      </div>

      <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 122, padding: "8px 10px 4px", background: "#f8fafc", borderRadius: 10, border: "1px solid #e2e8f0" }}>
        {scaleDist.map((d, idx) => {
          const isTop = maxCnt > 0 && d.count === maxCnt;
          const barH = d.count > 0 ? Math.max(10, Math.round((Number(d.pct || 0) / maxPct) * 74)) : 4;
          return (
            <div key={d.label} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
              <span style={{ fontSize: 11, fontWeight: isTop ? 800 : 600, color: isTop ? "#1d4ed8" : "#64748b", fontVariantNumeric: "tabular-nums" }}>
                {d.count}명
              </span>
              <div
                className="mp-col-grow"
                style={{
                  width: "100%",
                  maxWidth: 44,
                  height: barH,
                  borderRadius: "6px 6px 2px 2px",
                  background: isTop ? "#2563eb" : d.count > 0 ? "#93c5fd" : "#e2e8f0",
                  animationDelay: `${idx * 75}ms`,
                }}
                title={`${d.label}: ${d.count}명 (${d.pct}%)`}
              />
              <span style={{ fontSize: 11.5, fontWeight: 700, color: "#334155" }}>{d.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// #232 100% stacked bar chart: 표형 그리드 각 행의 응답 구성비를 100% 누적 가로 막대로 왼쪽->오른쪽 채우기
export function GridStackedBarChart({ gridCols = [], gridRows = [] }) {
  const colors = ["#1d4ed8", "#3b82f6", "#93c5fd", "#cbd5e1", "#94a3b8"];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 11.5 }}>
        {gridCols.map((col, ci) => (
          <span key={col} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600, color: "#334155" }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: colors[ci % colors.length] }} />
            {col}
          </span>
        ))}
      </div>
      {gridRows.map((gr, rIdx) => (
        <div key={gr.row} style={{ display: "grid", gridTemplateColumns: "130px minmax(0, 1fr)", gap: 10, alignItems: "center" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#1e293b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={gr.row}>
            {gr.row}
          </div>
          <div
            className="mp-stacked-row"
            style={{ display: "flex", height: 24, borderRadius: 7, overflow: "hidden", background: "#f1f5f9", animationDelay: `${rIdx * 140}ms` }}
          >
            {gridCols.map((col, ci) => {
              const cnt = gr.counts?.[col] || 0;
              const pct = gr.total > 0 ? Math.round((cnt / gr.total) * 100) : 0;
              if (pct <= 0) return null;
              const darkText = ci >= 2;
              return (
                <div
                  key={col}
                  style={{
                    width: `${pct}%`,
                    background: colors[ci % colors.length],
                    color: darkText ? "#0f172a" : "#ffffff",
                    fontSize: 11,
                    fontWeight: 800,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRight: "1px solid #ffffff",
                    fontVariantNumeric: "tabular-nums",
                  }}
                  title={`${gr.row} · ${col}: ${cnt}명 (${pct}%)`}
                >
                  {pct >= 14 ? `${pct}%` : ""}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
