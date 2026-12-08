import React from "react";

// ClassroomLessonGrid는 학생용 교실보드의 오늘·내일(다음 등교일) 교시별 수업 카드 목록을 렌더링합니다.
export default function ClassroomLessonGrid({
  lessons,
  currentPeriod = 0,
  emptyLabel = "예정된 수업이 없어요 🐾",
  emptyBadge = "수업 0교시",
  winkSprite,
  dark,
  subColor,
  borderSub,
  innerBg,
  onShowWeek,
}) {
  if (!lessons || lessons.length === 0) {
    return (
      <div style={{ padding: "30px 18px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 10, borderRadius: 18, background: innerBg, border: `2px dashed ${borderSub}` }}>
        <img src={winkSprite} alt="쉬는 꼬미" className="cb-pixel-img" style={{ width: 68, height: 68, borderRadius: 18, border: "3px solid #ffd4be" }} />
        <span className="cb-chip" style={{ background: dark ? "rgba(16,185,129,0.2)" : "#e6fbf2", color: dark ? "#6ee7b7" : "#0c855a" }}>
          {emptyBadge}
        </span>
        <div style={{ fontSize: 15.5, fontWeight: 900 }}>{emptyLabel}</div>
        {onShowWeek && (
          <button
            type="button"
            onClick={onShowWeek}
            style={{ padding: "7px 14px", borderRadius: 999, border: "none", background: "#f97316", color: "#fff", fontSize: 12.5, fontWeight: 900, cursor: "pointer" }}
          >
            이번 주 전체 시간표 보기 →
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="cb-lesson-grid">
      {lessons.map((l) => {
        const isNow = currentPeriod > 0 && l.period === currentPeriod;
        const hasNotice = Boolean(l.teacherNotice);
        return (
          <div
            key={l.period}
            style={{
              padding: 12,
              borderRadius: 14,
              border: `2px solid ${isNow ? "#f97316" : l.changed ? "#f43f5e" : hasNotice ? "#38bdf8" : borderSub}`,
              background: isNow
                ? (dark ? "rgba(249,115,22,0.16)" : "#fff5e6")
                : l.changed
                  ? (dark ? "rgba(244,63,94,0.12)" : "#fff1f2")
                  : hasNotice
                    ? (dark ? "rgba(14,165,233,0.1)" : "#f0f9ff")
                    : innerBg,
              display: "flex",
              flexDirection: "column",
              gap: 7,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <span className="cb-chip" style={{ background: isNow ? "#f97316" : (dark ? "#22304f" : "#f1f5f9"), color: isNow ? "#fff" : (dark ? "#e2e8f0" : "#334155"), fontSize: 11.5 }}>
                  {l.period}교시
                </span>
                {l.time && (
                  <span className="cb-chip" style={{ background: "transparent", borderColor: borderSub, color: subColor, fontSize: 11 }}>
                    {l.time}
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: 4 }}>
                {isNow && <span className="cb-chip" style={{ background: "#f97316", color: "#fff", fontSize: 10.5 }}>지금 수업</span>}
                {l.changed && <span className="cb-chip" style={{ background: "#f43f5e", color: "#fff", fontSize: 10.5 }}>변경</span>}
                {hasNotice && <span className="cb-chip" style={{ background: "#0284c7", color: "#fff", fontSize: 10.5 }}>교과 전달</span>}
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 20, fontWeight: 900 }}>{l.subject}</span>
              {l.teacher && (
                <span className="cb-chip" style={{ background: dark ? "#1d2a44" : "#ffffff", borderColor: borderSub, color: dark ? "#cbd5e1" : "#475569", fontSize: 11.5 }}>
                  {l.teacher}
                </span>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="cb-chip" style={{ fontSize: 11.5, background: l.isSpecialRoom ? (dark ? "rgba(56,189,248,0.2)" : "#e0f2fe") : (dark ? "#22304f" : "#f1f5f9"), color: l.isSpecialRoom ? (dark ? "#7dd3fc" : "#0369a1") : subColor }}>
                {l.isSpecialRoom ? "📍 이동 · " : "🏫 "}{l.room}
              </span>
              {l.changeNote && (
                <span className="cb-chip" style={{ fontSize: 11, background: dark ? "rgba(244,63,94,0.2)" : "#ffe4e6", color: dark ? "#fda4af" : "#be123c" }}>
                  {l.changeNote}
                </span>
              )}
            </div>
            {hasNotice && (
              <div
                style={{
                  marginTop: 2,
                  padding: "7px 10px",
                  borderRadius: 10,
                  background: dark ? "#142642" : "#e0f2fe",
                  border: `1.5px solid ${dark ? "#0284c7" : "#7dd3fc"}`,
                  color: dark ? "#bae6fd" : "#0c4a6e",
                  fontSize: 12.5,
                  fontWeight: 800,
                  lineHeight: 1.4,
                }}
              >
                💬 {l.teacherNotice}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
