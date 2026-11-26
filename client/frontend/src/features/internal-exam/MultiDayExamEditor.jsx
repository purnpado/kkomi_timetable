import React, { useMemo, useState } from "react";
import { AlertTriangle, CalendarRange, Clock, LayoutGrid, List, Plus, Trash2 } from "lucide-react";
import Time24Input from "../../components/Time24Input";
import ExamScheduleMatrix from "./ExamScheduleMatrix";

function parseHHMM(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function fmtHHMM(totalMin) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMin)));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

function calcMinutes(start, end) {
  const s = parseHHMM(start);
  const e = parseHHMM(end);
  if (s === null || e === null) return 45;
  return e > s ? e - s : 45;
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

const DEFAULT_DAY_SLOTS = [
  { period: 1, grade: 1, subject: "국어", startTime: "08:50", endTime: "09:35", durationMinutes: 45, classRooms: ["1-1", "1-2"] },
  { period: 2, grade: 2, subject: "수학", startTime: "09:50", endTime: "10:40", durationMinutes: 50, classRooms: ["2-1", "2-2"] },
  { period: 3, grade: 3, subject: "영어", startTime: "10:55", endTime: "11:35", durationMinutes: 40, classRooms: ["3-1", "3-2"] },
];

// MultiDayExamEditor는 단일일 또는 3~5일 연속 지필고사 시간표·과목·고사실·자습실·출제교사·연강 방지 옵션을 편집합니다.
export default function MultiDayExamEditor({ config, setConfig, specs, setSpecs, roomCatalog, stats = [] }) {
  const [filterDate, setFilterDate] = useState("ALL");
  const [gradeModeOpen, setGradeModeOpen] = useState(false);
  const [editorMode, setEditorMode] = useState("MATRIX"); // MATRIX | LIST
  const [matrixDate, setMatrixDate] = useState("");

  const uniqueDates = useMemo(() => {
    const set = new Set(config?.examDates || []);
    if (config?.examDate) set.add(config.examDate);
    specs.forEach((sp) => {
      if (sp.examDate) set.add(sp.examDate);
    });
    return Array.from(set).filter(Boolean).sort();
  }, [config?.examDate, config?.examDates, specs]);

  const applyPeriodPreset = (daysCount) => {
    const startISO = config?.examDate || new Date().toISOString().slice(0, 10);
    const dates = buildWeekdayDates(startISO, daysCount);
    if (dates.length === 0) return;

    const periodTimes = [
      { period: 1, startTime: "08:50", endTime: "09:35", durationMinutes: 45 },
      { period: 2, startTime: "09:50", endTime: "10:35", durationMinutes: 45 },
      { period: 3, startTime: "10:50", endTime: "11:35", durationMinutes: 45 },
    ];
    const subjectsByDayGrade = [
      { 1: ["국어", "사회", "과학"], 2: ["수학", "역사", "영어"], 3: ["영어", "국어", "수학"] },
      { 1: ["수학", "영어", "도덕"], 2: ["국어", "과학", "기술·가정"], 3: ["사회", "과학", "역사"] },
      { 1: ["영어", "정보", ""], 2: ["사회", "도덕", ""], 3: ["도덕", "정보", ""] },
      { 1: ["기술·가정", "한문", ""], 2: ["정보", "한문", ""], 3: ["기술·가정", "한문", ""] },
      { 1: ["선택1", "선택2", ""], 2: ["선택1", "선택2", ""], 3: ["선택1", "선택2", ""] },
    ];

    const nextSpecs = [];
    dates.forEach((d, dayIdx) => {
      const dayMap = subjectsByDayGrade[dayIdx % subjectsByDayGrade.length];
      periodTimes.forEach((pt, pIdx) => {
        [1, 2, 3].forEach((g) => {
          const gMode = config?.gradeModes?.[g] || "EXAM";
          const subj = gMode === "SELF_STUDY" ? "자습" : gMode === "REGULAR_CLASS" ? "정규수업" : (dayMap[g]?.[pIdx] || "");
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
      examDate: dates[0],
      examDates: dates,
      avoidConsecutive: daysCount > 1 ? true : prev.avoidConsecutive,
    }));
    setSpecs(nextSpecs);
    setFilterDate("ALL");
    setMatrixDate(dates[0]);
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

  const updateSpec = (targetIdx, field, val) => {
    setSpecs((prev) =>
      prev.map((sp, i) => {
        if (i !== targetIdx) return sp;
        const next = { ...sp, [field]: val };
        if (field === "startTime" || field === "endTime") {
          next.durationMinutes = calcMinutes(next.startTime, next.endTime);
        } else if (field === "durationMinutes") {
          const dur = Math.max(10, Math.min(180, Number(val) || 45));
          next.durationMinutes = dur;
          const s = parseHHMM(next.startTime);
          if (s !== null) next.endTime = fmtHHMM(s + dur);
        }
        return next;
      })
    );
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

  const activeAddDate = filterDate !== "ALL" ? filterDate : config?.examDate || uniqueDates[0] || "";
  const visibleRows = specs
    .map((sp, idx) => ({ sp, idx }))
    .filter(({ sp }) => filterDate === "ALL" || (sp.examDate || config?.examDate) === filterDate);

  const nonExamGradeCount = [1, 2, 3].filter((g) => (config?.gradeModes?.[g] || "EXAM") !== "EXAM").length;

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontSize: 13 }}><Clock size={14} style={{ verticalAlign: "middle" }} /> 교시·과목·고사실 편성 ({specs.length}건)</b>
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
          <div style={{ display: "inline-flex", gap: 2, padding: 2, borderRadius: 8, background: "#f1f5f9", border: "1px solid var(--border)" }}>
            <button
              type="button"
              className={`btn btn-sm ${editorMode === "MATRIX" ? "btn-primary" : ""}`}
              style={{ padding: "3px 8px", fontSize: 11.5, border: 0 }}
              onClick={() => setEditorMode("MATRIX")}
            >
              <LayoutGrid size={12} /> 요일·학년 시간표
            </button>
            <button
              type="button"
              className={`btn btn-sm ${editorMode === "LIST" ? "btn-primary" : ""}`}
              style={{ padding: "3px 8px", fontSize: 11.5, border: 0 }}
              onClick={() => setEditorMode("LIST")}
            >
              <List size={12} /> 상세 목록
            </button>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={gradeModeOpen || nonExamGradeCount > 0 ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
            onClick={() => setGradeModeOpen((v) => !v)}
          >
            <CalendarRange size={12} /> 자유학기·연강 옵션{nonExamGradeCount > 0 ? ` (${nonExamGradeCount})` : ""}
          </button>
          {editorMode === "LIST" && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const electives = roomCatalog?.electiveRooms || [];
                  const firstG = electives[0]?.grade || 2;
                  const roomList = electives.length > 0 ? electives.slice(0, 3).map((e) => e.label) : ["세미나실A(심화수학)", "수학전용1실(심화수학)"];
                  const subjList = electives.length > 0 ? Array.from(new Set(electives.slice(0, 3).map((e) => e.subject))).join(", ") : "심화수학";
                  setSpecs((prev) => [
                    ...prev,
                    { examDate: activeAddDate, period: prev.length + 1, grade: firstG, subject: subjList, startTime: "13:10", endTime: "14:00", durationMinutes: 50, classRooms: roomList },
                  ]);
                }}
              >
                <Plus size={12} /> 선택과목
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() =>
                  setSpecs((prev) => [
                    ...prev,
                    { examDate: activeAddDate, period: prev.length + 1, grade: 1, subject: "과학", startTime: "11:45", endTime: "12:25", durationMinutes: 40, classRooms: ["1-1", "1-2"] },
                  ])
                }
              >
                <Plus size={12} /> 일반 교시
              </button>
            </>
          )}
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

      {editorMode === "MATRIX" ? (
        <ExamScheduleMatrix
          config={config}
          setConfig={setConfig}
          specs={specs}
          setSpecs={setSpecs}
          roomCatalog={roomCatalog}
          uniqueDates={uniqueDates.length > 0 ? uniqueDates : [config?.examDate || new Date().toISOString().slice(0, 10)]}
          activeDate={matrixDate}
          setActiveDate={setMatrixDate}
          onAddExamDay={handleAddExamDay}
        />
      ) : (
      <>
      {uniqueDates.length > 1 && (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 6 }}>
          <button type="button" className={`btn btn-sm ${filterDate === "ALL" ? "btn-primary" : ""}`} onClick={() => setFilterDate("ALL")}>전체 ({specs.length})</button>
          {uniqueDates.map((d, idx) => (
            <button key={d} type="button" className={`btn btn-sm ${filterDate === d ? "btn-primary" : ""}`} onClick={() => setFilterDate(d)}>
              {idx + 1}일차 ({d})
            </button>
          ))}
        </div>
      )}

      <table className="table table-compact">
        <thead>
          <tr><th>시험일자</th><th>교시</th><th>학년</th><th>운영</th><th>과목</th><th>시작</th><th>종료</th><th>분</th><th>고사실 (쉼표 구분)</th><th></th></tr>
        </thead>
        <tbody>
          {visibleRows.map(({ sp, idx }) => (
            <tr key={idx}>
              <td><input className="input" type="date" style={{ width: 124, padding: "4px 6px", fontSize: 12 }} value={sp.examDate || config?.examDate || ""} onChange={(e) => updateSpec(idx, "examDate", e.target.value)} /></td>
              <td><input className="input" type="number" min={1} max={7} style={{ width: 44, padding: "4px 5px", fontSize: 12 }} value={sp.period} onChange={(e) => updateSpec(idx, "period", e.target.value)} /></td>
              <td><input className="input" type="number" min={1} max={3} style={{ width: 44, padding: "4px 5px", fontSize: 12 }} value={sp.grade} onChange={(e) => updateSpec(idx, "grade", e.target.value)} /></td>
              <td>
                <select className="select" style={{ width: 82, padding: "4px 4px", fontSize: 11.5 }} value={sp.sessionMode || ""} onChange={(e) => updateSpec(idx, "sessionMode", e.target.value)}>
                  <option value="">학년기본</option><option value="EXAM">시험</option><option value="SELF_STUDY">자습감독</option><option value="REGULAR_CLASS">정규수업</option>
                </select>
              </td>
              <td><input className="input" style={{ width: 78, padding: "4px 6px", fontSize: 12 }} value={sp.subject} onChange={(e) => updateSpec(idx, "subject", e.target.value)} /></td>
              <td><Time24Input style={{ width: 66, padding: "4px 4px", fontSize: 12 }} value={sp.startTime || "08:50"} onChange={(v) => updateSpec(idx, "startTime", v)} /></td>
              <td><Time24Input style={{ width: 66, padding: "4px 4px", fontSize: 12 }} value={sp.endTime || "09:35"} onChange={(v) => updateSpec(idx, "endTime", v)} /></td>
              <td>
                <input className="input" type="text" inputMode="numeric" style={{ width: 44, textAlign: "center", padding: "4px 3px", fontSize: 12 }} value={sp.durationMinutes || 45} onChange={(e) => updateSpec(idx, "durationMinutes", e.target.value.replace(/\D/g, ""))} />
              </td>
              <td>
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <input
                    className="input"
                    style={{ padding: "4px 7px", fontSize: 12, flex: 1, minWidth: 140 }}
                    value={Array.isArray(sp.classRooms) ? sp.classRooms.join(",") : sp.classRooms}
                    onChange={(e) => updateSpec(idx, "classRooms", e.target.value.split(",").map((s) => s.trim()))}
                  />
                  <select
                    className="select"
                    style={{ fontSize: 11.5, padding: "4px 6px", width: 118, flexShrink: 0 }}
                    value=""
                    onChange={(e) => {
                      const v = e.target.value;
                      if (!v) return;
                      const cur = Array.isArray(sp.classRooms) ? sp.classRooms.filter(Boolean) : [];
                      if (v === "__FILL_GRADE__") {
                        const clsList = roomCatalog?.gradeClassRooms?.[Number(sp.grade)] || [];
                        updateSpec(idx, "classRooms", Array.from(new Set([...cur, ...clsList])));
                      } else if (v === "__INFECT_3__") {
                        const multi = ["별도고사실 1실(감염병)", "별도고사실 2실(감염병)", "별도고사실 3실(감염병)"];
                        updateSpec(idx, "classRooms", Array.from(new Set([...cur, ...multi])));
                      } else if (v === "__STUDY_HALL__") {
                        const shCur = Array.isArray(sp.studyHallRooms) ? sp.studyHallRooms.filter(Boolean) : [];
                        const tag = (roomCatalog?.studyHallRooms || ["도서실(공강자습)"])[0];
                        updateSpec(idx, "studyHallRooms", shCur.includes(tag) ? [] : [tag]);
                      } else {
                        updateSpec(idx, "classRooms", Array.from(new Set([...cur, v])));
                      }
                    }}
                  >
                    <option value="">+ 고사실 추가</option>
                    <option value="__FILL_GRADE__">{sp.grade}학년 전체 정규반</option>
                    <option value="별도고사실(독감·감염병)">+ 별도고사실</option>
                    <option value="__INFECT_3__">+ 감염병 1·2·3실</option>
                    <option value="특수학급고사실">+ 특수학급고사실</option>
                    <option value="__STUDY_HALL__">{(sp.studyHallRooms || []).length > 0 ? "✓ 공강자습실 해제" : "+ 공강자습실"}</option>
                    {(roomCatalog?.electiveRooms || []).length > 0 && (
                      <optgroup label="고교선택과목 · 분반">
                        {(roomCatalog.electiveRooms || []).map((el) => <option key={el.label} value={el.label}>{el.label}</option>)}
                      </optgroup>
                    )}
                    {(roomCatalog?.specialRooms || []).length > 0 && (
                      <optgroup label="교과교실 · 특별실">
                        {(roomCatalog.specialRooms || []).map((rm) => <option key={rm} value={rm}>{rm}</option>)}
                      </optgroup>
                    )}
                  </select>
                </div>
                {(sp.studyHallRooms || []).length > 0 && (
                  <span className="badge badge-green" style={{ marginTop: 3, fontSize: 10.5 }}>공강자습: {sp.studyHallRooms.join(", ")}</span>
                )}
                {config?.subjectExcludeMode === "AUTHORS_ONLY" && stats.length > 0 && (
                  <div style={{ display: "flex", gap: 3, flexWrap: "wrap", marginTop: 4 }}>
                    <span style={{ fontSize: 10.5, color: "#64748b" }}>출제자:</span>
                    {stats.filter((st) => !st.isExempt).map((st) => {
                      const picked = (sp.authorTeacherIds || []).includes(st.teacherId);
                      return (
                        <button key={st.teacherId} type="button" className={`btn btn-sm ${picked ? "btn-primary" : ""}`} style={{ fontSize: 10, padding: "1px 5px", height: 20 }} onClick={() => {
                          const cur = sp.authorTeacherIds || [];
                          updateSpec(idx, "authorTeacherIds", picked ? cur.filter((x) => x !== st.teacherId) : [...cur, st.teacherId]);
                        }}>
                          {st.teacherName}
                        </button>
                      );
                    })}
                  </div>
                )}
              </td>
              <td>
                <button type="button" className="btn btn-sm btn-danger" style={{ padding: "4px 6px" }} onClick={() => setSpecs((prev) => prev.filter((_, i) => i !== idx))}>
                  <Trash2 size={12} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </>
      )}
    </div>
  );
}
