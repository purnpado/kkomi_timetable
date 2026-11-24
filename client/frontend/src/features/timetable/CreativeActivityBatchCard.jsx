import React, { useMemo, useState } from "react";
import { CheckCircle2, Lock, Plus, Sparkles, Trash2, Unlock } from "lucide-react";
import { apiFetch, hasRegularClasses, isFacultyTeacher } from "../../events/eventStore";

const DAYS = ["", "월", "화", "수", "목", "금"];
const QUICK_TITLES = ["창체(자율·자치)", "창체(동아리)", "창체(진로)", "학교스포츠클럽", "자유학기(주제선택)"];

// CreativeActivityBatchCard는 컴시간의 [일괄 배정하기]처럼 전학년·학년별 자율/창체/스포츠클럽 등을
// 같은 요일·교시에 동시 고정 편성하고 담임·시수 적은 교사·직접 지정 방식으로 교사를 배정합니다.
export default function CreativeActivityBatchCard({
  serverUrl,
  user,
  schoolConfig = null,
  teachers = [],
  caSlots = [],
  setCaSlots,
  onRefresh,
  onNotify,
}) {
  const [caTitle, setCaTitle] = useState("창체(자율·자치)");
  const [caGrade, setCaGrade] = useState(0);
  const [caDay, setCaDay] = useState(5);
  const [caPeriod, setCaPeriod] = useState(6);
  const [assignMode, setAssignMode] = useState("HOMEROOM"); // HOMEROOM | LOW_LOAD | CUSTOM
  const [syncToLoads, setSyncToLoads] = useState(true);
  const [classTeachers, setClassTeachers] = useState({});

  const activeTeachers = useMemo(() => {
    const list = (teachers || []).filter(isFacultyTeacher);
    const reg = list.filter(hasRegularClasses);
    return reg.length > 0 ? reg : list;
  }, [teachers]);

  const targetClassNames = useMemo(() => {
    const grades = caGrade <= 0 ? [1, 2, 3] : [caGrade];
    const counts = schoolConfig?.gradeClassCounts || { 1: 2, 2: 2, 3: 2 };
    const out = [];
    grades.forEach((g) => {
      const cnt = Number(counts[g] || 0);
      for (let c = 1; c <= cnt; c += 1) {
        out.push(`${g}-${c}`);
      }
    });
    return out;
  }, [caGrade, schoolConfig]);

  const handleApplyCA = async (nextSlots) => {
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/creative-activities", user.id, {
        method: "POST",
        body: JSON.stringify({ slots: nextSlots }),
      });
      setCaSlots(nextSlots);
      onNotify?.("일괄 동시·고정 편성 완료", `${res.appliedCount}개 학급 교시가 고정 반영되고 시수표에 합산되었습니다.`);
      onRefresh?.();
    } catch (err) {
      onNotify?.("창체 편성 실패", err.message, true);
    }
  };

  const assignModeLabel = (m) => (m === "LOW_LOAD" ? "시수적은교사" : m === "CUSTOM" ? "직접지정" : "담임우선");

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <Sparkles size={15} color="#3b5bdb" /> 전학년·학년별 자율·창체·동아리 일괄 동시 편성
          </h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            모든 학년(또는 특정 학년)의 같은 요일·교시에 자율/창체/스포츠클럽을 동시 고정하고, 담임 또는 시수 적은 교사를 중복 없이 배정합니다.
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-green" onClick={() => handleApplyCA(caSlots)}>
          <CheckCircle2 size={13} /> 정규 시간표 · 시수표에 일괄 반영
        </button>
      </div>

      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 8 }}>
        {QUICK_TITLES.map((t) => (
          <button
            key={t}
            type="button"
            className={`btn btn-sm ${caTitle === t ? "btn-primary" : ""}`}
            style={{ fontSize: 11.5, padding: "3px 9px" }}
            onClick={() => setCaTitle(t)}
          >
            {t}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input className="input" style={{ width: 170 }} value={caTitle} onChange={(e) => setCaTitle(e.target.value)} placeholder="활동명 (예: 창체(자율))" />
        <select className="select" style={{ width: 115 }} value={caGrade} onChange={(e) => setCaGrade(Number(e.target.value))}>
          <option value={0}>전학년 동시</option>
          <option value={1}>1학년 전체</option>
          <option value={2}>2학년 전체</option>
          <option value={3}>3학년 전체</option>
        </select>
        <select className="select" style={{ width: 92 }} value={caDay} onChange={(e) => setCaDay(Number(e.target.value))}>
          {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{DAYS[d]}요일</option>)}
        </select>
        <select className="select" style={{ width: 88 }} value={caPeriod} onChange={(e) => setCaPeriod(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => <option key={p} value={p}>{p}교시</option>)}
        </select>
        <select className="select" style={{ width: 205 }} value={assignMode} onChange={(e) => setAssignMode(e.target.value)}>
          <option value="HOMEROOM">교사 배정: 각 반 담임 우선</option>
          <option value="LOW_LOAD">교사 배정: 시수 적은 교사 자동</option>
          <option value="CUSTOM">교사 배정: 학급별 직접 지정</option>
        </select>
        <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
          <input type="checkbox" checked={syncToLoads} onChange={(e) => setSyncToLoads(e.target.checked)} />
          시수표 합산 반영
        </label>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            const slot = {
              id: `ca-${Date.now()}`,
              title: caTitle.trim() || "창체",
              grade: caGrade,
              dayOfWeek: caDay,
              period: caPeriod,
              locked: true,
              simultaneous: true,
              assignMode,
              classTeachers: assignMode === "CUSTOM" ? { ...classTeachers } : undefined,
              syncToLoads,
            };
            setCaSlots([...caSlots, slot]);
          }}
        >
          <Plus size={13} /> 슬롯 추가
        </button>
      </div>

      {assignMode === "CUSTOM" && targetClassNames.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 8, padding: 10, borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: 10 }}>
          {targetClassNames.map((cls) => (
            <label key={cls} style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, fontWeight: 700 }}>
              {cls}반 담당교사
              <select
                className="select"
                style={{ padding: "4px 6px", fontSize: 12 }}
                value={classTeachers[cls] || ""}
                onChange={(e) => setClassTeachers({ ...classTeachers, [cls]: e.target.value })}
              >
                <option value="">자동(담임/공강)</option>
                {activeTeachers.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.subject})</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {caSlots.map((sl) => (
          <div key={sl.id} style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, padding: "6px 10px", borderRadius: 10, background: "#f8faff", border: "1px solid #dbe4ff", fontSize: 12 }}>
            <b style={{ color: "#1e3a8a" }}>{sl.title}</b>
            <span className="badge badge-gray">{sl.grade === 0 ? "전학년" : `${sl.grade}학년`} · {assignModeLabel(sl.assignMode)}</span>
            <select
              className="select"
              style={{ width: 76, padding: "2px 6px", fontSize: 11.5 }}
              title="외부강사·행사 일정에 맞춰 요일 변경"
              value={sl.dayOfWeek}
              onChange={(e) => setCaSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, dayOfWeek: Number(e.target.value) } : x)))}
            >
              {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{DAYS[d]}요일</option>)}
            </select>
            <select
              className="select"
              style={{ width: 76, padding: "2px 6px", fontSize: 11.5 }}
              title="외부강사·행사 일정에 맞춰 교시 변경"
              value={sl.period}
              onChange={(e) => setCaSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, period: Number(e.target.value) } : x)))}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => <option key={p} value={p}>{p}교시</option>)}
            </select>
            <button
              type="button"
              className={`btn btn-sm ${sl.locked ? "" : "btn-primary"}`}
              style={{ padding: "2px 8px", fontSize: 11 }}
              title="잠금을 풀면 시간표에서 드래그로 자유롭게 이동할 수 있습니다"
              onClick={() => setCaSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, locked: !x.locked } : x)))}
            >
              {sl.locked ? <><Lock size={11} /> 고정됨</> : <><Unlock size={11} /> 이동가능</>}
            </button>
            <button type="button" style={{ border: "none", background: "none", cursor: "pointer", marginLeft: "auto" }} onClick={() => setCaSlots(caSlots.filter((x) => x.id !== sl.id))}>
              <Trash2 size={13} color="#e03131" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
