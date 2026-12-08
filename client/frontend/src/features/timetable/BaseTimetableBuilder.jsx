import React, { useEffect, useMemo, useState } from "react";
import { Clock, Download, Hand, Plus, Sliders, Sparkles, Trash2, Upload } from "lucide-react";
import { apiFetch, hasRegularClasses, isFacultyTeacher } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import BellScheduleEditor from "./BellScheduleEditor";
import BaseCellEditorCard from "./BaseCellEditorCard";
import CurriculumDiagnosticsBox from "./CurriculumDiagnosticsBox";
import ManualTimetablePalette from "./ManualTimetablePalette";
import BaseTimetableGrid from "./BaseTimetableGrid";
import AutoGenerateProgressModal from "./AutoGenerateProgressModal";
import ClearTimetableCellsModal from "./ClearTimetableCellsModal";

const DAYS = ["", "월", "화", "수", "목", "금"];

// BaseTimetableBuilder는 초기 설정의 학년별 학급수·요일별 교시(최대 8교시)·일과시간과 100% 연동되는 기초 시간표 작성기입니다.
export default function BaseTimetableBuilder({
  serverUrl,
  user,
  cells,
  teachers,
  bellSchedule = [],
  schoolConfig = null,
  initialTarget = null,
  historyStatus,
  onUndo,
  onRedo,
  onOpenSetup,
  onRefresh,
  onNotify,
}) {
  const [grade, setGrade] = useState(1);
  const [className, setClassName] = useState("1-1");
  const [newClassInput, setNewClassInput] = useState("");
  const [customClasses, setCustomClasses] = useState([]);
  const [clearBeforeAuto, setClearBeforeAuto] = useState(true);
  const [autoReport, setAutoReport] = useState(null);
  const [autoProgress, setAutoProgress] = useState({ open: false, status: "running" });
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [activeBrush, setActiveBrush] = useState(null);
  const [dragBrush, setDragBrush] = useState(null);
  const [dragSlot, setDragSlot] = useState(null);

  const [selectedDay, setSelectedDay] = useState(1);
  const [selectedPeriod, setSelectedPeriod] = useState(1);
  const [subject, setSubject] = useState("국어");
  const [subjectCode, setSubjectCode] = useState("KOR101");
  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const regularTeachers = useMemo(() => {
    const list = facultyTeachers.filter(hasRegularClasses);
    return list.length > 0 ? list : facultyTeachers;
  }, [facultyTeachers]);
  const [teacherId, setTeacherId] = useState("");
  const [coTeacherId, setCoTeacherId] = useState("");
  const [coTeacherIds, setCoTeacherIds] = useState([]);
  const [room, setRoom] = useState("1-1교실");
  const [electiveGroup, setElectiveGroup] = useState("");
  const [confirmDeleteSlot, setConfirmDeleteSlot] = useState(null);

  useEffect(() => {
    if (regularTeachers.length === 0) return;
    if (!regularTeachers.some((t) => t.id === teacherId)) {
      setTeacherId(regularTeachers[0].id);
      if (regularTeachers[0].subject) setSubject(regularTeachers[0].subject);
    }
  }, [regularTeachers, teacherId]);

  const teachersMap = useMemo(() => {
    const m = {};
    regularTeachers.forEach((t) => { m[t.id] = t; });
    return m;
  }, [regularTeachers]);

  const classOptions = useMemo(() => {
    const set = new Set();
    const cfgCounts = schoolConfig?.gradeClassCounts;
    const cnt = cfgCounts && Object.keys(cfgCounts).length > 0 ? Number(cfgCounts[grade] || 0) : 2;
    for (let i = 1; i <= cnt; i += 1) {
      set.add(`${grade}-${i}`);
    }
    const vCnt = Number(schoolConfig?.virtualClassCounts?.[grade] || 0);
    for (let i = 1; i <= vCnt; i += 1) {
      set.add(`${grade}-가상${i}`);
    }
    customClasses.filter((c) => c.startsWith(`${grade}-`)).forEach((c) => set.add(c));
    (cells || []).forEach((c) => {
      if (c.grade === grade || String(c.className || "").startsWith(`${grade}-`)) set.add(c.className);
    });
    return Array.from(set).sort();
  }, [grade, schoolConfig, cells, customClasses]);

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(className)) {
      const nextCls = classOptions[0];
      setClassName(nextCls);
      setRoom(`${nextCls}교실`);
    }
  }, [classOptions, className]);

  const periods = useMemo(() => {
    let maxP = 6;
    (bellSchedule || []).forEach((b) => {
      if (!b.isBreak && b.period > maxP && b.period <= 8) maxP = b.period;
    });
    const gradeLimits = schoolConfig?.dailyPeriodLimits?.[grade] || {};
    Object.values(gradeLimits).forEach((v) => {
      if (Number(v) > maxP && Number(v) <= 8) maxP = Number(v);
    });
    (cells || []).forEach((c) => {
      if (c.period > maxP && c.period <= 8) maxP = c.period;
    });
    return Array.from({ length: maxP }, (_, i) => i + 1);
  }, [bellSchedule, schoolConfig, grade, cells]);

  useEffect(() => {
    if (!initialTarget?.className) return;
    setGrade(Number(initialTarget.grade || String(initialTarget.className).split("-")[0] || 1));
    setClassName(initialTarget.className);
    setSelectedDay(Number(initialTarget.day || 1));
    setSelectedPeriod(Number(initialTarget.period || 1));
  }, [initialTarget?.nonce]);

  const classCells = useMemo(() => (cells || []).filter((c) => c.className === className), [cells, className]);
  const findSlot = (d, p) => classCells.find((c) => c.dayOfWeek === d && c.period === p);
  const currentSlot = findSlot(selectedDay, selectedPeriod);
  const effectiveBrush = dragBrush || activeBrush;

  // 현재 선택/드래그 중인 교사가 (d, p)에 다른 반 수업 중인지 즉시 반환
  const findTeacherConflict = (tid, d, p) => {
    if (!tid) return null;
    return (cells || []).find((c) => c.dayOfWeek === d && c.period === p && c.className !== className && (c.teacherId === tid || c.coTeacherId === tid || (c.coTeacherIds || []).includes(tid))) || null;
  };

  const quickPlaceBrush = async (d, p, brush) => {
    if (!brush) return;
    const ex = findSlot(d, p);
    if (brush.isEraser) { if (ex) await handleDeleteSlot(ex); return; }
    const conflict = findTeacherConflict(brush.teacherId, d, p);
    if (conflict) {
      onNotify("교사 시간 충돌 차단", `${brush.teacherName || teachersMap[brush.teacherId]?.name || ""} 선생님은 ${DAYS[d]}요일 ${p}교시에 이미 ${conflict.className}반(${conflict.subject}) 수업 중입니다.`, true);
      return;
    }
    try {
      await apiFetch(serverUrl, "/api/timetable/cells", user.id, {
        method: "POST",
        body: JSON.stringify({ id: ex?.id || "", dayOfWeek: d, period: p, className, grade: Number(grade), subject: brush.subject, teacherId: brush.teacherId, room: brush.room || `${className}교실`, isLocked: Boolean(ex?.isLocked) }),
      });
      onRefresh();
    } catch (err) {
      onNotify("수동 배치 실패", err.message, true);
    }
  };

  const handleDropSlotCell = async (d, p) => {
    if (dragBrush) { const b = dragBrush; setDragBrush(null); await quickPlaceBrush(d, p, b); return; }
    if (dragSlot && (dragSlot.dayOfWeek !== d || dragSlot.period !== p)) {
      const src = dragSlot; setDragSlot(null);
      const conflict = findTeacherConflict(src.teacherId, d, p);
      if (conflict) { onNotify("교사 시간 충돌 차단", `${teachersMap[src.teacherId]?.name || ""} 선생님은 해당 교시에 ${conflict.className}반 수업 중입니다.`, true); return; }
      const dst = findSlot(d, p);
      try {
        await apiFetch(serverUrl, "/api/timetable/cells", user.id, { method: "POST", body: JSON.stringify({ ...src, id: dst?.id || "", dayOfWeek: d, period: p }) });
        await apiFetch(serverUrl, `/api/timetable/cells?id=${encodeURIComponent(src.id)}`, user.id, { method: "DELETE" });
        onRefresh();
      } catch (err) { onNotify("수업 이동 실패", err.message, true); }
    }
  };

  const selectSlot = (d, p) => {
    setSelectedDay(d);
    setSelectedPeriod(p);
    const ex = findSlot(d, p);
    if (ex) {
      setSubject(ex.subject || "");
      setSubjectCode(ex.subjectCode || "");
      setTeacherId(ex.teacherId || regularTeachers[0]?.id || "");
      setCoTeacherId(ex.coTeacherId || "");
      setCoTeacherIds(ex.coTeacherIds || []);
      setRoom(ex.room || `${className}교실`);
      setElectiveGroup(ex.electiveGroup || "");
    } else {
      setRoom(`${className}교실`);
      setCoTeacherId("");
      setCoTeacherIds([]);
      setElectiveGroup("");
    }
  };

  const handleSaveCell = async (e) => {
    e.preventDefault();
    try {
      await apiFetch(serverUrl, "/api/timetable/cells", user.id, {
        method: "POST",
        body: JSON.stringify({
          id: currentSlot?.id || "",
          dayOfWeek: selectedDay,
          period: selectedPeriod,
          className,
          grade: Number(grade),
          subject,
          subjectCode,
          teacherId,
          coTeacherId,
          coTeacherIds,
          room,
          electiveGroup,
          isLocked: Boolean(currentSlot?.isLocked),
        }),
      });
      onNotify("기초 시간표 저장 완료", `${className}반 ${DAYS[selectedDay]}요일 ${selectedPeriod}교시(${subject})가 반영되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("시간표 저장 오류", err.message, true);
    }
  };

  const handleDeleteSlot = async (slot) => {
    if (!slot?.id) return;
    try {
      await apiFetch(serverUrl, `/api/timetable/cells?id=${encodeURIComponent(slot.id)}`, user.id, { method: "DELETE" });
      onNotify("교시 삭제 완료", `${slot.className}반 ${DAYS[slot.dayOfWeek]}요일 ${slot.period}교시가 비워졌습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("삭제 실패", err.message, true);
    }
  };

  const handleToggleLockCell = async (slot) => {
    if (!slot?.id) return;
    try {
      await apiFetch(serverUrl, "/api/timetable/cells", user.id, {
        method: "POST",
        body: JSON.stringify({ ...slot, isLocked: !slot.isLocked }),
      });
      onNotify(!slot.isLocked ? "이동금지 잠금 설정" : "이동금지 잠금 해제", `${slot.className}반 ${DAYS[slot.dayOfWeek]} ${slot.period}교시 상태가 변경되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("잠금 변경 실패", err.message, true);
    }
  };

  const handleRegisterHardAvoid = async (slot) => {
    if (!slot?.teacherId) return;
    try {
      const tName = teachersMap[slot.teacherId]?.name || slot.teacherId;
      await apiFetch(serverUrl, "/api/timetable/constraints", user.id, {
        method: "POST",
        body: JSON.stringify({
          teacherId: slot.teacherId,
          dayOfWeek: slot.dayOfWeek,
          period: slot.period,
          constraintType: "HARD_AVOID",
          reason: `기초 시간표(${DAYS[slot.dayOfWeek]} ${slot.period}교시) 고정 공강 지정`,
        }),
      });
      onNotify("절대 금지 공강 등록 완료", `${tName} 선생님의 ${DAYS[slot.dayOfWeek]}요일 ${slot.period}교시 고정 공강이 등록되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("공강 등록 실패", err.message, true);
    }
  };

  const handleAutoGenerate = async () => {
    setAutoProgress({ open: true, status: "running", result: null, error: "" });
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/auto-generate", user.id, {
        method: "POST",
        body: JSON.stringify({ grades: [1, 2, 3], classesPerGrade: 0, clearExisting: clearBeforeAuto, useCurriculum: true }),
      });
      setAutoReport(res || null);
      setAutoProgress({ open: true, status: "done", result: res || null, error: "" });
      const unplaced = Number(res?.unplacedCount || 0);
      onNotify(
        "시수표 기준 자동 편성 완료",
        `총 ${res.createdCount}개 교시가 충돌 없이 자동 배치되었습니다.${unplaced > 0 ? ` (미배정 ${unplaced}건 — 아래 원인 진단 확인)` : ""}`,
        unplaced > 0
      );
      onRefresh();
    } catch (err) {
      setAutoProgress({ open: true, status: "error", result: null, error: err?.message || "자동 편성 실패" });
      onNotify("자동 편성 실패", err.message, true);
    }
  };

  const handleImportXLSX = async (file) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/import-xlsx", user.id, { method: "POST", body: form });
      const warns = Array.isArray(res?.warnings) ? res.warnings : [];
      onNotify(warns.length ? "엑셀 업로드 완료 (과목 확인 필요)" : "엑셀 일괄 업로드 완료", warns.length ? `${res.importedCount}건 반영 · 경고 ${warns.length}건: ${warns.slice(0, 2).join(" / ")}` : `${res.importedCount}건의 기초 시간표 셀이 반영되었습니다.`, warns.length > 0);
      onRefresh();
    } catch (err) {
      onNotify("엑셀 업로드 실패", err.message, true);
    }
  };

  const gradeCounts = schoolConfig?.gradeClassCounts || { 1: 2, 2: 2, 3: 2 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <CurriculumDiagnosticsBox report={autoReport} />

      <div className="toolbar-strip no-print">
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {[1, 2, 3].map((g) => (
            <button
              key={g}
              type="button"
              className={`btn btn-sm ${grade === g ? "btn-primary" : ""}`}
              onClick={() => setGrade(g)}
            >
              {g}학년 ({gradeCounts[g] ?? 0}반)
            </button>
          ))}
          <select className="select" style={{ width: 112, padding: "5px 8px", fontWeight: 700 }} value={className} onChange={(e) => { setClassName(e.target.value); setRoom(`${e.target.value}교실`); }}>
            {classOptions.length === 0 ? (
              <option value="">학급 없음</option>
            ) : (
              classOptions.map((c) => <option key={c} value={c}>{c}반</option>)
            )}
          </select>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className={`btn btn-sm ${manualMode ? "btn-primary" : ""}`}
            style={manualMode ? { background: "#f97316", borderColor: "#f97316", color: "#fff" } : { borderColor: "#fdba74", color: "#c2410c", background: "#fff7ed" }}
            onClick={() => setManualMode((v) => !v)}
            title="소규모학교용: 시수표 과목을 드래그앤드롭·1클릭으로 충돌 없이 수동 배치합니다"
          >
            <Hand size={13} /> 수동 드래그 편성 {manualMode ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={bellOpen ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
            onClick={() => setBellOpen((v) => !v)}
          >
            <Clock size={13} /> 일과시간
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={toolsOpen ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
            onClick={() => setToolsOpen((v) => !v)}
          >
            <Sliders size={13} /> 엑셀 · 학급 도구
          </button>
          <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4, color: "#475569", marginLeft: 4 }}>
            <input type="checkbox" checked={clearBeforeAuto} onChange={(e) => setClearBeforeAuto(e.target.checked)} />
            초기화 후 재편성
          </label>
          <button type="button" className="btn btn-sm" style={{ color: "#be123c", borderColor: "#fecdd3" }} onClick={() => setClearModalOpen(true)}>
            <Trash2 size={13} /> 시간표 비우기
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={handleAutoGenerate}>
            <Sparkles size={13} /> 시수표 기준 자동 편성
          </button>
        </div>
      </div>

      {bellOpen && (
        <div className="card">
          <BellScheduleEditor serverUrl={serverUrl} user={user} bellSchedule={bellSchedule} schoolLevel={schoolConfig?.schoolLevel || ""} onRefresh={onRefresh} onNotify={onNotify} />
        </div>
      )}

      {toolsOpen && (
        <div className="surface-flat no-print" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <input className="input" style={{ width: 120, padding: "5px 8px" }} placeholder="새 학급(예:1-4)" value={newClassInput} onChange={(e) => setNewClassInput(e.target.value)} />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const v = newClassInput.trim();
                if (!v) return;
                setCustomClasses((prev) => [...prev, v]);
                setClassName(v);
                setRoom(`${v}교실`);
                setNewClassInput("");
              }}
            >
              <Plus size={13} /> 학급 추가
            </button>
            {onOpenSetup && (
              <button type="button" className="btn btn-sm" onClick={() => onOpenSetup(2)}>
                학급·교시 기준 변경
              </button>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=base-template", "기초시간표_업로드양식.xlsx").catch((err) => onNotify("양식 다운로드 실패", err.message, true))}
            >
              <Download size={13} /> 엑셀 양식 받기
            </button>
            <label className="btn btn-sm" style={{ cursor: "pointer" }}>
              <Upload size={13} /> 엑셀 일괄 업로드
              <input type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => handleImportXLSX(e.target.files?.[0])} />
            </label>
          </div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16 }}>
        <BaseTimetableGrid
          className={className}
          grade={grade}
          periods={periods}
          bellSchedule={bellSchedule}
          schoolConfig={schoolConfig}
          teachersMap={teachersMap}
          findSlot={findSlot}
          selectedDay={selectedDay}
          selectedPeriod={selectedPeriod}
          manualMode={manualMode}
          activeBrush={activeBrush}
          effectiveBrush={effectiveBrush}
          findTeacherConflict={findTeacherConflict}
          onSelectSlot={selectSlot}
          onQuickPlaceBrush={quickPlaceBrush}
          onSetDragSlot={setDragSlot}
          onDropSlotCell={handleDropSlotCell}
          onToggleLockCell={handleToggleLockCell}
          onRegisterHardAvoid={handleRegisterHardAvoid}
          onRequestDeleteSlot={setConfirmDeleteSlot}
        />

        {manualMode ? (
          <ManualTimetablePalette
            serverUrl={serverUrl}
            user={user}
            className={className}
            classCells={classCells}
            regularTeachers={regularTeachers}
            teachersMap={teachersMap}
            activeBrush={activeBrush}
            setActiveBrush={setActiveBrush}
            onStartDragBrush={setDragBrush}
            onEndDragBrush={() => setDragBrush(null)}
          />
        ) : (
          <BaseCellEditorCard
            className={className}
            selectedDay={selectedDay}
            selectedPeriod={selectedPeriod}
            regularTeachers={regularTeachers}
            teachersMap={teachersMap}
            subject={subject}
            setSubject={setSubject}
            subjectCode={subjectCode}
            setSubjectCode={setSubjectCode}
            teacherId={teacherId}
            setTeacherId={setTeacherId}
            coTeacherId={coTeacherId}
            setCoTeacherId={setCoTeacherId}
            coTeacherIds={coTeacherIds}
            setCoTeacherIds={setCoTeacherIds}
            room={room}
            setRoom={setRoom}
            electiveGroup={electiveGroup}
            setElectiveGroup={setElectiveGroup}
            currentSlot={currentSlot}
            onSaveCell={handleSaveCell}
            onRequestDelete={setConfirmDeleteSlot}
          />
        )}
      </div>

      <AutoGenerateProgressModal state={autoProgress} onClose={() => setAutoProgress({ open: false, status: "running" })} />
      <ClearTimetableCellsModal open={clearModalOpen} onOpenChange={setClearModalOpen} serverUrl={serverUrl} user={user} totalCells={cells.length} lockedCells={cells.filter((c) => c.isLocked).length} onCleared={() => { setManualMode(true); onRefresh?.(); }} onNotify={onNotify} />

      <ConfirmDialog
        open={Boolean(confirmDeleteSlot)}
        onOpenChange={(open) => !open && setConfirmDeleteSlot(null)}
        danger
        title="기초 시간표 교시 삭제 확인"
        description={`${confirmDeleteSlot?.className}반 ${DAYS[confirmDeleteSlot?.dayOfWeek || 1]}요일 ${confirmDeleteSlot?.period}교시(${confirmDeleteSlot?.subject || ""})를 삭제하시겠습니까?`}
        confirmLabel="삭제 실행"
        onConfirm={async () => {
          const target = confirmDeleteSlot;
          setConfirmDeleteSlot(null);
          await handleDeleteSlot(target);
        }}
      />
    </div>
  );
}
