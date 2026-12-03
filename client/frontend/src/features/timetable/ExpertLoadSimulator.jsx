import React, { useEffect, useMemo, useState } from "react";
import { Lock, RefreshCw, Unlock } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import {
  convertPlanToTeachingLoads,
  PLAN_MODES,
  solveAllPlans,
  TEACHER_PALETTE,
} from "./expertLoadEngine";
import { buildDefaultHomeroomLocks, buildTeacherConfigRows, computeAssignedExtraHoursMap } from "./expertLoadHomeroom";
import ExpertLoadSummary from "./ExpertLoadSummary";
import ExpertManualGradeMatrix from "./ExpertManualGradeMatrix";
import ExpertSubjectProgressBar from "./ExpertSubjectProgressBar";
import ExpertSettingsDrawer from "./ExpertSettingsDrawer";

// ExpertLoadSimulator는 전 교과 진행 칩 바(일반 교사는 본인 교과+비교과 전용),
// 접이식 세부 설정 서랍, 반 배정표, 학년별 수동 시수 조정을 일목요연하게 제공합니다.
export default function ExpertLoadSimulator({
  serverUrl,
  user,
  config,
  teachers,
  isAdmin,
  handedDept = null,
  externalLoads = null,
  onLoadsApplied,
  onNotify,
}) {
  const curriculumList = useMemo(
    () => (config?.curriculumSubjects || []).filter((s) => [1, 2, 3].some((g) => Number(s?.gradeHours?.[g] || 0) > 0)),
    [config?.curriculumSubjects]
  );

  const mySubjects = useMemo(() => {
    const mine = [user?.subject, ...(user?.subSubjects || [])]
      .map((s) => String(s || "").trim())
      .filter((s) => s && s !== "시스템" && s !== "행정/총괄" && s !== "비교과");
    return mine.filter((v, i, a) => a.indexOf(v) === i);
  }, [user?.subject, user?.subSubjects]);

  const subjectCatalog = useMemo(() => {
    const currNames = curriculumList.map((c) => String(c.subject || "").trim()).filter(Boolean);
    const tNames = (teachers || []).flatMap((t) => [t.subject, ...(t.subSubjects || [])]).map((s) => String(s || "").trim()).filter(Boolean);
    const all = [...currNames, "국어", "수학", "영어", "사회", "과학", "체육", "음악", "미술", "정보", "학교스포츠클럽", ...tNames].filter(
      (v, i, arr) => arr.indexOf(v) === i
    );
    if (!isAdmin && mySubjects.length > 0) return mySubjects;
    return all;
  }, [curriculumList, teachers, isAdmin, mySubjects]);

  const [selectedSubject, setSelectedSubject] = useState(() => (mySubjects[0] || "국어"));
  const [includeAllTeachers, setIncludeAllTeachers] = useState(false);
  const [invitedIds, setInvitedIds] = useState([]);
  const [simultaneousGroup, setSimultaneousGroup] = useState("");
  const [blockHours, setBlockHours] = useState(1);

  useEffect(() => {
    if (!isAdmin && mySubjects.length > 0 && !mySubjects.includes(selectedSubject)) {
      setSelectedSubject(mySubjects[0]);
    }
  }, [isAdmin, mySubjects, selectedSubject]);

  const matchedCurrItem = useMemo(
    () => curriculumList.find((c) => c.subject === selectedSubject) || null,
    [curriculumList, selectedSubject]
  );

  const [gradeConfigs, setGradeConfigs] = useState(() =>
    [1, 2, 3].map((g) => ({
      grade: g,
      gradeName: `${g}학년`,
      subject: selectedSubject,
      classCount: config?.gradeClassCounts?.[g] || 4,
      hoursPerClass: 4,
      examMinHours: 0,
      freeSemester: false,
      freeReduceHours: 0,
    }))
  );

  const syncFromCurriculum = (subj, currItem = matchedCurrItem) => {
    setBlockHours(Math.max(1, Number(currItem?.blockHours || 1)));
    setGradeConfigs((prev) =>
      prev.map((g) => ({
        ...g,
        subject: subj,
        classCount: config?.gradeClassCounts?.[g.grade] ?? g.classCount,
        hoursPerClass: currItem ? Number(currItem.gradeHours?.[g.grade] || 0) : g.hoursPerClass,
        freeSemester: currItem ? Boolean(currItem.isFreeSemester?.[g.grade]) : g.freeSemester,
      }))
    );
  };

  useEffect(() => {
    syncFromCurriculum(selectedSubject, matchedCurrItem);
  }, [config?.gradeClassCounts, matchedCurrItem]);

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
    if ((isAdmin && includeAllTeachers) || !selectedSubject) return list;
    const pool = list.filter((t) => primaryMatchedIds.has(t.id) || invitedIds.includes(t.id));
    return pool.length > 0 ? pool : list;
  }, [teachers, selectedSubject, isAdmin, includeAllTeachers, primaryMatchedIds, invitedIds]);

  const [teacherRules, setTeacherRules] = useState({});
  const [fetchedLoads, setFetchedLoads] = useState([]);
  const [includeAssignedExtra, setIncludeAssignedExtra] = useState(true);

  useEffect(() => {
    if (Array.isArray(externalLoads) || !serverUrl || !user?.id) return;
    apiFetch(serverUrl, "/api/timetable/loads", user.id)
      .then((res) => setFetchedLoads(Array.isArray(res?.loads) ? res.loads : Array.isArray(res) ? res : []))
      .catch(() => {});
  }, [externalLoads, serverUrl, user?.id, selectedSubject]);

  const existingLoads = Array.isArray(externalLoads) ? externalLoads : fetchedLoads;

  const myExtraLoads = useMemo(() => {
    if (!user?.id) return [];
    return (existingLoads || []).filter((ld) => {
      const isMine = ld.teacherId === user.id || ld.coTeacherId === user.id || (ld.coTeacherIds || []).includes(user.id);
      if (!isMine) return false;
      const subj = String(ld.subject || "").trim();
      return subj && !mySubjects.includes(subj);
    });
  }, [existingLoads, user?.id, mySubjects]);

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
  const [distributing, setDistributing] = useState(false);
  const [showManualMatrix, setShowManualMatrix] = useState(true);

  const plans = useMemo(
    () => solveAllPlans({ gradeConfigs, teachersConfig, extraDuties, principles, lockedClasses, improvements }),
    [gradeConfigs, teachersConfig, extraDuties, principles, lockedClasses, improvements]
  );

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
  const updateTeacherRule = (tid, updater) => setTeacherRules((prev) => ({ ...prev, [tid]: updater(prev[tid] || {}) }));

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

  const handleDistributeToDepts = async () => {
    setDistributing(true);
    try {
      await apiFetch(serverUrl, "/api/timetable/workflow/phase", user.id, {
        method: "POST",
        body: JSON.stringify({
          phase: "COLLECTING",
          note: `${user?.name || "일과계"} — 교과별 시수 배정·제출을 시작합니다. 각 교과에서는 본인 교과 시수를 배정해 제출해 주세요.`,
        }),
      });
      onNotify("교과별 시수배정 배포 완료", "1단계(교과별 시수 취합)로 전환하고 전 교사에게 교과별 시수 배정·제출 안내를 배포했습니다.");
    } catch (err) {
      onNotify("교과별 배포 실패", err.message, true);
    } finally {
      setDistributing(false);
    }
  };

  const totalSubjectHrs = gradeConfigs.reduce((s, g) => s + Number(g.classCount || 0) * Number(g.hoursPerClass || 0), 0);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <ExpertSubjectProgressBar
        serverUrl={serverUrl}
        isAdmin={isAdmin}
        user={user}
        subjectCatalog={subjectCatalog}
        mySubjects={mySubjects}
        selectedSubject={selectedSubject}
        onSelectSubject={handleSubjectChange}
        existingLoads={existingLoads}
        myExtraLoads={myExtraLoads}
        blockHours={blockHours}
        onChangeBlockHours={setBlockHours}
        onDistributeToDepts={handleDistributeToDepts}
        distributing={distributing}
        onNotify={onNotify}
      />

      <ExpertSettingsDrawer
        selectedSubject={selectedSubject}
        matchedCurrItem={matchedCurrItem}
        onSyncCurriculum={() => syncFromCurriculum(selectedSubject, matchedCurrItem)}
        gradeConfigs={gradeConfigs}
        setGradeConfigs={setGradeConfigs}
        totalSubjectHrs={totalSubjectHrs}
        extraDuties={extraDuties}
        setExtraDuties={setExtraDuties}
        teachersConfig={teachersConfig}
        teacherPaletteMap={teacherPaletteMap}
        updateTeacherRule={updateTeacherRule}
        principles={principles}
        setPrinciples={setPrinciples}
        onApplyDualSplit={handleApplyDualSplit}
        includeAssignedExtra={includeAssignedExtra}
        setIncludeAssignedExtra={setIncludeAssignedExtra}
        includeAllTeachers={includeAllTeachers}
        setIncludeAllTeachers={setIncludeAllTeachers}
        isAdmin={isAdmin}
        allTeachers={teachers}
        primaryMatchedIds={primaryMatchedIds}
        invitedIds={invitedIds}
        onToggleInvite={(tid) => setInvitedIds((prev) => (prev.includes(tid) ? prev.filter((x) => x !== tid) : [...prev, tid]))}
        simultaneousGroup={simultaneousGroup}
        onChangeSimGroup={setSimultaneousGroup}
      />

      <div className="grid-2" style={{ gridTemplateColumns: showManualMatrix ? "minmax(0, 1.15fr) minmax(320px, 1fr)" : "1fr", alignItems: "start" }}>
        <div className="card" style={{ padding: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <b style={{ fontSize: 15 }}>{selectedSubject}과 반 배정표</b>
                <span className={`badge ${currentPlan?.metrics.feasible ? "badge-green" : "badge-red"}`}>
                  {currentPlan?.metrics.feasible ? "배정 가능 ✓" : "조건 충돌"}
                </span>
                <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                  편차 {currentPlan?.metrics.maxDiff ?? 0}h · 걸치기 {currentPlan?.metrics.multiGradeCount ?? 0}명 · 분반 {currentPlan?.metrics.splitCount ?? 0}
                </span>
              </div>
              <div className="no-print" style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                <button type="button" className={`btn btn-sm ${showManualMatrix ? "btn-primary" : ""}`} onClick={() => setShowManualMatrix((v) => !v)}>
                  학년별 시수 수동 조정 {showManualMatrix ? "ON" : "OFF"}
                </button>
                {PLAN_MODES.map((m) => (
                  <button key={m.key} type="button" className={`btn btn-sm ${activeMode === m.key ? "btn-primary" : ""}`} onClick={() => setActiveMode(m.key)} title={m.desc}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                <button type="button" className={`btn btn-sm ${!filterTeacherId ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "2px 8px" }} onClick={() => setFilterTeacherId("")}>전체</button>
                {(currentPlan?.perTeacherStats || []).map((st) => (
                  <button key={st.teacher.id} type="button" className={`btn btn-sm ${filterTeacherId === st.teacher.id ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "2px 8px" }} onClick={() => setFilterTeacherId(st.teacher.id)}>
                    {st.teacher.name} ({st.totalSum}h)
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" onClick={() => setCardDetailMode((v) => !v)}>{cardDetailMode ? "간단히" : "이름·고정"}</button>
                <button type="button" className="btn btn-sm" onClick={() => setLockedClasses({ ...(currentPlan?.assignments || {}) })}>모두 고정</button>
                <button type="button" className="btn btn-sm" onClick={() => { setImprovements({ evenDiff: 0, multiGrade: 0, splitCount: 0 }); setLockedClasses({}); setManualEdits(null); }}>
                  <RefreshCw size={11} /> 초기화 ({Object.keys(lockedClasses).length})
                </button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {gradeConfigs.filter((g) => g.classCount > 0 && g.hoursPerClass > 0).map((g) => (
                <div key={g.grade} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "9px 11px", borderRadius: 14, background: "var(--surface-alt)", border: "1.5px solid var(--border)" }}>
                  <div style={{ minWidth: 80 }}>
                    <b style={{ fontSize: 13 }}>{g.gradeName}</b>
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>{g.classCount}반 · {g.hoursPerClass}h</div>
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
                            position: "relative", minWidth: cardDetailMode ? 90 : 50, padding: "6px 9px", borderRadius: 11,
                            background: mainPal.bg, border: isPinned ? "2px solid #2a2421" : `1.5px solid ${mainPal.border}`,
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

        {showManualMatrix && (
          <ExpertManualGradeMatrix
            gradeConfigs={gradeConfigs}
            teachersConfig={teachersConfig}
            currentPlan={currentPlan}
            teacherPaletteMap={teacherPaletteMap}
            onApplyManualMatrix={(next) => {
              setLockedClasses(next);
              setManualEdits(next);
              onNotify("학년별 수동 시수 반영 완료", "입력한 학년별 교사 시수대로 반 배정표가 갱신·고정되었습니다.");
            }}
          />
        )}
      </div>

      {!isAdmin && myExtraLoads.length > 0 && (
        <div className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <b style={{ fontSize: 14.5 }}>나에게 배정된 비교과 시수</b>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
            {myExtraLoads.map((ld) => {
              const hrs = Object.values(ld.classHours || {}).reduce((s, v) => s + Number(v || 0), 0);
              return (
                <div key={ld.id} style={{ padding: "10px 12px", borderRadius: 12, background: "#fffbe8", border: "1.5px solid #fae39c" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <b>{ld.subject} · {ld.grade}학년</b>
                    <span className="badge badge-amber">주당 {hrs}시간</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>
                    담당 반: {Object.entries(ld.classHours || {}).map(([cls, h]) => `${cls}(${h}h)`).join(", ")}
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
            ※ 일과계에서 배정한 비교과 시수는 아래 교사별 총 시수 합계에 자동으로 합산됩니다.
          </div>
        </div>
      )}

      <ExpertLoadSummary
        serverUrl={serverUrl}
        user={user}
        plan={currentPlan}
        gradeConfigs={gradeConfigs}
        teacherPaletteMap={teacherPaletteMap}
        subjectLabel={selectedSubject}
        submissionNote={submissionNote}
        setSubmissionNote={setSubmissionNote}
        isAdmin={isAdmin}
        submitting={submitting}
        onLoadsApplied={onLoadsApplied}
        onNotify={onNotify}
        onSubmitToAdmin={() => submitPlan(false)}
        onApplyDirectly={() => submitPlan(true)}
      />
    </div>
  );
}
