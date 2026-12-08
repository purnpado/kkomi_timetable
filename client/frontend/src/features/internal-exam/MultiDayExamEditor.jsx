import React, { useMemo, useState } from "react";
import { AlertTriangle, CalendarRange, Clock } from "lucide-react";
import ExamScheduleMatrix from "./ExamScheduleMatrix";
import CalendarExamPeriodBanner from "./CalendarExamPeriodBanner";

function parseHHMM(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function countOverlapPairs(specs, defaultDate, bufferMin) {
  const buf = Math.max(0, Number(bufferMin) || 0);
  let pairs = 0;
  for (let i = 0; i < specs.length; i += 1) {
    const a = specs[i];
    if (a.sessionMode === "REGULAR_CLASS") continue;
    const da = a.examDate || defaultDate || "";
    const sa = parseHHMM(a.startTime);
    const ea = parseHHMM(a.endTime);
    if (sa === null || ea === null || ea <= sa) continue;
    for (let j = i + 1; j < specs.length; j += 1) {
      const b = specs[j];
      if (b.sessionMode === "REGULAR_CLASS") continue;
      const db = b.examDate || defaultDate || "";
      if (da !== db || Number(a.period) === Number(b.period)) continue;
      const sb = parseHHMM(b.startTime);
      const eb = parseHHMM(b.endTime);
      if (sb === null || eb === null || eb <= sb) continue;
      if (sa < eb + buf && sb < ea + buf) pairs += 1;
    }
  }
  return pairs;
}

function buildWeekdayDates(startISO, dayCount) {
  const base = startISO ? new Date(`${startISO}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return [];
  const dates = [];
  const cur = new Date(base);
  while (dates.length < dayCount) {
    const wd = cur.getDay();
    if (wd !== 0 && wd !== 6) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, "0");
      const d = String(cur.getDate()).padStart(2, "0");
      dates.push(`${y}-${m}-${d}`);
    }
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

const FALLBACK_EXAM_SUBJECTS = {
  1: ["국어", "사회", "과학", "수학", "영어", "역사"],
  2: ["수학", "역사", "영어", "국어", "과학", "사회"],
  3: ["영어", "국어", "수학", "사회", "과학", "역사"],
};

// MultiDayExamEditor는 단일일 또는 3~5일 연속 지필고사 시간표·과목·고사실·자습실·출제교사·연강 방지 옵션을 편집합니다.
export default function MultiDayExamEditor({ serverUrl, user, config, setConfig, specs, setSpecs, roomCatalog, stats = [], onNotify }) {
  const [gradeModeOpen, setGradeModeOpen] = useState(false);
  const [matrixDate, setMatrixDate] = useState("");

  const uniqueDates = useMemo(() => {
    const set = new Set(config?.examDates || []);
    if (config?.examDate) set.add(config.examDate);
    specs.forEach((sp) => {
      if (sp.examDate) set.add(sp.examDate);
    });
    return Array.from(set).filter(Boolean).sort();
  }, [config?.examDate, config?.examDates, specs]);

  const applyDatesList = (dates, nextTitle = "") => {
    if (!Array.isArray(dates) || dates.length === 0) return;

    const periodTimes = [
      { period: 1, startTime: "08:50", endTime: "09:35", durationMinutes: 45 },
      { period: 2, startTime: "09:50", endTime: "10:35", durationMinutes: 45 },
      { period: 3, startTime: "10:50", endTime: "11:35", durationMinutes: 45 },
    ];

    const catalogSubjects = roomCatalog?.examSubjectsByGrade || {};
    const hasConfiguredCurriculum = [1, 2, 3].some((g) => Array.isArray(catalogSubjects[g]) && catalogSubjects[g].length > 0);
    const gradeCursor = { 1: 0, 2: 0, 3: 0 };

    const nextSpecs = [];
    dates.forEach((d) => {
      periodTimes.forEach((pt) => {
        [1, 2, 3].forEach((g) => {
          const gMode = config?.gradeModes?.[g] || "EXAM";
          let subj = "";
          if (gMode === "SELF_STUDY") {
            subj = "자습";
          } else if (gMode === "REGULAR_CLASS") {
            subj = "정규수업";
          } else {
            const pool = hasConfiguredCurriculum ? (catalogSubjects[g] || []) : FALLBACK_EXAM_SUBJECTS[g];
            if (gradeCursor[g] < pool.length) {
              subj = pool[gradeCursor[g]];
              gradeCursor[g] += 1;
            }
          }
          if (!subj) return;
          const rooms = roomCatalog?.gradeClassRooms?.[g]?.length > 0
            ? [...roomCatalog.gradeClassRooms[g]]
            : [`${g}-1`, `${g}-2`];
          nextSpecs.push({
            examDate: d,
            period: pt.period,
            grade: g,
            subject: subj,
            sessionMode: gMode === "EXAM" ? "" : gMode,
            startTime: pt.startTime,
            endTime: pt.endTime,
            durationMinutes: pt.durationMinutes,
            classRooms: rooms,
          });
        });
      });
    });

    setConfig((prev) => ({
      ...prev,
      title: nextTitle ? nextTitle : prev.title,
      examDate: dates[0],
      examDates: dates,
      avoidConsecutive: dates.length > 1 ? true : prev.avoidConsecutive,
    }));
    setSpecs(nextSpecs);
    setMatrixDate(dates[0]);
  };

  const applyPeriodPreset = (daysCount) => {
    const startISO = String(config?.examDate || "").trim();
    if (!startISO) {
      onNotify?.("시험 시작일 선택 필요", "먼저 시험 시작일을 입력하거나 위 학사일정에서 정기고사 기간을 선택해 주세요.", true);
      return;
    }
    const dates = buildWeekdayDates(startISO, daysCount);
    applyDatesList(dates);
  };

  const handleAddExamDay = () => {
    const last = uniqueDates[uniqueDates.length - 1] || config?.examDate || new Date().toISOString().slice(0, 10);
    const base = new Date(`${last}T00:00:00`);
    if (Number.isNaN(base.getTime())) return;
    base.setDate(base.getDate() + 1);
    while (base.getDay() === 0 || base.getDay() === 6) base.setDate(base.getDate() + 1);
    const nextISO = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}-${String(base.getDate()).padStart(2, "0")}`;
    const nextDates = Array.from(new Set([...uniqueDates, nextISO])).sort();
    setConfig((prev) => ({ ...prev, examDate: prev.examDate || nextDates[0], examDates: nextDates }));
    setMatrixDate(nextISO);
  };

  const setGradeMode = (grade, mode) => {
    setConfig((prev) => ({
      ...prev,
      gradeModes: { ...(prev?.gradeModes || {}), [grade]: mode },
    }));
  };

  const crossPeriodOverlapCount = useMemo(
    () => countOverlapPairs(specs, config?.examDate, config?.transitionBufferMinutes),
    [specs, config?.examDate, config?.transitionBufferMinutes]
  );

  const nonExamGradeCount = [1, 2, 3].filter((g) => (config?.gradeModes?.[g] || "EXAM") !== "EXAM").length;

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 10 }}>
      <CalendarExamPeriodBanner
        serverUrl={serverUrl}
        user={user}
        currentDates={uniqueDates}
        isSealed={Boolean(config?.isSealed)}
        onApplyPeriod={(dates, title) => applyDatesList(dates, title)}
        onNotify={onNotify}
      />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontSize: 13 }}><Clock size={14} style={{ verticalAlign: "middle" }} /> 요일·학년별 지필고사 시간표 편성 ({specs.length}건)</b>
          <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
            시작일
            <input className="input" type="date" style={{ width: 132, padding: "3px 6px", fontSize: 12 }} value={config?.examDate || ""} onChange={(e) => setConfig({ ...config, examDate: e.target.value })} />
          </label>
          <div style={{ display: "inline-flex", gap: 3 }}>
            {[1, 3, 4, 5].map((cnt) => (
              <button key={cnt} type="button" className="btn btn-sm" style={{ padding: "3px 7px", fontSize: 11.5 }} onClick={() => applyPeriodPreset(cnt)}>
                {cnt}일
              </button>
            ))}
          </div>
          {crossPeriodOverlapCount > 0 && (
            <span className="badge badge-amber"><AlertTriangle size={11} /> 시각 겹침 {crossPeriodOverlapCount}쌍 (자동 차단)</span>
          )}
        </div>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-sm"
            style={gradeModeOpen || nonExamGradeCount > 0 ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
            onClick={() => setGradeModeOpen((v) => !v)}
          >
            <CalendarRange size={12} /> 자유학기·연강 옵션{nonExamGradeCount > 0 ? ` (${nonExamGradeCount})` : ""}
          </button>
        </div>
      </div>

      {gradeModeOpen && (
        <div className="surface-flat" style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 8 }}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
              <input type="checkbox" checked={Boolean(config?.avoidConsecutive)} onChange={(e) => setConfig({ ...config, avoidConsecutive: e.target.checked })} />
              동일 일자 연강 감독 방지
            </label>
            <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
              1일 최대 감독:
              <input className="input" type="number" min={0} max={7} style={{ width: 52, padding: "3px 5px", fontSize: 12 }} value={config?.maxDailyPerTeacher ?? 0} onChange={(e) => setConfig({ ...config, maxDailyPerTeacher: Number(e.target.value) })} />
              <span style={{ fontSize: 11, color: "#64748b" }}>(0=무제한)</span>
            </label>
            <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
              교시 이동 여유:
              <select className="select" style={{ width: 78, padding: "3px 5px", fontSize: 12 }} value={config?.transitionBufferMinutes ?? 0} onChange={(e) => setConfig({ ...config, transitionBufferMinutes: Number(e.target.value) })}>
                <option value={0}>0분</option><option value={5}>5분</option><option value={10}>10분</option>
              </select>
            </label>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>학년별 운영:</span>
            {[1, 2, 3].map((g) => (
              <label key={g} style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
                <b>{g}학년</b>
                <select className="select" style={{ width: 104, padding: "3px 5px", fontSize: 12 }} value={config?.gradeModes?.[g] || "EXAM"} onChange={(e) => setGradeMode(g, e.target.value)}>
                  <option value="EXAM">지필고사</option><option value="SELF_STUDY">자습감독</option><option value="REGULAR_CLASS">정규수업</option>
                </select>
              </label>
            ))}
            <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "#475569" }}>
              <input type="checkbox" checked={Boolean(config?.selfStudyHomeroomFirst)} onChange={(e) => setConfig({ ...config, selfStudyHomeroomFirst: e.target.checked })} />
              자습감독 시 담임 우선
            </label>
          </div>
        </div>
      )}

      <ExamScheduleMatrix
        config={config}
        setConfig={setConfig}
        specs={specs}
        setSpecs={setSpecs}
        roomCatalog={roomCatalog}
        stats={stats}
        uniqueDates={uniqueDates.length > 0 ? uniqueDates : [config?.examDate || new Date().toISOString().slice(0, 10)]}
        activeDate={matrixDate}
        setActiveDate={setMatrixDate}
        onAddExamDay={handleAddExamDay}
      />
    </div>
  );
}
