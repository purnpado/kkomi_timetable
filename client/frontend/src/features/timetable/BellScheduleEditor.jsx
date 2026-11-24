import React, { useEffect, useState } from "react";
import { Clock, Plus, Save, Trash2 } from "lucide-react";
import Time24Input from "../../components/Time24Input";
import { apiFetch } from "../../events/eventStore";

const MIDDLE_PRESET = [
  { period: 1, label: "1교시", startTime: "08:50", endTime: "09:35" },
  { period: 2, label: "2교시", startTime: "09:45", endTime: "10:30" },
  { period: 3, label: "3교시", startTime: "10:40", endTime: "11:25" },
  { period: 4, label: "4교시", startTime: "11:35", endTime: "12:20" },
  { period: 0, label: "점심시간", startTime: "12:20", endTime: "13:20", isBreak: true },
  { period: 5, label: "5교시", startTime: "13:20", endTime: "14:05" },
  { period: 6, label: "6교시", startTime: "14:15", endTime: "15:00" },
  { period: 7, label: "7교시", startTime: "15:10", endTime: "15:55" },
];

const HIGH_PRESET = [
  { period: 1, label: "1교시", startTime: "08:40", endTime: "09:30" },
  { period: 2, label: "2교시", startTime: "09:40", endTime: "10:30" },
  { period: 3, label: "3교시", startTime: "10:40", endTime: "11:30" },
  { period: 4, label: "4교시", startTime: "11:40", endTime: "12:30" },
  { period: 0, label: "점심시간", startTime: "12:30", endTime: "13:30", isBreak: true },
  { period: 5, label: "5교시", startTime: "13:30", endTime: "14:20" },
  { period: 6, label: "6교시", startTime: "14:30", endTime: "15:20" },
  { period: 7, label: "7교시", startTime: "15:30", endTime: "16:20" },
];

