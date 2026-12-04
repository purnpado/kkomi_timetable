import React, { useEffect, useMemo, useState } from "react";
import { Maximize2, Moon, RefreshCw, Sun, Utensils } from "lucide-react";
import "./classroomBoard.css";

const SPRITES = {
  study: "/kkomi-pixel-study.jpg",
  wink: "/kkomi-pixel-wink.jpg",
  lunch: "/kkomi-pixel-lunch.jpg",
};

function toMin(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  return Number.isNaN(h) || Number.isNaN(m) ? -1 : h * 60 + m;
}

function resolveClassroomMood(data, now) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const bells = [...(data?.bellSchedule || [])].sort((a, b) => a.period - b.period);
  const lunchBell = bells.find((b) => b.isBreak || b.period === 0);
  const periods = bells.filter((b) => b.period > 0 && !b.isBreak);
  const lessons = data?.todayLessons || [];

  if (lunchBell) {
    const ls = toMin(lunchBell.startTime);
    const le = toMin(lunchBell.endTime);
    if (nowMin >= ls && nowMin < le) {
      const lunchDish = data?.todayMeals?.find((m) => String(m.mealType).includes("중식"))?.dishes?.slice(0, 2)?.join(", ");
      return {
        sprite: SPRITES.lunch,
        currentPeriod: 0,
        badge: `🍱 점심시간 · ${lunchBell.startTime}~${lunchBell.endTime}`,
        progress: Math.round(((nowMin - ls) / Math.max(1, le - ls)) * 100),
        mood: lunchDish
          ? `야호! 점심시간이야 냥~ 😋 오늘 급식에 ${lunchDish} 나와! 맛있게 먹고 힘내자!`
          : "야호! 즐거운 점심시간이야 냥~ 😋 맛있게 먹고 오후 수업 준비하자!",
      };
    }
  }

  for (const b of periods) {
    const s = toMin(b.startTime);
    const e = toMin(b.endTime);
    if (nowMin >= s && nowMin < e) {
      const rem = e - nowMin;
      const curL = lessons.find((l) => l.period === b.period);
      const nextL = lessons.find((l) => l.period === b.period + 1);
      const nextHint = nextL
        ? (nextL.isSpecialRoom ? ` 다음은 ${nextL.subject}(${nextL.room}) 이동수업이야!` : ` 다음 교시는 ${nextL.subject}이야!`)
        : " 오늘 마지막 교시까지 화이팅!";
      return {
        sprite: SPRITES.study,
        currentPeriod: b.period,
        badge: `📖 ${b.period}교시 진행 중 · ${rem}분 남음`,
        progress: Math.round(((nowMin - s) / Math.max(1, e - s)) * 100),
        mood: `집중 모드 꼬미 🐾 지금 ${b.period}교시 ${curL ? `${curL.subject} ` : ""}수업 중!${nextHint}`,
      };
    }
  }

  const nextBell = periods.find((b) => toMin(b.startTime) > nowMin);
  if (nextBell) {
    const diff = toMin(nextBell.startTime) - nowMin;
    const nextL = lessons.find((l) => l.period === nextBell.period);
    return {
      sprite: SPRITES.wink,
      currentPeriod: 0,
      badge: `☕ 쉬는시간 · ${nextBell.period}교시 ${diff}분 전`,
      progress: 50,
      mood: nextL
        ? `윙크~ 😉 쉬는시간이야! 곧 ${nextBell.period}교시 ${nextL.subject}(${nextL.room}) 시작하니까 준비하자!`
        : "윙크~ 😉 잠깐 쉬어가자! 물 한 모금 마시고 다음 교시 준비해!",
    };
  }

  return {
    sprite: SPRITES.wink,
    currentPeriod: 0,
    badge: "🌙 정규 일과 종료",
    progress: 100,
    mood: "오늘 하루도 정말 수고했어 🐾 내일 시간표랑 급식도 미리 확인하고 조심히 하교해!",
  };
}

