import React, { useState } from "react";
import { ChevronDown, ChevronUp, RefreshCw, Sliders, UserPlus, Users } from "lucide-react";
import { effectiveItinerantType } from "../admin-remote/TeacherItinerantField";
import { GRADE_PREF_OPTIONS, TEACHER_PALETTE } from "./expertLoadEngine";
import ExpertTeacherInviteBar from "./ExpertTeacherInviteBar";
import ExpertLoadPrinciplesCard from "./ExpertLoadPrinciplesCard";

// ExpertSettingsDrawer는 기준시수·교사조건·배정원칙·타교과초빙 4개 세부 설정을
// 평소에는 1줄 요약 바로 접어두고 필요할 때만 펼쳐서 편집할 수 있게 정리합니다.
export default function ExpertSettingsDrawer({
  selectedSubject,
  matchedCurrItem,
  onSyncCurriculum,
  gradeConfigs,
  setGradeConfigs,
  totalSubjectHrs,
  extraDuties,
  setExtraDuties,
  teachersConfig,
  teacherPaletteMap,
  updateTeacherRule,
  principles,
  setPrinciples,
  onApplyDualSplit,
  includeAssignedExtra,
  setIncludeAssignedExtra,
  includeAllTeachers,
  setIncludeAllTeachers,
  isAdmin,
  allTeachers,
  primaryMatchedIds,
  invitedIds,
  onToggleInvite,
  simultaneousGroup,
  onChangeSimGroup,
}) {
  const [openKey, setOpenKey] = useState("");
  const toggle = (k) => setOpenKey((prev) => (prev === k ? "" : k));

  const gradeSummary = gradeConfigs
    .filter((g) => g.classCount > 0 && g.hoursPerClass > 0)
    .map((g) => `${g.grade}학 ${g.hoursPerClass}h`)
    .join("·") || "미설정";

  return (
    <div className="no-print" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div
        style={{
          display: "flex",
          gap: 7,
          flexWrap: "wrap",
          alignItems: "center",
          padding: "9px 13px",
          borderRadius: 15,
          background: "var(--surface-alt)",
          border: "1.5px dashed var(--border-strong)",
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>
          {selectedSubject}과 세부 설정 (필요할 때만 열기):
        </span>

        <button type="button" className={`btn btn-sm ${openKey === "hours" ? "btn-primary" : ""}`} onClick={() => toggle("hours")}>
          <Sliders size={12} /> 기준시수 ({gradeSummary} · 총 {totalSubjectHrs}h)
          {openKey === "hours" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>

        <button type="button" className={`btn btn-sm ${openKey === "teachers" ? "btn-primary" : ""}`} onClick={() => toggle("teachers")}>
          <Users size={12} /> 교사 조건·희망학년 ({teachersConfig.length}명)
          {openKey === "teachers" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>

        <button type="button" className={`btn btn-sm ${openKey === "principles" ? "btn-primary" : ""}`} onClick={() => toggle("principles")}>
          배정 원칙·2인 분담
          {openKey === "principles" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>

        {isAdmin && (
          <button type="button" className={`btn btn-sm ${openKey === "invite" ? "btn-primary" : ""}`} onClick={() => toggle("invite")}>
            <UserPlus size={12} /> 타교과 초빙·동시수업
            {(invitedIds.length > 0 || simultaneousGroup) && (
              <span className="badge badge-blue" style={{ padding: "1px 6px", fontSize: 10.5 }}>
                {invitedIds.length + (simultaneousGroup ? 1 : 0)}
              </span>
            )}
            {openKey === "invite" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}

        <label style={{ marginLeft: "auto", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "#0c855a", fontWeight: 700 }}>
          <input type="checkbox" checked={includeAssignedExtra} onChange={(e) => setIncludeAssignedExtra(e.target.checked)} />
          기배정 비교과 자동 합산
        </label>
        {isAdmin && (
          <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "var(--muted)", fontWeight: 600 }}>
            <input type="checkbox" checked={includeAllTeachers} onChange={(e) => setIncludeAllTeachers(e.target.checked)} />
            전 교원 후보
          </label>
        )}
      </div>

      {openKey === "hours" && (
        <div className="card" style={{ padding: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
            <b style={{ fontSize: 13.5 }}>학교·과목 기준시수 ({totalSubjectHrs}시간)</b>
            {matchedCurrItem && (
              <button type="button" className="btn btn-sm" onClick={onSyncCurriculum}>
                <RefreshCw size={12} /> 편제표 다시 불러오기
              </button>
            )}
          </div>
          <div className="table-wrap">
            <table className="table table-compact" style={{ fontSize: 12.5 }}>
              <thead>
                <tr><th>학년</th><th>개설과목</th><th>학급수</th><th>반당시수</th><th>출제최소</th><th>합계</th></tr>
              </thead>
              <tbody>
                {gradeConfigs.map((g, idx) => (
                  <tr key={g.grade}>
                    <td><b>{g.gradeName}</b></td>
                    <td><input className="input" style={{ padding: "4px 6px", width: 96 }} value={g.subject} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, subject: e.target.value } : r)))} /></td>
                    <td><input className="input" type="number" min={0} max={20} style={{ padding: "4px 6px", width: 58, textAlign: "center" }} value={g.classCount} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, classCount: Number(e.target.value) || 0 } : r)))} /></td>
                    <td><input className="input" type="number" min={0} max={10} style={{ padding: "4px 6px", width: 58, textAlign: "center" }} value={g.hoursPerClass} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, hoursPerClass: Number(e.target.value) || 0 } : r)))} /></td>
                    <td><input className="input" type="number" min={0} max={5} style={{ padding: "4px 6px", width: 54, textAlign: "center" }} value={g.examMinHours} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, examMinHours: Number(e.target.value) || 0 } : r)))} /></td>
                    <td style={{ fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{g.classCount * g.hoursPerClass}h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 10 }}>
            <span style={{ fontSize: 11.5, color: "var(--muted)", width: "100%" }}>남는 시수 보충 배정 (시수 적은 교사 우선):</span>
            {["창체(자율)", "스포츠클럽", "동아리", "창체(진로)", "자유학기(주제선택)", "자유학기(진로탐색)"].map((title) => (
              <button key={title} type="button" className="btn btn-sm" style={{ fontSize: 11.5 }} onClick={() => setExtraDuties((prev) => [...prev, { id: `ex-${Date.now()}-${Math.random()}`, title, grade: 1, hours: 2 }])}>
                + {title}
              </button>
            ))}
          </div>
          {extraDuties.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
              {extraDuties.map((d) => (
                <span key={d.id} className="badge badge-gray" style={{ gap: 4 }}>
                  {d.title}
                  <select style={{ fontSize: 11 }} value={d.grade || 1} onChange={(e) => setExtraDuties((p) => p.map((x) => (x.id === d.id ? { ...x, grade: Number(e.target.value) } : x)))}>
                    {[1, 2, 3].map((g) => <option key={g} value={g}>{g}학</option>)}
                  </select>
                  <input type="number" min={1} max={10} style={{ width: 34, fontSize: 11, textAlign: "center" }} value={d.hours} onChange={(e) => setExtraDuties((p) => p.map((x) => (x.id === d.id ? { ...x, hours: Number(e.target.value) || 0 } : x)))} />시간
                  <button type="button" style={{ border: "none", background: "none", cursor: "pointer", color: "#e03131", fontWeight: 800 }} onClick={() => setExtraDuties((p) => p.filter((x) => x.id !== d.id))}>×</button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {openKey === "teachers" && (
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 10 }}>교사 조건 · 순회 · 희망 학년</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 8 }}>
            {teachersConfig.map((t) => {
              const pal = teacherPaletteMap[t.id] || TEACHER_PALETTE[0];
              const itType = effectiveItinerantType(t);
              return (
                <div key={t.id} style={{ padding: 10, borderRadius: 12, border: `1.5px solid ${pal.border}`, background: "#fff", fontSize: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 6 }}>
                    <b style={{ color: pal.text }}>{t.name} <span style={{ fontWeight: 500, color: "var(--muted)" }}>({t.homeroomClass ? `${t.homeroomClass}담임` : t.position})</span></b>
                    {itType === "OUTGOING" && <span className="badge badge-amber">순회나감 {t.itinerantExternalHours}h</span>}
                    {itType === "INCOMING" && <span className="badge badge-blue">순회오심</span>}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                    {itType === "INCOMING" ? (
                      <label>본교시수 <input type="number" className="input" style={{ width: 46, padding: "2px 4px", fontSize: 11.5, textAlign: "center" }} value={t.incomingTargetHours || 0} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, incomingTargetHours: Number(e.target.value) || 0 }))} /></label>
                    ) : (
                      <>
                        <label>담임배려 <input type="number" className="input" style={{ width: 44, padding: "2px 4px", fontSize: 11.5, textAlign: "center" }} value={t.homeroomCare} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, homeroomCare: Number(e.target.value) || 0 }))} /></label>
                        <label>보직·부장 <input type="number" className="input" style={{ width: 44, padding: "2px 4px", fontSize: 11.5, textAlign: "center" }} value={t.positionCare} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, positionCare: Number(e.target.value) || 0 }))} /></label>
                        {itType === "OUTGOING" && (
                          <label>타교순회 <input type="number" className="input" style={{ width: 44, padding: "2px 4px", fontSize: 11.5, textAlign: "center" }} value={t.itinerantExternalHours} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, itinerantExternalHours: Number(e.target.value) || 0 }))} /></label>
                        )}
                      </>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
                    {[1, 2, 3].map((g) => (
                      <select
                        key={g}
                        className="select"
                        style={{ padding: "3px 4px", fontSize: 11 }}
                        value={t.gradePrefs?.[g] || "OK"}
                        onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, gradePrefs: { ...(r.gradePrefs || { 1: "OK", 2: "OK", 3: "OK" }), [g]: e.target.value } }))}
                      >
                        {GRADE_PREF_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{g}학:{opt.label}</option>)}
                      </select>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {openKey === "principles" && (
        <ExpertLoadPrinciplesCard
          principles={principles}
          setPrinciples={setPrinciples}
          teachersConfig={teachersConfig}
          gradeConfigs={gradeConfigs}
          onApplyDualSplit={onApplyDualSplit}
        />
      )}

      {openKey === "invite" && isAdmin && (
        <ExpertTeacherInviteBar
          allTeachers={allTeachers}
          matchedIds={primaryMatchedIds}
          invitedIds={invitedIds}
          onToggleInvite={onToggleInvite}
          simultaneousGroup={simultaneousGroup}
          onChangeSimGroup={onChangeSimGroup}
        />
      )}
    </div>
  );
}