function parseMinutes(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function formatMinutes(totalMin) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

function calcDurationMinutes(startTime, endTime) {
  const s = parseMinutes(startTime);
  const e = parseMinutes(endTime);
  if (s === null || e === null) return 0;
  return Math.max(0, e - s);
}

// 학교급(중학교 45분 / 고등학교 50분) 또는 1교시 길이를 기준으로 수업·쉬는시간(기본 10분)을 산출합니다.
function resolveLessonAndBreak(rows, schoolLevel) {
  const levelDur = schoolLevel === "MIDDLE" ? 45 : schoolLevel === "HIGH" ? 50 : 0;
  const p1 = rows.find((r) => !r.isBreak && r.period === 1);
  const p2 = rows.find((r) => !r.isBreak && r.period === 2);
  const p1Dur = p1 ? calcDurationMinutes(p1.startTime, p1.endTime) : 0;
  const lessonMin = levelDur || (p1Dur >= 30 && p1Dur <= 60 ? p1Dur : 45);
  const gap = p1 && p2 ? calcDurationMinutes(p1.endTime, p2.startTime) : 10;
  const breakMin = gap >= 5 && gap <= 25 ? gap : 10;
  return { lessonMin, breakMin };
}

// 점심시간 종료 시각에 맞춰 5~8교시 시작·종료 시각을 연쇄 자동 재계산합니다.
function recalcPeriodsAfterLunch(rows, lunchEndTime, lessonMin, breakMin) {
  const start5 = parseMinutes(lunchEndTime);
  if (start5 === null) return rows;
  const afternoonPeriods = rows
    .filter((r) => !r.isBreak && r.period >= 5)
    .map((r) => r.period)
    .sort((a, b) => a - b);
  const nextTimes = {};
  let cursor = start5;
  afternoonPeriods.forEach((p, idx) => {
    if (idx > 0) cursor += breakMin;
    nextTimes[p] = { startTime: formatMinutes(cursor), endTime: formatMinutes(cursor + lessonMin) };
    cursor += lessonMin;
  });
  return rows.map((r) => (!r.isBreak && nextTimes[r.period] ? { ...r, ...nextTimes[r.period] } : r));
}

// 1~4교시 시작 시각을 기준으로 점심시간 이전(1~4교시)을 자동 정리하고,
// 4교시 종료 시각에 맞춰 점심시간(기존 길이 유지) 및 5~8교시까지 연쇄 재계산합니다.
function recalcFromMorningPeriod(rows, fromPeriod, startTime, lessonMin, breakMin) {
  const startMin = parseMinutes(startTime);
  if (startMin === null) return rows;
  const morningPeriods = rows
    .filter((r) => !r.isBreak && r.period >= fromPeriod && r.period <= 4)
    .map((r) => r.period)
    .sort((a, b) => a - b);
  if (morningPeriods.length === 0) return rows;

  const nextTimes = {};
  let cursor = startMin;
  let period4End = null;
  morningPeriods.forEach((p, idx) => {
    if (idx > 0) cursor += breakMin;
    const endStr = formatMinutes(cursor + lessonMin);
    nextTimes[p] = { startTime: formatMinutes(cursor), endTime: endStr };
    cursor += lessonMin;
    if (p === 4) period4End = endStr;
  });

  let next = rows.map((r) => (!r.isBreak && nextTimes[r.period] ? { ...r, ...nextTimes[r.period] } : r));

  // 4교시 종료 시각이 갱신되면 점심시간(기존 길이 유지) 및 5~8교시까지 함께 연동
  if (period4End) {
    const lunchIdx = next.findIndex((r) => r.isBreak || r.period === 0);
    if (lunchIdx >= 0) {
      const oldLunch = next[lunchIdx];
      const oldDur = calcDurationMinutes(oldLunch.startTime, oldLunch.endTime) || 60;
      const newLunchStart = parseMinutes(period4End);
      if (newLunchStart !== null) {
        const newLunchEnd = formatMinutes(newLunchStart + oldDur);
        next = next.map((r, i) => (i === lunchIdx ? { ...r, startTime: period4End, endTime: newLunchEnd } : r));
        next = recalcPeriodsAfterLunch(next, newLunchEnd, lessonMin, breakMin);
      }
    }
  }
  return next;
}

// 기존 DB에 1~7교시만 저장되어 점심시간이 없는 경우에도 4~5교시 사이 기본 점심시간을 자동 보완해 정렬합니다.
function normalizeBellRows(list) {
  const source = Array.isArray(list) && list.length ? list.map((r) => ({ ...r })) : HIGH_PRESET.map((r) => ({ ...r }));
  const hasLunch = source.some((r) => r.isBreak || r.period === 0 || String(r.label || "").includes("점심"));
  if (!hasLunch) {
    const p4 = source.find((r) => r.period === 4);
    const p5 = source.find((r) => r.period === 5);
    source.push({
      period: 0,
      label: "점심시간",
      startTime: p4?.endTime || "12:30",
      endTime: p5?.startTime || "13:30",
      isBreak: true,
    });
  }
  return source.sort((a, b) => {
    if (a.startTime && b.startTime && a.startTime !== b.startTime) {
      return a.startTime.localeCompare(b.startTime);
    }
    return (a.period || 0) - (b.period || 0);
  });
}

// BellScheduleEditor는 정규 시간표 편성 시 1~8교시 및 점심시간 일과시간(시종시간)을 24시간제로 설정·저장하는 편집기입니다.
export default function BellScheduleEditor({ serverUrl, user, bellSchedule, schoolLevel = "", onRefresh, onNotify }) {
  const [rows, setRows] = useState(() => normalizeBellRows(bellSchedule));
  const [autoSync, setAutoSync] = useState(true);

  useEffect(() => {
    if (bellSchedule?.length) setRows(normalizeBellRows(bellSchedule));
  }, [bellSchedule]);

  const { lessonMin: currentLessonMin, breakMin: currentBreakMin } = resolveLessonAndBreak(rows, schoolLevel);

  const updateRow = (idx, field, val) => {
    setRows((prev) => {
      const target = prev[idx];
      if (!target) return prev;
      let next = prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r));
      if (!autoSync) return next;

      const isLunch = Boolean(target.isBreak || target.period === 0);
      const { lessonMin, breakMin } = resolveLessonAndBreak(prev, schoolLevel);

      if (!isLunch && target.period >= 1 && target.period <= 4 && field === "startTime") {
        // 1~4교시 시작 시각 변경 시 학교급 수업시간(중 45분/고 50분)·쉬는시간(10분)으로 1~4교시·점심·5~8교시 자동 정리
        next = recalcFromMorningPeriod(next, target.period, val, lessonMin, breakMin);
      } else if (isLunch && field === "endTime") {
        // 점심시간 종료 시각 변경 시 5~8교시 자동 재계산
        next = recalcPeriodsAfterLunch(next, val, lessonMin, breakMin);
      } else if (isLunch && field === "startTime") {
        // 점심 시작 시각 변경 시 기존 점심 길이 유지해 종료·5~8교시 함께 이동
        const oldDur = calcDurationMinutes(target.startTime, target.endTime) || 60;
        const newStart = parseMinutes(val);
        if (newStart !== null) {
          const newEnd = formatMinutes(newStart + oldDur);
          next = next.map((r, i) => (i === idx ? { ...r, startTime: val, endTime: newEnd } : r));
          next = recalcPeriodsAfterLunch(next, newEnd, lessonMin, breakMin);
        }
      } else if (!isLunch && target.period === 4 && field === "endTime") {
        // 4교시 종료 시각 변경 시 점심시간 및 5~8교시 연동
        const lunchIdx = next.findIndex((r) => r.isBreak || r.period === 0);
        if (lunchIdx >= 0) {
          const oldLunch = next[lunchIdx];
          const oldDur = calcDurationMinutes(oldLunch.startTime, oldLunch.endTime) || 60;
          const newStart = parseMinutes(val);
          if (newStart !== null) {
            const newEnd = formatMinutes(newStart + oldDur);
            next = next.map((r, i) => (i === lunchIdx ? { ...r, startTime: val, endTime: newEnd } : r));
            next = recalcPeriodsAfterLunch(next, newEnd, lessonMin, breakMin);
          }
        }
      } else if (!isLunch && target.period >= 5 && field === "startTime") {
        // 5~8교시 시작 시각 변경 시 해당 교시 이후도 연쇄 정리
        const startMin = parseMinutes(val);
        if (startMin !== null) {
          const afterPeriods = next
            .filter((r) => !r.isBreak && r.period >= target.period)
            .map((r) => r.period)
            .sort((a, b) => a - b);
          const nextTimes = {};
          let cursor = startMin;
          afterPeriods.forEach((p, pIdx) => {
            if (pIdx > 0) cursor += breakMin;
            nextTimes[p] = { startTime: formatMinutes(cursor), endTime: formatMinutes(cursor + lessonMin) };
            cursor += lessonMin;
          });
          next = next.map((r) => (!r.isBreak && nextTimes[r.period] ? { ...r, ...nextTimes[r.period] } : r));
        }
      }
      return next;
    });
  };

  const maxPeriod = rows.reduce((m, r) => (!r.isBreak && r.period > m ? r.period : m), 0);

  const handleAddPeriod = () => {
    const nextP = maxPeriod + 1;
    if (nextP > 8) return;
    const prevRow = rows.find((r) => !r.isBreak && r.period === maxPeriod);
    const dur = prevRow ? calcDurationMinutes(prevRow.startTime, prevRow.endTime) || currentLessonMin : currentLessonMin;
    const prevEnd = parseMinutes(prevRow?.endTime || "15:55") ?? 15 * 60 + 55;
    const startMin = prevEnd + currentBreakMin;
    const endMin = startMin + dur;
    setRows((prev) =>
      normalizeBellRows([...prev, { period: nextP, label: `${nextP}교시`, startTime: formatMinutes(startMin), endTime: formatMinutes(endMin) }])
    );
  };

  const handleRemoveLastPeriod = () => {
    if (maxPeriod <= 5) return;
    setRows((prev) => prev.filter((r) => r.isBreak || r.period !== maxPeriod));
  };

  const handleSave = async () => {
    try {
      await apiFetch(serverUrl, "/api/calendar/bells", user.id, {
        method: "POST",
        body: JSON.stringify(rows),
      });
      onNotify("일과시간 저장 완료", "1~8교시 및 점심시간(24시간제)이 시간표 및 방해 금지 타이머에 반영되었습니다.");
      onRefresh();
    } catch (err) {
      onNotify("일과시간 저장 실패", err.message, true);
    }
  };

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <Clock size={16} color="#3b5bdb" /> 정규 시간표 일과시간 (24시간제 · 교시·점심시간) 설정
          </h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            24시간제(예: 08:50, 13:20)로 숫자만 직접 입력합니다. 1교시 시작 시각을 넣으면 1~4교시·점심·5~8교시가 자동 정리됩니다.
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              fontSize: 12,
              fontWeight: 600,
              color: autoSync ? "#087f5b" : "#64748b",
              background: autoSync ? "#ebfbee" : "#f1f5f9",
              border: `1px solid ${autoSync ? "#8ce99a" : "#cbd5e1"}`,
              borderRadius: 999,
              padding: "4px 10px",
              cursor: "pointer",
            }}
          >
            <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} />
            스마트 자동 연동 (수업 {currentLessonMin}분 · 쉬는시간 {currentBreakMin}분)
          </label>
          <button type="button" className="btn btn-sm" onClick={() => setRows(MIDDLE_PRESET.map((r) => ({ ...r })))}>중학교 45분 프리셋</button>
          <button type="button" className="btn btn-sm" onClick={() => setRows(HIGH_PRESET.map((r) => ({ ...r })))}>고등학교 50분 프리셋</button>
          {maxPeriod < 8 && (
            <button type="button" className="btn btn-sm" onClick={handleAddPeriod}>
              <Plus size={12} /> {maxPeriod + 1}교시 추가
            </button>
          )}
          {maxPeriod > 5 && (
            <button type="button" className="btn btn-sm" onClick={handleRemoveLastPeriod}>
              <Trash2 size={12} /> {maxPeriod}교시 빼기
            </button>
          )}
          <button type="button" className="btn btn-sm btn-primary" onClick={handleSave}>
            <Save size={13} /> 일과시간 서버 저장
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(255px, 1fr))", gap: 10 }}>
        {rows.map((r, idx) => {
          const isLunch = Boolean(r.isBreak || r.period === 0);
          const mins = calcDurationMinutes(r.startTime, r.endTime);
          return (
            <div
              key={isLunch ? `break-${r.label || idx}` : `period-${r.period}`}
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                border: isLunch ? "1px solid #8ce99a" : "1px solid #dbe3f0",
                background: isLunch ? "#ebfbee" : "#f8fafc",
                overflow: "hidden",
                boxSizing: "border-box",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: isLunch ? "#087f5b" : "#0f172a" }}>
                    {r.label || (isLunch ? "점심시간" : `${r.period}교시`)}
                  </span>
                  {isLunch && <span className="badge badge-green">급식·휴식</span>}
                  {!isLunch && r.period === 1 && autoSync && <span className="badge badge-blue">기준 시작</span>}
                </div>
                {mins > 0 && (
                  <span className={`badge ${isLunch ? "badge-green" : "badge-gray"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    {mins}분
                  </span>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", gap: 6 }}>
                <Time24Input
                  ariaLabel={`${r.label || r.period} 시작 시각`}
                  value={r.startTime || ""}
                  placeholder="08:50"
                  onChange={(val) => updateRow(idx, "startTime", val)}
                  style={{ width: "100%", minWidth: 0, padding: "6px 8px", fontSize: 13 }}
                />
                <span style={{ color: "#64748b", fontWeight: 600 }}>~</span>
                <Time24Input
                  ariaLabel={`${r.label || r.period} 종료 시각`}
                  value={r.endTime || ""}
                  placeholder="09:35"
                  onChange={(val) => updateRow(idx, "endTime", val)}
                  style={{ width: "100%", minWidth: 0, padding: "6px 8px", fontSize: 13 }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
