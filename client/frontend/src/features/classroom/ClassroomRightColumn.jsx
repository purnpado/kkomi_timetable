import React from "react";
import { Megaphone, Utensils } from "lucide-react";

// splitNoticeItems는 담임 전달 사항을 줄바꿈 또는 " / " 기준으로 항목 리스트로 나눕니다.
function splitNoticeItems(raw) {
  if (!raw || !String(raw).trim()) return [];
  const byLine = String(raw)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (byLine.length > 1) return byLine;
  return byLine[0]
    .split(/\s*\/\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ClassroomRightColumn은 교실보드 우측 영역(담임 전달 사항·변경 시간표·급식·주간 행사)을 뱃지 중심으로 표시합니다.
export default function ClassroomRightColumn({
  data,
  dark,
  mealTab,
  setMealTab,
  activeMeal,
  lunchSprite,
  subColor,
  borderSub,
  innerBg,
}) {
  const structuredItems = Array.isArray(data?.homeroomNoticeItems) ? data.homeroomNoticeItems : [];
  const legacyItems = splitNoticeItems(data?.homeroomNotice).map((msg, i) => ({ id: `legacy-${i}`, message: msg, important: false, expireDate: "", expireTime: "" }));
  const noticeItems = [...structuredItems, ...legacyItems];
  const chipBg = dark ? "#1d2a44" : "#f1f5f9";
  const chipText = dark ? "#cbd5e1" : "#334155";
  const chipBorder = dark ? "#334466" : "#e2e8f0";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* 1. 담임 선생님 전달 사항 (항상 표시) */}
      <div
        className="cb-card"
        style={{
          background: dark
            ? "linear-gradient(155deg, #25201a, #1b2234)"
            : "linear-gradient(155deg, #fffdf2, #fff5dc)",
          borderColor: noticeItems.length > 0 ? (dark ? "#b45309" : "#f5c56b") : borderSub,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: noticeItems.length > 0 ? 10 : 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <Megaphone size={16} color="#d97706" />
            <span style={{ fontSize: 15, fontWeight: 900 }}>담임 선생님 전달 사항</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            {data.homeroomTeacher && (
              <span className="cb-chip" style={{ background: dark ? "rgba(59,130,246,0.2)" : "#e0f2fe", color: dark ? "#93c5fd" : "#0369a1", borderColor: "transparent" }}>
                {data.homeroomTeacher} 담임
              </span>
            )}
            {noticeItems.length > 0 ? (
              <span className="cb-chip" style={{ background: dark ? "rgba(16,185,129,0.2)" : "#d1fae5", color: dark ? "#6ee7b7" : "#065f46", borderColor: "transparent" }}>
                {noticeItems.length}건 게시
              </span>
            ) : (
              <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder }}>
                전달 없음
              </span>
            )}
          </div>
        </div>

        {noticeItems.length === 0 ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "8px 11px", borderRadius: 12, background: innerBg, border: `1px dashed ${borderSub}` }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: subColor }}>오늘 등록된 담임 전달 사항이 없습니다.</span>
            <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder, fontSize: 11 }}>
              교사 대시보드에서 입력
            </span>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {noticeItems.map((item, idx) => (
              <div
                key={item.id || idx}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 9,
                  padding: "9px 12px",
                  borderRadius: 13,
                  background: item.important ? (dark ? "#2c161b" : "#fef2f2") : (dark ? "#151d33" : "#ffffff"),
                  border: `1.5px solid ${item.important ? (dark ? "#e11d48" : "#fca5a5") : (dark ? "#524124" : "#f5d796")}`,
                }}
              >
                <span
                  style={{
                    minWidth: 22,
                    height: 22,
                    borderRadius: 999,
                    background: item.important ? "#e11d48" : "#f59e0b",
                    color: "#fff",
                    fontSize: 11.5,
                    fontWeight: 900,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {item.important ? "!" : idx + 1}
                </span>
                <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontSize: 14, fontWeight: 800, lineHeight: 1.45 }}>{item.message}</span>
                  {item.expireDate && (
                    <span style={{ fontSize: 11, fontWeight: 700, color: subColor }}>
                      ⏰ {item.expireDate === data?.todayDate ? "오늘" : item.expireDate.slice(5)} {item.expireTime || "23:59"}까지
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. 이번 주 변경 시간표 */}
      <div className="cb-card" style={{ borderColor: data.weeklyChanges?.length > 0 ? (dark ? "rgba(244,63,94,0.5)" : "#fecdd3") : borderSub }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: data.weeklyChanges?.length ? 9 : 0 }}>
          <span style={{ fontSize: 15, fontWeight: 900 }}>🔔 이번 주 변경 시간표</span>
          {data.weeklyChanges?.length > 0 ? (
            <span className="cb-chip" style={{ background: "#f43f5e", color: "#fff", borderColor: "transparent" }}>
              {data.weeklyChanges.length}건 변경
            </span>
          ) : (
            <span className="cb-chip" style={{ background: dark ? "rgba(16,185,129,0.2)" : "#e6fbf2", color: dark ? "#6ee7b7" : "#0c855a", borderColor: "transparent" }}>
              변동 없음
            </span>
          )}
        </div>
        {data.weeklyChanges?.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {data.weeklyChanges.map((c, idx) => (
              <div
                key={idx}
                style={{
                  padding: "9px 11px",
                  borderRadius: 13,
                  border: `1.5px solid ${borderSub}`,
                  background: innerBg,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className="cb-chip" style={{ background: chipBg, color: chipText, borderColor: chipBorder }}>
                    {c.day}
                  </span>
                  <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder, textDecoration: "line-through", fontWeight: 700 }}>
                    {c.from}
                  </span>
                  <span style={{ fontWeight: 900, color: subColor }}>→</span>
                  <span className="cb-chip" style={{ background: dark ? "rgba(244,63,94,0.22)" : "#ffe4e6", color: dark ? "#fda4af" : "#be123c", borderColor: "transparent" }}>
                    {c.to}
                  </span>
                  {c.teacher && (
                    <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder }}>
                      {c.teacher}
                    </span>
                  )}
                </div>
                <span className="cb-chip" style={{ background: "#f43f5e", color: "#fff", borderColor: "transparent", fontSize: 11 }}>
                  {c.tag}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. 오늘 · 내일 급식 */}
      <div className="cb-card cb-meal-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <img src={lunchSprite} alt="급식 꼬미" className="cb-pixel-img" style={{ width: 44, height: 44, borderRadius: 12, border: "2.5px solid #f97316" }} />
            <div>
              <div style={{ fontSize: 15, fontWeight: 900, display: "flex", alignItems: "center", gap: 6 }}>
                <Utensils size={15} color="#f97316" /> 오늘 · 내일 급식
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 4, flexWrap: "wrap" }}>
                <span className="cb-chip" style={{ background: chipBg, color: chipText, borderColor: chipBorder, fontSize: 11 }}>
                  {mealTab === "today" ? data.todayDate : data.tomorrowDate}
                </span>
                {activeMeal?.mealType && (
                  <span className="cb-chip" style={{ background: dark ? "rgba(249,115,22,0.22)" : "#ffedd5", color: dark ? "#fdba74" : "#c2410c", borderColor: "transparent", fontSize: 11 }}>
                    {activeMeal.mealType}
                  </span>
                )}
                {activeMeal?.calories && (
                  <span className="cb-chip" style={{ background: dark ? "rgba(16,185,129,0.2)" : "#d1fae5", color: dark ? "#6ee7b7" : "#065f46", borderColor: "transparent", fontSize: 11 }}>
                    {activeMeal.calories}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div style={{ display: "inline-flex", borderRadius: 12, border: `1.5px solid ${borderSub}`, padding: 2, background: innerBg }}>
            <button type="button" onClick={() => setMealTab("today")} style={{ padding: "4px 11px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 12, background: mealTab === "today" ? "#f97316" : "transparent", color: mealTab === "today" ? "#fff" : subColor }}>오늘</button>
            <button type="button" onClick={() => setMealTab("tomorrow")} style={{ padding: "4px 11px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 12, background: mealTab === "tomorrow" ? "#f97316" : "transparent", color: mealTab === "tomorrow" ? "#fff" : subColor }}>내일</button>
          </div>
        </div>
        {!data.mealEnabled ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "8px 11px", borderRadius: 12, background: innerBg, border: `1px dashed ${borderSub}` }}>
            <span className="cb-chip" style={{ background: dark ? "rgba(245,158,11,0.2)" : "#fef3c7", color: dark ? "#fcd34d" : "#92400e", borderColor: "transparent" }}>
              나이스 미연동
            </span>
            <span style={{ fontSize: 12, color: subColor, fontWeight: 700 }}>학교 초기 설정 → 나이스 급식 연동</span>
          </div>
        ) : !activeMeal ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder }}>식단 없음</span>
            <span style={{ fontSize: 12.5, color: subColor }}>해당 날짜에 등록된 급식이 없습니다.</span>
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
            {(activeMeal.dishes || []).map((dish, idx) => (
              <span key={idx} style={{ padding: "6px 11px", borderRadius: 12, border: `1.5px solid ${dark ? "rgba(249,115,22,0.4)" : "#f8cf98"}`, background: dark ? "#151d33" : "#ffffff", fontSize: 13.5, fontWeight: 800 }}>
                {dish}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 4. 이번 주 주간 행사 · D-Day */}
      <div className="cb-card cb-event-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: data.events?.length ? 9 : 6 }}>
          <span style={{ fontSize: 15, fontWeight: 900 }}>📅 이번 주 주간 행사</span>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
            {(data.ddays || []).map((x, idx) => (
              <span key={idx} className="cb-chip" style={{ background: idx === 0 ? "#fef3c7" : "#d1fae5", color: idx === 0 ? "#92400e" : "#065f46", borderColor: "transparent" }}>
                {x.label} {x.dday}
              </span>
            ))}
            {!data.events?.length && (
              <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder }}>
                0건
              </span>
            )}
          </div>
        </div>
        {!data.events?.length ? (
          <div style={{ padding: "8px 11px", borderRadius: 12, background: innerBg, border: `1px dashed ${borderSub}`, fontSize: 12.5, fontWeight: 700, color: subColor }}>
            이번 주 예정된 학생 공개 행사가 없습니다.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {data.events.map((ev, idx) => (
              <div key={idx} style={{ padding: "9px 11px", borderRadius: 13, border: `1.5px solid ${ev.tone === "blue" ? "#38bdf8" : borderSub}`, background: innerBg, opacity: ev.tone === "muted" ? 0.65 : 1, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 13.5, fontWeight: 900 }}>{ev.title}</span>
                  <span className="cb-chip" style={{ background: ev.tone === "blue" ? "#0284c7" : chipBg, color: ev.tone === "blue" ? "#fff" : chipText, borderColor: "transparent", fontSize: 11, flexShrink: 0 }}>
                    {ev.badge}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  <span className="cb-chip" style={{ background: chipBg, color: chipText, borderColor: chipBorder, fontSize: 11 }}>
                    {ev.date}
                  </span>
                  {ev.period && (
                    <span className="cb-chip" style={{ background: chipBg, color: subColor, borderColor: chipBorder, fontSize: 11 }}>
                      {ev.period}
                    </span>
                  )}
                  {ev.location && (
                    <span className="cb-chip" style={{ background: dark ? "rgba(56,189,248,0.18)" : "#e0f2fe", color: dark ? "#7dd3fc" : "#0369a1", borderColor: "transparent", fontSize: 11 }}>
                      📍 {ev.location}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
