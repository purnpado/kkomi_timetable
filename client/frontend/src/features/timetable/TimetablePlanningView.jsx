import React, { useCallback, useEffect, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { BookOpenCheck, History, Lock, Redo2, Sliders, Undo2, Unlock, Workflow, Wrench } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import AppTooltip from "../../components/ui/AppTooltip";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import CurriculumLoadManager from "./CurriculumLoadManager";
import ConstraintManager from "./ConstraintManager";
import TimetableWorkflowPanel from "./TimetableWorkflowPanel";
import BaseTimetableBuilder from "./BaseTimetableBuilder";
import ScenarioComparePanel from "./ScenarioComparePanel";
import { useTimetableHistory } from "./useTimetableHistory";

const PHASE_META = {
  COLLECTING: { label: "1단계 · 시수 취합 중", tone: "blue" },
  DRAFT_REVIEW: { label: "2단계 · 가편성 검토 중", tone: "amber" },
  LOCKED: { label: "3단계 · 정규 시간표 확정 잠금", tone: "red" },
};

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
  const defaultTab = isAdmin ? "curriculum" : "workflow";
  const [subTab, setSubTab] = useState(requestedSubTab || defaultTab);
  const [workflowState, setWorkflowState] = useState({ phase: "COLLECTING" });
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [builderTarget, setBuilderTarget] = useState(null);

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
      const wf = await apiFetch(serverUrl, "/api/timetable/workflow", user.id);
      if (wf) setWorkflowState(wf);
    } catch { /* ignore */ }
  }, [serverUrl, user?.id]);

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

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="toolbar-strip">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Tabs.Root value={subTab} onValueChange={setSubTab}>
            <Tabs.List className="radix-tabs-list" aria-label="시간표 편성 세부 메뉴">
              {isAdmin ? (
                <>
                  <Tabs.Trigger value="curriculum" className="radix-tabs-trigger">
                    <BookOpenCheck size={14} /> 1. 시수 배정
                  </Tabs.Trigger>
                  <Tabs.Trigger value="workflow" className="radix-tabs-trigger">
                    <Workflow size={14} /> 2. 창체·협업
                  </Tabs.Trigger>
                  <Tabs.Trigger value="constraints" className="radix-tabs-trigger">
                    <Sliders size={14} /> 3. 공강 제약
                  </Tabs.Trigger>
                  <Tabs.Trigger value="builder" className="radix-tabs-trigger">
                    <Wrench size={14} /> 4. 자동 편성
                  </Tabs.Trigger>
                  <Tabs.Trigger value="scenarios" className="radix-tabs-trigger">
                    <History size={14} /> 5. A/B/C안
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
            text="1단계 시수 배정 → 2단계 전학년 창체·협업 → 3단계 교사 공강 제약 → 4단계 자동 편성·기초 편집 → 5단계 A/B/C안 비교 순으로 진행한 뒤 확정 잠금하면 학기 중 실수를 방지할 수 있습니다."
          />
        </div>

        {isAdmin && (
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
      ) : (
        <TimetableWorkflowPanel
          serverUrl={serverUrl}
          user={user}
          schoolConfig={schoolConfig}
          teachers={teachers}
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
