import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Calendar, Clock, MapPin, Shield, User, X } from "lucide-react";
import { getTeacherTypeMeta } from "../../events/eventStore";
import { effectiveItinerantType } from "../../features/admin-remote/TeacherItinerantField";

const EVENT_NAME = "kkomi:open-teacher-profile";
const DAY_NAMES = ["", "월", "화", "수", "목", "금"];
const ITINERANT_LABEL = { NONE: "", OUTGOING: "순회 나감", INCOMING: "순회 오심" };

export function openTeacherProfile(teacherOrId) {
  if (!teacherOrId || typeof window === "undefined") return;
  const detail = typeof teacherOrId === "string"
    ? { teacherId: teacherOrId }
    : { teacherId: teacherOrId.id || teacherOrId.teacherId || "", teacherName: teacherOrId.name || teacherOrId.teacherName || "" };
  if (!detail.teacherId && !detail.teacherName) return;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail }));
}

export function TeacherNameTrigger({ teacher, teacherId, name, children, style, title }) {
  const label = children || name || teacher?.name || "";
  if (!label) return null;
  return (
    <button
      type="button"
      title={title || `${name || teacher?.name || ""} 선생님 정보 및 시간표 보기`}
      onClick={(e) => {
        e.stopPropagation();
        openTeacherProfile(teacher || { teacherId, teacherName: name });
      }}
      style={{
        background: "none",
        border: 0,
        padding: 0,
        margin: 0,
        font: "inherit",
        fontWeight: 700,
        color: "inherit",
        cursor: "pointer",
        textDecoration: "underline",
        textDecorationStyle: "dotted",
        textUnderlineOffset: 3,
        ...style,
      }}
    >
      {label}
    </button>
  );
}

