import React, { useEffect, useState } from "react";

// normalizeTime24는 "850", "0850", "8:50", "13:20" 등의 입력을 24시간제 "HH:MM" 형식으로 정규화합니다.
export function normalizeTime24(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;

  let h;
  let m;
  if (text.includes(":")) {
    const parts = text.split(":");
    if (parts.length !== 2) return null;
    h = Number(parts[0]);
    m = Number(parts[1]);
  } else {
    const digits = text.replace(/\D/g, "");
    if (digits.length === 3) {
      h = Number(digits.slice(0, 1));
      m = Number(digits.slice(1, 3));
    } else if (digits.length === 4) {
      h = Number(digits.slice(0, 2));
      m = Number(digits.slice(2, 4));
    } else if (digits.length === 1 || digits.length === 2) {
      h = Number(digits);
      m = 0;
    } else {
      return null;
    }
  }

  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Time24Input은 오전/오후 표기와 스핀 버튼(▲▼) 없이 24시간제 HH:MM을 키보드로 직접 입력하는 공용 입력기입니다.
export default function Time24Input({
  value = "",
  onChange,
  ariaLabel,
  placeholder = "08:50",
  className = "input",
  style = {},
  disabled = false,
}) {
  const [draft, setDraft] = useState(value || "");

  useEffect(() => {
    setDraft(value || "");
  }, [value]);

  const commit = (rawVal) => {
    const normalized = normalizeTime24(rawVal);
    if (normalized) {
      setDraft(normalized);
      if (normalized !== value) {
        onChange?.(normalized);
      }
    } else {
      // 잘못된 입력이면 직전 유효 시각으로 복원
      setDraft(value || "");
    }
  };

  const handleChange = (e) => {
    const next = e.target.value.replace(/[^0-9:]/g, "").slice(0, 5);
    setDraft(next);
    // "HH:MM" 5자리 완성 시 즉시 반영 (예: 09:00 입력 완료)
    if (/^\d{2}:\d{2}$/.test(next)) {
      const normalized = normalizeTime24(next);
      if (normalized && normalized !== value) {
        onChange?.(normalized);
      }
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") {
      commit(draft);
      e.currentTarget.blur();
    } else if (e.key === "Escape") {
      setDraft(value || "");
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      maxLength={5}
      disabled={disabled}
      className={className}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft}
      onChange={handleChange}
      onBlur={() => commit(draft)}
      onKeyDown={handleKeyDown}
      onFocus={(e) => e.target.select()}
      style={{
        textAlign: "center",
        fontVariantNumeric: "tabular-nums",
        letterSpacing: "0.02em",
        ...style,
      }}
    />
  );
}
