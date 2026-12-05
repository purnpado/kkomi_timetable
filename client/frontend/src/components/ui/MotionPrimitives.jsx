// Motion Prompt #060 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#060
// Motion Prompt #068 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#068
// Motion Prompt #164 · MIT License (c) 2026 Shohei Ohtaki · https://showheyohtaki.github.io/motion-prompt/#164
import React, { useEffect, useRef } from "react";
import { Check } from "lucide-react";

// #060 SegmentedControl: 선택 배경이 250ms easeInOutCubic으로 부드럽게 이동하는 세그먼트 전환 탭
export function SegmentedControl({ options = [], value, onChange, ariaLabel = "보기 전환" }) {
  const count = Math.max(1, options.length);
  const activeIdx = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="mp-segmented" role="tablist" aria-label={ariaLabel}>
      <span
        className="mp-segmented-thumb"
        aria-hidden="true"
        style={{
          width: `calc((100% - 6px) / ${count})`,
          transform: `translateX(${activeIdx * 100}%)`,
        }}
      />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`mp-segmented-btn ${active ? "active" : ""}`}
            onClick={() => onChange?.(opt.value)}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// #068 StepProgressTrack: 완료 단계 체크 전환 + 300ms easeInOutCubic 파란 연결선 확장
export function StepProgressTrack({ steps = [], activeKey, onSelect }) {
  const activeIdx = Math.max(0, steps.findIndex((s) => s.key === activeKey));
  const pct = steps.length > 1 ? (activeIdx / (steps.length - 1)) * 100 : 100;
  return (
    <div className="mp-stepper" role="navigation" aria-label="진행 단계">
      <div className="mp-stepper-rail" aria-hidden="true">
        <div className="mp-stepper-fill" style={{ width: `${pct}%` }} />
      </div>
      {steps.map((s, idx) => {
        const done = idx < activeIdx;
        const active = idx === activeIdx;
        return (
          <button
            key={s.key}
            type="button"
            className={`mp-step-node ${done ? "done" : ""} ${active ? "active" : ""}`}
            onClick={() => onSelect?.(s.key)}
            title={s.hint || s.title}
          >
            <span className="mp-step-circle">
              {done ? <Check size={12} strokeWidth={3} /> : idx + 1}
            </span>
            <span>{s.shortTitle || s.title}</span>
          </button>
        );
      })}
    </div>
  );
}

function RollingDigitTile({ char }) {
  const prevRef = useRef(char);
  const prevChar = prevRef.current;
  const changed = prevChar !== char;
  useEffect(() => {
    prevRef.current = char;
  }, [char]);

  if (!/\d/.test(char)) {
    return <span style={{ margin: "0 1px", opacity: 0.75 }}>{char}</span>;
  }
  return (
    <span className="mp-digit-tile" aria-hidden="true">
      {changed ? (
        <>
          <span key={`old-${prevChar}-${char}`} className="mp-digit-old">{prevChar}</span>
          <span key={`new-${char}`} className="mp-digit-new">{char}</span>
        </>
      ) : (
        <span>{char}</span>
      )}
    </span>
  );
}

// #164 RollingTimeDigits: 바뀌는 숫자 자릿수만 320ms easeInOutCubic으로 위로 굴러 전환
export function RollingTimeDigits({ text = "", style }) {
  const chars = String(text || "").split("");
  return (
    <span className="mp-digits-wrap" style={style} aria-label={text}>
      {chars.map((ch, idx) => (
        <RollingDigitTile key={idx} char={ch} />
      ))}
    </span>
  );
}