// 교사 정보(순회·과목·담임·보직·실적)와 주간 시간표를 한눈에 표시하는 전역 모달입니다.
export default function TeacherProfileModal({ teachers = [], cells = [], onNavigate }) {
  const [target, setTarget] = useState(null);

  useEffect(() => {
    const onOpen = (e) => setTarget(e.detail || null);
    window.addEventListener(EVENT_NAME, onOpen);
    return () => window.removeEventListener(EVENT_NAME, onOpen);
  }, []);

  const teacher = useMemo(() => {
    if (!target) return null;
    if (target.teacherId) {
      const byId = teachers.find((t) => t.id === target.teacherId);
      if (byId) return byId;
    }
    if (target.teacherName) {
      return teachers.find((t) => t.name === target.teacherName) || null;
    }
    return null;
  }, [target, teachers]);

  const schedule = useMemo(() => {
    if (!teacher) return { grid: {}, dayCount: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, total: 0, maxPeriod: 7, streak3: 0, streak4: 0 };
    const grid = {};
    const dayCount = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let total = 0;
    let maxPeriod = 7;
    (cells || []).forEach((c) => {
      const isMine = c.teacherId === teacher.id || c.coTeacherId === teacher.id || (c.coTeacherIds || []).includes(teacher.id);
      if (!isMine || c.dayOfWeek < 1 || c.dayOfWeek > 5 || c.period < 1) return;
      if (c.period > maxPeriod) maxPeriod = c.period;
      const key = `${c.dayOfWeek}-${c.period}`;
      if (!grid[key]) grid[key] = [];
      grid[key].push(c);
      dayCount[c.dayOfWeek] += 1;
      total += 1;
    });
    let streak3 = 0;
    let streak4 = 0;
    for (let d = 1; d <= 5; d += 1) {
      let run = 0;
      for (let p = 1; p <= maxPeriod + 1; p += 1) {
        if (p === 5) {
          if (run >= 4) streak4 += 1;
          else if (run === 3) streak3 += 1;
          run = 0;
        }
        if (p <= maxPeriod && grid[`${d}-${p}`]?.length) run += 1;
        else {
          if (run >= 4) streak4 += 1;
          else if (run === 3) streak3 += 1;
          run = 0;
        }
      }
    }
    return { grid, dayCount, total, maxPeriod, streak3, streak4 };
  }, [teacher, cells]);

  if (!teacher) return null;

  const typeMeta = getTeacherTypeMeta(teacher.teacherType);
  const itType = effectiveItinerantType(teacher);
  const itDays = (teacher.itinerantDays || []).filter((d) => d >= 1 && d <= 5).sort((a, b) => a - b);
  const periods = Array.from({ length: schedule.maxPeriod }, (_, i) => i + 1);

  return (
    <Dialog.Root open={Boolean(teacher)} onOpenChange={(open) => !open && setTarget(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ maxWidth: 820, width: "94vw", maxHeight: "90vh", overflowY: "auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 12 }}>
            <div>
              <Dialog.Title style={{ margin: 0, fontSize: 18, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <User size={18} color="#2563eb" />
                <span>{teacher.name} 선생님</span>
                <span className="badge badge-blue">{teacher.subject || "교과 미지정"}</span>
                {teacher.position && <span className="badge badge-gray">{teacher.position}</span>}
                <span className="badge badge-green">{typeMeta.label}</span>
              </Dialog.Title>
              <Dialog.Description style={{ margin: "4px 0 0", fontSize: 12.5, color: "#64748b" }}>
                시스템에 등록된 교사 정보와 정규 주간 시간표입니다. (오전 1~4교시 · 오후 5~{schedule.maxPeriod}교시 분리 집계)
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기"><X size={15} /></button>
            </Dialog.Close>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
              <Clock size={12} /> 주당 {schedule.total}시간
            </span>
            {teacher.homeroomClass && <span className="badge badge-green">담임 {teacher.homeroomClass}반</span>}
            {teacher.isDepartmentHead && <span className="badge badge-amber">업무부장</span>}
            {teacher.isSubjectHead && <span className="badge badge-amber">교과부장</span>}
            {teacher.department && <span className="badge badge-gray">{teacher.department}</span>}
            {teacher.defaultRoom && <span className="badge badge-gray"><MapPin size={11} /> {teacher.defaultRoom}</span>}
            {(teacher.subSubjects || []).length > 0 && (
              <span className="badge badge-blue">겸임: {teacher.subSubjects.join(", ")}</span>
            )}
            {itType !== "NONE" && (
              <span className="badge badge-amber">
                {ITINERANT_LABEL[itType]}
                {itDays.length > 0 ? ` (${itDays.map((d) => DAY_NAMES[d]).join("·")} 출강)` : ""}
                {Number(teacher.itinerantExternalHours || 0) > 0 ? ` · 외부 ${teacher.itinerantExternalHours}h` : ""}
              </span>
            )}
            {schedule.streak4 > 0 && <span className="badge badge-red">4연강+ {schedule.streak4}회</span>}
            {schedule.streak3 > 0 && <span className="badge badge-amber">3연강 {schedule.streak3}회</span>}
            {teacher.transferDate && <span className="badge badge-gray"><Calendar size={11} /> 전입 {teacher.transferDate}</span>}
            {teacher.internalExamExempt && <span className="badge badge-gray"><Shield size={11} /> 감독면제({teacher.internalExamExemptReason || "지정"})</span>}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, marginBottom: 14, fontSize: 12 }}>
            <div style={{ padding: "8px 10px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ color: "#64748b" }}>결보강 누적</div>
              <b style={{ fontSize: 15, fontVariantNumeric: "tabular-nums" }}>{Number(teacher.substitutionCount || 0)}회</b>
            </div>
            <div style={{ padding: "8px 10px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ color: "#64748b" }}>교내 시험감독</div>
              <b style={{ fontSize: 15, fontVariantNumeric: "tabular-nums" }}>{Number(teacher.internalExamCount || 0)}회</b>
            </div>
            <div style={{ padding: "8px 10px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ color: "#64748b" }}>외부 시험감독</div>
              <b style={{ fontSize: 15, fontVariantNumeric: "tabular-nums" }}>{Number(teacher.externalExamCount || 0)}회</b>
            </div>
            <div style={{ padding: "8px 10px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ color: "#64748b" }}>연락처</div>
              <b style={{ fontSize: 13 }}>{teacher.phone || "미등록"}</b>
            </div>
          </div>

          <div className="table-wrap">
            <table className="table table-compact" style={{ fontSize: 12, textAlign: "center" }}>
              <thead>
                <tr>
                  <th style={{ width: 64 }}>교시</th>
                  {[1, 2, 3, 4, 5].map((d) => (
                    <th key={d}>
                      {DAY_NAMES[d]}요일 <span style={{ fontWeight: 500, color: "#64748b" }}>({schedule.dayCount[d]}h)</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periods.map((p) => (
                  <React.Fragment key={p}>
                    {p === 5 && (
                      <tr>
                        <td colSpan={6} style={{ background: "#fffbeb", color: "#b45309", fontWeight: 700, fontSize: 11, padding: "4px 0" }}>
                          점심시간 (오전·오후 연강 분리)
                        </td>
                      </tr>
                    )}
                    <tr>
                      <td style={{ fontWeight: 700, background: "#f8fafc" }}>{p}교시</td>
                      {[1, 2, 3, 4, 5].map((d) => {
                        const list = schedule.grid[`${d}-${p}`] || [];
                        return (
                          <td key={d} style={{ padding: "6px 4px", background: list.length > 0 ? "#ffffff" : "#fafafa", color: list.length > 0 ? "#0f172a" : "#cbd5e1" }}>
                            {list.length === 0 ? "공강" : list.map((c) => (
                              <div key={c.id} style={{ lineHeight: 1.3 }}>
                                <b>{c.className}</b>
                                <div style={{ fontSize: 11, color: "#475569" }}>{c.shortSubject || c.subject}</div>
                              </div>
                            ))}
                          </td>
                        );
                      })}
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
            {onNavigate && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => { setTarget(null); onNavigate("timetable"); }}>
                결보강·시간표 화면으로 이동
              </button>
            )}
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm">닫기</button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
