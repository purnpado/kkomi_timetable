import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, CalendarDays, CheckCircle2, CheckSquare, Clock, Lock, Rocket, ShieldAlert, Unlock, Users } from "lucide-react";
import { formatUserDisplayName, hasRole } from "../../events/eventStore";
import { computeSetupProgress } from "../../constants/curriculumPresets2022";
import { ProgressBar, StatusDot } from "../../components/ui/SmartVisualKit";
import PartnerAgreementBanner from "../../components/ui/PartnerAgreementBanner";
import MealWidgetCard from "../../components/ui/MealWidgetCard";
import ClassroomNoticeInline from "../classroom/ClassroomNoticeInline";
import MoveRoomQuickCard from "./MoveRoomQuickCard";
import LessonNoticeQuickCard from "./LessonNoticeQuickCard";

const EVENT_LINK_META = {
  SIMPLE_NOTICE: { label: "단순 안내", tone: "gray" },
  CLASS_BLOCK: { label: "수업 블록", tone: "blue" },
  DAY_SWAP: { label: "요일대체", tone: "blue" },
  TEACHER_TRIP: { label: "인솔출장", tone: "amber" },
  TEACHER_ABSENCE: { label: "출장·결보강", tone: "amber" },
  BELL_CHANGE: { label: "시종 변경", tone: "amber" },
  HOLIDAY: { label: "공휴·휴업일", tone: "red" },
};

function currentHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return -1;
  return h * 60 + m;
}

function StatGauge({ label, value, max, color }) {
  const pct = Math.min(100, Math.round((value / Math.max(1, max)) * 100));
  const r = 22;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, background: "rgba(255,255,255,0.86)", border: "1.5px solid #f0e4d2", padding: "8px 12px", borderRadius: 16 }}>
      <svg width="52" height="52" viewBox="0 0 52 52">
        <circle cx="26" cy="26" r={r} stroke="#efe6d8" strokeWidth="5" fill="none" />
        <circle
          cx="26" cy="26" r={r} stroke={color} strokeWidth="5" fill="none"
          strokeDasharray={c} strokeDashoffset={offset} strokeLinecap="round" transform="rotate(-90 26 26)"
        />
        <text x="26" y="30" textAnchor="middle" fontSize="12" fontWeight="800" fill="#2a2421">{value}</text>
      </svg>
      <div>
        <div style={{ fontSize: 12, fontWeight: 800, color: "#2a2421" }}>{label}</div>
        <div style={{ fontSize: 11, color: "#786f66", fontWeight: 600 }}>연간 {pct}%</div>
      </div>
    </div>
  );
}