// ClassroomBoardView는 전자칠판·태블릿·스마트폰 완전 반응형 학생용 공개 교실보드입니다.
export default function ClassroomBoardView({ serverUrl, initialClass = "" }) {
  const [className, setClassName] = useState(() => {
    if (initialClass) return initialClass;
    try { return localStorage.getItem("kkomi_board_class") || ""; } catch { return ""; }
  });
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("kkomi_board_theme") || "light"; } catch { return "light"; }
  });
  const [data, setData] = useState(null);
  const [errMsg, setErrMsg] = useState("");
  const [ttTab, setTtTab] = useState("today");
  const [mealTab, setMealTab] = useState("today");
  const [now, setNow] = useState(() => new Date());

  const fetchBoard = async (cls = className) => {
    try {
      const q = cls ? `?class=${encodeURIComponent(cls)}` : "";
      const resp = await fetch(`${serverUrl}/api/public/classroom${q}`);
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt || `HTTP ${resp.status}`);
      }
      const json = await resp.json();
      setData(json);
      setErrMsg("");
      if (!cls && json.className) {
        setClassName(json.className);
      }
    } catch (err) {
      setErrMsg(err.message || "교실보드 데이터를 불러오지 못했습니다.");
    }
  };

  useEffect(() => {
    fetchBoard(className);
    const poll = setInterval(() => fetchBoard(className), 60000);
    const clk = setInterval(() => setNow(new Date()), 15000);
    return () => { clearInterval(poll); clearInterval(clk); };
  }, [serverUrl, className]);

  useEffect(() => {
    const cls = data?.className || className || initialClass;
    const sch = data?.schoolName ? `${data.schoolName} ` : "";
    document.title = cls ? `${sch}${cls}반 꼬미 교실보드` : "꼬미 교실보드";
    return () => {
      document.title = "꼬미시간 - 중·고등학교 학사·시험감독 통합 솔루션";
    };
  }, [data?.schoolName, data?.className, className, initialClass]);

  const handleSelectClass = (nextCls) => {
    setClassName(nextCls);
    try { localStorage.setItem("kkomi_board_class", nextCls); } catch {}
    const url = new URL(window.location.href);
    url.searchParams.set("board", nextCls);
    window.history.replaceState({}, "", url.toString());
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem("kkomi_board_theme", next); } catch {}
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  };

  const mood = useMemo(() => resolveClassroomMood(data, now), [data, now]);
  const dark = theme === "dark";
  const clockText = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  const mealList = mealTab === "today" ? (data?.todayMeals || []) : (data?.tomorrowMeals || []);
  const activeMeal = mealList.find((m) => String(m.mealType).includes("중식")) || mealList[0] || null;
  const subColor = dark ? "#94a3b8" : "#64748b";
  const borderSub = dark ? "#334466" : "#e7d8c3";
  const innerBg = dark ? "#151d33" : "#fffdf9";

  return (
    <div className={`cb-shell ${dark ? "cb-dark" : ""}`}>
      <div className="cb-container">
        {/* 상단 심플 플로팅 바 (학생에게 불필요한 교사 로그인 버튼 제거) */}
        <div className="cb-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <img src={SPRITES.wink} alt="꼬미" className="cb-pixel-img" style={{ width: 32, height: 32, borderRadius: 10, border: "2px solid #ffd4be" }} />
            <span style={{ fontWeight: 900, fontSize: 16 }}>
              {data?.schoolName || "꼬미"} 교실보드
            </span>
            {initialClass ? (
              <span style={{ padding: "4px 12px", borderRadius: 999, background: "#ff7b47", color: "#fff", fontWeight: 900, fontSize: 13 }}>
                {data?.className || initialClass}반
              </span>
            ) : data?.classes?.length > 0 && (
              <select
                value={className || data.className || ""}
                onChange={(e) => handleSelectClass(e.target.value)}
                style={{
                  padding: "5px 11px",
                  borderRadius: 999,
                  border: `2px solid ${dark ? "#475569" : "#f0cf99"}`,
                  background: dark ? "#1c263f" : "#ffffff",
                  color: "inherit",
                  fontWeight: 800,
                  fontSize: 13,
                }}
              >
                {data.classes.map((cn) => <option key={cn} value={cn}>{cn}반</option>)}
              </select>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={() => fetchBoard(className)} title="새로고침" style={{ borderRadius: 999 }}>
              <RefreshCw size={13} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={toggleTheme}
              style={{
                borderRadius: 999,
                fontWeight: 800,
                background: dark ? "#fde047" : "#2a2421",
                color: dark ? "#0f172a" : "#fef08a",
                border: "none",
              }}
            >
              {dark ? <><Sun size={13} /> 라이트</> : <><Moon size={13} /> 다크</>}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={toggleFullscreen} title="전체화면으로 전환하면 상단 주소표시줄이 사라집니다" style={{ borderRadius: 999 }}>
              <Maximize2 size={13} /> 전체화면
            </button>
          </div>
        </div>

        {errMsg ? (
          <div className="cb-card" style={{ borderColor: "#ef4444", color: "#ef4444", fontWeight: 700 }}>{errMsg}</div>
        ) : !data ? (
          <div className="cb-card" style={{ textAlign: "center", padding: 36, color: subColor }}>교실보드를 불러오는 중입니다...</div>
        ) : (
          <>
            {/* 1. 도트 꼬미 히어로 헤더 */}
            <div className="cb-card cb-hero">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 14, flex: 1, minWidth: 260 }}>
                  <div className="cb-hop" style={{ position: "relative", flexShrink: 0 }}>
                    <img
                      src={mood.sprite}
                      alt="도트 꼬미"
                      className="cb-pixel-img"
                      style={{
                        width: 78,
                        height: 78,
                        borderRadius: 18,
                        border: `3px solid ${dark ? "#fcd34d" : "#f59e0b"}`,
                      }}
                    />
                    <span style={{ position: "absolute", bottom: -6, right: -6, padding: "2px 7px", borderRadius: 999, background: "#fbbf24", color: "#0f172a", fontSize: 10, fontWeight: 900 }}>KKOMI</span>
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ padding: "3px 10px", borderRadius: 999, background: "#f97316", color: "#fff", fontWeight: 900, fontSize: 13 }}>
                        {data.className}반
                      </span>
                      <span style={{ fontSize: 12.5, fontWeight: 700, color: subColor }}>
                        {data.schoolName}{data.homeroomTeacher ? ` · 담임 ${data.homeroomTeacher} 선생님` : ""}
                      </span>
                    </div>
                    <div
                      style={{
                        marginTop: 8,
                        padding: "9px 14px",
                        borderRadius: "16px 16px 16px 4px",
                        border: `2px solid ${dark ? "#3d527d" : "#f0cf99"}`,
                        background: dark ? "#141d33" : "#ffffff",
                        color: dark ? "#fef3c7" : "#1e293b",
                        fontSize: 14,
                        fontWeight: 700,
                        lineHeight: 1.45,
                      }}
                    >
                      {mood.mood}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, marginLeft: "auto" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: subColor }}>{data.dateLabel}</div>
                  <div style={{ fontSize: 36, fontWeight: 900, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{clockText}</div>
                  <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 800, background: dark ? "rgba(16,185,129,0.2)" : "#d1fae5", color: dark ? "#6ee7b7" : "#065f46" }}>
                    {mood.badge}
                  </span>
                </div>
              </div>

              <div style={{ marginTop: 12, height: 10, borderRadius: 999, background: dark ? "#0f1626" : "rgba(255,255,255,0.85)", border: `1px solid ${borderSub}`, overflow: "hidden", padding: 2 }}>
                <div style={{ height: "100%", width: `${Math.max(4, Math.min(100, mood.progress))}%`, borderRadius: 999, background: "linear-gradient(90deg, #fbbf24, #f97316, #fb7185)", transition: "width 0.4s ease" }} />
              </div>
            </div>

            {/* 2. 메인 2단 그리드 */}
            <div className="cb-grid-main">
              {/* 좌측: 우리 반 시간표 */}
              <div className="cb-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 16, fontWeight: 900 }}>🎒 우리 반 시간표</span>
                    {data.todayLessons?.filter((l) => l.changed).length > 0 && (
                      <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: 11.5, fontWeight: 800, background: "#fef3c7", color: "#92400e" }}>
                        오늘 변경 {data.todayLessons.filter((l) => l.changed).length}건
                      </span>
                    )}
                  </div>
                  <div style={{ display: "inline-flex", borderRadius: 12, border: `1px solid ${borderSub}`, padding: 2, background: innerBg }}>
                    <button type="button" onClick={() => setTtTab("today")} style={{ padding: "5px 12px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 12, background: ttTab === "today" ? "#f97316" : "transparent", color: ttTab === "today" ? "#fff" : subColor }}>오늘 시간표</button>
                    <button type="button" onClick={() => setTtTab("week")} style={{ padding: "5px 12px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 12, background: ttTab === "week" ? "#f97316" : "transparent", color: ttTab === "week" ? "#fff" : subColor }}>이번 주 전체</button>
                  </div>
                </div>

                {ttTab === "today" ? (
                  data.todayLessons?.length === 0 ? (
                    <div style={{ padding: "32px 18px", textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 10, borderRadius: 18, background: innerBg, border: `2px dashed ${borderSub}` }}>
                      <img src={SPRITES.wink} alt="쉬는 꼬미" className="cb-pixel-img" style={{ width: 68, height: 68, borderRadius: 18, border: "3px solid #ffd4be" }} />
                      <div style={{ fontSize: 16, fontWeight: 900 }}>오늘 예정된 수업이 없어요 🐾</div>
                      <div style={{ fontSize: 13, color: subColor }}>상단의 <b>이번 주 전체</b> 버튼을 눌러 주간 시간표를 확인해 보세요!</div>
                    </div>
                  ) : (
                    <div className="cb-lesson-grid">
                      {data.todayLessons.map((l) => {
                        const isNow = l.period === mood.currentPeriod;
                        return (
                          <div
                            key={l.period}
                            style={{
                              padding: 12,
                              borderRadius: 14,
                              border: `2px solid ${isNow ? "#f97316" : l.changed ? "#f43f5e" : borderSub}`,
                              background: isNow ? (dark ? "rgba(249,115,22,0.16)" : "#fff5e6") : l.changed ? (dark ? "rgba(244,63,94,0.12)" : "#fff1f2") : innerBg,
                              display: "flex",
                              flexDirection: "column",
                              gap: 6,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                              <span style={{ fontSize: 12, fontWeight: 800, color: isNow ? "#f97316" : subColor, fontVariantNumeric: "tabular-nums" }}>
                                {l.period}교시 {l.time ? `· ${l.time}` : ""}
                              </span>
                              <div style={{ display: "flex", gap: 4 }}>
                                {isNow && <span style={{ padding: "2px 7px", borderRadius: 999, fontSize: 10.5, fontWeight: 900, background: "#f97316", color: "#fff" }}>지금 수업!</span>}
                                {l.changed && <span style={{ padding: "2px 7px", borderRadius: 999, fontSize: 10.5, fontWeight: 900, background: "#f43f5e", color: "#fff" }}>변경</span>}
                              </div>
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                              <span style={{ fontSize: 20, fontWeight: 900 }}>{l.subject}</span>
                              <span style={{ fontSize: 12.5, fontWeight: 700, color: subColor }}>{l.teacher}</span>
                            </div>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ padding: "2px 8px", borderRadius: 8, fontSize: 11.5, fontWeight: 800, background: l.isSpecialRoom ? (dark ? "rgba(56,189,248,0.2)" : "#e0f2fe") : (dark ? "#22304f" : "#f1f5f9"), color: l.isSpecialRoom ? (dark ? "#7dd3fc" : "#0369a1") : subColor }}>
                                {l.isSpecialRoom ? "📍 이동 · " : ""}{l.room}
                              </span>
                              {l.changeNote && <span style={{ fontSize: 11, fontWeight: 800, color: "#f43f5e" }}>{l.changeNote}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "center", fontSize: 12.5 }}>
                      <thead>
                        <tr>
                          <th style={{ padding: 8, border: `1px solid ${borderSub}`, background: innerBg }}>교시</th>
                          {(data.weeklyGrid?.days || []).map((dy, idx) => (
                            <th key={dy} style={{ padding: 8, border: `1px solid ${borderSub}`, fontWeight: 900, background: idx === data.weeklyGrid?.todayDayIdx ? "#f97316" : innerBg, color: idx === data.weeklyGrid?.todayDayIdx ? "#fff" : "inherit" }}>{dy}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(data.weeklyGrid?.rows || []).map((row, rIdx) => (
                          <tr key={rIdx}>
                            <td style={{ padding: 8, border: `1px solid ${borderSub}`, fontWeight: 800, background: innerBg }}>{rIdx + 1}</td>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx} style={{ padding: 8, border: `1px solid ${borderSub}`, background: cell.ch ? (dark ? "rgba(244,63,94,0.2)" : "#fff1f2") : cIdx === data.weeklyGrid?.todayDayIdx ? (dark ? "rgba(249,115,22,0.1)" : "#fffbeb") : "transparent", fontWeight: cell.ch ? 900 : 600 }}>
                                <div>{cell.s}</div>
                                {cell.ch ? <div style={{ fontSize: 10, color: "#f43f5e", fontWeight: 800 }}>★변경</div> : cell.sp ? <div style={{ fontSize: 10, color: "#0284c7" }}>이동</div> : null}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {data.homeroomNotice && (
                  <div style={{ padding: "10px 14px", borderRadius: 14, border: "2px dashed #f59e0b", background: dark ? "rgba(245,158,11,0.12)" : "#fff9e6", display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, fontWeight: 700 }}>
                    <span style={{ padding: "3px 9px", borderRadius: 999, background: "#fbbf24", color: "#0f172a", fontSize: 11.5, fontWeight: 900, flexShrink: 0 }}>📌 담임 알림장</span>
                    <span>{data.homeroomNotice}</span>
                  </div>
                )}
              </div>

              {/* 우측: 변경 시간표 + 급식 + 행사 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="cb-card" style={{ borderColor: data.weeklyChanges?.length > 0 ? (dark ? "rgba(244,63,94,0.5)" : "#fecdd3") : borderSub }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: data.weeklyChanges?.length ? 8 : 0 }}>
                    <span style={{ fontSize: 15, fontWeight: 900 }}>🔔 이번 주 변경 시간표</span>
                    {data.weeklyChanges?.length > 0 ? (
                      <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 900, background: "#f43f5e", color: "#fff" }}>{data.weeklyChanges.length}건 변경</span>
                    ) : (
                      <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: 12, fontWeight: 800, background: dark ? "rgba(16,185,129,0.2)" : "#e6fbf2", color: dark ? "#6ee7b7" : "#0c855a" }}>변동 없음 ✨</span>
                    )}
                  </div>
                  {data.weeklyChanges?.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {data.weeklyChanges.map((c, idx) => (
                        <div key={idx} style={{ padding: "9px 12px", borderRadius: 14, border: `1.5px solid ${borderSub}`, background: innerBg, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div>
                            <div style={{ fontSize: 11.5, fontWeight: 700, color: subColor }}>{c.day}</div>
                            <div style={{ fontSize: 14, fontWeight: 900 }}>
                              <span style={{ textDecoration: "line-through", fontWeight: 400, color: subColor }}>{c.from}</span> → <span style={{ color: "#f43f5e" }}>{c.to}</span>{" "}
                              <span style={{ fontSize: 12, fontWeight: 600, color: subColor }}>({c.teacher})</span>
                            </div>
                          </div>
                          <span style={{ padding: "3px 9px", borderRadius: 999, fontSize: 11.5, fontWeight: 800, background: dark ? "rgba(244,63,94,0.2)" : "#ffe4e6", color: dark ? "#fda4af" : "#be123c" }}>{c.tag}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="cb-card cb-meal-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <img src={SPRITES.lunch} alt="급식 꼬미" className="cb-pixel-img" style={{ width: 46, height: 46, borderRadius: 13, border: "2.5px solid #f97316" }} />
                      <div>
                        <div style={{ fontSize: 15.5, fontWeight: 900, display: "flex", alignItems: "center", gap: 6 }}>
                          <Utensils size={15} color="#f97316" /> 오늘 · 내일 급식
                          {activeMeal?.calories && <span style={{ fontSize: 11.5, padding: "2px 8px", borderRadius: 999, background: "#ffedd5", color: "#c2410c", fontWeight: 800 }}>{activeMeal.calories}</span>}
                        </div>
                        <div style={{ fontSize: 11.5, color: subColor, fontWeight: 700 }}>{mealTab === "today" ? data.todayDate : data.tomorrowDate} {activeMeal?.mealType || ""}</div>
                      </div>
                    </div>
                    <div style={{ display: "inline-flex", borderRadius: 12, border: `1.5px solid ${borderSub}`, padding: 2, background: innerBg }}>
                      <button type="button" onClick={() => setMealTab("today")} style={{ padding: "4px 11px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 12, background: mealTab === "today" ? "#f97316" : "transparent", color: mealTab === "today" ? "#fff" : subColor }}>오늘</button>
                      <button type="button" onClick={() => setMealTab("tomorrow")} style={{ padding: "4px 11px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 800, fontSize: 12, background: mealTab === "tomorrow" ? "#f97316" : "transparent", color: mealTab === "tomorrow" ? "#fff" : subColor }}>내일</button>
                    </div>
                  </div>
                  {!data.mealEnabled ? (
                    <div style={{ fontSize: 12.5, color: subColor, lineHeight: 1.5 }}>
                      나이스(NEIS) 학교 연동이 아직 설정되지 않았습니다.<br />
                      <b>학교 초기 설정 → 나이스 급식 연동</b>에서 학교를 선택해 저장하면 급식이 자동으로 표시됩니다.
                    </div>
                  ) : !activeMeal ? (
                    <div style={{ fontSize: 13, color: subColor }}>해당 날짜에 등록된 급식 식단이 없습니다.</div>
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

                <div className="cb-card cb-event-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                    <span style={{ fontSize: 14.5, fontWeight: 900 }}>📅 이번 주 주간 행사 · D-Day</span>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {(data.ddays || []).map((x, idx) => (
                        <span key={idx} style={{ padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 900, background: idx === 0 ? "#fef3c7" : "#d1fae5", color: idx === 0 ? "#92400e" : "#065f46" }}>
                          {x.label} {x.dday}
                        </span>
                      ))}
                    </div>
                  </div>
                  {!data.events?.length ? (
                    <div style={{ fontSize: 12.5, color: subColor }}>이번 주 등록된 학생 공개 행사가 없습니다.</div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {data.events.map((ev, idx) => (
                        <div key={idx} style={{ padding: "8px 10px", borderRadius: 12, border: `1px solid ${ev.tone === "blue" ? "#38bdf8" : borderSub}`, background: innerBg, opacity: ev.tone === "muted" ? 0.65 : 1, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 800 }}>{ev.title}</div>
                            <div style={{ fontSize: 11.5, color: subColor }}>
                              {ev.date}{ev.period ? ` · ${ev.period}` : ""}{ev.location ? ` · ${ev.location}` : ""}
                            </div>
                          </div>
                          <span style={{ padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 800, background: ev.tone === "blue" ? "#e0f2fe" : "#f1f5f9", color: ev.tone === "blue" ? "#0369a1" : "#475569", flexShrink: 0 }}>{ev.badge}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
