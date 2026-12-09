import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Clock, MapPin, PlusCircle, Repeat, Save, Users, X } from "lucide-react";
import { apiFetch, isFacultyTeacher } from "../../events/eventStore";
import {
  DEFAULT_BELL_PRESETS,
  HOLIDAY_KIND_LABELS,
  LINK_META,
  QUICK_LOCATIONS,
  WEEKDAY_SWAP_OPTIONS,
  formatLocalYMD,
} from "./calendarUtils";

function getDeptMembers(teachers, dept) {
  const clean = String(dept || "").trim();
  if (!clean) return [];
  return (teachers || [])
    .filter((t) => isFacultyTeacher(t) && (t.department === clean || (t.subDepartments || []).includes(clean)))
    .sort((a, b) => Number(Boolean(b.isDepartmentHead)) - Number(Boolean(a.isDepartmentHead)));
}

function pickDefaultManager(teachers, dept, user) {
  const members = getDeptMembers(teachers, dept);
  if (members.length === 0) return { managerId: "", managerName: "" };
  const selfInDept = members.find((m) => m.id === user?.id);
  const chosen = selfInDept || members[0];
  return { managerId: chosen.id, managerName: chosen.name };
}

const BLANK_FORM = (user, initialDate, teachers, schoolConfig) => {
  const faculty = (teachers || []).filter(isFacultyTeacher);
  const preferred = faculty.find((t) => t.id === user?.id) || faculty[0];
  const cfgDepts = (schoolConfig?.departments || []).map((d) => String(d || "").trim()).filter(Boolean);
  const defaultDept = String(preferred?.department || "").trim() || cfgDepts[0] || "교무기획부";
  const defaultMgr = pickDefaultManager(faculty, defaultDept, user);
  const today = initialDate || formatLocalYMD(new Date());
  return {
    id: "",
    title: "",
    department: defaultDept,
    managerId: defaultMgr.managerId,
    managerName: defaultMgr.managerName,
    eventDate: today,
    endDate: today,
    startPeriod: 5,
    endPeriod: 6,
    linkType: "CLASS_BLOCK",
    substituteWeekday: 1,
    compensatoryHolidayDate: "",
    holidayKind: "PUBLIC_HOLIDAY",
    location: "",
    bellPreset: "",
    bellOverride: [],
    targetGrades: [1],
    targetClassesText: "",
    targetAudience: "STUDENT",
    countsAsClass: true,
    leadTeachers: preferred ? [preferred.id] : [],
    recurrence: "NONE",
    recurrenceEnd: "",
    studentVisible: true,
    description: "",
  };
};

