import React, { useMemo, useState } from "react";
import { Building2, Clock, Plus, Trash2 } from "lucide-react";
import Time24Input from "../../components/Time24Input";

const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
const COMMON_EXAM_SUBJECTS = [
  "국어", "수학", "영어", "사회", "역사", "도덕", "과학", "기술·가정", "정보", "한문",
  "한국사", "통합사회", "통합과학", "문학", "독서", "확률과 통계", "미적분", "물리학", "화학", "생명과학", "지구과학",
];

const DEFAULT_PERIOD_TIMES = {
  1: { start: "08:50", end: "09:35", dur: 45 },
  2: { start: "09:50", end: "10:35", dur: 45 },
  3: { start: "10:50", end: "11:35", dur: 45 },
  4: { start: "11:50", end: "12:35", dur: 45 },
  5: { start: "13:30", end: "14:15", dur: 45 },
};

function parseHHMM(hhmm) {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function calcMinutes(start, end) {
  const s = parseHHMM(start);
  const e = parseHHMM(end);
  if (s === null || e === null) return 45;
  return e > s ? e - s : 45;
}

export function formatDateWithWeekday(iso) {
  if (!iso) return "날짜 미정";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}(${WEEKDAY_KO[d.getDay()]})`;
}

// ExamScheduleMatrix는 일자(요일)별 · 교시 × 1·2·3학년 지필고사 과목·운영모드·고사실을
// 실제 학교 지필고사 시간표 형태로 한눈에 입력·편집하는 매트릭스 뷰입니다.
export default function ExamScheduleMatrix({
  config,
  setConfig,
  specs,
  setSpecs,
  roomCatalog,
  stats = [],
  uniqueDates,
  activeDate,
  setActiveDate,
  onAddExamDay,
}) {
  const [expandedRoomCell, setExpandedRoomCell] = useState(""); // "p-g"
  const [expandedTimeCell, setExpandedTimeCell] = useState(""); // "p-g"

  const gradeSubjectOptions = useMemo(() => {
    const byGrade = roomCatalog?.examSubjectsByGrade || {};
    const hasConfigured = [1, 2, 3].some((g) => Array.isArray(byGrade[g]) && byGrade[g].length > 0);
    return {
      1: hasConfigured ? (byGrade[1] || []) : COMMON_EXAM_SUBJECTS,
      2: hasConfigured ? (byGrade[2] || []) : COMMON_EXAM_SUBJECTS,
      3: hasConfigured ? (byGrade[3] || []) : COMMON_EXAM_SUBJECTS,
    };
  }, [roomCatalog?.examSubjectsByGrade]);

  const currentDate = activeDate && uniqueDates.includes(activeDate)
    ? activeDate
    : (uniqueDates[0] || config?.examDate || "");

  const defaultRoomsForGrade = (g) => {
    const list = roomCatalog?.gradeClassRooms?.[g];
    if (Array.isArray(list) && list.length > 0) return [...list];
    return [`${g}-1`, `${g}-2`];
  };

  const effectiveSpecDate = (sp) => sp.examDate || config?.examDate || uniqueDates[0] || "";

  const daySpecs = useMemo(
    () => specs.map((sp, idx) => ({ sp, idx })).filter(({ sp }) => effectiveSpecDate(sp) === currentDate),
    [specs, config?.examDate, uniqueDates, currentDate]
  );

  const periods = useMemo(() => {
    const set = new Set([1, 2, 3]);
    daySpecs.forEach(({ sp }) => {
      const p = Number(sp.period);
      if (p >= 1 && p <= 7) set.add(p);
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [daySpecs]);

  const findCell = (p, g) => daySpecs.find(({ sp }) => Number(sp.period) === p && Number(sp.grade) === g) || null;

  const getPeriodTime = (p) => {
    const first = daySpecs.find(({ sp }) => Number(sp.period) === p)?.sp;
    if (first?.startTime && first?.endTime) {
      return { start: first.startTime, end: first.endTime, dur: first.durationMinutes || calcMinutes(first.startTime, first.endTime) };
    }
    return DEFAULT_PERIOD_TIMES[p] || { start: "11:50", end: "12:35", dur: 45 };
  };

  const upsertCell = (p, g, patch) => {
    const existing = findCell(p, g);
    if (existing) {
      setSpecs((prev) => prev.map((sp, i) => {
        if (i !== existing.idx) return sp;
        const next = { ...sp, ...patch };
        if (patch.startTime || patch.endTime) {
          next.durationMinutes = calcMinutes(next.startTime, next.endTime);
        }
        return next;
      }));
      return;
    }
    const pt = getPeriodTime(p);
    const gradeMode = config?.gradeModes?.[g] || "EXAM";
    const newSpec = {
      examDate: currentDate,
      period: p,
      grade: g,
      subject: patch.subject ?? "",
      sessionMode: patch.sessionMode ?? (gradeMode === "EXAM" ? "" : gradeMode),
      startTime: patch.startTime || pt.start,
      endTime: patch.endTime || pt.end,
      durationMinutes: calcMinutes(patch.startTime || pt.start, patch.endTime || pt.end),
      classRooms: patch.classRooms || defaultRoomsForGrade(g),
      studyHallRooms: patch.studyHallRooms || [],
      authorTeacherIds: [],
    };
    setSpecs((prev) => [...prev, newSpec]);
  };

  const removeCell = (p, g) => {
    setSpecs((prev) => prev.filter((sp) => !((sp.examDate || config?.examDate || "") === currentDate && Number(sp.period) === p && Number(sp.grade) === g)));
  };

  const updatePeriodTimeAllGrades = (p, field, val) => {
    setSpecs((prev) => prev.map((sp) => {
      if ((sp.examDate || config?.examDate || "") !== currentDate || Number(sp.period) !== p) return sp;
      const next = { ...sp, [field]: val };
      next.durationMinutes = calcMinutes(next.startTime, next.endTime);
      return next;
    }));
  };

  const handleAddPeriod = () => {
    const nextP = Math.min(7, (periods[periods.length - 1] || 3) + 1);
    const pt = DEFAULT_PERIOD_TIMES[nextP] || { start: "13:30", end: "14:15", dur: 45 };
    const additions = [1, 2, 3].map((g) => ({
      examDate: currentDate,
      period: nextP,
      grade: g,
      subject: "",
      sessionMode: (config?.gradeModes?.[g] || "EXAM") === "EXAM" ? "" : config.gradeModes[g],
      startTime: pt.start,
      endTime: pt.end,
      durationMinutes: pt.dur,
      classRooms: defaultRoomsForGrade(g),
    }));
    setSpecs((prev) => [...prev, ...additions]);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {[1, 2, 3].map((g) => (
        <datalist key={g} id={`exam-subjects-g${g}`}>
          {(gradeSubjectOptions[g] || []).map((s) => <option key={s} value={s} />)}
        </datalist>
      ))}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
          {uniqueDates.map((d, idx) => {
            const active = d === currentDate;
            const dayCnt = specs.filter((sp) => (sp.examDate || config?.examDate || "") === d && (sp.subject || sp.sessionMode === "SELF_STUDY" || sp.sessionMode === "REGULAR_CLASS")).length;
            return (
              <button
                key={d}
                type="button"
                className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                onClick={() => setActiveDate(d)}
              >
                {idx + 1}일차 · {formatDateWithWeekday(d)}
                <span style={{ opacity: 0.8, fontSize: 11 }}>({dayCnt})</span>
              </button>
            );
          })}
          <button type="button" className="btn btn-sm" onClick={onAddExamDay}>
            <Plus size={12} /> 시험일 추가
          </button>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11.5, color: "#64748b" }}>
          <span>과목을 비우거나 <b>시험없음</b>을 고르면 해당 학년 교시는 감독 배정에서 제외됩니다.</span>
        </div>
      </div>

      <table className="table table-compact" style={{ tableLayout: "fixed" }}>
        <thead>
          <tr>
            <th style={{ width: 170 }}>교시 · 시험시간 (24h)</th>
            {[1, 2, 3].map((g) => {
              const gMode = config?.gradeModes?.[g] || "EXAM";
              return (
                <th key={g}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                    <span>{g}학년 ({defaultRoomsForGrade(g).length}반)</span>
                    <span className={`badge ${gMode === "EXAM" ? "badge-blue" : gMode === "SELF_STUDY" ? "badge-green" : "badge-gray"}`} style={{ fontSize: 10.5, padding: "1px 6px" }}>
                      {gMode === "EXAM" ? "지필고사" : gMode === "SELF_STUDY" ? "자습감독" : "정규수업"}
                    </span>
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {periods.map((p) => {
            const pt = getPeriodTime(p);
            return (
              <tr key={p}>
                <td style={{ verticalAlign: "top", background: "#f8fafc" }}>
                  <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>{p}교시</span>
                    <span className="badge badge-gray" style={{ fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}>{pt.dur}분</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                    <Time24Input style={{ width: 62, padding: "3px 4px", fontSize: 11.5 }} value={pt.start} onChange={(v) => updatePeriodTimeAllGrades(p, "startTime", v)} />
                    <span style={{ fontSize: 11, color: "#94a3b8" }}>~</span>
                    <Time24Input style={{ width: 62, padding: "3px 4px", fontSize: 11.5 }} value={pt.end} onChange={(v) => updatePeriodTimeAllGrades(p, "endTime", v)} />
                  </div>
                </td>
                {[1, 2, 3].map((g) => {
                  const found = findCell(p, g);
                  const sp = found?.sp || null;
                  const cellKey = `${p}-${g}`;
                  const roomOpen = expandedRoomCell === cellKey;
                  const timeOpen = expandedTimeCell === cellKey;
                  const effMode = sp ? (sp.sessionMode || config?.gradeModes?.[g] || "EXAM") : "NONE";
                  const rooms = sp ? (Array.isArray(sp.classRooms) ? sp.classRooms.filter(Boolean) : []) : [];
                  const hasCustomTime = sp && (sp.startTime !== pt.start || sp.endTime !== pt.end);

                  return (
                    <td key={g} style={{ verticalAlign: "top", background: effMode === "NONE" ? "#fafafa" : effMode === "SELF_STUDY" ? "#f0fdf4" : effMode === "REGULAR_CLASS" ? "#f8fafc" : "#ffffff" }}>
                      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <input
                          className="input"
                          list={`exam-subjects-g${g}`}
                          style={{ flex: 1, padding: "4px 7px", fontSize: 12.5, fontWeight: sp?.subject ? 700 : 400 }}
                          placeholder={effMode === "SELF_STUDY" ? "자습감독" : effMode === "REGULAR_CLASS" ? "정규수업" : `${g}학년 과목 입력`}
                          value={sp?.subject || ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val && !sp) return;
                            upsertCell(p, g, { subject: val, sessionMode: sp?.sessionMode || "" });
                          }}
                        />
                        <select
                          className="select"
                          style={{ width: 76, padding: "4px 3px", fontSize: 11 }}
                          value={sp ? (sp.sessionMode || "EXAM") : "NONE"}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === "NONE") {
                              removeCell(p, g);
                            } else if (v === "EXAM") {
                              upsertCell(p, g, { sessionMode: "", subject: sp?.subject || "" });
                            } else {
                              upsertCell(p, g, { sessionMode: v, subject: sp?.subject || (v === "SELF_STUDY" ? "자습" : "정규수업") });
                            }
                          }}
                        >
                          <option value="EXAM">시험</option>
                          <option value="SELF_STUDY">자습</option>
                          <option value="REGULAR_CLASS">수업</option>
                          <option value="NONE">없음</option>
                        </select>
                      </div>

                      {sp && (
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4, marginTop: 4 }}>
                          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ fontSize: 10.5, padding: "1px 6px", height: 21 }}
                              onClick={() => setExpandedRoomCell(roomOpen ? "" : cellKey)}
                            >
                              <Building2 size={10} /> 고사실 {rooms.length}실
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{
                                fontSize: 10.5, padding: "1px 6px", height: 21,
                                ...(hasCustomTime ? { borderColor: "var(--amber)", color: "#b85c00", background: "var(--amber-soft)" } : {}),
                              }}
                              onClick={() => setExpandedTimeCell(timeOpen ? "" : cellKey)}
                              title="이 학년만 시험시간 다르게 설정"
                            >
                              <Clock size={10} /> {hasCustomTime ? `${sp.startTime}~${sp.endTime}` : `${sp.durationMinutes || pt.dur}분`}
                            </button>
                          </div>
                          <button
                            type="button"
                            title="이 칸 비우기"
                            style={{ border: 0, background: "transparent", color: "#94a3b8", cursor: "pointer", padding: 2 }}
                            onClick={() => removeCell(p, g)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}

                      {sp && timeOpen && (
                        <div style={{ display: "flex", gap: 4, alignItems: "center", marginTop: 5, padding: 5, borderRadius: 6, background: "#fffbeb", border: "1px solid #fde68a" }}>
                          <Time24Input style={{ width: 60, padding: "2px 4px", fontSize: 11 }} value={sp.startTime || pt.start} onChange={(v) => upsertCell(p, g, { startTime: v })} />
                          <span style={{ fontSize: 10 }}>~</span>
                          <Time24Input style={{ width: 60, padding: "2px 4px", fontSize: 11 }} value={sp.endTime || pt.end} onChange={(v) => upsertCell(p, g, { endTime: v })} />
                        </div>
                      )}

                      {sp && roomOpen && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 5, padding: 6, borderRadius: 6, background: "#f8fafc", border: "1px solid var(--border)" }}>
                          <input
                            className="input"
                            style={{ padding: "3px 6px", fontSize: 11.5 }}
                            value={rooms.join(",")}
                            onChange={(e) => upsertCell(p, g, { classRooms: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
                          />
                          <select
                            className="select"
                            style={{ padding: "2px 5px", fontSize: 11 }}
                            value=""
                            onChange={(e) => {
                              const v = e.target.value;
                              if (!v) return;
                              if (v === "__FILL__") {
                                upsertCell(p, g, { classRooms: defaultRoomsForGrade(g) });
                              } else if (v === "__INFECT_3__") {
                                upsertCell(p, g, { classRooms: Array.from(new Set([...rooms, "별도고사실 1실(감염병)", "별도고사실 2실(감염병)", "별도고사실 3실(감염병)"])) });
                              } else if (v === "__STUDY_HALL__") {
                                const shCur = Array.isArray(sp.studyHallRooms) ? sp.studyHallRooms.filter(Boolean) : [];
                                const tag = (roomCatalog?.studyHallRooms || ["도서실(공강자습)"])[0];
                                upsertCell(p, g, { studyHallRooms: shCur.includes(tag) ? [] : [tag] });
                              } else {
                                upsertCell(p, g, { classRooms: Array.from(new Set([...rooms, v])) });
                              }
                            }}
                          >
                            <option value="">+ 고사실 추가...</option>
                            <option value="__FILL__">{g}학년 전체 정규반 채우기</option>
                            <option value="별도고사실(독감·감염병)">+ 별도고사실(감염병)</option>
                            <option value="__INFECT_3__">+ 감염병 1·2·3실 일괄</option>
                            <option value="특수학급고사실">+ 특수학급고사실</option>
                            <option value="__STUDY_HALL__">{(sp.studyHallRooms || []).length > 0 ? "✓ 공강자습실 해제" : "+ 공강자습실"}</option>
                            {(roomCatalog?.electiveRooms || []).length > 0 && (
                              <optgroup label="지필 선택과목 · 분반">
                                {(roomCatalog.electiveRooms || []).map((el) => <option key={el.label} value={el.label}>{el.label}</option>)}
                              </optgroup>
                            )}
                            {(roomCatalog?.specialRooms || []).length > 0 && (
                              <optgroup label="교과교실 · 특별실">
                                {(roomCatalog.specialRooms || []).map((rm) => <option key={rm} value={rm}>{rm}</option>)}
                              </optgroup>
                            )}
                          </select>
                          {(sp.studyHallRooms || []).length > 0 && (
                            <span className="badge badge-green" style={{ fontSize: 10.5, alignSelf: "flex-start" }}>공강자습: {sp.studyHallRooms.join(", ")}</span>
                          )}
                          {config?.subjectExcludeMode === "AUTHORS_ONLY" && stats.length > 0 && (
                            <div style={{ display: "flex", gap: 3, flexWrap: "wrap", marginTop: 2 }}>
                              <span style={{ fontSize: 10.5, color: "#64748b" }}>출제자:</span>
                              {stats.filter((st) => !st.isExempt).map((st) => {
                                const picked = (sp.authorTeacherIds || []).includes(st.teacherId);
                                return (
                                  <button
                                    key={st.teacherId}
                                    type="button"
                                    className={`btn btn-sm ${picked ? "btn-primary" : ""}`}
                                    style={{ fontSize: 10, padding: "1px 5px", height: 20 }}
                                    onClick={() => {
                                      const cur = sp.authorTeacherIds || [];
                                      upsertCell(p, g, { authorTeacherIds: picked ? cur.filter((x) => x !== st.teacherId) : [...cur, st.teacherId] });
                                    }}
                                  >
                                    {st.teacherName}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <button type="button" className="btn btn-sm" onClick={handleAddPeriod} disabled={periods.length >= 7}>
          <Plus size={12} /> {Math.min(7, (periods[periods.length - 1] || 3) + 1)}교시 행 추가
        </button>
        <span style={{ fontSize: 11.5, color: "#64748b" }}>
          ※ 1·2·3학년 동시 시험 시 동일 교시·겹치는 시각에 교사가 중복 배정되지 않도록 자동 차단됩니다.
        </span>
      </div>
    </div>
  );
}
