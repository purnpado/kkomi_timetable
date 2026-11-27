import React, { useEffect, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { AlertTriangle, CheckSquare, ChevronLeft, ChevronRight, ClipboardCopy, ClipboardList, Compass, FileSpreadsheet, FileText, Grid3x3, Inbox, Lock, Printer, Redo2, TableProperties, Undo2, Zap } from "lucide-react";
import TimetableCanvas from "../../components/canvas/TimetableCanvas";
import { apiFetch, hasRegularClasses, hasRole, isFacultyTeacher, isSubstituteExcluded } from "../../events/eventStore";
import { buildTimetableNoticeText, copyTextToClipboard } from "../../utils/messengerNotice";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ActionMenu from "../../components/ui/ActionMenu";
import AppTooltip from "../../components/ui/AppTooltip";
import { SwitchToggle } from "../../components/ui/SmartVisualKit";
import ChainSwapPreview from "./ChainSwapPreview";
import MasterBoardGridView from "./MasterBoardGridView";
import { buildTimetableExportMenuItems } from "./timetableExportItems";
import MultiWeekAbsenceView, { addDaysISO, getMondayISO } from "./MultiWeekAbsenceView";
import SwapExplorerModal from "./SwapExplorerModal";
import TimetableRequestAndNEISPanel from "./TimetableRequestAndNEISPanel";
import SemesterLedgerPanel from "./SemesterLedgerPanel";
import { useTimetableHistory } from "./useTimetableHistory";

const ALLOWED_TABS = new Set(["board", "mastergrid", "multiweek", "requests", "ledger"]);

// TimetableView는 그룹 2 [결보강 · 시간표 운영] 전용 화면입니다.
// 주간·다주간 시간표(Canvas), 주중 미출근 일괄 대책, 결보강 신청·승인함, 학기 시수 원장·나이스 4개 탭으로 슬림화되어
// 학기 중 일상 운영에 집중하며 일과계 즉시 반영 스위치 및 정규 잠금 안전장치를 제공합니다.
export default function TimetableView({
  serverUrl,
  user,
  cells,
  teachers,
  requests,
  bellSchedule,
  schoolConfig,
  requestedSubTab = "",
  onRefresh,
  onOpenApproval,
  onRespondAgreement,
  onNotify,
}) {
  const [subTab, setSubTab] = useState(ALLOWED_TABS.has(requestedSubTab) ? requestedSubTab : "board");
  const [selectedWeekStart, setSelectedWeekStart] = useState(() => getMondayISO());
  const [changeScope, setChangeScope] = useState("DATE_ONLY");
  const [moveWholeBlock, setMoveWholeBlock] = useState(true);
  const [instantApply, setInstantApply] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [selectedCellId, setSelectedCellId] = useState("");
  const [workflowState, setWorkflowState] = useState({ phase: "COLLECTING" });
  const [weekCells, setWeekCells] = useState(null);
  const [filterClass, setFilterClass] = useState("ALL");
  const [activeChain, setActiveChain] = useState(null);
  const [reason, setReason] = useState("학년 협의 및 수업 교환");
  const [reqType, setReqType] = useState("SWAP");
  const [sourceId, setSourceId] = useState(cells[0]?.id || "");
  const [partnerId, setPartnerId] = useState("");

  useEffect(() => {
    if (requestedSubTab && ALLOWED_TABS.has(requestedSubTab)) {
      setSubTab(requestedSubTab);
    }
  }, [requestedSubTab]);

  useEffect(() => {
    let alive = true;
    apiFetch(serverUrl, "/api/timetable/workflow", user.id)
      .then((wf) => { if (alive && wf) setWorkflowState(wf); })
      .catch(() => { });
    return () => { alive = false; };
  }, [serverUrl, user?.id, cells]);

  const isLocked = workflowState.phase === "LOCKED";
  useEffect(() => {
    if (isLocked && changeScope !== "DATE_ONLY") {
      setChangeScope("DATE_ONLY");
      if (!selectedWeekStart) setSelectedWeekStart(getMondayISO());
    }
  }, [isLocked, changeScope, selectedWeekStart]);

  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const partnerTeachers = useMemo(() => {
    const list =
      reqType === "SUBSTITUTE"
        ? facultyTeachers.filter((t) => !isSubstituteExcluded(t))
        : facultyTeachers.filter(hasRegularClasses);
    return list.length > 0 ? list : facultyTeachers;
  }, [facultyTeachers, reqType]);

  useEffect(() => {
    if (partnerTeachers.length === 0) {
      if (partnerId) setPartnerId("");
      return;
    }
    if (!partnerTeachers.some((t) => t.id === partnerId)) {
      setPartnerId(partnerTeachers[0].id);
    }
  }, [partnerTeachers, partnerId]);

  useEffect(() => {
    if (cells.length > 0 && !cells.some((c) => c.id === sourceId)) {
      setSourceId(cells[0].id);
    }
  }, [cells, sourceId]);

  useEffect(() => {
    let alive = true;
    if (!selectedWeekStart) {
      setWeekCells(null);
      return;
    }
    apiFetch(serverUrl, `/api/timetable/cells?weekStart=${encodeURIComponent(selectedWeekStart)}`, user.id)
      .then((res) => { if (alive) setWeekCells(res || []); })
      .catch(() => { if (alive) setWeekCells(null); });
    return () => { alive = false; };
  }, [serverUrl, user?.id, selectedWeekStart, cells]);

  const activeCells = selectedWeekStart && weekCells ? weekCells : cells;

  const teachersMap = useMemo(() => {
    const m = {};
    (teachers || []).forEach((t) => { m[t.id] = t; });
    return m;
  }, [teachers]);

  const classList = useMemo(() => {
    const set = new Set((cells || []).map((c) => c.className));
    return ["ALL", ...Array.from(set).sort()];
  }, [cells]);

  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const pendingCount = (requests || []).filter((r) => r.status === "STAGING").length;
  const approvedList = (requests || []).filter((r) => r.status === "APPROVED");
  const { historyStatus, handleUndo, handleRedo } = useTimetableHistory({
    serverUrl,
    userId: user?.id,
    isAdmin,
    cells,
    onRefresh,
    onNotify,
  });

  const handleEvaluateDrop = async (sourceCell, targetDay, targetPeriod) => {
    try {
      return await apiFetch(serverUrl, "/api/timetable/evaluate", user.id, {
        method: "POST",
        body: JSON.stringify({
          sourceCellId: sourceCell.id,
          targetDay,
          targetPeriod,
          targetClass: sourceCell.className,
          targetTeacher: sourceCell.teacherId,
          targetDate: changeScope === "DATE_ONLY" ? selectedWeekStart || getMondayISO() : "",
          moveWholeBlock,
        }),
      });
    } catch {
      return { signal: "RED", reason: "서버 판정 연결 오류" };
    }
  };

  const handleRequestFromCanvas = async (srcCell, tgtCell, targetDay, targetPeriod, evalRes) => {
    if (evalRes.mode === "TRIANGLE" || evalRes.mode === "QUAD" || evalRes.mode === "BLOCK_MOVE") {
      setActiveChain({ evalResult: evalRes });
      onNotify(
        `${evalRes.chainSteps?.length || 3}단계 변경 경로 확인`,
        isAdmin && instantApply
          ? "아래 연쇄 교환 미리보기에서 [즉시 반영]을 눌러 바로 적용할 수 있습니다."
          : "아래 연쇄 교환 미리보기에서 단계별 변경 과정을 확인한 뒤 신청하세요."
      );
      return;
    }
    const effectiveScope = isLocked ? "DATE_ONLY" : changeScope;
    const isDateOnly = effectiveScope === "DATE_ONLY";
    const effDate = isDateOnly ? srcCell.lessonDate || selectedWeekStart || getMondayISO() : "";
    const targetTeacherId = tgtCell ? tgtCell.teacherId : srcCell.teacherId;
    const isSelfOnly = !tgtCell || targetTeacherId === user.id;
    const instant = Boolean(isAdmin && instantApply);

    try {
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify({
          requestType: evalRes.mode || (tgtCell ? "SWAP" : "MOVE"),
          scope: effectiveScope,
          sourceDate: effDate,
          targetDate: effDate,
          requesterId: user.id,
          requesterName: teachersMap[srcCell.teacherId]?.name || user.name,
          partnerId: targetTeacherId,
          partnerName: tgtCell ? teachersMap[tgtCell.teacherId]?.name || tgtCell.teacherId : "빈 교시 이동",
          partnerAgreed: instant || isSelfOnly,
          autoApprove: instant,
          sourceCell: srcCell,
          targetCell: tgtCell || { ...srcCell, id: "", dayOfWeek: targetDay, period: targetPeriod },
          chainSteps: evalRes.chainSteps || [],
          reason: `[시간표 ${isDateOnly ? "일회성" : "정규"}:${evalRes.mode}] ${evalRes.reason}`,
        }),
      });
      onNotify(
        instant ? "일과계 즉시 반영 완료" : isSelfOnly ? "결보강 승인 대기함 등록 완료" : "수업교환 요청 등록 (상대 동의 대기)",
        instant
          ? "대기열을 생략하고 시간표에 즉시 반영되었습니다."
          : isSelfOnly
            ? "시간표 담당교사가 최종 선택(서버 반영)을 누르면 반영됩니다."
            : "상대 교사 화면에 동의 알림이 전송되었습니다. 동의 후 일과계 승인으로 반영됩니다."
      );
      onRefresh();
    } catch (err) {
      onNotify("등록 오류", err.message, true);
    }
  };

  const thisMonday = getMondayISO();
  const exportMenuItems = buildTimetableExportMenuItems({
    serverUrl, user, filterClass, selectedWeekStart, onNotify,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <Tabs.Root value={subTab} onValueChange={setSubTab}>
          <Tabs.List className="radix-tabs-list" aria-label="결보강·시간표 운영 세부 메뉴">
            <Tabs.Trigger value="board" className="radix-tabs-trigger">
              <TableProperties size={14} /> 주간 · 다주간 시간표
            </Tabs.Trigger>
            <Tabs.Trigger value="mastergrid" className="radix-tabs-trigger">
              <Grid3x3 size={14} /> 전교사·전학급 장판지
            </Tabs.Trigger>
            <Tabs.Trigger value="multiweek" className="radix-tabs-trigger">
              <AlertTriangle size={14} /> 주중 미출근 일괄 대책
            </Tabs.Trigger>
            <Tabs.Trigger value="requests" className="radix-tabs-trigger">
              <Inbox size={14} /> 결보강 신청 · 승인함
              {pendingCount > 0 && <span className="badge badge-amber" style={{ marginLeft: 4 }}>{pendingCount}</span>}
            </Tabs.Trigger>
            <Tabs.Trigger value="ledger" className="radix-tabs-trigger">
              <ClipboardList size={14} /> 학기 시수 원장 · 나이스
            </Tabs.Trigger>
          </Tabs.List>
        </Tabs.Root>

        {isAdmin && (
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={approvedList.length === 0}
              onClick={async () => {
                const text = buildTimetableNoticeText(approvedList);
                const ok = await copyTextToClipboard(text);
                onNotify(ok ? "메신저 공지문 복사 완료" : "복사 실패", ok ? `확정된 결보강 ${Math.min(15, approvedList.length)}건을 클립보드에 복사했습니다. 쿨메신저·카톡에 붙여넣으세요.` : "클립보드 접근이 거부되었습니다.", !ok);
              }}
            >
              <ClipboardCopy size={13} /> 결보강 공지 복사
            </button>
            <AppTooltip content={historyStatus.lastUndo ? `Ctrl+Z: ${historyStatus.lastUndo}` : "실행취소 (Ctrl+Z)"}>
              <button type="button" className="btn btn-sm" disabled={!historyStatus.canUndo} onClick={handleUndo}>
                <Undo2 size={14} /> 실행취소 ({historyStatus.undoCount || 0})
              </button>
            </AppTooltip>
            <AppTooltip content={historyStatus.lastRedo ? `Ctrl+Y: ${historyStatus.lastRedo}` : "다시실행 (Ctrl+Y)"}>
              <button type="button" className="btn btn-sm" disabled={!historyStatus.canRedo} onClick={handleRedo}>
                <Redo2 size={14} /> 다시실행 ({historyStatus.redoCount || 0})
              </button>
            </AppTooltip>
          </div>
        )}
      </div>

      {subTab === "mastergrid" ? (
        <MasterBoardGridView
          serverUrl={serverUrl}
          cells={activeCells}
          teachers={teachers}
          teachersMap={teachersMap}
          weekStart={selectedWeekStart}
          onEvaluateDrop={handleEvaluateDrop}
          onRequestCommit={handleRequestFromCanvas}
          onNotify={onNotify}
        />
      ) : subTab === "multiweek" ? (
        <MultiWeekAbsenceView
          serverUrl={serverUrl}
          user={user}
          teachers={teachers}
          baseCells={cells}
          activeWeekStart={selectedWeekStart || thisMonday}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      ) : subTab === "requests" ? (
        <TimetableRequestAndNEISPanel
          mode="requests"
          serverUrl={serverUrl}
          user={user}
          isAdmin={isAdmin}
          isLocked={isLocked}
          cells={cells}
          requests={requests}
          approvedList={approvedList}
          teachersMap={teachersMap}
          partnerTeachers={partnerTeachers}
          reqType={reqType}
          setReqType={setReqType}
          sourceId={sourceId}
          setSourceId={setSourceId}
          partnerId={partnerId}
          setPartnerId={setPartnerId}
          reason={reason}
          setReason={setReason}
          changeScope={changeScope}
          setChangeScope={setChangeScope}
          selectedWeekStart={selectedWeekStart}
          onOpenApproval={onOpenApproval}
          onRespondAgreement={onRespondAgreement}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      ) : subTab === "ledger" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <SemesterLedgerPanel serverUrl={serverUrl} user={user} onNotify={onNotify} />
          <TimetableRequestAndNEISPanel
            mode="neis"
            serverUrl={serverUrl}
            user={user}
            isAdmin={isAdmin}
            isLocked={isLocked}
            cells={cells}
            requests={requests}
            approvedList={approvedList}
            teachersMap={teachersMap}
            partnerTeachers={partnerTeachers}
            reqType={reqType}
            setReqType={setReqType}
            sourceId={sourceId}
            setSourceId={setSourceId}
            partnerId={partnerId}
            setPartnerId={setPartnerId}
            reason={reason}
            setReason={setReason}
            changeScope={changeScope}
            setChangeScope={setChangeScope}
            selectedWeekStart={selectedWeekStart}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        </div>
      ) : (
        <>
          <div className="card" style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: 16 }}>주간 · 다주간 시간표</h2>
                <select className="select" style={{ width: 144, padding: "5px 8px", fontWeight: 700 }} value={filterClass} onChange={(e) => setFilterClass(e.target.value)}>
                  {classList.map((c) => (
                    <option key={c} value={c}>{c === "ALL" ? "전체 학급 보기" : `${c}반 시간표`}</option>
                  ))}
                </select>
                {isLocked && (
                  <span className="badge badge-red"><Lock size={11} /> 정규 잠금 · 일회성만 허용</span>
                )}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {isAdmin && (
                  <div
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 6, padding: "3px 9px", borderRadius: 8,
                      background: instantApply ? "#e6fcf5" : "#f8fafc", border: `1px solid ${instantApply ? "#20c997" : "#e2e8f0"}`,
                    }}
                  >
                    <SwitchToggle checked={instantApply} onCheckedChange={setInstantApply} label="즉시 반영" />
                    {instantApply && <Zap size={12} color="#099268" />}
                  </div>
                )}
                <button type="button" className="btn btn-sm" onClick={() => setExplorerOpen(true)}>
                  <Compass size={13} /> 교체 탐색
                </button>
                {isAdmin && (
                  <button type="button" className={`btn btn-sm ${pendingCount > 0 ? "btn-primary" : ""}`} onClick={onOpenApproval}>
                    <CheckSquare size={13} /> 비교 승인 ({pendingCount})
                  </button>
                )}
                <ActionMenu triggerLabel="문서 출력" triggerIcon={FileText} items={exportMenuItems} />
              </div>
            </div>

            <div className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, padding: "6px 10px", marginBottom: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" style={{ padding: "4px 7px" }} title="이전 주" onClick={() => setSelectedWeekStart(addDaysISO(selectedWeekStart || thisMonday, -7))}>
                  <ChevronLeft size={13} />
                </button>
                <button type="button" className={`btn btn-sm ${selectedWeekStart === thisMonday ? "btn-primary" : ""}`} onClick={() => setSelectedWeekStart(thisMonday)}>이번 주</button>
                <button type="button" className={`btn btn-sm ${selectedWeekStart === addDaysISO(thisMonday, 7) ? "btn-primary" : ""}`} onClick={() => setSelectedWeekStart(addDaysISO(thisMonday, 7))}>+1주</button>
                <button type="button" className={`btn btn-sm ${selectedWeekStart === addDaysISO(thisMonday, 14) ? "btn-primary" : ""}`} onClick={() => setSelectedWeekStart(addDaysISO(thisMonday, 14))}>+2주</button>
                <button type="button" className="btn btn-sm" style={{ padding: "4px 7px" }} title="다음 주" onClick={() => setSelectedWeekStart(addDaysISO(selectedWeekStart || thisMonday, 7))}>
                  <ChevronRight size={13} />
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${selectedWeekStart === "" ? "btn-primary" : ""}`}
                  onClick={() => { setSelectedWeekStart(""); if (!isLocked) setChangeScope(""); }}
                >
                  정규 기본
                </button>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <select className="select" style={{ width: 170, padding: "4px 7px", fontSize: 12 }} value={isLocked ? "DATE_ONLY" : changeScope} onChange={(e) => setChangeScope(e.target.value)}>
                  <option value="DATE_ONLY">일회성 변경 (해당 주만)</option>
                  <option value="" disabled={isLocked}>{isLocked ? "정규 수정 (잠금됨)" : "정규 영구 수정"}</option>
                </select>
                <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, color: "#475569" }}>
                  <input type="checkbox" checked={moveWholeBlock} onChange={(e) => setMoveWholeBlock(e.target.checked)} />
                  연강 통째이동
                </label>
                <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {selectedWeekStart ? `${selectedWeekStart} ~ ${addDaysISO(selectedWeekStart, 4)}` : "매주 공통"}
                </span>
              </div>
            </div>

            <TimetableCanvas
              cells={activeCells}
              teachersMap={teachersMap}
              bellSchedule={bellSchedule}
              schoolConfig={schoolConfig}
              filterClass={filterClass}
              weekStart={selectedWeekStart}
              onSelectCell={(c) => { setSelectedCellId(c.id); setSourceId(c.id); }}
              onEvaluateDrop={handleEvaluateDrop}
              onRequestCommit={handleRequestFromCanvas}
            />
          </div>

          <ChainSwapPreview
            serverUrl={serverUrl}
            user={user}
            cells={activeCells}
            teachersMap={teachersMap}
            weekStart={selectedWeekStart}
            changeScope={isLocked ? "DATE_ONLY" : changeScope}
            defaultInstantApply={instantApply}
            activeChain={activeChain}
            onClearChain={() => setActiveChain(null)}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />

          <SwapExplorerModal
            open={explorerOpen}
            onOpenChange={setExplorerOpen}
            serverUrl={serverUrl}
            user={user}
            cells={activeCells}
            teachersMap={teachersMap}
            weekStart={selectedWeekStart || thisMonday}
            defaultScope={isLocked ? "DATE_ONLY" : changeScope}
            initialSourceId={selectedCellId || sourceId}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        </>
      )}
    </div>
  );
}
