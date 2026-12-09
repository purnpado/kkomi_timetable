import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft, ArrowRight, BookOpenCheck, CheckCircle2, History, Lock, Redo2, ShieldCheck, Sliders, Undo2, Unlock, Workflow, Wrench } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import AppTooltip from "../../components/ui/AppTooltip";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import CurriculumLoadManager from "./CurriculumLoadManager";
import ConstraintManager from "./ConstraintManager";
import TimetableWorkflowPanel from "./TimetableWorkflowPanel";
import BaseTimetableBuilder from "./BaseTimetableBuilder";
import ScenarioComparePanel from "./ScenarioComparePanel";
import DraftFeedbackCard from "./DraftFeedbackCard";
import { useTimetableHistory } from "./useTimetableHistory";

const PHASE_META = {
  COLLECTING: { label: "1단계 · 시수 취합 중", tone: "blue" },
  DRAFT_REVIEW: { label: "2단계 · 가편성 검토 중", tone: "amber" },
  LOCKED: { label: "3단계 · 정규 시간표 확정 잠금", tone: "red" },
};

const WORKFLOW_PHASES = [
  { key: "COLLECTING", label: "1단계 · 교과별 시수 취합", desc: "교과부장 시수표 입력·제출" },
  { key: "DRAFT_REVIEW", label: "2단계 · 가편성 검토", desc: "교사 피드백 수집·조정" },
  { key: "LOCKED", label: "3단계 · 최종 확정 잠금", desc: "정규 수정 잠금 · 일회성만 허용" },
];

const PLANNING_STEPS = [
  { key: "workflow", step: 1, title: "1. 창체·협업", hint: "먼저 동아리·자치·자유학기 등 전학년 창체 요일·교시를 정하고 [일괄 반영]을 누르세요." },
  { key: "curriculum", step: 2, title: "2. 시수 배정", hint: "창체 시수를 반영해 교사별·학급별 주당 시수를 배정한 뒤 다음 단계로 넘어가세요." },
  { key: "constraints", step: 3, title: "3. 공강 제약", hint: "회의·순회·기피 교시 등 고정 공강을 설정합니다. 특별한 제약이 없으면 바로 다음으로 넘어가도 됩니다." },
  { key: "builder", step: 4, title: "4. 자동 편성", hint: "자동 편성 실행 또는 수동 드래그 편성으로 기초 시간표를 완성하세요." },
  { key: "scenarios", step: 5, title: "5. A/B/C안·확정", hint: "완성된 시간표를 비교·채택하고 [최종 확정 잠금]하면 편성이 완료됩니다." },
];

