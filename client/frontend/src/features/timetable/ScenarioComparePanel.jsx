import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, GitCompare, Save, Sliders, Trash2, Wrench } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { inspectTimetableDetails } from "./scenarioInspector";
import TeacherStreakFixModal from "./TeacherStreakFixModal";

const DAYS = ["", "월", "화", "수", "목", "금"];

function MetricChips({ metrics, activeKey = "", onSelectKey = null }) {
  if (!metrics) return null;
  const chipBtn = (key, label, style) => {
    const active = activeKey === key;
    if (!onSelectKey) {
      return <span key={key} className="badge" style={style}>{label}</span>;
    }
    return (
      <button
        key={key}
        type="button"
        className="badge"
        onClick={() => onSelectKey(active ? "" : key)}
        title="클릭하여 상세 내역 확인 및 바로 수정"
        style={{
          ...style,
          border: active ? "2px solid #1e3a8a" : "1px solid transparent",
          cursor: "pointer",
          fontFamily: "inherit",
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
      <span className="badge badge-blue">종합 {metrics.score}점</span>
      <span className="badge">총 {metrics.totalCells}교시</span>
      {chipBtn("conflicts", `충돌 ${metrics.conflictCount}건`, { background: metrics.conflictCount === 0 ? "#dcfce7" : "#fee2e2", color: metrics.conflictCount === 0 ? "#166534" : "#991b1b" })}
      {chipBtn("hard", `금지 위반 ${metrics.hardAvoidViolated}건`, { background: metrics.hardAvoidViolated === 0 ? "#dcfce7" : "#fee2e2", color: metrics.hardAvoidViolated === 0 ? "#166534" : "#991b1b" })}
      {chipBtn("soft", `기피 ${metrics.softAvoidViolated}건`, { background: "#e0f2fe", color: "#075985" })}
      {chipBtn("streaks", `4연강+ ${metrics.consecutive4Plus}회 · 3연강 ${metrics.consecutive3Count}회`, { background: metrics.consecutive4Plus === 0 ? "#f1f5f9" : "#fef3c7", color: "#334155" })}
      {chipBtn("freeday", `전일 공강 ${metrics.freeDayTeachers}명`, { background: "#f0fdf4", color: "#15803d" })}
    </div>
  );
}

// ScenarioComparePanel은 현재 정규 시간표 점검 현황을 확인하고 항목 클릭 시 즉시 해당 교시·제약 수정으로 연결하며,
// A/B/C 편성안을 저장·비교·채택합니다.
export default function ScenarioComparePanel({
  serverUrl,
  user,
  cells,
  teachers = [],
  onJumpToBuilder,
  onJumpToConstraints,
  onRefresh,
  onHistoryRefresh,
  onNotify,
}) {
  const [scenarios, setScenarios] = useState([]);
  const [currentMetrics, setCurrentMetrics] = useState(null);
  const [constraints, setConstraints] = useState([]);
  const [activeInspect, setActiveInspect] = useState("");
  const [slotCode, setSlotCode] = useState("A");
  const [name, setName] = useState("A안 - 고정 공강 우선");
  const [description, setDescription] = useState("부장회의·기피교시 제약을 우선 반영한 초안");
  const [confirmAction, setConfirmAction] = useState(null);
  const [teacherModal, setTeacherModal] = useState(null);

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const loadScenarios = useCallback(async () => {
    try {
      const [res, cons] = await Promise.all([
        apiFetch(serverUrl, "/api/timetable/scenarios", user.id),
        apiFetch(serverUrl, "/api/timetable/constraints", user.id).catch(() => []),
      ]);
      setScenarios(res.scenarios || []);
      setCurrentMetrics(res.currentMetrics || null);
      setConstraints(cons || []);
    } catch (err) {
      onNotifyRef.current?.("시나리오 목록 조회 실패", err.message, true);
    }
  }, [serverUrl, user?.id]);

  const details = useMemo(() => inspectTimetableDetails(cells, teachers, constraints), [cells, teachers, constraints]);

  useEffect(() => {
    loadScenarios();
  }, [loadScenarios, cells]);

  const handleSaveScenario = async (e) => {
    e.preventDefault();
    try {
      const saved = await apiFetch(serverUrl, "/api/timetable/scenarios", user.id, {
        method: "POST",
        body: JSON.stringify({ slotCode, name, description }),
      });
      onNotify("시나리오 저장 완료", `${saved.slotCode}안('${saved.name}') · 종합 ${saved.metrics?.score || 0}점`);
      await loadScenarios();
    } catch (err) {
      onNotify("시나리오 저장 실패", err.message, true);
    }
  };

  const handleApply = async (sc) => {
    try {
      await apiFetch(serverUrl, "/api/timetable/scenarios/apply", user.id, {
        method: "POST",
        body: JSON.stringify({ scenarioId: sc.id }),
      });
      onNotify("시나리오 채택 완료", `'${sc.name}'이 정규 시간표로 적용되었습니다. (Ctrl+Z로 직전 상태 복원 가능)`);
      await loadScenarios();
      onHistoryRefresh?.();
      onRefresh?.();
    } catch (err) {
      onNotify("시나리오 적용 실패", err.message, true);
    }
  };

  const handleDelete = async (id) => {
    try {
      await apiFetch(serverUrl, `/api/timetable/scenarios?id=${encodeURIComponent(id)}`, user.id, {
        method: "DELETE",
      });
      onNotify("시나리오 삭제 완료", "선택한 비교 스냅샷이 삭제되었습니다.");
      await loadScenarios();
    } catch (err) {
      onNotify("시나리오 삭제 실패", err.message, true);
    }
  };

  const bestScore = scenarios.reduce((mx, s) => Math.max(mx, s.metrics?.score || 0), -1);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="grid-2">
        <div className="card">
          <h3 style={{ margin: "0 0 8px", fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <GitCompare size={16} /> 현재 정규 시간표 점검 현황
          </h3>
          <div style={{ fontSize: 12, color: "#64748b" }}>
            각 점검 항목 배지를 클릭하면 해당 교사·학급 상세 목록이 열리며 바로 수정 화면으로 이동할 수 있습니다.
          </div>
          <MetricChips metrics={currentMetrics} activeKey={activeInspect} onSelectKey={setActiveInspect} />
        </div>

        <div className="card">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>현재 시간표를 비교안으로 저장</h3>
          <form onSubmit={handleSaveScenario} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="grid-2">
              <select className="select" value={slotCode} onChange={(e) => setSlotCode(e.target.value)}>
                <option value="A">A안 슬롯</option>
                <option value="B">B안 슬롯</option>
                <option value="C">C안 슬롯</option>
                <option value="D">D안 슬롯</option>
              </select>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="편성안 이름" />
            </div>
            <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="비고·특징 설명" />
            <button type="submit" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
              <Save size={14} /> {slotCode}안 저장
            </button>
          </form>
        </div>
      </div>

      {activeInspect && (
        <div className="card" style={{ borderColor: "#93c5fd", background: "#f8faff" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <b style={{ fontSize: 14, color: "#1e3a8a" }}>
              {activeInspect === "conflicts" && `충돌 상세 내역 (${details.conflicts.length}건)`}
              {activeInspect === "hard" && `고정 공강(금지) 위반 내역 (${details.hardViolations.length}건)`}
              {activeInspect === "soft" && `기피 교시 배정 내역 (${details.softViolations.length}건)`}
              {activeInspect === "streaks" && `교사별 3연강 · 4연강+ 현황 (${details.streaks.length}건)`}
              {activeInspect === "freeday" && `전일 공강 확보 교사 명단 (${details.freeDayList.length}명)`}
            </b>
            <div style={{ display: "flex", gap: 6 }}>
              {(activeInspect === "hard" || activeInspect === "soft") && onJumpToConstraints && (
                <button type="button" className="btn btn-sm" onClick={onJumpToConstraints}>
                  <Sliders size={12} /> 공강·기피 제약 화면 열기
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setActiveInspect("")}>닫기</button>
            </div>
          </div>

          {activeInspect === "conflicts" && (
            details.conflicts.length === 0 ? <div style={{ fontSize: 12.5, color: "#087f5b" }}>충돌이 0건입니다.</div> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
                {details.conflicts.map((item, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 10px", background: "#fff", borderRadius: 8, border: "1px solid #fecaca", fontSize: 12 }}>
                    <span><span className="badge badge-red" style={{ marginRight: 6 }}>{item.type}</span>{item.label}</span>
                    {onJumpToBuilder && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => onJumpToBuilder(item.cell)}>
                        <Wrench size={12} /> 바로 수정 <ArrowRight size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          )}

          {(activeInspect === "hard" || activeInspect === "soft") && (() => {
            const list = activeInspect === "hard" ? details.hardViolations : details.softViolations;
            return list.length === 0 ? <div style={{ fontSize: 12.5, color: "#087f5b" }}>위반 항목이 0건입니다.</div> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
                {list.map((item, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 10px", background: "#fff", borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }}>
                    <span>{item.label}</span>
                    {onJumpToBuilder && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => onJumpToBuilder(item.cell)}>
                        <Wrench size={12} /> 바로 수정 <ArrowRight size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}

          {activeInspect === "streaks" && (
            details.streaks.length === 0 ? <div style={{ fontSize: 12.5, color: "#087f5b" }}>3연강 이상 연속 수업이 없습니다.</div> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto" }}>
                {details.streaks.map((st, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 10px", background: "#fff", borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }}>
                    <span>
                      <span className={`badge ${st.len >= 4 ? "badge-red" : "badge-amber"}`} style={{ marginRight: 6 }}>{st.len}연강</span>
                      <b>{st.teacherName}</b> ({st.subject}) · {DAYS[st.day]}요일 {st.startP}~{st.endP}교시
                      <span style={{ color: "#64748b", marginLeft: 6 }}>[{st.classes}]</span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        const tObj = (teachers || []).find((x) => x.id === st.teacherId) || { id: st.teacherId, name: st.teacherName, subject: st.subject };
                        setTeacherModal({ teacher: tObj, initialCellId: st.cell?.id || "" });
                      }}
                    >
                      <Wrench size={12} /> 교사 시간표 수정 <ArrowRight size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )
          )}

          {activeInspect === "freeday" && (
            details.freeDayList.length === 0 ? <div style={{ fontSize: 12.5, color: "#64748b" }}>전일 공강이 확보된 교사가 없습니다.</div> : (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {details.freeDayList.map((f, i) => (
                  <button
                    key={i}
                    type="button"
                    className="badge badge-green"
                    style={{ padding: "5px 9px", cursor: "pointer", border: "1px solid #86efac", fontFamily: "inherit" }}
                    title="클릭하여 교사 시간표 확인 및 수정"
                    onClick={() => {
                      const tObj = (teachers || []).find((x) => x.id === f.teacherId) || { id: f.teacherId, name: f.teacherName, subject: f.subject };
                      setTeacherModal({ teacher: tObj, initialCellId: "" });
                    }}
                  >
                    <b>{f.teacherName}</b> ({f.subject} · 주 {f.total}시간) — {f.freeDays.join("·")}요일 공강
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      )}

      <div className="card">
        <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>저장된 시나리오 A/B/C 비교 ({scenarios.length}개)</h3>
        {scenarios.length === 0 ? (
          <div style={{ fontSize: 13, color: "#64748b" }}>저장된 시나리오가 없습니다. 위 양식에서 A안부터 저장해 보세요.</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))", gap: 12 }}>
            {scenarios.map((sc) => {
              const isBest = bestScore >= 0 && sc.metrics?.score === bestScore;
              return (
                <div
                  key={sc.id}
                  style={{
                    border: isBest ? "2px solid #2563eb" : "1px solid #cbd5e1",
                    borderRadius: 10,
                    padding: 12,
                    background: isBest ? "#eff6ff" : "#ffffff",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <b>[{sc.slotCode}안] {sc.name}</b>
                      {isBest && <span className="badge badge-blue">최적 점수</span>}
                    </div>
                    <div style={{ fontSize: 12, color: "#475569", marginTop: 4 }}>{sc.description || "설명 없음"}</div>
                    <div style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>저장: {sc.createdBy} · {sc.createdAt}</div>
                    <MetricChips metrics={sc.metrics} />
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setConfirmAction({ type: "apply", scenario: sc })}>
                      <CheckCircle2 size={13} /> 이 안 채택 (정규 반영)
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setConfirmAction({ type: "delete", scenario: sc })}>
                      <Trash2 size={13} /> 삭제
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <TeacherStreakFixModal
        open={Boolean(teacherModal)}
        onOpenChange={(open) => { if (!open) setTeacherModal(null); }}
        serverUrl={serverUrl}
        user={user}
        teacher={teacherModal?.teacher}
        initialCellId={teacherModal?.initialCellId || ""}
        cells={cells}
        teachers={teachers}
        onJumpToBuilder={onJumpToBuilder}
        onRefresh={onRefresh}
        onHistoryRefresh={onHistoryRefresh}
        onNotify={onNotify}
      />

      <ConfirmDialog
        open={Boolean(confirmAction)}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        danger={confirmAction?.type === "delete"}
        title={confirmAction?.type === "apply" ? "시나리오 정규 시간표 채택" : "시나리오 스냅샷 삭제"}
        description={
          confirmAction?.type === "apply"
            ? `[${confirmAction.scenario.slotCode}안] '${confirmAction.scenario.name}'을 현재 정규 시간표로 적용하시겠습니까?\n적용 전 상태는 실행취소(Ctrl+Z) 이력에 자동 보관됩니다.`
            : `[${confirmAction?.scenario?.slotCode}안] '${confirmAction?.scenario?.name}' 스냅샷을 삭제하시겠습니까?`
        }
        confirmLabel={confirmAction?.type === "apply" ? "이 안 채택" : "삭제 실행"}
        onConfirm={async () => {
          const act = confirmAction;
          setConfirmAction(null);
          if (!act) return;
          if (act.type === "apply") {
            await handleApply(act.scenario);
          } else {
            await handleDelete(act.scenario.id);
          }
        }}
      />
    </div>
  );
}
