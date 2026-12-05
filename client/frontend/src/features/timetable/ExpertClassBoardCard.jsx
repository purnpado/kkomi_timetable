import React, { useState } from "react";
import { Eraser, GripVertical, Lock, RefreshCw, Sparkles, Unlock } from "lucide-react";
import { PLAN_MODES, TEACHER_PALETTE } from "./expertLoadEngine";

// ExpertClassBoardCard는 교과별 반 배정표에서 교사 칩 드래그앤드롭·브러시 클릭 배정·학년 일괄 드롭을 제공합니다.
export default function ExpertClassBoardCard({
  selectedSubject,
  currentPlan,
  showManualMatrix,
  setShowManualMatrix,
  useAutoPlan,
  setUseAutoPlan,
  activeMode,
  setActiveMode,
  extraDuties,
  onChangeExtraTeacher,
  gradeConfigs,
  teachersConfig,
  teacherPaletteMap,
  teacherNameMap,
  lockedClasses,
  setLockedClasses,
  setManualEdits,
  setImprovements,
  cardDetailMode,
  setCardDetailMode,
  onToggleLockClass,
}) {
  const [selectedTeacherId, setSelectedTeacherId] = useState("");
  const [dragPayload, setDragPayload] = useState(null); // { type: "teacher", teacherId } | { type: "class", key }
  const [dragOverId, setDragOverId] = useState("");

  const assignTeacherToClass = (key, tid, hoursPerClass) => {
    const base = { ...(currentPlan?.assignments || {}) };
    if (tid === "__CLEAR__") {
      delete base[key];
      setManualEdits(base);
      return;
    }
    base[key] = [{ teacherId: tid, hours: hoursPerClass }];
    setManualEdits(base);
  };

  const assignTeacherToGrade = (g, tid) => {
    const base = { ...(currentPlan?.assignments || {}) };
    for (let c = 1; c <= g.classCount; c += 1) {
      const k = `${g.grade}-${c}`;
      if (tid === "__CLEAR__") delete base[k];
      else base[k] = [{ teacherId: tid, hours: g.hoursPerClass }];
    }
    setManualEdits(base);
  };

  const handleClickClass = (key, hoursPerClass) => {
    const parts = currentPlan?.assignments?.[key] || [];
    // 상단에서 특정 교사(또는 지우개)를 선택한 상태면 1클릭 브러시 배정
    if (selectedTeacherId) {
      if (selectedTeacherId === "__CLEAR__") {
        assignTeacherToClass(key, "__CLEAR__", hoursPerClass);
        return;
      }
      if (parts.length === 1 && parts[0].teacherId === selectedTeacherId) {
        assignTeacherToClass(key, "__CLEAR__", hoursPerClass);
      } else {
        assignTeacherToClass(key, selectedTeacherId, hoursPerClass);
      }
      return;
    }
    if (parts.length === 0) {
      if (teachersConfig.length === 0) return;
      assignTeacherToClass(key, teachersConfig[0].id, hoursPerClass);
      return;
    }
    if (!useAutoPlan && parts.length === 1 && teachersConfig.length > 1) {
      const curIdx = teachersConfig.findIndex((t) => t.id === parts[0].teacherId);
      const nextTeacher = teachersConfig[(curIdx + 1) % teachersConfig.length];
      assignTeacherToClass(key, nextTeacher.id, hoursPerClass);
      return;
    }
    onToggleLockClass(key);
  };

  const handleDropOnClass = (key, hoursPerClass) => {
    setDragOverId("");
    if (!dragPayload || !currentPlan) return;
    if (dragPayload.type === "teacher") {
      assignTeacherToClass(key, dragPayload.teacherId, hoursPerClass);
    } else if (dragPayload.type === "class" && dragPayload.key !== key) {
      const base = { ...(currentPlan.assignments || {}) };
      const src = base[dragPayload.key];
      const dst = base[key];
      if (!src) return;
      if (!dst) {
        base[key] = src.map((p) => ({ ...p, hours: hoursPerClass }));
      } else {
        base[dragPayload.key] = dst;
        base[key] = src;
      }
      setManualEdits(base);
    }
    setDragPayload(null);
  };

  const handleDropOnGrade = (g) => {
    setDragOverId("");
    if (dragPayload?.type === "teacher") {
      assignTeacherToGrade(g, dragPayload.teacherId);
    }
    setDragPayload(null);
  };

  return (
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
          <button type="button" className={`btn btn-sm ${useAutoPlan ? "btn-green" : ""}`} onClick={() => { setUseAutoPlan(true); setManualEdits(null); }}>
            <Sparkles size={12} /> 자동 추천 채우기
          </button>
          {useAutoPlan && PLAN_MODES.map((m) => (
            <button key={m.key} type="button" className={`btn btn-sm ${activeMode === m.key ? "btn-primary" : ""}`} onClick={() => { setActiveMode(m.key); setManualEdits(null); }} title={m.desc}>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {extraDuties.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", padding: "8px 10px", marginBottom: 8, borderRadius: 12, background: "#fffbe8", border: "1.5px solid #fae39c", fontSize: 12 }}>
          <b style={{ color: "#b4690e" }}>일과계 배정 비교과 (담당 교사 선택):</b>
          {extraDuties.map((d) => {
            const autoAssigned = (currentPlan?.extraAssignments || []).find((e) => (d.id && e.id === d.id) || (e.title === d.title && Number(e.grade) === Number(d.grade || 1)));
            return (
              <span key={d.id} style={{ display: "inline-flex", alignItems: "center", gap: 4, background: "#fff", border: "1px solid #f59f00", borderRadius: 8, padding: "2px 6px" }}>
                <span style={{ fontWeight: 700, color: "#9c4221" }}>{d.title} ({d.grade}학 {d.hours}h)</span>
                {onChangeExtraTeacher && (
                  <select
                    aria-label={`${d.title} 담당 교사`}
                    value={d.teacherId || ""}
                    onChange={(e) => onChangeExtraTeacher(d.id, e.target.value)}
                    style={{ fontSize: 11.5, padding: "1px 4px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff" }}
                  >
                    <option value="">자동({autoAssigned?.teacherName || "여유 교사"})</option>
                    {(teachersConfig || []).map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* 교사 팔레트: 드래그해서 반/학년 위에 놓거나, 클릭해 선택한 뒤 반을 톡톡 클릭해 즉시 배정 */}
      <div className="no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className={`btn btn-sm ${!selectedTeacherId ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => setSelectedTeacherId("")}>
            전체(순환)
          </button>
          {(currentPlan?.perTeacherStats || []).map((st) => {
            const pal = teacherPaletteMap[st.teacher.id] || TEACHER_PALETTE[0];
            const active = selectedTeacherId === st.teacher.id;
            return (
              <button
                key={st.teacher.id}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  setDragPayload({ type: "teacher", teacherId: st.teacher.id });
                }}
                onDragEnd={() => { setDragPayload(null); setDragOverId(""); }}
                onClick={() => setSelectedTeacherId(active ? "" : st.teacher.id)}
                title="반 카드나 학년 라벨로 드래그해서 배정하거나, 클릭해 선택한 뒤 반을 클릭하세요"
                style={{
                  display: "inline-flex", alignItems: "center", gap: 4, cursor: "grab",
                  padding: "3px 9px", borderRadius: 999, fontSize: 11.5, fontWeight: 800,
                  background: active ? pal.strip : pal.bg,
                  color: active ? "#fff" : pal.text,
                  border: active ? `2px solid ${pal.strip}` : `1.5px solid ${pal.border}`,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <GripVertical size={11} style={{ opacity: 0.65 }} />
                {st.teacher.name} ({st.totalSum}h)
              </button>
            );
          })}
          <button
            type="button"
            draggable
            onDragStart={() => setDragPayload({ type: "teacher", teacherId: "__CLEAR__" })}
            onDragEnd={() => { setDragPayload(null); setDragOverId(""); }}
            onClick={() => setSelectedTeacherId(selectedTeacherId === "__CLEAR__" ? "" : "__CLEAR__")}
            className={`btn btn-sm ${selectedTeacherId === "__CLEAR__" ? "btn-danger" : ""}`}
            style={{ fontSize: 11, padding: "3px 8px", cursor: "grab" }}
            title="선택 후 반을 클릭하거나 드래그해 빈칸으로 비웁니다"
          >
            <Eraser size={11} /> 빈칸 지우개
          </button>
        </div>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm" onClick={() => setCardDetailMode((v) => !v)}>{cardDetailMode ? "간단히" : "이름·고정"}</button>
          <button type="button" className="btn btn-sm" onClick={() => setLockedClasses({ ...(currentPlan?.assignments || {}) })}>모두 고정</button>
          <button type="button" className="btn btn-sm" onClick={() => { setUseAutoPlan(false); setImprovements({ evenDiff: 0, multiGrade: 0, splitCount: 0 }); setLockedClasses({}); setManualEdits({}); }}>
            <RefreshCw size={11} /> 빈칸 초기화
          </button>
        </div>
      </div>

      <div className="no-print" style={{ fontSize: 11.5, color: "#64748b", marginBottom: 8 }}>
        💡 <b>빠른 배정 팁:</b> 위 교사 칩을 <b>반 카드</b>나 <b>학년 이름</b>으로 드래그해 놓거나, 교사 칩을 <b>한 번 클릭해 선택한 뒤</b> 반 카드를 톡톡 클릭하세요.
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {gradeConfigs.filter((g) => g.classCount > 0 && g.hoursPerClass > 0).map((g) => {
          const gradeOver = dragOverId === `grade-${g.grade}`;
          return (
            <div key={g.grade} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "9px 11px", borderRadius: 14, background: "var(--surface-alt)", border: "1.5px solid var(--border)" }}>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOverId(`grade-${g.grade}`); }}
                onDragLeave={() => setDragOverId("")}
                onDrop={() => handleDropOnGrade(g)}
                title="교사 칩을 여기로 드래그하면 이 학년 전체 반에 일괄 배정됩니다"
                style={{
                  minWidth: 84, padding: "5px 8px", borderRadius: 10,
                  border: gradeOver ? "2px dashed #f97316" : "1px dashed transparent",
                  background: gradeOver ? "#fff7ed" : "transparent",
                }}
              >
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
                  const isUnassigned = !main;
                  const isOver = dragOverId === key;
                  return (
                    <div
                      key={key}
                      draggable={!isUnassigned}
                      onDragStart={() => setDragPayload({ type: "class", key })}
                      onDragEnd={() => { setDragPayload(null); setDragOverId(""); }}
                      onDragOver={(e) => { e.preventDefault(); setDragOverId(key); }}
                      onDragLeave={() => setDragOverId("")}
                      onDrop={() => handleDropOnClass(key, g.hoursPerClass)}
                      onClick={() => handleClickClass(key, g.hoursPerClass)}
                      title={isUnassigned ? `${key}반 미배정 (교사를 드래그하거나 클릭해 지정)` : `${key}반: ${parts.map((p) => `${teacherNameMap[p.teacherId]?.name || p.teacherId} ${p.hours}시간`).join(" + ")}`}
                      style={{
                        position: "relative", minWidth: cardDetailMode ? 94 : 50, padding: "6px 9px", borderRadius: 11,
                        background: isOver ? "#fff7ed" : isUnassigned ? "#ffffff" : mainPal.bg,
                        border: isOver ? "2px solid #f97316" : isUnassigned ? "1.5px dashed var(--border-strong)" : isPinned ? "2px solid #2a2421" : `1.5px solid ${mainPal.border}`,
                        borderRight: subPal ? `6px solid ${subPal.strip}` : undefined,
                        color: isUnassigned ? "var(--muted)" : mainPal.text,
                        cursor: "pointer", fontVariantNumeric: "tabular-nums",
                        transform: isOver ? "scale(1.03)" : undefined, transition: "transform 0.1s ease",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, fontWeight: 800 }}>
                        <span>{c}반</span>
                        {isUnassigned ? <span style={{ fontSize: 10 }}>빈칸</span> : isPinned ? <Lock size={11} /> : cardDetailMode && <Unlock size={10} style={{ opacity: 0.4 }} />}
                      </div>
                      {cardDetailMode && (
                        <div style={{ fontSize: 11, marginTop: 2, whiteSpace: "nowrap" }}>
                          {isUnassigned ? (selectedTeacherId && selectedTeacherId !== "__CLEAR__" ? `클릭 → ${teacherNameMap[selectedTeacherId]?.name || ""}` : "드롭 / 클릭") : `${teacherNameMap[main?.teacherId]?.name || "-"}${sub ? ` + ${teacherNameMap[sub.teacherId]?.name} (${main.hours}+${sub.hours})` : ` (${main?.hours || 0}h)`}`}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
