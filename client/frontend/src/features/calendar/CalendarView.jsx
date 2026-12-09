import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { CalendarDays, CalendarRange, Download, FileSpreadsheet, FileText, Inbox, PlusCircle, Printer, Trash2, Upload } from "lucide-react";
import { apiFetch, getAuthToken, hasRole, printDesktopWindow } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ActionMenu from "../../components/ui/ActionMenu";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import CalendarEventForm from "./CalendarEventForm";
import CalendarHwpxImportModal from "./CalendarHwpxImportModal";
import CalendarResetModal from "./CalendarResetModal";
import { MonthlyCalendarGrid, StagingQueueTable, WeeklyBriefingTable } from "./CalendarViewsGrid";
import { DEFAULT_BELL_PRESETS, formatLocalYMD } from "./calendarUtils";

// CalendarView는 월간 달력·주간업무표·취합 대기함 3종 뷰 전환과 다일·휴업일·시종 프리셋·반복 일정 관리를 제공합니다.
export default function CalendarView({ serverUrl, user, events, teachers, schoolConfig, onRefresh, onNotify }) {
  const [viewMode, setViewMode] = useState("month");
  const [departmentFilter, setDepartmentFilter] = useState("ALL");
  const [showForm, setShowForm] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [quickDate, setQuickDate] = useState(() => formatLocalYMD(new Date()));
  const [activeMonth, setActiveMonth] = useState(() => formatLocalYMD(new Date()).slice(0, 7));
  const [activeWeekDate, setActiveWeekDate] = useState(() => formatLocalYMD(new Date()));
  const [bellPresets, setBellPresets] = useState(DEFAULT_BELL_PRESETS);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [hwpxParseResult, setHwpxParseResult] = useState(null);
  const [hwpxModalOpen, setHwpxModalOpen] = useState(false);
  const [hwpxImporting, setHwpxImporting] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const isEventAdmin = hasRole(user, "EVENT_ADMIN");

  useEffect(() => {
    let active = true;
    apiFetch(serverUrl, "/api/calendar/bell-presets", user.id)
      .then((list) => {
        if (active && Array.isArray(list) && list.length > 0) setBellPresets(list);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [serverUrl, user.id]);

  const departments = useMemo(() => {
    const set = new Set();
    (schoolConfig?.departments || []).forEach((d) => {
      const clean = String(d || "").trim();
      if (clean) set.add(clean);
    });
    (events || []).forEach((ev) => {
      const clean = String(ev.department || "").trim();
      if (clean) set.add(clean);
    });
    return ["ALL", ...Array.from(set)];
  }, [events, schoolConfig?.departments]);

  const filteredEvents = useMemo(() => {
    if (departmentFilter === "ALL") return events || [];
    return (events || []).filter((ev) => String(ev.department || "").trim() === departmentFilter);
  }, [events, departmentFilter]);

  const counts = useMemo(() => {
    const list = filteredEvents;
    return {
      total: list.length,
      staging: list.filter((e) => e.status === "STAGING").length,
      approved: list.filter((e) => e.status === "APPROVED").length,
      holiday: list.filter((e) => e.linkType === "HOLIDAY").length,
    };
  }, [filteredEvents]);

  const handleCommit = async (eventId, approve) => {
    try {
      await apiFetch(serverUrl, "/api/calendar/commit", user.id, {
        method: "POST",
        body: JSON.stringify({ eventId, approve }),
      });
      onNotify(approve ? "행사 최종 확정 반영" : "행사 반려", approve ? "시간표·시종·시수 원장 연동이 완료되었습니다." : "행사 신청이 반려되었습니다.");
      onRefresh();
    } catch (err) {
      onNotify("처리 실패", err.message, true);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(serverUrl, `/api/calendar/events?id=${encodeURIComponent(deleteTarget.id)}`, user.id, {
        method: "DELETE",
      });
      onNotify("행사 삭제 완료", `'${deleteTarget.title}' 일정이 삭제되었습니다.`);
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      onNotify("행사 삭제 실패", err.message, true);
    } finally {
      setDeleting(false);
    }
  };

  const openCreateForm = (dateStr) => {
    setEditingEvent(null);
    setQuickDate(dateStr || formatLocalYMD(new Date()));
    setShowForm(true);
  };

  const openEditForm = (ev) => {
    setEditingEvent(ev);
    setShowForm(true);
  };

  const handleImportCalendarXLSX = async (file) => {
    if (!file) return;
    try {
      const form = new FormData();
      form.append("file", file);
      const token = getAuthToken();
      const resp = await fetch(`${serverUrl}/api/calendar/import-xlsx?autoApprove=${isEventAdmin ? "1" : "0"}`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : { "X-Teacher-ID": user.id },
        body: form,
      });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.error || "학사일정 엑셀 업로드 실패");
      onNotify("학사일정 엑셀 업로드 완료", `${res.importedCount}건의 일정이 ${res.autoApproved ? "즉시 확정" : "취합 대기함으로"} 등록되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("엑셀 업로드 실패", err.message, true);
    }
  };

  const postUpload = async (path, file) => {
    const form = new FormData();
    form.append("file", file);
    const token = getAuthToken();
    const resp = await fetch(`${serverUrl}${path}`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : { "X-Teacher-ID": user.id },
      body: form,
    });
    return { resp, res: await resp.json() };
  };

  const handleParseCalendarHWPX = async (file) => {
    if (!file) return;
    try {
      const { resp, res } = await postUpload("/api/calendar/parse-hwpx", file);
      if (!resp.ok) throw new Error(res.error || "한글(.hwpx) 학사일정 분석 실패");
      setHwpxParseResult(res);
      setHwpxModalOpen(true);
    } catch (err) {
      onNotify("한글(.hwpx) 분석 실패", err.message, true);
    }
  };

  // 엑셀은 먼저 창체 운영계획 모양인지 본다(2026-12-04): 맞으면 미리보기 창, 아니면 기존 학사일정 양식으로 바로 등록.
  const handleUploadXLSX = async (file) => {
    if (!file) return;
    try {
      const { resp, res } = await postUpload("/api/calendar/parse-activity-xlsx", file);
      if (resp.ok && (res.events || []).length > 0) {
        setHwpxParseResult(res);
        setHwpxModalOpen(true);
        return;
      }
      if (resp.ok || resp.status !== 422) throw new Error(res.error || "창체 운영계획에서 행사를 찾지 못했습니다");
    } catch (err) {
      onNotify("창체 운영계획 분석 실패", err.message, true);
      return;
    }
    handleImportCalendarXLSX(file);
  };

  const handleApplyCalendarHWPX = async (selectedEvents, autoApprove) => {
    setHwpxImporting(true);
    try {
      const res = await apiFetch(serverUrl, "/api/calendar/import-batch", user.id, {
        method: "POST",
        body: JSON.stringify({ events: selectedEvents, autoApprove }),
      });
      setHwpxModalOpen(false);
      onNotify(`${hwpxParseResult?.sourceLabel || "한글(.hwpx) 학사일정"} 등록 완료`, `${res.importedCount}건의 일정이 ${res.autoApproved ? "즉시 확정" : "취합 대기함으로"} 반영되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("일괄 등록 실패", err.message, true);
    } finally {
      setHwpxImporting(false);
    }
  };

  const handleConfirmReset = async (payload) => {
    setResetting(true);
    try {
      const res = await apiFetch(serverUrl, "/api/calendar/events/clear", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
        retryOnNetworkError: true,
      });
      setResetModalOpen(false);
      onNotify("주중·월중 행사 초기화 완료", `${res.deletedCount}건의 행사가 삭제되었습니다 (잔여 ${res.remainingCount}건).`);
      onRefresh();
    } catch (err) {
      onNotify("행사 초기화 실패", err.message, true);
    } finally {
      setResetting(false);
    }
  };

  const exportMenuItems = [
    {
      label: `주중 행사표·요일별 (${activeWeekDate} 주, .hwpx)`,
      icon: FileText,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/hwpx?kind=calendar&scope=week&layout=day&date=${encodeURIComponent(activeWeekDate)}`, `주중행사표_요일별_${activeWeekDate}.hwpx`).catch((e) => onNotify("한글 출력 실패", e.message, true)),
    },
    {
      label: `주중 행사표·요일별 인쇄 / PDF`,
      icon: Printer,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/print?kind=calendar&scope=week&layout=day&date=${encodeURIComponent(activeWeekDate)}`, `주중행사표_요일별_${activeWeekDate}.html`, { openInTab: true }).catch((e) => onNotify("인쇄 열기 실패", e.message, true)),
    },
    {
      label: `주중 행사표·요일별 (.xlsx)`,
      icon: FileSpreadsheet,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/xlsx?kind=calendar&scope=week&date=${encodeURIComponent(activeWeekDate)}`, `주중행사표_요일별_${activeWeekDate}.xlsx`).catch((e) => onNotify("엑셀 출력 실패", e.message, true)),
    },
    { separator: true },
    {
      label: `주중 행사표·부서×요일 (.hwpx)`,
      icon: FileText,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/hwpx?kind=calendar&scope=week&layout=dept&date=${encodeURIComponent(activeWeekDate)}`, `주중행사표_부서별_${activeWeekDate}.hwpx`).catch((e) => onNotify("한글 출력 실패", e.message, true)),
    },
    {
      label: `주중 행사표·부서×요일 A4가로 인쇄 / PDF`,
      icon: Printer,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/print?kind=calendar&scope=week&layout=dept&date=${encodeURIComponent(activeWeekDate)}`, `주중행사표_부서별_${activeWeekDate}.html`, { openInTab: true }).catch((e) => onNotify("인쇄 열기 실패", e.message, true)),
    },
    { separator: true },
    {
      label: `월중 행사표 A4가로 달력 (${activeMonth}, 인쇄/PDF)`,
      icon: Printer,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/print?kind=calendar&scope=month&layout=calendar&month=${encodeURIComponent(activeMonth)}`, `월중행사표_${activeMonth}.html`, { openInTab: true }).catch((e) => onNotify("인쇄 열기 실패", e.message, true)),
    },
    {
      label: `월중 행사표 (${activeMonth}, .hwpx)`,
      icon: FileText,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/hwpx?kind=calendar&scope=month&month=${encodeURIComponent(activeMonth)}`, `월중행사표_${activeMonth}.hwpx`).catch((e) => onNotify("한글 출력 실패", e.message, true)),
    },
    {
      label: `월중 행사표 (${activeMonth}, .xlsx)`,
      icon: FileSpreadsheet,
      onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/xlsx?kind=calendar&scope=month&month=${encodeURIComponent(activeMonth)}`, `월중행사표_${activeMonth}.xlsx`).catch((e) => onNotify("엑셀 출력 실패", e.message, true)),
    },
    { separator: true },
    {
      label: "연간 전체 학사일정 (.hwpx)",
      icon: FileText,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/hwpx?kind=calendar", "주중월중_학사일정표.hwpx").catch((e) => onNotify("한글 출력 실패", e.message, true)),
    },
    {
      label: "연간 전체 학사일정 (.xlsx)",
      icon: FileSpreadsheet,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=calendar", "주중월중_학사일정.xlsx").catch((e) => onNotify("엑셀 출력 실패", e.message, true)),
    },
    ...(isEventAdmin ? [{
      label: "학사일정 업로드 양식 (.xlsx)",
      icon: Download,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=calendar-template", "학사일정_업로드양식.xlsx").catch((e) => onNotify("양식 받기 실패", e.message, true)),
    }] : []),
    {
      label: "현재 화면 인쇄",
      icon: Printer,
      onSelect: () => printDesktopWindow(),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <Tabs.Root value={viewMode} onValueChange={setViewMode} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="toolbar-strip no-print">
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Tabs.List className="radix-tabs-list" aria-label="학사일정 보기 전환">
              <Tabs.Trigger value="month" className="radix-tabs-trigger">
                <CalendarDays size={14} /> 월간 달력
              </Tabs.Trigger>
              <Tabs.Trigger value="week" className="radix-tabs-trigger">
                <CalendarRange size={14} /> 주간업무표
              </Tabs.Trigger>
              <Tabs.Trigger value="staging" className="radix-tabs-trigger">
                <Inbox size={14} /> 취합 대기함 {counts.staging > 0 ? `(${counts.staging})` : ""}
              </Tabs.Trigger>
            </Tabs.List>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", fontVariantNumeric: "tabular-nums" }}>
              <span className="badge badge-gray">전체 {counts.total}</span>
              {counts.staging > 0 && <span className="badge badge-amber">대기 {counts.staging}</span>}
              <span className="badge badge-green">확정 {counts.approved}</span>
              {counts.holiday > 0 && <span className="badge badge-red">휴업 {counts.holiday}</span>}
            </div>
          </div>

          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <select className="select" style={{ width: 138, padding: "5px 8px" }} value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)}>
              {departments.map((d) => <option key={d} value={d}>{d === "ALL" ? "전체 부서" : d}</option>)}
            </select>
            {isEventAdmin && (
              <label className="btn btn-sm" style={{ cursor: "pointer" }} title="학사일정 엑셀(.xlsx)·한글(.hwpx), 창체 운영계획 엑셀을 올립니다. 창체 운영계획은 미리보기에서 골라 등록합니다">
                <Upload size={13} /> 일정 업로드 (.xlsx·.hwpx)
                <input
                  type="file"
                  accept=".xlsx,.hwpx"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      if (f.name.toLowerCase().endsWith(".hwpx")) {
                        handleParseCalendarHWPX(f);
                      } else {
                        handleUploadXLSX(f);
                      }
                    }
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            {isEventAdmin && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ color: "#be123c", borderColor: "#fecdd3" }}
                onClick={() => setResetModalOpen(true)}
                title="등록된 주중·월중 행사를 전체·창체 전용·월 단위로 초기화합니다"
              >
                <Trash2 size={13} /> 행사 초기화
              </button>
            )}
            <ActionMenu triggerLabel="출력·양식" triggerIcon={FileText} items={exportMenuItems} />
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openCreateForm()}>
              <PlusCircle size={14} /> 새 행사 등록
            </button>
          </div>
        </div>

        <Tabs.Content value="month">
          <MonthlyCalendarGrid
            events={filteredEvents}
            teachers={teachers}
            user={user}
            isEventAdmin={isEventAdmin}
            onCommit={handleCommit}
            onEdit={openEditForm}
            onDelete={setDeleteTarget}
            onQuickAddDate={openCreateForm}
            onMonthChange={setActiveMonth}
          />
        </Tabs.Content>
        <Tabs.Content value="week">
          <WeeklyBriefingTable
            events={filteredEvents}
            teachers={teachers}
            user={user}
            isEventAdmin={isEventAdmin}
            onCommit={handleCommit}
            onEdit={openEditForm}
            onDelete={setDeleteTarget}
            onWeekChange={setActiveWeekDate}
          />
        </Tabs.Content>
        <Tabs.Content value="staging">
          <StagingQueueTable
            events={filteredEvents}
            teachers={teachers}
            user={user}
            isEventAdmin={isEventAdmin}
            onCommit={handleCommit}
            onEdit={openEditForm}
            onDelete={setDeleteTarget}
          />
        </Tabs.Content>
      </Tabs.Root>

      <Dialog.Root open={showForm} onOpenChange={(open) => { if (!open) { setShowForm(false); setEditingEvent(null); } }}>
        <Dialog.Portal>
          <Dialog.Overlay className="radix-dialog-overlay" />
          <Dialog.Content
            className="radix-dialog-content"
            style={{ width: "min(820px, 95vw)", maxHeight: "90vh", overflowY: "auto", padding: 18 }}
          >
            <Dialog.Title style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
              {editingEvent ? "학사 행사 수정" : "새 학사 행사 등록"}
            </Dialog.Title>
            <CalendarEventForm
              serverUrl={serverUrl}
              user={user}
              teachers={teachers}
              schoolConfig={schoolConfig}
              bellPresets={bellPresets}
              editingEvent={editingEvent}
              initialDate={quickDate}
              inModal
              onSaved={() => { setShowForm(false); setEditingEvent(null); onRefresh(); }}
              onCancel={() => { setShowForm(false); setEditingEvent(null); }}
              onNotify={onNotify}
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title="학사 행사 삭제"
        description={deleteTarget ? `'${deleteTarget.title}' (${deleteTarget.eventDate}) 일정을 삭제하고 연동된 결보강·시종 상태를 정리하시겠습니까?` : ""}
        confirmLabel="삭제"
        danger
        busy={deleting}
        onConfirm={handleConfirmDelete}
      />

      <CalendarHwpxImportModal
        open={hwpxModalOpen}
        onOpenChange={setHwpxModalOpen}
        parseResult={hwpxParseResult}
        onApply={handleApplyCalendarHWPX}
        busy={hwpxImporting}
      />

      <CalendarResetModal
        open={resetModalOpen}
        onOpenChange={setResetModalOpen}
        events={events}
        activeMonth={activeMonth}
        onConfirm={handleConfirmReset}
        busy={resetting}
      />
    </div>
  );
}
