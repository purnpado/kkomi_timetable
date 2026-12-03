import React, { useEffect, useMemo, useState } from "react";
import { Lock, RefreshCw, Sparkles, Unlock, UserPlus } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import { effectiveItinerantType } from "../admin-remote/TeacherItinerantField";
import {
  convertPlanToTeachingLoads,
  GRADE_PREF_OPTIONS,
  PLAN_MODES,
  solveAllPlans,
  TEACHER_PALETTE,
} from "./expertLoadEngine";
import { buildDefaultHomeroomLocks, buildTeacherConfigRows, computeAssignedExtraHoursMap } from "./expertLoadHomeroom";
import ExpertLoadSummary from "./ExpertLoadSummary";
import ExpertTeacherInviteBar from "./ExpertTeacherInviteBar";
import ExpertLoadPrinciplesCard from "./ExpertLoadPrinciplesCard";
import ExpertManualGradeMatrix from "./ExpertManualGradeMatrix";

// ExpertLoadSimulator는 apricot-paddle 전문가 모드의 좌측 3단 설정과 우측 5종 배정안·반 배정 카드 드래그/고정을 제공합니다.
export default function ExpertLoadSimulator({ serverUrl, user, config, teachers, isAdmin, handedDept = null, onLoadsApplied, onNotify }) {
  const curriculumList = useMemo(
    () => (config?.curriculumSubjects || []).filter((s) => [1, 2, 3].some((g) => Number(s?.gradeHours?.[g] || 0) > 0)),
    [config?.curriculumSubjects]
  );

  const subjectCatalog = useMemo(() => {
    const currNames = curriculumList.map((c) => String(c.subject || "").trim()).filter(Boolean);
    const tNames = (teachers || []).flatMap((t) => [t.subject, ...(t.subSubjects || [])]).map((s) => String(s || "").trim()).filter(Boolean);
    return [...currNames, "국어", "수학", "영어", "사회", "과학", "체육", "음악", "미술", "정보", "학교스포츠클럽", ...tNames].filter(
      (v, i, arr) => arr.indexOf(v) === i
    );
  }, [curriculumList, teachers]);

  const [selectedSubject, setSelectedSubject] = useState(() => (user?.subject && user.subject !== "시스템" ? user.subject : "국어"));
  const [includeAllTeachers, setIncludeAllTeachers] = useState(false);
  const [invitedIds, setInvitedIds] = useState([]);
  const [simultaneousGroup, setSimultaneousGroup] = useState("");
  const [blockHours, setBlockHours] = useState(1);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [manualMatrixOpen, setManualMatrixOpen] = useState(false);

  const matchedCurrItem = useMemo(
    () => curriculumList.find((c) => c.subject === selectedSubject) || null,
    [curriculumList, selectedSubject]
  );

  const [gradeConfigs, setGradeConfigs] = useState(() => [1, 2, 3].map((g) => ({
    grade: g, gradeName: `${g}학년`, subject: selectedSubject,
    classCount: config?.gradeClassCounts?.[g] || 4, hoursPerClass: 4, examMinHours: 0, freeSemester: false, freeReduceHours: 0,
  })));
  const syncFromCurriculum = (subj, currItem = matchedCurrItem) => {
    setBlockHours(Math.max(1, Number(currItem?.blockHours || 1)));
    setGradeConfigs((prev) => prev.map((g) => ({
      ...g, subject: subj, classCount: config?.gradeClassCounts?.[g.grade] ?? g.classCount,
      hoursPerClass: currItem ? Number(currItem.gradeHours?.[g.grade] || 0) : g.hoursPerClass,
      freeSemester: currItem ? Boolean(currItem.isFreeSemester?.[g.grade]) : g.freeSemester,
    })));
  };
  useEffect(() => { syncFromCurriculum(selectedSubject, matchedCurrItem); }, [config?.gradeClassCounts, matchedCurrItem]);
  const primaryMatchedIds = useMemo(() => {
    const set = new Set();
    (teachers || []).forEach((t) => {
      const names = [t.subject, ...(t.subSubjects || [])].map((v) => String(v || "").trim()).filter(Boolean);
      if (names.some((n) => n.includes(selectedSubject) || selectedSubject.includes(n))) set.add(t.id);
    });
    return set;
  }, [teachers, selectedSubject]);

  const matchedTeachers = useMemo(() => {
    const list = teachers || [];
    if (includeAllTeachers || !selectedSubject) return list;
    const pool = list.filter((t) => primaryMatchedIds.has(t.id) || invitedIds.includes(t.id));
    return pool.length > 0 ? pool : list;
  }, [teachers, selectedSubject, includeAllTeachers, primaryMatchedIds, invitedIds]);

  const [teacherRules, setTeacherRules] = useState({});
  const [existingLoads, setExistingLoads] = useState([]);
  const [includeAssignedExtra, setIncludeAssignedExtra] = useState(true);
  useEffect(() => {
    if (!serverUrl || !user?.id) return;
    apiFetch(serverUrl, "/api/timetable/loads", user.id).then((res) => setExistingLoads(Array.isArray(res) ? res : [])).catch(() => {});
  }, [serverUrl, user?.id, selectedSubject]);
  const assignedExtraMap = useMemo(() => computeAssignedExtraHoursMap(existingLoads, selectedSubject), [existingLoads, selectedSubject]);
  const teachersConfig = useMemo(
    () => buildTeacherConfigRows(matchedTeachers, teacherRules, assignedExtraMap, includeAssignedExtra),
    [matchedTeachers, teacherRules, assignedExtraMap, includeAssignedExtra]
  );

  const [extraDuties, setExtraDuties] = useState([]);
  useEffect(() => {
    if (!handedDept?.subject) return;
    handleSubjectChange(handedDept.subject);
    setExtraDuties((handedDept.extras || []).map((ex, i) => ({ id: `handed-${handedDept.nonce}-${i}`, title: ex.title, grade: Number(ex.grade || 1), hours: Number(ex.hours || 0) })));
  }, [handedDept?.nonce]);
  const [principles, setPrinciples] = useState({
    gradeMaxTeachers: { 1: 3, 2: 3, 3: 3 },
    allowSplit31: true,
    allowSplit22: true,
    maxGradesPerTeacher: 1,
  });
  const [lockedClasses, setLockedClasses] = useState({});
  useEffect(() => {
    setLockedClasses(buildDefaultHomeroomLocks(gradeConfigs, teachersConfig));
  }, [selectedSubject, gradeConfigs, matchedTeachers]);
  const [improvements, setImprovements] = useState({ evenDiff: 0, multiGrade: 0, splitCount: 0 });
  const [activeMode, setActiveMode] = useState("MIN_GRADES");
  const [cardDetailMode, setCardDetailMode] = useState(true);
  const [filterTeacherId, setFilterTeacherId] = useState("");
  const [dragKey, setDragKey] = useState("");
  const [manualEdits, setManualEdits] = useState(null);
  const [submissionNote, setSubmissionNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const plans = useMemo(() => {
    return solveAllPlans({ gradeConfigs, teachersConfig, extraDuties, principles, lockedClasses, improvements });
  }, [gradeConfigs, teachersConfig, extraDuties, principles, lockedClasses, improvements]);

  useEffect(() => { setManualEdits(null); }, [plans, activeMode]);

  const currentPlan = useMemo(() => {
    const base = plans[activeMode] || plans.EVEN_HOURS;
    if (!manualEdits || !base) return base;
    return { ...base, assignments: manualEdits };
  }, [plans, activeMode, manualEdits]);

  const teacherPaletteMap = useMemo(() => {
    const map = {};
    teachersConfig.forEach((t, idx) => { map[t.id] = TEACHER_PALETTE[idx % TEACHER_PALETTE.length]; });
    return map;
  }, [teachersConfig]);

  const teacherNameMap = useMemo(() => Object.fromEntries(teachersConfig.map((t) => [t.id, t])), [teachersConfig]);

  const updateTeacherRule = (tid, updater) => {
    setTeacherRules((prev) => ({ ...prev, [tid]: updater(prev[tid] || {}) }));
  };

  const handleSubjectChange = (nextSubj) => {
    setSelectedSubject(nextSubj);
    const nextItem = curriculumList.find((c) => c.subject === nextSubj) || null;
    syncFromCurriculum(nextSubj, nextItem);
    setLockedClasses({});
  };

  const toggleLockClass = (key) => {
    const parts = currentPlan?.assignments?.[key];
    if (!parts) return;
    setLockedClasses((prev) => {
      if (!prev[key]) return { ...prev, [key]: parts.map((p) => ({ ...p })) };
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const handleSwapCards = (targetKey) => {
    if (!dragKey || dragKey === targetKey || !currentPlan) return;
    const base = { ...(currentPlan.assignments || {}) };
    if (!base[dragKey] || !base[targetKey]) return;
    [base[dragKey], base[targetKey]] = [base[targetKey], base[dragKey]];
    setManualEdits(base);
    setDragKey("");
  };

  const submitPlan = async (autoApprove) => {
    const loads = convertPlanToTeachingLoads({ plan: currentPlan, gradeConfigs, subjectFallback: selectedSubject, blockHours }).map((ld) => ({
      ...ld,
      blockHours: Math.max(1, Number(blockHours) || 1),
      simultaneousGroup: simultaneousGroup.trim() || ld.simultaneousGroup || "",
    }));
    if (loads.length === 0) {
      onNotify("배당 시수 없음", "제출할 학급 배당 시수가 없습니다.", true);
      return;
    }
    setSubmitting(true);
    try {
      const sub = await apiFetch(serverUrl, "/api/timetable/dept-submissions", user.id, {
        method: "POST",
        body: JSON.stringify({
          department: selectedSubject || "교과",
          gradeScope: gradeConfigs.filter((g) => g.classCount > 0 && g.hoursPerClass > 0).map((g) => `${g.grade}학년`).join("·") || "전학년",
          note: submissionNote.trim() || `${currentPlan.meta?.label} 기준 제출`,
          loads,
        }),
      });
      if (autoApprove && isAdmin) {
        await apiFetch(serverUrl, "/api/timetable/dept-submissions/review", user.id, {
          method: "POST",
          body: JSON.stringify({ id: sub.id, status: "APPROVED", reviewNote: "교과별 시수 자동 배분 즉시 반영" }),
        });
        onNotify("마스터 시수표 즉시 반영 완료", `[${selectedSubject}] ${sub.loadCount}건(${sub.totalHours}시간)이 마스터 시수표에 반영되었습니다.`);
      } else {
        onNotify("교과 시수표 제출 완료", `[${selectedSubject}] ${sub.loadCount}건(${sub.totalHours}시간)이 시간표 담당자에게 제출되었습니다.`);
      }
      onLoadsApplied?.();
    } catch (err) {
      onNotify("시수표 제출 실패", err.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyDualSplit = ({ splitGrade, teacherA, teacherB, hoursA, hoursB }) => {
    const nextLocked = { ...lockedClasses };
    let count = 0;
    gradeConfigs.forEach((g) => {
      if (g.classCount <= 0 || g.hoursPerClass <= 0 || (splitGrade !== 0 && Number(g.grade) !== Number(splitGrade))) return;
      for (let c = 1; c <= g.classCount; c += 1) {
        nextLocked[`${g.grade}-${c}`] = [{ teacherId: teacherA, hours: Number(hoursA) }, { teacherId: teacherB, hours: Number(hoursB) }];
        count += 1;
      }
    });
    setLockedClasses(nextLocked);
    setManualEdits(null);
    onNotify("2인 분담 일괄 적용 완료", `${count}개 학급에 ${teacherNameMap[teacherA]?.name || teacherA}(${hoursA}h) + ${teacherNameMap[teacherB]?.name || teacherB}(${hoursB}h) 분담이 고정되었습니다.`);
  };
  const totalSubjectHrs = gradeConfigs.reduce((s, g) => s + Number(g.classCount || 0) * Number(g.hoursPerClass || 0), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="toolbar-strip no-print">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Sparkles size={15} color="#3b5bdb" />
          <select className="select" style={{ width: 128, padding: "5px 8px", fontWeight: 700 }} value={selectedSubject} onChange={(e) => handleSubjectChange(e.target.value)}>
            {subjectCatalog.map((s) => <option key={s} value={s}>{s}과</option>)}
          </select>
          <select className="select" style={{ width: 132, padding: "5px 8px" }} title="연속수업(블록타임) 설정" value={blockHours} onChange={(e) => setBlockHours(Number(e.target.value) || 1)}>
            <option value={1}>단시수 수업</option>
            <option value={2}>2연강 블록</option>
            <option value={3}>3연강 블록</option>
          </select>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            교사 {teachersConfig.length}명 · 총 {totalSubjectHrs}시간
          </span>
          {matchedCurrItem && (
            <button type="button" className="btn btn-sm" style={{ padding: "4px 8px", fontSize: 11.5 }} onClick={() => syncFromCurriculum(selectedSubject, matchedCurrItem)}>
              <RefreshCw size={11} /> 편제표 다시 불러오기
            </button>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "#475569" }} title="2. 창체·협업에 이미 배정된 창체·자유학기 시수를 교사 총 시수에 자동 합산 반영합니다">
            <input type="checkbox" checked={includeAssignedExtra} onChange={(e) => setIncludeAssignedExtra(e.target.checked)} />
            기배정 비교과 반영
          </label>
          <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "#475569" }}>
            <input type="checkbox" checked={includeAllTeachers} onChange={(e) => setIncludeAllTeachers(e.target.checked)} />
            전 교원 후보
          </label>
          <button
            type="button"
            className="btn btn-sm"
            style={inviteOpen || invitedIds.length > 0 || simultaneousGroup ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
            onClick={() => setInviteOpen((v) => !v)}
          >
            <UserPlus size={13} /> 타교과 초빙·동시수업
            {(invitedIds.length > 0 || simultaneousGroup) && (
              <span className="badge badge-blue" style={{ padding: "1px 6px", fontSize: 10.5 }}>
                {invitedIds.length + (simultaneousGroup ? 1 : 0)}
              </span>
            )}
          </button>
          <HelpTip
            label="교과 시수 배분 사용법"
            text="우측 반 카드를 끌어 다른 반과 맞교환하거나, 카드를 눌러 자물쇠로 고정한 뒤 재계산할 수 있습니다."
          />
        </div>
      </div>

      {inviteOpen && (
        <ExpertTeacherInviteBar allTeachers={teachers} matchedIds={primaryMatchedIds} invitedIds={invitedIds} onToggleInvite={(tid) => setInvitedIds((prev) => (prev.includes(tid) ? prev.filter((x) => x !== tid) : [...prev, tid]))} simultaneousGroup={simultaneousGroup} onChangeSimGroup={setSimultaneousGroup} />
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(320px, 410px) minmax(0, 1fr)", gap: 14, alignItems: "start" }}>
        <div className="no-print" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card" style={{ padding: 12 }}>
            <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>01 학교·과목 기준시수 ({totalSubjectHrs}시간)</div>
            <table className="table" style={{ fontSize: 12 }}>
              <thead>
                <tr><th>학년</th><th>개설과목</th><th>학급</th><th>반당시수</th><th>출제최소</th><th>합계</th></tr>
              </thead>
              <tbody>
                {gradeConfigs.map((g, idx) => (
                  <tr key={g.grade}>
                    <td><b>{g.gradeName}</b></td>
                    <td><input className="input" style={{ padding: "3px 5px", fontSize: 11.5, width: 72 }} value={g.subject} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, subject: e.target.value } : r)))} /></td>
                    <td><input className="input" type="number" min={0} max={20} style={{ padding: "3px 5px", fontSize: 12, width: 46 }} value={g.classCount} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, classCount: Number(e.target.value) || 0 } : r)))} /></td>
                    <td><input className="input" type="number" min={0} max={10} style={{ padding: "3px 5px", fontSize: 12, width: 46 }} value={g.hoursPerClass} onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, hoursPerClass: Number(e.target.value) || 0 } : r)))} /></td>
                    <td><input className="input" type="number" min={0} max={5} style={{ padding: "3px 5px", fontSize: 12, width: 42 }} value={g.examMinHours} title="공동 출제를 위해 전담교사가 학년 모든 반에 최소 들어갈 시수" onChange={(e) => setGradeConfigs((p) => p.map((r, i) => (i === idx ? { ...r, examMinHours: Number(e.target.value) || 0 } : r)))} /></td>
                    <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{g.classCount * g.hoursPerClass}h</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 8 }}>
              <span style={{ fontSize: 11, color: "#64748b", width: "100%" }}>남는 시수 보충 배정 (시수 적은 교사 우선 · 시수표 자동 반영):</span>
              {["창체(자율)", "스포츠클럽", "동아리", "창체(진로)", "자유학기(주제선택)", "자유학기(진로탐색)"].map((title) => (
                <button key={title} type="button" className="btn btn-sm" style={{ fontSize: 11, padding: "2px 7px" }} onClick={() => setExtraDuties((prev) => [...prev, { id: `ex-${Date.now()}-${Math.random()}`, title, grade: 1, hours: 2 }])}>
                  + {title}
                </button>
              ))}
            </div>
            {extraDuties.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                {extraDuties.map((d) => (
                  <span key={d.id} className="badge badge-gray" style={{ gap: 4 }}>
                    {d.title}
                    <select style={{ fontSize: 11 }} value={d.grade || 1} onChange={(e) => setExtraDuties((p) => p.map((x) => (x.id === d.id ? { ...x, grade: Number(e.target.value) } : x)))}>
                      {[1, 2, 3].map((g) => <option key={g} value={g}>{g}학</option>)}
                    </select>
                    <input type="number" min={1} max={10} style={{ width: 34, fontSize: 11 }} value={d.hours} onChange={(e) => setExtraDuties((p) => p.map((x) => (x.id === d.id ? { ...x, hours: Number(e.target.value) || 0 } : x)))} />시간
                    <button type="button" style={{ border: "none", background: "none", cursor: "pointer", color: "#e03131", fontWeight: 700 }} onClick={() => setExtraDuties((p) => p.filter((x) => x.id !== d.id))}>×</button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="card" style={{ padding: 12, maxHeight: 330, overflowY: "auto" }}>
            <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 8 }}>02 교사 조건 · 순회 · 희망 학년</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {teachersConfig.map((t) => {
                const pal = teacherPaletteMap[t.id] || TEACHER_PALETTE[0];
                const itType = effectiveItinerantType(t);
                return (
                  <div key={t.id} style={{ padding: 8, borderRadius: 8, border: `1px solid ${pal.border}`, background: "#fff", fontSize: 11.5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 6 }}>
                      <b style={{ color: pal.text }}>{t.name} <span style={{ fontWeight: 400, color: "#64748b" }}>({t.homeroomClass ? `${t.homeroomClass}담임` : t.position})</span></b>
                      {itType === "OUTGOING" && <span className="badge badge-amber">순회나감 {t.itinerantExternalHours}h</span>}
                      {itType === "INCOMING" && <span className="badge badge-blue">순회오심</span>}
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                      {itType === "INCOMING" ? (
                        <label>본교시수 <input type="number" className="input" style={{ width: 44, padding: "2px 4px", fontSize: 11 }} value={t.incomingTargetHours || 0} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, incomingTargetHours: Number(e.target.value) || 0 }))} /></label>
                      ) : (
                        <>
                          <label>담임배려 <input type="number" className="input" style={{ width: 42, padding: "2px 4px", fontSize: 11 }} value={t.homeroomCare} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, homeroomCare: Number(e.target.value) || 0 }))} /></label>
                          <label>보직·부장 <input type="number" className="input" style={{ width: 42, padding: "2px 4px", fontSize: 11 }} value={t.positionCare} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, positionCare: Number(e.target.value) || 0 }))} /></label>
                          {itType === "OUTGOING" && (
                            <label>타교순회 <input type="number" className="input" style={{ width: 42, padding: "2px 4px", fontSize: 11 }} value={t.itinerantExternalHours} onChange={(e) => updateTeacherRule(t.id, (r) => ({ ...r, itinerantExternalHours: Number(e.target.value) || 0 }))} /></label>
                          )}
                        </>
                      )}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
                      {[1, 2, 3].map((g) => (
                        <select
                          key={g}
                          className="select"
                          style={{ padding: "2px 4px", fontSize: 11 }}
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

          <ExpertLoadPrinciplesCard principles={principles} setPrinciples={setPrinciples} teachersConfig={teachersConfig} gradeConfigs={gradeConfigs} onApplyDualSplit={handleApplyDualSplit} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="card no-print" style={{ padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {PLAN_MODES.map((m) => (
                  <button key={m.key} type="button" className={`btn btn-sm ${activeMode === m.key ? "btn-primary" : ""}`} onClick={() => setActiveMode(m.key)} title={m.desc}>
                    {m.label}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-sm" onClick={() => { setImprovements({ evenDiff: 0, multiGrade: 0, splitCount: 0 }); setLockedClasses({}); setManualEdits(null); }}>
                <RefreshCw size={12} /> 가중치·고정 초기화
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
              <div style={{ padding: "8px 10px", borderRadius: 8, background: currentPlan?.metrics.feasible ? "#ebfbee" : "#fff5f5", border: "1px solid var(--border)" }}>
                <div style={{ fontSize: 11, color: "#475569" }}>배정 가능 여부</div>
                <b style={{ fontSize: 14, color: currentPlan?.metrics.feasible ? "#087f5b" : "#e03131" }}>{currentPlan?.metrics.feasible ? "가능" : "조건 충돌"}</b>
              </div>
              <button type="button" className="btn" style={{ flexDirection: "column", alignItems: "flex-start", padding: "8px 10px" }} onClick={() => setImprovements((p) => ({ ...p, evenDiff: p.evenDiff + 1 }))}>
                <span style={{ fontSize: 11, color: "#475569" }}>교사별 시수 편차 <b>개선 ▾</b></span>
                <b style={{ fontSize: 14, fontVariantNumeric: "tabular-nums" }}>{currentPlan?.metrics.maxDiff ?? 0}시간</b>
              </button>
              <button type="button" className="btn" style={{ flexDirection: "column", alignItems: "flex-start", padding: "8px 10px" }} onClick={() => setImprovements((p) => ({ ...p, multiGrade: p.multiGrade + 1 }))}>
                <span style={{ fontSize: 11, color: "#475569" }}>걸치기 인원 <b>개선 ▾</b></span>
                <b style={{ fontSize: 14, fontVariantNumeric: "tabular-nums" }}>{currentPlan?.metrics.multiGradeCount ?? 0}명</b>
              </button>
              <button type="button" className="btn" style={{ flexDirection: "column", alignItems: "flex-start", padding: "8px 10px" }} onClick={() => setImprovements((p) => ({ ...p, splitCount: p.splitCount + 1 }))}>
                <span style={{ fontSize: 11, color: "#475569" }}>분반 발생 <b>개선 ▾</b></span>
                <b style={{ fontSize: 14, fontVariantNumeric: "tabular-nums" }}>{currentPlan?.metrics.splitCount ?? 0}개 반</b>
              </button>
            </div>
          </div>

          <div className="card" style={{ padding: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <b style={{ fontSize: 14 }}>반 배정표</b>
                <button type="button" className={`btn btn-sm ${!cardDetailMode ? "btn-primary" : ""}`} onClick={() => setCardDetailMode(false)}>간단히</button>
                <button type="button" className={`btn btn-sm ${cardDetailMode ? "btn-primary" : ""}`} onClick={() => setCardDetailMode(true)}>이름·고정</button>
              </div>
              <div className="no-print" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button type="button" className={`btn btn-sm ${manualMatrixOpen ? "btn-primary" : ""}`} onClick={() => setManualMatrixOpen((v) => !v)}>학년별 시수 수동 조정</button>
                <button type="button" className="btn btn-sm" onClick={() => setLockedClasses({ ...(currentPlan?.assignments || {}) })}>모두 고정</button>
                <button type="button" className="btn btn-sm" onClick={() => setLockedClasses({})}>고정 풀기 ({Object.keys(lockedClasses).length})</button>
              </div>
            </div>
            <div className="no-print" style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
              <button type="button" className={`btn btn-sm ${!filterTeacherId ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "2px 8px" }} onClick={() => setFilterTeacherId("")}>전체</button>
              {(currentPlan?.perTeacherStats || []).map((st) => (
                <button key={st.teacher.id} type="button" className={`btn btn-sm ${filterTeacherId === st.teacher.id ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "2px 8px" }} onClick={() => setFilterTeacherId(st.teacher.id)}>
                  {st.teacher.name} ({st.totalSum}h)
                </button>
              ))}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {gradeConfigs.filter((g) => g.classCount > 0 && g.hoursPerClass > 0).map((g) => (
                <div key={g.grade} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "8px 10px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                  <div style={{ minWidth: 85 }}>
                    <b style={{ fontSize: 13 }}>{g.gradeName}</b>
                    <div style={{ fontSize: 11, color: "#64748b" }}>{g.classCount}반 · {g.hoursPerClass}h</div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flex: 1 }}>
                    {Array.from({ length: g.classCount }, (_, i) => i + 1).map((c) => {
                      const key = `${g.grade}-${c}`;
                      const parts = currentPlan?.assignments?.[key] || [];
                      const main = parts[0];
                      const sub = parts[1];
                      const mainPal = teacherPaletteMap[main?.teacherId] || TEACHER_PALETTE[0];
                      const subPal = sub ? teacherPaletteMap[sub.teacherId] || TEACHER_PALETTE[1] : null;
                      const isPinned = Boolean(lockedClasses[key]);
                      const dimmed = filterTeacherId && !parts.some((p) => p.teacherId === filterTeacherId);
                      return (
                        <div
                          key={key}
                          draggable
                          onDragStart={() => setDragKey(key)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleSwapCards(key)}
                          onClick={() => cardDetailMode && toggleLockClass(key)}
                          title={`${key}반: ${parts.map((p) => `${teacherNameMap[p.teacherId]?.name || p.teacherId} ${p.hours}시간`).join(" + ")}`}
                          style={{
                            position: "relative", minWidth: cardDetailMode ? 88 : 50, padding: "6px 8px", borderRadius: 8,
                            background: mainPal.bg, border: isPinned ? "2px solid #0f172a" : `1px solid ${mainPal.border}`,
                            borderRight: subPal ? `6px solid ${subPal.strip}` : undefined, color: mainPal.text,
                            cursor: "grab", opacity: dimmed ? 0.3 : 1, fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, fontWeight: 800 }}>
                            <span>{c}반</span>
                            {isPinned ? <Lock size={11} /> : cardDetailMode && <Unlock size={10} style={{ opacity: 0.4 }} />}
                          </div>
                          {cardDetailMode && (
                            <div style={{ fontSize: 11, marginTop: 2, whiteSpace: "nowrap" }}>
                              {teacherNameMap[main?.teacherId]?.name || "-"}{sub ? ` + ${teacherNameMap[sub.teacherId]?.name} (${main.hours}+${sub.hours})` : ` (${main?.hours || 0}h)`}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {manualMatrixOpen && (
            <ExpertManualGradeMatrix gradeConfigs={gradeConfigs} teachersConfig={teachersConfig} currentPlan={currentPlan} teacherPaletteMap={teacherPaletteMap} onApplyManualMatrix={(next) => { setLockedClasses(next); setManualEdits(next); onNotify("학년별 수동 시수 반영 완료", "입력한 학년별 교사 시수대로 반 배정표가 갱신·고정되었습니다."); }} />
          )}

          <ExpertLoadSummary
            serverUrl={serverUrl} user={user} plan={currentPlan} gradeConfigs={gradeConfigs} teacherPaletteMap={teacherPaletteMap}
            subjectLabel={selectedSubject} submissionNote={submissionNote} setSubmissionNote={setSubmissionNote}
            isAdmin={isAdmin} submitting={submitting} onLoadsApplied={onLoadsApplied} onNotify={onNotify}
            onSubmitToAdmin={() => submitPlan(false)} onApplyDirectly={() => submitPlan(true)}
          />
        </div>
      </div>
    </div>
  );
}