// CalendarEventForm은 다일·공휴일·단축수업 프리셋·복수학년/반·복수인솔·반복일정 등록 및 부서별 담당자 자동 연동을 제공합니다.
export default function CalendarEventForm({
  serverUrl,
  user,
  teachers,
  schoolConfig,
  bellPresets,
  editingEvent,
  initialDate,
  inModal = false,
  onSaved,
  onCancel,
  onNotify,
}) {
  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const schoolDepartments = useMemo(
    () => (schoolConfig?.departments || []).map((d) => String(d || "").trim()).filter(Boolean),
    [schoolConfig?.departments]
  );
  const presets = bellPresets?.length > 0 ? bellPresets : DEFAULT_BELL_PRESETS;
  const [form, setForm] = useState(() => BLANK_FORM(user, initialDate, teachers, schoolConfig));
  const [conflicts, setConflicts] = useState([]);
  const [saving, setSaving] = useState(false);

  const deptMembers = useMemo(() => getDeptMembers(facultyTeachers, form.department), [facultyTeachers, form.department]);

  useEffect(() => {
    if (editingEvent) {
      setForm({
        id: editingEvent.id || "",
        title: editingEvent.title || "",
        department: editingEvent.department || schoolDepartments[0] || "교무기획부",
        managerId: editingEvent.managerId || "",
        managerName: editingEvent.managerName || "",
        eventDate: editingEvent.eventDate || formatLocalYMD(new Date()),
        endDate: editingEvent.endDate || editingEvent.eventDate || formatLocalYMD(new Date()),
        startPeriod: Number(editingEvent.startPeriod ?? 0),
        endPeriod: Number(editingEvent.endPeriod ?? 0),
        linkType: editingEvent.linkType || "SIMPLE_NOTICE",
        substituteWeekday: Number(editingEvent.substituteWeekday || 1),
        compensatoryHolidayDate: Array.isArray(editingEvent.compensatoryHolidayDates) ? (editingEvent.compensatoryHolidayDates[0] || "") : "",
        holidayKind: editingEvent.holidayKind || "PUBLIC_HOLIDAY",
        location: editingEvent.location || "",
        bellPreset: editingEvent.bellPreset || "",
        bellOverride: Array.isArray(editingEvent.bellOverride) ? editingEvent.bellOverride : [],
        targetGrades: Array.isArray(editingEvent.targetGrades) ? editingEvent.targetGrades : [],
        targetClassesText: (editingEvent.targetClasses || []).join(", "),
        targetAudience: editingEvent.targetAudience === "FACULTY" ? "FACULTY" : "STUDENT",
        countsAsClass: editingEvent.countsAsClass !== false,
        leadTeachers: Array.isArray(editingEvent.leadTeachers) ? editingEvent.leadTeachers : [],
        recurrence: editingEvent.recurrence || "NONE",
        recurrenceEnd: editingEvent.recurrenceEnd || "",
        description: editingEvent.description || "",
        studentVisible: editingEvent.studentVisible !== false,
      });
    } else {
      setForm(BLANK_FORM(user, initialDate, teachers, schoolConfig));
    }
  }, [editingEvent, initialDate, teachers, user, schoolConfig, schoolDepartments]);

  const handleDepartmentChange = (nextDept) => {
    const nextMgr = pickDefaultManager(facultyTeachers, nextDept, user);
    setForm((prev) => ({
      ...prev,
      department: nextDept,
      managerId: nextMgr.managerId,
      managerName: nextMgr.managerName,
    }));
  };

  const parsedClasses = useMemo(
    () => form.targetClassesText.split(",").map((s) => s.trim()).filter(Boolean),
    [form.targetClassesText]
  );

  useEffect(() => {
    if (!form.eventDate) return undefined;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(serverUrl, "/api/calendar/conflicts", user.id, {
          method: "POST",
          body: JSON.stringify({
            id: form.id,
            title: form.title || "신규 행사",
            eventDate: form.eventDate,
            endDate: form.endDate || form.eventDate,
            startPeriod: form.linkType === "HOLIDAY" ? 0 : Number(form.startPeriod),
            endPeriod: form.linkType === "HOLIDAY" ? 0 : Number(form.endPeriod),
            linkType: form.linkType,
            location: form.location,
            targetGrades: form.targetGrades,
            targetClasses: parsedClasses,
          }),
        });
        setConflicts(Array.isArray(res) ? res : []);
      } catch {
        setConflicts([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [
    serverUrl, user.id, form.id, form.title, form.eventDate, form.endDate,
    form.startPeriod, form.endPeriod, form.linkType, form.location, form.targetGrades, parsedClasses,
  ]);

  const toggleGrade = (g) => {
    setForm((prev) => {
      const has = prev.targetGrades.includes(g);
      return { ...prev, targetGrades: has ? prev.targetGrades.filter((x) => x !== g) : [...prev.targetGrades, g].sort() };
    });
  };

  const toggleLeadTeacher = (id) => {
    setForm((prev) => {
      const has = prev.leadTeachers.includes(id);
      return { ...prev, leadTeachers: has ? prev.leadTeachers.filter((x) => x !== id) : [...prev.leadTeachers, id] };
    });
  };

  const applyPreset = (presetDef) => {
    setForm((prev) => ({
      ...prev,
      bellPreset: presetDef.key,
      bellOverride: presetDef.periods.map((p) => ({ ...p })),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const isEdit = Boolean(form.id);
      const payload = {
        id: form.id || undefined,
        title: form.title.trim(),
        department: form.department.trim() || "교무기획부",
        managerId: form.managerId || "",
        managerName: form.managerName || "",
        eventDate: form.eventDate,
        endDate: form.endDate && form.endDate >= form.eventDate ? form.endDate : form.eventDate,
        startPeriod: form.linkType === "HOLIDAY" || form.linkType === "DAY_SWAP" ? 0 : Number(form.startPeriod),
        endPeriod: form.linkType === "HOLIDAY" || form.linkType === "DAY_SWAP" ? 0 : Number(form.endPeriod),
        linkType: form.linkType,
        substituteWeekday: form.linkType === "DAY_SWAP" ? Number(form.substituteWeekday) || 1 : 0,
        compensatoryHolidayDates: form.linkType !== "HOLIDAY" && form.compensatoryHolidayDate ? [form.compensatoryHolidayDate] : [],
        holidayKind: form.linkType === "HOLIDAY" ? form.holidayKind : "",
        location: form.location.trim(),
        bellPreset: form.linkType === "BELL_CHANGE" ? form.bellPreset : "",
        bellOverride: form.linkType === "BELL_CHANGE" ? form.bellOverride : [],
        targetGrades: form.targetAudience === "FACULTY" ? [] : ((form.linkType === "HOLIDAY" || form.linkType === "DAY_SWAP") && form.targetGrades.length === 0 && parsedClasses.length === 0 ? [1, 2, 3] : form.targetGrades),
        targetClasses: form.targetAudience === "FACULTY" ? [] : parsedClasses,
        targetAudience: form.targetAudience || "STUDENT",
        countsAsClass: form.linkType === "CLASS_BLOCK" ? Boolean(form.countsAsClass) : true,
        leadTeachers: form.leadTeachers,
        recurrence: isEdit ? "NONE" : form.recurrence,
        recurrenceEnd: isEdit || form.recurrence === "NONE" ? "" : form.recurrenceEnd,
        studentVisible: (form.linkType === "TEACHER_TRIP" || form.targetAudience === "FACULTY") ? false : Boolean(form.studentVisible),
        description: form.description.trim() || `${form.department.trim() || "교무기획부"} 등록 행사`,
      };
      await apiFetch(serverUrl, "/api/calendar/events", user.id, {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      onNotify(isEdit ? "행사 수정 완료" : "행사 등록 완료", isEdit ? "변경 사항이 반영되었습니다." : "승인 대기함에 등록되었습니다.");
      onSaved?.();
    } catch (err) {
      onNotify(form.id ? "행사 수정 실패" : "행사 등록 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={inModal ? "no-print" : "card no-print"}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 15.5 }}>{form.id ? "학사 행사 수정" : "새 학사 행사 · 회의 · 휴업일 등록"}</h3>
        <button type="button" className="btn btn-sm" onClick={onCancel}><X size={14} /> 닫기</button>
      </div>
      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="surface-flat" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "6px 10px" }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>창체·범교과 주제 빠른 채우기:</span>
          {[
            { title: "학급자치활동", dept: "생활인권부" },
            { title: "학교폭력예방교육(범교과)", dept: "생활인권부" },
            { title: "진로탐색활동", dept: "진로진학부" },
            { title: "봉사·환경정화활동", dept: "창의체험부" },
            { title: "안전·성교육(범교과)", dept: "안전생활부" },
          ].map((preset) => (
            <button
              key={preset.title}
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11.5, padding: "3px 8px" }}
              onClick={() => setForm((p) => ({ ...p, title: preset.title, department: preset.dept, linkType: "SIMPLE_NOTICE", targetGrades: [1, 2, 3] }))}
            >
              + {preset.title}
            </button>
          ))}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 10 }}>
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="행사명 (예: 1학년 현장체험학습)" required />
          <div>
            <input
              className="input"
              list="kkomi-school-departments"
              value={form.department}
              onChange={(e) => handleDepartmentChange(e.target.value)}
              placeholder="주관 부서 선택 또는 입력"
            />
            <datalist id="kkomi-school-departments">
              {schoolDepartments.map((d) => <option key={d} value={d} />)}
            </datalist>
          </div>
          <select
            className="select"
            value={form.managerId}
            onChange={(e) => {
              const found = facultyTeachers.find((t) => t.id === e.target.value);
              setForm((p) => ({ ...p, managerId: e.target.value, managerName: found?.name || "" }));
            }}
            title="주관 부서 담당자"
          >
            <option value="">{deptMembers.length > 0 ? "부서 담당자 선택" : "담당자 미지정 (5단계 부서 배치 연동)"}</option>
            {deptMembers.length > 0 && (
              <optgroup label={`${form.department} 소속 교직원`}>
                {deptMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}{m.isDepartmentHead ? " (부장)" : ""} · {m.subject || m.position}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="전체 교직원">
              {facultyTeachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}{t.department ? ` (${t.department})` : ""}
                </option>
              ))}
            </optgroup>
          </select>
          <input className="input" type="date" value={form.eventDate} onChange={(e) => setForm((p) => ({ ...p, eventDate: e.target.value, endDate: p.endDate < e.target.value ? e.target.value : p.endDate }))} title="시작 일자" />
          <input className="input" type="date" value={form.endDate} min={form.eventDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} title="종료 일자(다일 연속 행사)" />
          <select className="select" value={form.linkType} onChange={(e) => setForm({ ...form, linkType: e.target.value })}>
            {Object.entries(LINK_META).map(([k, m]) => <option key={k} value={k}>[{m.label}]</option>)}
          </select>
          {form.linkType === "HOLIDAY" ? (
            <select className="select" value={form.holidayKind} onChange={(e) => setForm({ ...form, holidayKind: e.target.value })}>
              {Object.entries(HOLIDAY_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          ) : form.linkType === "DAY_SWAP" ? (
            <select className="select" value={form.substituteWeekday} onChange={(e) => setForm({ ...form, substituteWeekday: Number(e.target.value) })} title="대체 적용할 요일 시간표">
              {WEEKDAY_SWAP_OPTIONS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
            </select>
          ) : (
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input className="input" type="number" min={0} max={7} value={form.startPeriod} onChange={(e) => setForm({ ...form, startPeriod: e.target.value })} title="시작 교시(0=종일)" />
              <input className="input" type="number" min={0} max={7} value={form.endPeriod} onChange={(e) => setForm({ ...form, endPeriod: e.target.value })} title="종료 교시" />
              <button type="button" className="btn btn-sm" onClick={() => setForm((p) => ({ ...p, startPeriod: 0, endPeriod: 0 }))}>종일</button>
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center", fontSize: 12.5 }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <span className="badge badge-gray">대상</span>
            <button
              type="button"
              className={`btn btn-sm ${form.targetAudience === "FACULTY" ? "btn-primary" : ""}`}
              onClick={() => setForm((p) => (p.targetAudience === "FACULTY"
                ? { ...p, targetAudience: "STUDENT", targetGrades: [1, 2, 3], studentVisible: true }
                : { ...p, targetAudience: "FACULTY", targetGrades: [], targetClassesText: "", studentVisible: false, linkType: p.linkType === "CLASS_BLOCK" ? "SIMPLE_NOTICE" : p.linkType }))}
            >
              교직원(회의·연수)
            </button>
            <button type="button" className={`btn btn-sm ${form.targetAudience !== "FACULTY" && form.targetGrades.length === 3 ? "btn-primary" : ""}`} onClick={() => setForm((p) => ({ ...p, targetAudience: "STUDENT", targetGrades: p.targetGrades.length === 3 ? [] : [1, 2, 3] }))}>전교(1·2·3학년)</button>
            {[1, 2, 3].map((g) => (
              <button key={g} type="button" className={`btn btn-sm ${form.targetAudience !== "FACULTY" && form.targetGrades.includes(g) ? "btn-primary" : ""}`} onClick={() => { setForm((p) => ({ ...p, targetAudience: "STUDENT" })); toggleGrade(g); }}>{g}학년</button>
            ))}
            {form.targetAudience !== "FACULTY" && (
              <input className="input" style={{ width: 150 }} value={form.targetClassesText} onChange={(e) => setForm({ ...form, targetAudience: "STUDENT", targetClassesText: e.target.value })} placeholder="특정 반 (예: 1-1, 1-2)" />
            )}
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <span className="badge badge-gray"><MapPin size={12} /> 장소</span>
            <input className="input" style={{ width: 140 }} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="행사 장소 입력" />
            {QUICK_LOCATIONS.map((loc) => (
              <button key={loc} type="button" className={`btn btn-sm ${form.location === loc ? "btn-primary" : ""}`} onClick={() => setForm({ ...form, location: form.location === loc ? "" : loc })}>{loc}</button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <span className="badge badge-blue"><Users size={12} /> 인솔교사 {form.leadTeachers.length}명</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, maxHeight: 74, overflowY: "auto" }}>
            {facultyTeachers.map((t) => {
              const active = form.leadTeachers.includes(t.id);
              return (
                <button key={t.id} type="button" className={`btn btn-sm ${active ? "btn-primary" : ""}`} onClick={() => toggleLeadTeacher(t.id)}>
                  {t.name} ({t.subject})
                </button>
              );
            })}
          </div>
        </div>

        {form.linkType === "CLASS_BLOCK" && (
          <label className="surface-flat" style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 10px", fontSize: 12.5, cursor: "pointer" }}>
            <input type="checkbox" checked={Boolean(form.countsAsClass)} onChange={(e) => setForm({ ...form, countsAsClass: e.target.checked })} />
            <b>교과수업 이수 인정 (결손·보충 제외)</b>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>
              {form.countsAsClass ? "정규 행사 시간을 수업 이수로 인정해 미보충 부채를 만들지 않습니다." : "체크 해제 시 해당 교시가 결손·미보충 부채로 추적됩니다."}
            </span>
          </label>
        )}

        {form.linkType === "HOLIDAY" && (
          <div style={{ padding: "8px 12px", borderRadius: 8, background: "var(--red-soft)", color: "#991b1b", fontSize: 12.5 }}>
            공휴일·재량휴업일은 확정 시 해당 주간 시간표를 휴업 처리하고 학기 필수 시수 원장에서 자동 차감하며 교사 결강 부채를 만들지 않습니다.
          </div>
        )}

        {form.linkType === "DAY_SWAP" && (
          <div style={{ padding: "8px 12px", borderRadius: 8, background: "var(--primary-soft)", color: "#1e3a8a", fontSize: 12.5 }}>
            요일째 시간표 대체는 확정 시 해당 날짜의 원래 요일 수업을 선택한 요일 시간표로 통째로 치환하고, 학기 시수 원장에 원래 요일 차감·대체 요일 가산을 자동 반영합니다.
          </div>
        )}

        {!form.id && form.linkType !== "HOLIDAY" && (
          <div className="surface-flat" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "7px 10px" }}>
            <span className="badge badge-amber">연동 대체 재량휴업일 (선택)</span>
            <input
              className="input"
              style={{ width: 155, padding: "4px 8px", fontSize: 12 }}
              type="date"
              value={form.compensatoryHolidayDate}
              onChange={(e) => setForm({ ...form, compensatoryHolidayDate: e.target.value })}
              title="주말(토·일) 체험학습 등에 따른 평일 대체 재량휴업일"
            />
            {form.compensatoryHolidayDate && (
              <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, compensatoryHolidayDate: "" })}>지우기</button>
            )}
            <span style={{ fontSize: 11.5, color: "#64748b" }}>
              토·일 체험학습 시 월/화요일 등을 지정하면 대체 재량휴업일이 자동 동반 생성·확정됩니다.
            </span>
          </div>
        )}

        {form.linkType === "BELL_CHANGE" && (
          <div style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 10, background: "var(--surface-alt)" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
              <span className="badge badge-amber"><Clock size={12} /> 단축수업 프리셋</span>
              {presets.map((p) => (
                <button key={p.key} type="button" className={`btn btn-sm ${form.bellPreset === p.key ? "btn-primary" : ""}`} onClick={() => applyPreset(p)}>
                  {p.name}
                </button>
              ))}
            </div>
            {form.bellOverride.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 6 }}>
                {form.bellOverride.map((bp, idx) => (
                  <div key={bp.period} style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 12 }}>
                    <span className="badge badge-gray">{bp.label || `${bp.period}교시`}</span>
                    <input className="input" style={{ padding: "4px 6px", fontSize: 12 }} value={bp.startTime} onChange={(e) => setForm((prev) => ({ ...prev, bellPreset: "CUSTOM", bellOverride: prev.bellOverride.map((item, i) => (i === idx ? { ...item, startTime: e.target.value } : item)) }))} />
                    <span>~</span>
                    <input className="input" style={{ padding: "4px 6px", fontSize: 12 }} value={bp.endTime} onChange={(e) => setForm((prev) => ({ ...prev, bellPreset: "CUSTOM", bellOverride: prev.bellOverride.map((item, i) => (i === idx ? { ...item, endTime: e.target.value } : item)) }))} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!form.id && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className="badge badge-gray"><Repeat size={12} /> 반복 일정</span>
            <select className="select" style={{ width: 150 }} value={form.recurrence} onChange={(e) => setForm({ ...form, recurrence: e.target.value })}>
              <option value="NONE">반복 안 함</option>
              <option value="WEEKLY">매주 반복</option>
              <option value="MONTHLY">매월 반복</option>
            </select>
            {form.recurrence !== "NONE" && (
              <input className="input" style={{ width: 165 }} type="date" min={form.eventDate} value={form.recurrenceEnd} onChange={(e) => setForm({ ...form, recurrenceEnd: e.target.value })} required title="반복 종료일" />
            )}
          </div>
        )}

        {conflicts.length > 0 && (
          <div style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid #fca5a5", background: "#fef2f2", color: "#991b1b", display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13 }}>
              <AlertTriangle size={15} /> 충돌 경고 <span className="badge badge-red">{conflicts.length}건</span>
            </div>
            {conflicts.map((c, idx) => (
              <div key={`${c.eventId}-${c.type}-${idx}`} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12.5 }}>
                <span className="badge badge-red">{c.type === "LOCATION" ? "장소 중복" : "학년·교시 충돌"}</span>
                <span>{c.message}</span>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: (form.linkType === "TEACHER_TRIP" || form.targetAudience === "FACULTY") ? "#94a3b8" : "#1e293b", cursor: (form.linkType === "TEACHER_TRIP" || form.targetAudience === "FACULTY") ? "not-allowed" : "pointer" }}>
            <input
              type="checkbox"
              disabled={form.linkType === "TEACHER_TRIP" || form.targetAudience === "FACULTY"}
              checked={form.linkType !== "TEACHER_TRIP" && form.targetAudience !== "FACULTY" && Boolean(form.studentVisible)}
              onChange={(e) => setForm({ ...form, studentVisible: e.target.checked })}
            />
            학생 교실보드에 공개
            <span style={{ fontSize: 11.5, fontWeight: 400, color: "#64748b" }}>
              {form.targetAudience === "FACULTY" ? "(교직원 행사는 자동 비공개)" : form.linkType === "TEACHER_TRIP" ? "(교사 근무상황은 자동 비공개)" : "(내부 행사는 체크 해제)"}
            </span>
          </label>
          <div style={{ display: "flex", gap: 8, flex: 1, minWidth: 260, justifyContent: "flex-end" }}>
            <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="비고 / 공문 안내 내용(선택)" />
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {form.id ? <Save size={15} /> : <PlusCircle size={15} />}
              {form.id ? "수정 저장" : "행사 등록 요청"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