// DashboardView는 눈에 확 들어오는 히어로 배너와 4대 KPI 요약 카드를 갖춘 오늘의 교무 통합 대시보드입니다.
export default function DashboardView({ serverUrl, user, summary, teachers = [], requests = [], teachersCount = 0, cellsCount = 0, onNavigate, onOpenApproval, onRespondAgreement, onNotify }) {
  const [nowHHMM, setNowHHMM] = useState(currentHHMM);
  useEffect(() => {
    const id = setInterval(() => setNowHHMM(currentHHMM()), 30000);
    return () => clearInterval(id);
  }, []);

  const myLessons = [...(summary?.myTodayLessons || [])].sort((a, b) => a.period - b.period);
  const homeroom = [...(summary?.homeroomLessons || [])].sort((a, b) => a.period - b.period);
  const todayEvents = summary?.todayEvents || [];
  const examSlots = summary?.myExamSlots || [];
  const pendingReqs = summary?.pendingApprovals || [];
  const openExt = summary?.openExternalExams || [];
  const bells = useMemo(
    () => [...(summary?.bellSchedule || [])].filter((b) => b.period > 0 && !b.isBreak).sort((a, b) => a.period - b.period),
    [summary?.bellSchedule]
  );
  const lunchBell = useMemo(
    () => (summary?.bellSchedule || []).find((b) => b.isBreak || b.period === 0) || null,
    [summary?.bellSchedule]
  );
  const bellMap = {};
  bells.forEach((b) => { bellMap[b.period] = b; });

  const timelineState = useMemo(() => {
    if (bells.length === 0) return { statusLabel: "일과시간 미설정", tone: "gray", completedCount: 0, pct: 0, currentPeriod: 0 };
    const nowMin = toMinutes(nowHHMM);
    const firstStart = toMinutes(bells[0].startTime);
    const lastEnd = toMinutes(bells[bells.length - 1].endTime);
    let currentPeriod = 0;
    let completedCount = 0;
    bells.forEach((b) => {
      const s = toMinutes(b.startTime);
      const e = toMinutes(b.endTime);
      if (nowMin >= s && nowMin < e) currentPeriod = b.period;
      if (nowMin >= e) completedCount += 1;
    });
    if (nowMin < firstStart) return { statusLabel: `일과 시작 전 (${nowHHMM})`, tone: "gray", completedCount: 0, pct: 0, currentPeriod: 0 };
    if (nowMin >= lastEnd) return { statusLabel: `정규 일과 종료 (${nowHHMM})`, tone: "green", completedCount: bells.length, pct: 100, currentPeriod: 0 };
    const pct = Math.max(0, Math.min(100, Math.round(((nowMin - firstStart) / Math.max(1, lastEnd - firstStart)) * 100)));
    if (currentPeriod > 0) return { statusLabel: `${currentPeriod}교시 수업 중 (${nowHHMM})`, tone: "amber", completedCount, pct, currentPeriod };
    if (lunchBell && nowMin >= toMinutes(lunchBell.startTime) && nowMin < toMinutes(lunchBell.endTime)) {
      return { statusLabel: `${lunchBell.label || "점심시간"} (${nowHHMM})`, tone: "green", completedCount, pct, currentPeriod: 0 };
    }
    return { statusLabel: `쉬는·점심시간 (${nowHHMM})`, tone: "blue", completedCount, pct, currentPeriod: 0 };
  }, [bells, lunchBell, nowHHMM]);

  const setupProgress = useMemo(
    () =>
      computeSetupProgress({
        schoolConfig: summary?.schoolConfig,
        bellSchedule: summary?.bellSchedule || [],
        teachers,
        teachingLoadsCount: summary?.teachingLoadsCount || 0,
        cellsCount,
      }),
    [summary?.schoolConfig, summary?.bellSchedule, teachers, summary?.teachingLoadsCount, cellsCount]
  );
  const showSetupGuide = !setupProgress.isAllDone && hasRole(user, "MASTER", "TIMETABLE_ADMIN");
  const teachersMap = useMemo(() => {
    const m = {};
    (teachers || []).forEach((t) => { m[t.id] = t; });
    return m;
  }, [teachers]);

  const semesterBadge = useMemo(() => {
    const cfg = summary?.schoolConfig;
    const today = summary?.todayDate || "";
    if (!cfg || !today) return "";
    const sem = Number(cfg.semester) === 2 ? 2 : 1;
    const s = sem === 2 ? cfg.semester2Start : cfg.semester1Start;
    const e = sem === 2 ? cfg.semester2End : cfg.semester1End;
    if (!s || !e) return `${cfg.academicYear || 2026} ${sem}학기`;
    const tMs = new Date(`${today}T00:00:00`).getTime();
    const sMs = new Date(`${s}T00:00:00`).getTime();
    const eMs = new Date(`${e}T00:00:00`).getTime();
    if (Number.isNaN(tMs) || Number.isNaN(sMs) || Number.isNaN(eMs) || eMs <= sMs) return `${sem}학기 (${s.slice(5)}~${e.slice(5)})`;
    let totalMs = eMs - sMs;
    let elapsedMs = tMs - sMs;
    if (sem === 2 && cfg.winterBreakStart && cfg.winterBreakEnd) {
      const bs = new Date(`${cfg.winterBreakStart}T00:00:00`).getTime();
      const be = new Date(`${cfg.winterBreakEnd}T00:00:00`).getTime();
      if (!Number.isNaN(bs) && !Number.isNaN(be) && be >= bs) {
        if (tMs >= bs && tMs <= be) {
          const dOpen = Math.max(0, Math.ceil((be - tMs) / 86400000));
          return `겨울방학 중 (개학 D-${dOpen})`;
        }
        const ovS = Math.max(sMs, bs);
        const ovE = Math.min(eMs, be);
        if (ovE >= ovS) {
          const breakSpan = ovE - ovS;
          totalMs = Math.max(86400000, totalMs - breakSpan);
          if (tMs > ovE) elapsedMs -= breakSpan;
        }
      }
    }
    const dLeft = Math.ceil((eMs - tMs) / 86400000);
    const pct = Math.max(0, Math.min(100, Math.round((elapsedMs / totalMs) * 100)));
    return dLeft >= 0 ? `${sem}학기 진행 ${pct}% (종료 D-${dLeft})` : `${sem}학기 종료 (${s.slice(5)}~${e.slice(5)})`;
  }, [summary?.schoolConfig, summary?.todayDate]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PartnerAgreementBanner
        requests={requests}
        user={user}
        teachersMap={teachersMap}
        onRespond={onRespondAgreement}
        variant="card"
      />
      <div className="hero-banner" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <img src="./kkomi-pixel-study.jpg" alt="꼬미 인사" style={{ width: 66, height: 66, borderRadius: 20, objectFit: "cover", border: "3px solid #fff", imageRendering: "pixelated", flexShrink: 0, boxShadow: "0 8px 20px rgba(255,123,71,0.20)", transform: "rotate(-2deg)" }} />
          <div>
            <div style={{ fontSize: 12, color: "#cc4a1b", fontWeight: 800, marginBottom: 4, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <CalendarDays size={14} /> 꼬미시간 {summary?.serverVersion ? `v${summary.serverVersion}` : ""} · {summary?.todayDate}
              {semesterBadge && <span className="badge badge-amber" style={{ fontSize: 11 }}>{semesterBadge}</span>}
            </div>
            <h2 style={{ margin: 0, fontSize: 21, fontWeight: 900, color: "#2a2421" }}>안녕하세요, {formatUserDisplayName(user)}{user?.position && user?.position !== user?.name ? ` (${user.position})` : ""} 👋</h2>
            <div style={{ fontSize: 13, color: "#5c534a", marginTop: 4, fontWeight: 600 }}>오늘의 수업·담임반·시험감독·학사일정·결재 현황을 한눈에 확인하세요.</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <StatGauge label="교내 감독" value={user?.internalExamCount || 0} max={10} color="#5b6cf9" />
          <StatGauge label="외부 감독" value={user?.externalExamCount || 0} max={6} color="#129b6d" />
          <StatGauge label="결보강" value={user?.substitutionCount || 0} max={12} color="#ff7b47" />
        </div>
      </div>

      {bells.length > 0 && (
        <div className="card" style={{ padding: "12px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 13.5 }}>
              <Clock size={15} color="#3b5bdb" />
              <span>오늘의 일과 · 현재 교시 타임라인</span>
              <span className={`badge badge-${timelineState.tone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                <StatusDot tone={timelineState.tone} label={timelineState.statusLabel} />
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {lunchBell && (
                <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {lunchBell.label || "점심시간"} {lunchBell.startTime}~{lunchBell.endTime}
                </span>
              )}
              <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                완료 {timelineState.completedCount} / {bells.length}교시
              </span>
            </div>
          </div>
          <ProgressBar value={timelineState.pct} max={100} tone={timelineState.tone} showPct={false} height={6} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(105px, 1fr))", gap: 6, marginTop: 8 }}>
            {bells.map((b) => {
              const nowMin = toMinutes(nowHHMM);
              const isCur = b.period === timelineState.currentPeriod;
              const isDone = nowMin >= toMinutes(b.endTime);
              const lesson = myLessons.find((l) => l.period === b.period);
              return (
                <div
                  key={b.period}
                  style={{
                    padding: "6px 8px",
                    borderRadius: 8,
                    border: isCur ? "2px solid #e67700" : "1px solid var(--border)",
                    background: isCur ? "#fff9db" : isDone ? "#f1f5f9" : "#ffffff",
                    fontSize: 11.5,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <b>{b.label || `${b.period}교시`}</b>
                    <StatusDot tone={isCur ? "amber" : isDone ? "green" : "gray"} />
                  </div>
                  <div style={{ color: "#64748b", fontSize: 10.5 }}>{b.startTime}~{b.endTime}</div>
                  {lesson && (() => {
                    const isCre = ["창체", "창의적", "자율", "자치", "동아리", "진로", "봉사", "스포츠"].some((kw) => String(lesson.subject || "").includes(kw));
                    const topicEv = isCre
                      ? todayEvents.find((ev) => {
                          const sp = Number(ev.startPeriod || 0);
                          const ep = Number(ev.endPeriod || sp);
                          return sp === 0 || (b.period >= sp && b.period <= ep);
                        })
                      : null;
                    return (
                      <div style={{ color: "#1e3a8a", fontWeight: 700, marginTop: 2 }}>
                        {lesson.className} · {lesson.subject}
                        {topicEv && <div style={{ color: "#087f5b", fontSize: 10.5, fontWeight: 700, marginTop: 1 }}>주제: {topicEv.title}</div>}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showSetupGuide && (
        <div className="card" style={{ borderColor: "#93c5fd", background: "#f8faff" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Rocket size={16} color="#1e3a8a" />
                <h3 style={{ margin: 0, fontSize: 15, color: "#1e3a8a" }}>
                  학교 초기 설정 5단계 진행 가이드
                </h3>
                <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {setupProgress.completedCount}/{setupProgress.totalCount}단계 완료
                </span>
                {setupProgress.warnings.length > 0 && (
                  <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
                    확인 필요 {setupProgress.warnings.length}건
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: "#475569", marginTop: 3 }}>
                각 단계를 눌러 학교명·일과시간 → 학급·특별실 → 2022 편제표 → 교사·권한 → 시수 배정 순서대로 진행하세요.
              </div>
            </div>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate("school-setup", { setupStep: 1 })}>
              학교 초기 설정 열기
            </button>
          </div>
          <ProgressBar value={setupProgress.completedCount} max={setupProgress.totalCount} tone="blue" showPct={false} height={6} />
          <div className="setup-stepper" style={{ marginTop: 10 }}>
            {setupProgress.steps.map((st) => {
              const done = st.status === "done";
              const tone = done ? "green" : st.status === "in_progress" ? "amber" : "gray";
              return (
                <button
                  key={st.id}
                  type="button"
                  className={`setup-step-btn ${done ? "done" : ""}`}
                  onClick={() =>
                    st.stepNo === 5
                      ? onNavigate("timetable-planning", { subTab: "curriculum" })
                      : onNavigate("school-setup", { setupStep: st.stepNo })
                  }
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                    <span style={{ fontWeight: 800, fontSize: 12, whiteSpace: "nowrap" }}>{st.stepNo}. {st.shortTitle}</span>
                    {done ? <CheckCircle2 size={14} color="#099268" aria-label="완료" /> : <StatusDot tone={tone} />}
                  </div>
                  <div style={{ fontSize: 11, color: "#475569", marginTop: 3, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {st.badgeText}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="kpi-grid">
        <div className="kpi-card" onClick={() => onNavigate("timetable")}>
          <div className="kpi-icon" style={{ background: "#edf2ff", color: "#3b5bdb" }}><BookOpen size={22} /></div>
          <div>
            <div className="kpi-value">{myLessons.length}교시</div>
            <div className="kpi-label">오늘 나의 정규 수업</div>
          </div>
        </div>
        <div className="kpi-card" onClick={() => onNavigate("internal-exam")}>
          <div className="kpi-icon" style={{ background: "#fff9db", color: "#e67700" }}><ShieldAlert size={22} /></div>
          <div>
            <div className="kpi-value">{examSlots.length}건</div>
            <div className="kpi-label">배정된 교내 시험감독</div>
          </div>
        </div>
        <div className="kpi-card" onClick={() => (pendingReqs.length > 0 ? onOpenApproval() : onNavigate("timetable"))}>
          <div className="kpi-icon" style={{ background: "#ffe3e3", color: "#e03131" }}><CheckSquare size={22} /></div>
          <div>
            <div className="kpi-value">{pendingReqs.length}건</div>
            <div className="kpi-label">수업교환 · 결보강 대기</div>
          </div>
        </div>
        <div className="kpi-card" onClick={() => onNavigate("calendar")}>
          <div className="kpi-icon" style={{ background: "#e6fcf5", color: "#099268" }}><CalendarDays size={22} /></div>
          <div>
            <div className="kpi-value">{todayEvents.length}건</div>
            <div className="kpi-label">오늘 확정 학교 행사</div>
          </div>
        </div>
      </div>

      {myLessons.length === 0 && !user?.homeroomClass && hasRole(user, "MASTER", "TIMETABLE_ADMIN", "INTERNAL_EXAM_ADMIN", "EVENT_ADMIN") ? (
        <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 14.5, display: "flex", alignItems: "center", gap: 8 }}>
              학교 교무 운영 요약
              <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>교원 {teachersCount}명</span>
              <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>편성 교시 {cellsCount}셀</span>
            </div>
            <div style={{ fontSize: 12.5, color: "#64748b", marginTop: 3 }}>
              관리자 계정으로 접속 중입니다. 자주 쓰는 운영 화면으로 바로 이동하세요.
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate("timetable-planning")}>시간표 편성</button>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate("timetable")}>결보강 운영</button>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate("room-booking")}>특별실 예약</button>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate("internal-exam")}>교내 시험감독</button>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate("calendar")}>학사 행사</button>
          </div>
        </div>
      ) : (
      <div className="grid-2">
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
              <Clock size={16} color="#3b5bdb" /> 오늘의 내 수업 타임라인
            </h3>
            <button className="btn btn-sm" onClick={() => onNavigate("timetable")}>전체 시간표</button>
          </div>
          {myLessons.length === 0 ? (
            <div style={{ color: "#64748b", fontSize: 13 }}>오늘 배정된 정규 수업이 없습니다.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {myLessons.map((l) => {
                const b = bellMap[l.period];
                return (
                  <div key={l.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 12px", borderRadius: 10, background: "#f8faff", borderLeft: "4px solid #3b5bdb", border: "1px solid #e2e8f0" }}>
                    <div>
                      <span className="badge badge-blue" style={{ marginRight: 8 }}>
                        {l.period}교시 {b ? `(${b.startTime}~${b.endTime})` : ""}
                      </span>
                      <b>{l.className}반</b> · {l.subject}
                    </div>
                    <span style={{ fontSize: 12, color: "#64748b" }}>{l.room || "-"}</span>
                  </div>
                );
              })}
            </div>
          )}
          <MoveRoomQuickCard serverUrl={serverUrl} user={user} onNotify={onNotify} />
          <LessonNoticeQuickCard serverUrl={serverUrl} user={user} onNotify={onNotify} />
        </div>

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
              <Users size={16} color="#099268" /> 우리 반 오늘 시간표 {user?.homeroomClass ? `(${user.homeroomClass}반)` : "(비담임)"}
            </h3>
          </div>
          {!user?.homeroomClass ? (
            <div style={{ color: "#64748b", fontSize: 13 }}>담임 학급이 지정되지 않은 교사 계정입니다.</div>
          ) : homeroom.length === 0 ? (
            <div style={{ color: "#64748b", fontSize: 13 }}>오늘 등록된 학급 수업이 없습니다.</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
              {homeroom.map((h) => (
                <div key={h.id} style={{ padding: 10, borderRadius: 10, background: h.blockedBy ? "#fff5f5" : "#e6fcf5", border: "1px solid #c3fae8", fontSize: 12.5 }}>
                  <b>{h.period}교시</b> {h.subject}
                  <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>{h.blockedBy || h.room}</div>
                </div>
              ))}
            </div>
          )}
          <ClassroomNoticeInline serverUrl={serverUrl} user={user} className={user?.homeroomClass} onNotify={onNotify} />
        </div>
      </div>
      )}

      <div className="grid-3">
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
              <ShieldAlert size={16} color="#e67700" /> 다가오는 시험감독
            </h3>
            <button className="btn btn-sm" onClick={() => onNavigate("internal-exam")}>상세</button>
          </div>
          {examSlots.length === 0 ? (
            <div style={{ fontSize: 13, color: "#64748b" }}>배정된 감독 교시가 없습니다.</div>
          ) : (
            examSlots.slice(0, 4).map((s) => (
              <div key={s.id} style={{ padding: "8px 10px", borderRadius: 9, background: "#fff9db", marginBottom: 6, fontSize: 12.5, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <b>{s.period}교시</b> ({s.slotRole === "CORRIDOR" ? "복도감독" : s.slotRole === "MAIN" ? "정감독" : s.slotRole})
                  {s.startTime && <div style={{ fontSize: 11, color: "#9c4d00" }}>{s.startTime}~{s.endTime} ({s.durationMinutes}분)</div>}
                </div>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {s.actualRoomHidden ? <Lock size={12} /> : <Unlock size={12} />} {String(s.roomName || "").replace(/^[🔒🔓]\s*/, "")}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
              <CalendarDays size={16} color="#3b5bdb" /> 오늘 및 주간 행사
            </h3>
            <button className="btn btn-sm" onClick={() => onNavigate("calendar")}>학사일정</button>
          </div>
          {todayEvents.length === 0 && (summary?.weekEvents || []).length === 0 ? (
            <div style={{ fontSize: 13, color: "#64748b" }}>확정된 행사가 없습니다.</div>
          ) : (
            (todayEvents.length > 0 ? todayEvents : summary.weekEvents).slice(0, 4).map((ev) => {
              const linkMeta = EVENT_LINK_META[ev.linkType] || { label: ev.linkType || "행사", tone: "gray" };
              return (
                <div key={ev.id} style={{ padding: "8px 10px", borderRadius: 9, background: "#f8fafc", border: "1px solid #eef2f7", marginBottom: 6, fontSize: 12.5 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <span style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.title}</span>
                    <span className={`badge badge-${linkMeta.tone}`} style={{ fontSize: 10.5 }}>{linkMeta.label}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                    {ev.eventDate}{ev.department ? ` · ${ev.department}` : ""}
                  </div>
                </div>
              );
            })
          )}
          <MealWidgetCard serverUrl={serverUrl} user={user} enabled={Boolean(summary?.schoolConfig?.enableMealWidget)} />
        </div>

        <div className="card">
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>결재·외부감독 모집 현황</h3>
          <div style={{ fontSize: 13, marginBottom: 8 }}>
            수업교환/결보강 대기열: <b>{pendingReqs.length}건</b>{" "}
            {pendingReqs.length > 0 && (
              <button className="btn btn-sm btn-primary" style={{ marginLeft: 6 }} onClick={onOpenApproval}>
                비교 승인 열기
              </button>
            )}
          </div>
          {openExt.map((ex) => (
            <div key={ex.id} style={{ padding: "8px 10px", borderRadius: 9, background: "#edf2ff", marginBottom: 6, fontSize: 12.5 }}>
              <div style={{ fontWeight: 700 }}>{ex.title}</div>
              <div style={{ fontSize: 11.5, color: "#475569" }}>
                시험일: {ex.examDate} · 지원 {ex.volunteerIds?.length || 0} / 필요 {ex.requiredCount}명
              </div>
              <button className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => onNavigate("external-exam")}>
                지원/순번 보기
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
