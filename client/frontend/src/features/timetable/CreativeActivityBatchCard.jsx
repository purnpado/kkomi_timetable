import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Lock, Plus, Sparkles, Trash2, Unlock } from "lucide-react";
import { apiFetch, hasRegularClasses, isFacultyTeacher } from "../../events/eventStore";
import { isCreativeSubject, isNonGradedSubjectRow } from "../../constants/curriculumPresets2022";
import CreativeSmartBanner from "./CreativeSmartBanner";

const DAYS = ["", "월", "화", "수", "목", "금"];
const FALLBACK_TITLES = ["창의적 체험활동", "동아리", "학교스포츠클럽", "자율·진로", "자치·범교과"];
const CREATIVE_SUB_LABELS = ["동아리", "학교스포츠클럽", "자율·진로", "자치·범교과", "창체"];
const CREATIVE_KEYWORDS = ["창체", "창의적", "동아리", "스포츠", "자율", "자치", "진로", "범교과", "봉사"];

function isCreativeSlotTitle(title) {
  const s = String(title || "").trim();
  return CREATIVE_KEYWORDS.some((kw) => s.includes(kw));
}

// CreativeActivityBatchCard는 3단계 편제표의 창체·자유학기·학교자율시간 항목을 그대로 불러와
// 같은 요일·교시에 동시 고정 편성하며, 시간표 표시명(동아리·자율·진로 등)을 수기로 자유롭게 수정할 수 있습니다.
export default function CreativeActivityBatchCard({
  serverUrl,
  user,
  schoolConfig = null,
  teachers = [],
  cells = [],
  caSlots = [],
  setCaSlots,
  onRefresh,
  onNotify,
}) {
  const curriculumActivities = useMemo(() => {
    const list = (schoolConfig?.curriculumSubjects || []).filter(
      (s) => isNonGradedSubjectRow(s) && [1, 2, 3].some((g) => Number(s?.gradeHours?.[g] || 0) > 0)
    );
    return list.map((s) => {
      const grades = [1, 2, 3].filter((g) => Number(s?.gradeHours?.[g] || 0) > 0);
      const defaultGrade = grades.length === 1 ? grades[0] : 0;
      const gradeSummary = grades.map((g) => `${g}학 ${s.gradeHours[g]}h`).join("·");
      const isCre = isCreativeSubject(s);
      const placedCount = (caSlots || []).filter((sl) => {
        const t = String(sl.title || "").trim();
        if (t === String(s.subject || "").trim()) return true;
        return isCre && isCreativeSlotTitle(t);
      }).length;
      return {
        title: String(s.subject || "").trim(),
        isCreative: isCre,
        grades,
        defaultGrade,
        gradeSummary,
        placedCount,
      };
    });
  }, [schoolConfig?.curriculumSubjects, caSlots]);

  const [caTitle, setCaTitle] = useState("창의적 체험활동");
  const [caGrade, setCaGrade] = useState(0);
  const [caDay, setCaDay] = useState(5);
  const [caPeriod, setCaPeriod] = useState(6);
  const [assignMode, setAssignMode] = useState("HOMEROOM_BALANCED");
  const [syncToLoads, setSyncToLoads] = useState(true);
  const [classTeachers, setClassTeachers] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [eventHours, setEventHours] = useState(() => Number(schoolConfig?.creativeEventHours || 0));

  useEffect(() => {
    setEventHours(Number(schoolConfig?.creativeEventHours || 0));
  }, [schoolConfig?.creativeEventHours]);

  const updateSlots = (next) => {
    setCaSlots(next);
    setDirty(true);
  };

  const getClassNamesForGrade = (gradeVal) => {
    const grades = gradeVal <= 0 ? [1, 2, 3] : [gradeVal];
    const counts = schoolConfig?.gradeClassCounts || { 1: 2, 2: 2, 3: 2 };
    const out = [];
    grades.forEach((g) => {
      const cnt = Number(counts[g] || 0);
      for (let c = 1; c <= cnt; c += 1) {
        out.push(`${g}-${c}`);
      }
    });
    return out;
  };

  useEffect(() => {
    if (curriculumActivities.length > 0 && !caTitle) {
      setCaTitle(curriculumActivities[0].title);
      setCaGrade(curriculumActivities[0].defaultGrade);
    }
  }, [curriculumActivities, caTitle]);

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

  const handleApplyCA = async (nextSlots, nextEventHours = eventHours) => {
    setSaving(true);
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/creative-activities", user.id, {
        method: "POST",
        body: JSON.stringify({ slots: nextSlots, creativeEventHours: Number(nextEventHours || 0) }),
      });
      setCaSlots(nextSlots);
      setDirty(false);
      onNotify?.("일괄 동시·고정 편성 완료", `${res.appliedCount}개 학급 교시가 고정 반영되고 시수표에 합산되었습니다.`);
      onRefresh?.();
    } catch (err) {
      onNotify?.("창체 편성 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const assignModeLabel = (m) =>
    m === "HOMEROOM_BALANCED" ? "담임우선(평균이관)" : m === "LOW_LOAD" ? "시수적은교사" : m === "CUSTOM" ? "직접지정" : "무조건담임";

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <Sparkles size={15} color="#3b5bdb" /> 편제표 연동 창체·자유학기 일괄 동시 편성
          </h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            편제 시수(예: 창체 3h)는 통합 관리하고, 각 교시 시간표 표시명은 <b>동아리 · 자율·진로 · 자치·범교과</b> 등 학교 방식으로 수기 수정해 사용할 수 있습니다.
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {dirty && (
            <span className="badge badge-amber">수정됨 · 아래 반영 버튼을 눌러 저장하세요</span>
          )}
          {caSlots.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={saving}
              onClick={() => {
                if (!window.confirm(`등록된 동시 고정 슬롯 ${caSlots.length}건을 모두 비우시겠습니까?`)) return;
                updateSlots([]);
              }}
            >
              <Trash2 size={12} /> 슬롯 비우기
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-green"
            disabled={saving}
            style={dirty ? { boxShadow: "0 0 0 2px #f59e0b" } : undefined}
            onClick={() => handleApplyCA(caSlots)}
          >
            <CheckCircle2 size={13} /> {saving ? "반영 중..." : "정규 시간표 · 시수표에 일괄 반영"}
          </button>
        </div>
      </div>

      <CreativeSmartBanner
        caSlots={caSlots}
        cells={cells}
        teachers={teachers}
        schoolConfig={schoolConfig}
        eventHours={eventHours}
        onChangeEventHours={(h) => {
          setEventHours(h);
          setDirty(true);
        }}
        onApplyPreset={(presetSlots, presetEventHours, label) => {
          setEventHours(presetEventHours);
          updateSlots(presetSlots);
          onNotify?.("창체 스마트 프리셋 적용", `${label} 구성이 채워졌습니다. 요일·교시를 확인한 뒤 [일괄 반영]을 눌러 저장하세요.`);
        }}
      />

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>
          {curriculumActivities.length > 0 ? "우리 학교 편제 항목:" : "기본 활동 예시:"}
        </span>
        {curriculumActivities.length > 0
          ? curriculumActivities.map((act) => (
              <button
                key={act.title}
                type="button"
                className={`btn btn-sm ${caTitle === act.title ? "btn-primary" : ""}`}
                style={{ fontSize: 11.5, padding: "3px 9px", display: "inline-flex", alignItems: "center", gap: 5 }}
                onClick={() => {
                  setCaTitle(act.title);
                  setCaGrade(act.defaultGrade);
                }}
              >
                <span>{act.title}</span>
                <span style={{ fontSize: 10.5, opacity: 0.85 }}>({act.gradeSummary})</span>
                {act.placedCount > 0 && (
                  <span className="badge badge-green" style={{ padding: "0 5px", fontSize: 10 }}>
                    {act.placedCount}슬롯
                  </span>
                )}
              </button>
            ))
          : FALLBACK_TITLES.map((t) => (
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

      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontSize: 11.5, color: "#64748b" }}>창체 시간표 표시명 빠른 채우기:</span>
        {CREATIVE_SUB_LABELS.map((lbl) => (
          <button
            key={lbl}
            type="button"
            className={`btn btn-sm ${caTitle === lbl ? "btn-primary" : ""}`}
            style={{ fontSize: 11, padding: "2px 8px" }}
            onClick={() => setCaTitle(lbl)}
          >
            {lbl}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <input className="input" style={{ width: 175 }} value={caTitle} onChange={(e) => setCaTitle(e.target.value)} placeholder="시간표 표시명 (예: 동아리, 자율·진로)" />
        <select className="select" style={{ width: 112 }} value={caGrade} onChange={(e) => setCaGrade(Number(e.target.value))}>
          <option value={0}>전학년 동시</option>
          <option value={1}>1학년 전체</option>
          <option value={2}>2학년 전체</option>
          <option value={3}>3학년 전체</option>
        </select>
        <select className="select" style={{ width: 88 }} value={caDay} onChange={(e) => setCaDay(Number(e.target.value))}>
          {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{DAYS[d]}요일</option>)}
        </select>
        <select className="select" style={{ width: 84 }} value={caPeriod} onChange={(e) => setCaPeriod(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => <option key={p} value={p}>{p}교시</option>)}
        </select>
        <select className="select" style={{ width: 255 }} value={assignMode} onChange={(e) => setAssignMode(e.target.value)}>
          <option value="FROM_LOADS">1단계 시수표 배정 교사 우선 (이중배정 방지)</option>
          <option value="HOMEROOM_BALANCED">담임 우선 (평균 초과 시 자동 이관)</option>
          <option value="HOMEROOM">담임 우선 (무조건 담임)</option>
          <option value="LOW_LOAD">시수 적은 교사 자동 (비담임 우선)</option>
          <option value="CUSTOM">학급별 직접 지정</option>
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
            updateSlots([...caSlots, slot]);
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
        {caSlots.map((sl) => {
          const slotClasses = sl.assignMode === "CUSTOM" ? getClassNamesForGrade(Number(sl.grade || 0)) : [];
          return (
            <div key={sl.id} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "7px 10px", borderRadius: 10, background: "#f8faff", border: "1px solid #dbe4ff", fontSize: 12 }}>
              <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <input
                  className="input"
                  style={{ width: 140, padding: "2px 7px", fontSize: 12, fontWeight: 700, color: "#1e3a8a" }}
                  value={sl.title}
                  title="시간표에 표시될 이름을 수기로 수정할 수 있습니다 (예: 동아리, 자율·진로)"
                  onChange={(e) => updateSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, title: e.target.value } : x)))}
                />
                <select
                  className="select"
                  style={{ width: 92, padding: "2px 6px", fontSize: 11.5 }}
                  title="대상 학년 변경"
                  value={Number(sl.grade || 0)}
                  onChange={(e) => updateSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, grade: Number(e.target.value) } : x)))}
                >
                  <option value={0}>전학년 동시</option>
                  <option value={1}>1학년 전체</option>
                  <option value={2}>2학년 전체</option>
                  <option value={3}>3학년 전체</option>
                </select>
                <select
                  className="select"
                  style={{ width: 192, padding: "2px 6px", fontSize: 11.5 }}
                  title="담당 교사 배정 방식 변경"
                  value={sl.assignMode || "HOMEROOM"}
                  onChange={(e) => updateSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, assignMode: e.target.value } : x)))}
                >
                  <option value="FROM_LOADS">1단계 시수표 배정 교사 우선</option>
                  <option value="HOMEROOM_BALANCED">담임 우선 (평균 이관)</option>
                  <option value="HOMEROOM">무조건 담임</option>
                  <option value="LOW_LOAD">시수 적은 교사 (비담임 우선)</option>
                  <option value="CUSTOM">학급별 직접 지정</option>
                </select>
                <select
                  className="select"
                  style={{ width: 76, padding: "2px 6px", fontSize: 11.5 }}
                  title="외부강사·행사 일정에 맞춰 요일 변경"
                  value={sl.dayOfWeek}
                  onChange={(e) => updateSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, dayOfWeek: Number(e.target.value) } : x)))}
                >
                  {[1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{DAYS[d]}요일</option>)}
                </select>
                <select
                  className="select"
                  style={{ width: 76, padding: "2px 6px", fontSize: 11.5 }}
                  title="외부강사·행사 일정에 맞춰 교시 변경"
                  value={sl.period}
                  onChange={(e) => updateSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, period: Number(e.target.value) } : x)))}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((p) => <option key={p} value={p}>{p}교시</option>)}
                </select>
                <button
                  type="button"
                  className={`btn btn-sm ${sl.locked ? "" : "btn-primary"}`}
                  style={{ padding: "2px 8px", fontSize: 11 }}
                  title="잠금을 풀면 시간표에서 드래그로 자유롭게 이동할 수 있습니다"
                  onClick={() => updateSlots(caSlots.map((x) => (x.id === sl.id ? { ...x, locked: !x.locked } : x)))}
                >
                  {sl.locked ? <><Lock size={11} /> 고정됨</> : <><Unlock size={11} /> 이동가능</>}
                </button>
                <button type="button" style={{ border: "none", background: "none", cursor: "pointer", marginLeft: "auto" }} onClick={() => updateSlots(caSlots.filter((x) => x.id !== sl.id))}>
                  <Trash2 size={13} color="#e03131" />
                </button>
              </div>

              {sl.assignMode === "CUSTOM" && slotClasses.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(155px, 1fr))", gap: 6, padding: 8, borderRadius: 8, background: "#fff", border: "1px solid #e2e8f0" }}>
                  {slotClasses.map((cls) => (
                    <label key={cls} style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11, fontWeight: 700, color: "#334155" }}>
                      {cls}반 담당
                      <select
                        className="select"
                        style={{ padding: "3px 6px", fontSize: 11.5 }}
                        value={(sl.classTeachers && sl.classTeachers[cls]) || ""}
                        onChange={(e) =>
                          updateSlots(
                            caSlots.map((x) =>
                              x.id === sl.id
                                ? { ...x, classTeachers: { ...(x.classTeachers || {}), [cls]: e.target.value } }
                                : x
                            )
                          )
                        }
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
            </div>
          );
        })}
      </div>
    </div>
  );
}
