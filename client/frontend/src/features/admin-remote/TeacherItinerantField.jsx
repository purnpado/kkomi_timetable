import React from "react";

const DAY_LABELS = [
  { day: 1, label: "월" },
  { day: 2, label: "화" },
  { day: 3, label: "수" },
  { day: 4, label: "목" },
  { day: 5, label: "금" },
];

export function formatDaysKorean(days = []) {
  return (days || [])
    .filter((d) => d >= 1 && d <= 5)
    .sort((a, b) => a - b)
    .map((d) => DAY_LABELS[d - 1]?.label || String(d))
    .join("·");
}

// 순회구분을 판별합니다 ("", "OUTGOING", "INCOMING").
export function effectiveItinerantType(t) {
  if (!t) return "";
  const raw = String(t.itinerantType || "").trim().toUpperCase();
  if (raw === "OUTGOING" || raw === "INCOMING") return raw;
  if (Array.isArray(t.itinerantOutDays) && t.itinerantOutDays.length > 0) return "OUTGOING";
  if (Array.isArray(t.itinerantDays) && t.itinerantDays.length > 0 && t.itinerantDays.length < 5) return "INCOMING";
  return "";
}

// 명렬표·시뮬레이터에서 교사의 양방향 순회 상태를 배지로 렌더링합니다.
export function renderItinerantBadge(t) {
  const itType = effectiveItinerantType(t);
  if (itType === "OUTGOING") {
    const outText = formatDaysKorean(t.itinerantOutDays);
    const inText = formatDaysKorean(t.itinerantDays);
    const hrs = Number(t.itinerantExternalHours || 0);
    return (
      <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
        순회나감 ({outText ? `${outText} 타교` : "타교"}
        {hrs > 0 ? ` ${hrs}h` : ""}
        {inText ? ` · 본교 ${inText}` : ""})
      </span>
    );
  }
  if (itType === "INCOMING") {
    const inText = formatDaysKorean(t.itinerantDays);
    const hrs = Number(t.itinerantExternalHours || 0);
    return (
      <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
        순회오심 ({inText ? `본교 ${inText}` : "일부요일"}
        {hrs > 0 ? ` ${hrs}h` : ""})
      </span>
    );
  }
  return <span style={{ color: "#64748b", fontSize: 12 }}>전일 근무</span>;
}

// TeacherItinerantSelector는 교사의 전일·순회 나감(본교→타교)·순회 오심(타교→본교) 요일과 시수를 설정하는 공용 UI입니다.
export function TeacherItinerantSelector({
  itinerantType,
  onTypeChange,
  selectedDays,
  onDaysChange,
  externalHours,
  onHoursChange,
  schoolName,
  onSchoolChange,
  compact = false,
}) {
  const toggleDay = (day) => {
    const cur = Array.isArray(selectedDays) ? selectedDays : [];
    const next = cur.includes(day) ? cur.filter((d) => d !== day) : [...cur, day].sort((a, b) => a - b);
    onDaysChange(next);
  };

  const homeDays = itinerantType === "OUTGOING" ? [1, 2, 3, 4, 5].filter((d) => !(selectedDays || []).includes(d)) : selectedDays;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: compact ? "6px 8px" : "8px 10px", borderRadius: 8, background: "#ffffff", border: "1px solid #dbe3f0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>순회 근무 형태:</span>
        {[
          ["", "전일 근무"],
          ["OUTGOING", "순회 나감 (본교→타교)"],
          ["INCOMING", "순회 오심 (타교→본교)"],
        ].map(([val, lbl]) => (
          <button
            key={val || "NONE"}
            type="button"
            className={`btn btn-sm ${itinerantType === val ? (val === "OUTGOING" ? "btn-primary" : val === "INCOMING" ? "btn-green" : "btn-primary") : ""}`}
            style={{ fontSize: 11, padding: "3px 9px" }}
            onClick={() => onTypeChange(val)}
          >
            {lbl}
          </button>
        ))}
      </div>

      {itinerantType && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: "#334155" }}>
            {itinerantType === "OUTGOING" ? "타교 나가는 요일:" : "본교 오시는 요일:"}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            {DAY_LABELS.map((item) => {
              const active = (selectedDays || []).includes(item.day);
              return (
                <button
                  key={item.day}
                  type="button"
                  className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                  style={{ padding: "3px 8px", fontSize: 11.5, minWidth: 30, justifyContent: "center" }}
                  onClick={() => toggleDay(item.day)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}>
            {itinerantType === "OUTGOING" ? "타교 시수:" : "본교 목표시수:"}
            <input
              className="input"
              type="number"
              min={0}
              max={25}
              style={{ width: 58, padding: "4px 6px", fontSize: 12, fontVariantNumeric: "tabular-nums" }}
              value={externalHours || 0}
              onChange={(e) => onHoursChange(Math.max(0, Number(e.target.value) || 0))}
            />
            시간
          </label>
          <input
            className="input"
            style={{ width: 130, padding: "4px 8px", fontSize: 11.5 }}
            placeholder={itinerantType === "OUTGOING" ? "방문 학교명" : "원적 학교명"}
            value={schoolName || ""}
            onChange={(e) => onSchoolChange(e.target.value)}
          />
          {itinerantType === "OUTGOING" && (
            <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
              본교 근무 요일: {formatDaysKorean(homeDays) || "없음"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