// TimetablePlanningView는 그룹 1 [시간표 편성] 전용 화면입니다.
// 일과계·최고관리자에게는 시수 배정·공강 제약·창체/협업·기초 시간표·A/B/C 시나리오 5개 탭을 제공하고,
// 일반 교사에게는 교과협의회 제출·가편성 피드백과 시수표 열람·엑셀 제출 위주로 간결하게 노출합니다.
export default function TimetablePlanningView({
  serverUrl,
  user,
  cells,
  teachers,
  bellSchedule,
  schoolConfig,
  requestedSubTab = "",
  onNavigate,
  onRefresh,
  onNotify,
}) {
  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const defaultTab = "workflow";
  const [subTab, setSubTab] = useState(requestedSubTab || defaultTab);
  const [workflowState, setWorkflowState] = useState({ phase: "COLLECTING" });
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [builderTarget, setBuilderTarget] = useState(null);
  const [planCounts, setPlanCounts] = useState({ loads: 0, creative: 0 });

  useEffect(() => {
    if (!requestedSubTab) return;
    if (!isAdmin && requestedSubTab !== "workflow" && requestedSubTab !== "curriculum") {
      setSubTab("workflow");
      return;
    }
    setSubTab(requestedSubTab);
  }, [requestedSubTab, isAdmin]);

  const loadWorkflow = useCallback(async () => {
    try {
      const [wf, loadData] = await Promise.all([
        apiFetch(serverUrl, "/api/timetable/workflow", user.id),
        isAdmin ? apiFetch(serverUrl, "/api/timetable/loads", user.id).catch(() => null) : Promise.resolve(null),
      ]);
      if (wf) setWorkflowState(wf);
      if (loadData) {
        setPlanCounts({
          loads: Array.isArray(loadData.loads) ? loadData.loads.length : 0,
          creative: Array.isArray(loadData.config?.creativeActivities) ? loadData.config.creativeActivities.length : 0,
        });
      }
    } catch { /* ignore */ }
  }, [serverUrl, user?.id, isAdmin]);

  useEffect(() => {
    loadWorkflow();
  }, [loadWorkflow, cells]);

  const { historyStatus, loadHistory, handleUndo, handleRedo } = useTimetableHistory({
    serverUrl,
    userId: user?.id,
    isAdmin,
    cells,
    onRefresh,
    onNotify,
  });

  const handlePhaseChange = async (nextPhase) => {
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/workflow/phase", user.id, {
        method: "POST",
        body: JSON.stringify({ phase: nextPhase, note: `${user.name} 단계 전환` }),
      });
      setWorkflowState(res || { phase: nextPhase });
      onNotify?.("편성 단계 전환 완료", `${WORKFLOW_PHASES.find((p) => p.key === nextPhase)?.label || nextPhase} 상태로 변경되었습니다.`);
      onRefresh?.();
    } catch (err) {
      onNotify?.("단계 전환 실패", err.message, true);
    }
  };

  const handleUnlockWorkflow = async () => {
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/workflow/phase", user.id, {
        method: "POST",
        body: JSON.stringify({ phase: "DRAFT_REVIEW", note: `${user.name} 정규 시간표 잠금 해제` }),
      });
      setWorkflowState(res || { phase: "DRAFT_REVIEW" });
      setUnlockConfirmOpen(false);
      onNotify?.("정규 시간표 잠금 해제", "2단계(가편성 검토)로 전환되어 정규 시간표를 편집할 수 있습니다.");
      onRefresh?.();
    } catch (err) {
      onNotify?.("잠금 해제 실패", err.message, true);
    }
  };

  const phaseMeta = PHASE_META[workflowState.phase] || PHASE_META.COLLECTING;
  const isLocked = workflowState.phase === "LOCKED";
  const placedCellCount = useMemo(() => (cells || []).filter((c) => !c.effectiveDate).length, [cells]);
  const activeStepIdx = Math.max(0, PLANNING_STEPS.findIndex((s) => s.key === subTab));
  const activeStep = PLANNING_STEPS[activeStepIdx] || PLANNING_STEPS[0];
  const prevStep = activeStepIdx > 0 ? PLANNING_STEPS[activeStepIdx - 1] : null;
  const nextStep = activeStepIdx < PLANNING_STEPS.length - 1 ? PLANNING_STEPS[activeStepIdx + 1] : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="toolbar-strip">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Tabs.Root value={subTab} onValueChange={setSubTab}>
            <Tabs.List className="radix-tabs-list" aria-label="시간표 편성 세부 메뉴">
              {isAdmin ? (
                <>
                  <Tabs.Trigger value="workflow" className="radix-tabs-trigger">
                    <Workflow size={14} /> 1. 창체·협업
                  </Tabs.Trigger>
                  <Tabs.Trigger value="curriculum" className="radix-tabs-trigger">
                    <BookOpenCheck size={14} /> 2. 시수 배정
                  </Tabs.Trigger>
                  <Tabs.Trigger value="constraints" className="radix-tabs-trigger">
                    <Sliders size={14} /> 3. 공강 제약
                  </Tabs.Trigger>
                  <Tabs.Trigger value="builder" className="radix-tabs-trigger">
                    <Wrench size={14} /> 4. 자동 편성
                  </Tabs.Trigger>
                  <Tabs.Trigger value="scenarios" className="radix-tabs-trigger">
                    <History size={14} /> 5. A/B/C안·확정
                  </Tabs.Trigger>
                </>
              ) : (
                <>
                  <Tabs.Trigger value="workflow" className="radix-tabs-trigger">
                    <Workflow size={14} /> 교과협의회 제출 · 피드백
                  </Tabs.Trigger>
                  <Tabs.Trigger value="curriculum" className="radix-tabs-trigger">
                    <BookOpenCheck size={14} /> 교과 시수표 열람 · 제출
                  </Tabs.Trigger>
                </>
              )}
            </Tabs.List>
          </Tabs.Root>
          <span className={`badge badge-${phaseMeta.tone}`}>
            {isLocked && <Lock size={11} />} {phaseMeta.label}
          </span>
          <HelpTip
            label="시간표 편성 진행 순서"
            text="1단계 전학년 창체·협업 → 2단계 시수 배정 → 3단계 교사 공강 제약 → 4단계 자동 편성·기초 편집 → 5단계 A/B/C안 비교 순으로 진행한 뒤 확정 잠금하면 학기 중 실수를 방지할 수 있습니다."
          />
        </div>

        {isAdmin && (subTab === "builder" || subTab === "scenarios") && (
          <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
            <AppTooltip content={historyStatus.lastUndo ? `Ctrl+Z: ${historyStatus.lastUndo}` : "실행취소 (Ctrl+Z)"}>
              <button type="button" className="btn btn-sm" disabled={!historyStatus.canUndo} onClick={handleUndo} aria-label="실행취소">
                <Undo2 size={14} /> {historyStatus.undoCount || 0}
              </button>
            </AppTooltip>
            <AppTooltip content={historyStatus.lastRedo ? `Ctrl+Y: ${historyStatus.lastRedo}` : "다시실행 (Ctrl+Y)"}>
              <button type="button" className="btn btn-sm" disabled={!historyStatus.canRedo} onClick={handleRedo} aria-label="다시실행">
                <Redo2 size={14} /> {historyStatus.redoCount || 0}
              </button>
            </AppTooltip>
          </div>
        )}
      </div>

      {isAdmin && (
        <div
          className="card"
          style={{
            padding: "9px 14px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            background: "linear-gradient(90deg, #fffaf4 0%, #f8fafc 100%)",
            borderColor: "#fed7aa",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12.5 }}>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
              {activeStep.step}/5 단계
            </span>
            <span style={{ color: "#334155", fontWeight: 600 }}>{activeStep.hint}</span>
            <span className={`badge ${planCounts.creative > 0 ? "badge-green" : "badge-gray"}`}>
              {planCounts.creative > 0 && <CheckCircle2 size={11} />} 창체 {planCounts.creative}슬롯
            </span>
            <span className={`badge ${planCounts.loads > 0 ? "badge-green" : "badge-gray"}`}>
              {planCounts.loads > 0 && <CheckCircle2 size={11} />} 시수 {planCounts.loads}건
            </span>
            <span className={`badge ${placedCellCount > 0 ? "badge-green" : "badge-gray"}`}>
              {placedCellCount > 0 && <CheckCircle2 size={11} />} 편성 {placedCellCount}교시
            </span>
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
            {prevStep && (
              <button type="button" className="btn btn-sm" onClick={() => setSubTab(prevStep.key)}>
                <ArrowLeft size={13} /> 이전
              </button>
            )}
            {nextStep ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setSubTab(nextStep.key)}>
                다음: {nextStep.title} <ArrowRight size={13} />
              </button>
            ) : (
              <button type="button" className="btn btn-sm btn-green" onClick={() => onNavigate?.("timetable")}>
                결보강 · 시간표 운영으로 <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {isLocked && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <AlertBox
            tone="red"
            title="정규 시간표 확정 잠금 안전장치 작동 중"
            items={[
              {
                badge: workflowState.lockedBy ? `잠금자: ${workflowState.lockedBy}` : "확정 잠금",
                message: "학기 중 실수로 인한 정규 시간표 영구 변동을 차단하고 있습니다. 일상 수업 교환·결보강은 [결보강 · 시간표 운영]에서 일회성(해당 주만)으로 처리하세요.",
              },
            ]}
          />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate?.("timetable")}>
              결보강 · 시간표 운영으로 이동
            </button>
            {isAdmin && (
              <button type="button" className="btn btn-sm btn-danger" onClick={() => setUnlockConfirmOpen(true)}>
                <Unlock size={13} /> 정규 시간표 잠금 해제 (가편성 복귀)
              </button>
            )}
          </div>
        </div>
      )}

      {!isAdmin && (
        <div className="card" style={{ padding: "10px 14px", background: "#f8faff", borderColor: "#bfdbfe", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ fontSize: 12.5, color: "#1e3a8a" }}>
            <b>교과협의회 제출 · 가편성 피드백 전용 화면</b> · 학기 중 일상 수업교환·결보강 신청은 <b>[결보강 · 시간표 운영]</b> 메뉴를 이용해 주세요.
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onNavigate?.("timetable")}>
            결보강 · 시간표 운영 열기
          </button>
        </div>
      )}

      {subTab === "curriculum" ? (
        <CurriculumLoadManager
          serverUrl={serverUrl}
          user={user}
          teachers={teachers}
          onOpenSetup={(step) => onNavigate?.("school-setup", { setupStep: step || 1 })}
          onOpenWorkflow={() => setSubTab("workflow")}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      ) : isAdmin && subTab === "constraints" ? (
        <ConstraintManager serverUrl={serverUrl} user={user} teachers={teachers} onRefresh={onRefresh} onNotify={onNotify} />
      ) : subTab === "workflow" ? (
        <TimetableWorkflowPanel
          serverUrl={serverUrl}
          user={user}
          schoolConfig={schoolConfig}
          teachers={teachers}
          cells={cells}
          onOpenSubjectBoard={() => setSubTab("curriculum")}
          onRefresh={() => {
            loadWorkflow();
            onRefresh?.();
          }}
          onNotify={onNotify}
        />
      ) : isAdmin && subTab === "builder" ? (
        <BaseTimetableBuilder
          serverUrl={serverUrl}
          user={user}
          cells={cells}
          teachers={teachers}
          bellSchedule={bellSchedule}
          schoolConfig={schoolConfig}
          initialTarget={builderTarget}
          historyStatus={historyStatus}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onOpenSetup={(step) => onNavigate?.("school-setup", { setupStep: step || 2 })}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      ) : isAdmin && subTab === "scenarios" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <ScenarioComparePanel
            serverUrl={serverUrl}
            user={user}
            cells={cells}
            teachers={teachers}
            onJumpToBuilder={(cell) => {
              if (cell) setBuilderTarget({ grade: cell.grade || 1, className: cell.className, day: cell.dayOfWeek, period: cell.period, nonce: Date.now() });
              setSubTab("builder");
            }}
            onJumpToConstraints={() => setSubTab("constraints")}
            onRefresh={onRefresh}
            onHistoryRefresh={loadHistory}
            onNotify={onNotify}
          />
          <DraftFeedbackCard serverUrl={serverUrl} user={user} onNotify={onNotify} />
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
                  <ShieldCheck size={17} color="#3b5bdb" /> 시간표 편성 3단계 상태 관리 & 최종 확정(Lock)
                </h3>
                <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                  최종 확정 잠금 상태에서는 실수로 인한 정규 시간표 영구 수정을 차단하며, 일회성(특정 주·일자) 결보강·교환만 허용됩니다.
                </div>
              </div>
              {isLocked && (
                <span className="badge badge-red"><Lock size={12} /> 정규 시간표 잠금 중 ({workflowState.lockedBy})</span>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10, marginTop: 12 }}>
              {WORKFLOW_PHASES.map((p) => {
                const active = workflowState.phase === p.key;
                return (
                  <div key={p.key} style={{ padding: 12, borderRadius: 10, border: active ? "2px solid #3b5bdb" : "1px solid #cbd5e1", background: active ? "#edf2ff" : "#fff" }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{p.label}</div>
                    <div style={{ fontSize: 11.5, color: "#475569", margin: "4px 0 8px" }}>{p.desc}</div>
                    <button type="button" className={`btn btn-sm ${active ? "btn-primary" : ""}`} disabled={active} onClick={() => handlePhaseChange(p.key)}>
                      {active ? "현재 단계" : "이 단계로 전환"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <TimetableWorkflowPanel
          serverUrl={serverUrl}
          user={user}
          schoolConfig={schoolConfig}
          teachers={teachers}
          cells={cells}
          onRefresh={() => {
            loadWorkflow();
            onRefresh?.();
          }}
          onNotify={onNotify}
        />
      )}

      <ConfirmDialog
        open={unlockConfirmOpen}
        onOpenChange={setUnlockConfirmOpen}
        title="정규 시간표 잠금 해제 확인"
        description="잠금을 해제하면 2단계(가편성 검토) 상태로 돌아가 정규 시간표를 직접 수정할 수 있습니다. 작업 완료 후 반드시 다시 [3단계 최종 확정 잠금]으로 전환해 주세요."
        confirmLabel="잠금 해제"
        danger
        onConfirm={handleUnlockWorkflow}
      />
    </div>
  );
}
