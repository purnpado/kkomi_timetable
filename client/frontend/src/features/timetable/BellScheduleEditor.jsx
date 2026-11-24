import React, { useEffect, useState } from "react";
import { Clock, Plus, Save, Trash2 } from "lucide-react";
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

function calcDurationMinutes(startTime, endTime) {
  const [sh, sm] = String(startTime || "").split(":").map(Number);
  const [eh, em] = String(endTime || "").split(":").map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return 0;
  return Math.max(0, eh * 60 + em - (sh * 60 + sm));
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

// BellScheduleEditor는 정규 시간표 편성 시 1~7교시 및 점심시간 일과시간(시종시간)을 설정·저장하는 편집기입니다.
export default function BellScheduleEditor({ serverUrl, user, bellSchedule, onRefresh, onNotify }) {
  const [rows, setRows] = useState(() => normalizeBellRows(bellSchedule));

  useEffect(() => {
    if (bellSchedule?.length) setRows(normalizeBellRows(bellSchedule));
  }, [bellSchedule]);

  const updateRow = (idx, field, val) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  };

  const maxPeriod = rows.reduce((m, r) => (!r.isBreak && r.period > m ? r.period : m), 0);

  const handleAddPeriod = () => {
    const nextP = maxPeriod + 1;
    if (nextP > 8) return;
    const prevRow = rows.find((r) => !r.isBreak && r.period === maxPeriod);
    const dur = prevRow ? calcDurationMinutes(prevRow.startTime, prevRow.endTime) || 45 : 45;
    const [eh, em] = String(prevRow?.endTime || "15:55").split(":").map(Number);
    const startMin = (Number.isNaN(eh) ? 16 : eh) * 60 + (Number.isNaN(em) ? 0 : em) + 10;
    const endMin = startMin + dur;
    const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    setRows((prev) => normalizeBellRows([...prev, { period: nextP, label: `${nextP}교시`, startTime: fmt(startMin), endTime: fmt(endMin) }]));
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
      onNotify("일과시간 저장 완료", "1~7교시 및 점심시간 시작·종료 시각이 시간표 및 방해 금지 타이머에 반영되었습니다.");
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
            <Clock size={16} color="#3b5bdb" /> 정규 시간표 일과시간 (교시·점심시간 시작·종료 시각) 설정
          </h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            설정한 시간은 시간표 그리드 좌측 교시표와 수업 중 방해 금지 모드에 실시간 반영됩니다. (점심시간에는 알림이 차단되지 않습니다)
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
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

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(275px, 1fr))", gap: 10 }}>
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
                </div>
                {mins > 0 && (
                  <span className={`badge ${isLunch ? "badge-green" : "badge-gray"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    {mins}분
                  </span>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", gap: 6 }}>
                <input
                  className="input"
                  type="time"
                  aria-label={`${r.label || r.period} 시작 시각`}
                  value={r.startTime || ""}
                  onChange={(e) => updateRow(idx, "startTime", e.target.value)}
                  style={{ width: "100%", minWidth: 0, padding: "6px 6px", fontSize: 12.5, fontVariantNumeric: "tabular-nums" }}
                />
                <span style={{ color: "#64748b", fontWeight: 600 }}>~</span>
                <input
                  className="input"
                  type="time"
                  aria-label={`${r.label || r.period} 종료 시각`}
                  value={r.endTime || ""}
                  onChange={(e) => updateRow(idx, "endTime", e.target.value)}
                  style={{ width: "100%", minWidth: 0, padding: "6px 6px", fontSize: 12.5, fontVariantNumeric: "tabular-nums" }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
