import React, { useEffect, useMemo, useState } from "react";
import {
  CalendarDays, Check, FileSpreadsheet, List, Plus, Printer,
  RotateCcw, Settings2, ShieldCheck, Sparkles, X,
} from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import DutyConfigModal from "./DutyConfigModal";
import DutySwapModal from "./DutySwapModal";

function currentMonthStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(ym) {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${ym}-01`, end: `${ym}-${String(last).padStart(2, "0")}` };
}

// buildWeekdayWeeks는 해당 월의 월~금(5열) 주별 날짜 배열을 생성합니다.
function buildWeekdayWeeks(ym) {
  const [y, m] = ym.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const weeks = [];
  let row = [null, null, null, null, null];
  for (let day = 1; day <= lastDay; day++) {
    const dt = new Date(y, m - 1, day);
    const wd = dt.getDay(); // 0=일, 1=월 ... 5=금, 6=토
    if (wd === 0 || wd === 6) continue;
    const idx = wd - 1;
    if (idx === 0 && row.some(Boolean)) {
      weeks.push(row);
      row = [null, null, null, null, null];
    }
    row[idx] = `${ym}-${String(day).padStart(2, "0")}`;
  }
  if (row.some(Boolean)) weeks.push(row);
  return weeks;
}

// DutyScheduleView는 지도 유형별 상단 탭, 월~금 달력 뷰, 클릭 교체(1:1 맞교대·구두 즉시교체), 자동 편성 및 초기화를 제공합니다.
export default function DutyScheduleView({ serverUrl, user, teachers = [], onNotify }) {
  const [month, setMonth] = useState(currentMonthStr);
  const [config, setConfig] = useState(null);
  const [assignments, setAssignments] = useState([]);
  const [swaps, setSwaps] = useState([]);
  const [activeTypeId, setActiveTypeId] = useState("ALL");
  const [viewMode, setViewMode] = useState("calendar"); // calendar | list
  const [onlyMine, setOnlyMine] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [autoStart, setAutoStart] = useState(() => monthRange(currentMonthStr()).start);
  const [autoEnd, setAutoEnd] = useState(() => monthRange(currentMonthStr()).end);
  const [overwrite, setOverwrite] = useState(false);
  const [addSlot, setAddSlot] = useState(null); // { date, typeId, zone, teacherId }
  const [busy, setBusy] = useState(false);

  const isDutyAdmin = hasRole(user, "DUTY_ADMIN");
  const faculty = useMemo(
    () => teachers.filter((t) => t.username !== "admin" && t.username !== "purnpadosori" && !t.isParentHonorary),
    [teachers]
  );

  const enabledTypes = useMemo(() => (config?.types || []).filter((t) => t.enabled), [config]);

  const loadAll = async (targetMonth = month) => {
    try {
      const [cfg, list, sw] = await Promise.all([
        apiFetch(serverUrl, "/api/duty/config", user.id),
        apiFetch(serverUrl, `/api/duty/assignments?month=${encodeURIComponent(targetMonth)}`, user.id),
        apiFetch(serverUrl, "/api/duty/swaps", user.id),
      ]);
      setConfig(cfg);
      setAssignments(list || []);
      setSwaps(sw || []);
      const activeList = (cfg?.types || []).filter((t) => t.enabled);
      setActiveTypeId((prev) => {
        if (prev === "ALL") return activeList[0]?.id || "ALL";
        if (activeList.some((t) => t.id === prev)) return prev;
        return activeList[0]?.id || "ALL";
      });
    } catch (err) {
      onNotify?.("생활·안전지도 조회 오류", err.message, true);
    }
  };

  useEffect(() => {
    const r = monthRange(month);
    setAutoStart(r.start);
    setAutoEnd(r.end);
    loadAll(month);
  }, [month, user?.id]);

  const handleAutoAssign = async () => {
    setBusy(true);
    try {
      const typeIds = activeTypeId !== "ALL" ? [activeTypeId] : [];
      const res = await apiFetch(serverUrl, "/api/duty/auto-assign", user.id, {
        method: "POST",
        body: JSON.stringify({ startDate: autoStart, endDate: autoEnd, typeIds, overwrite }),
      });
      onNotify?.("생활·안전지도 자동 순환 편성 완료", `총 ${res.count || 0}건의 당번이 공휴일·시험일을 제외하고 공정 배정되었습니다.`);
      await loadAll(month);
    } catch (err) {
      onNotify?.("자동 편성 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleClearMonth = async () => {
    try {
      const q = `month=${encodeURIComponent(month)}${activeTypeId !== "ALL" ? `&typeId=${encodeURIComponent(activeTypeId)}` : ""}`;
      const res = await apiFetch(serverUrl, `/api/duty/assignments?${q}`, user.id, { method: "DELETE" });
      onNotify?.("당번표 초기화 완료", `${month} 당번 배정 ${res.deleted || 0}건이 비워졌습니다.`);
      await loadAll(month);
    } catch (err) {
      onNotify?.("초기화 실패", err.message, true);
    }
  };

  const handleQuickAdd = async (e) => {
    e.preventDefault();
    if (!addSlot?.teacherId) return;
    const tp = (config?.types || []).find((t) => t.id === addSlot.typeId) || enabledTypes[0];
    try {
      await apiFetch(serverUrl, "/api/duty/assignments", user.id, {
        method: "POST",
        body: JSON.stringify({
          date: addSlot.date,
          typeId: tp?.id || "custom",
          typeName: tp?.name || "생활지도",
          timeRange: tp?.timeRange || "",
          zone: addSlot.zone || tp?.zones?.[0] || "기본 구역",
          teacherId: addSlot.teacherId,
        }),
      });
      setAddSlot(null);
      loadAll(month);
    } catch (err) {
      onNotify?.("추가 실패", err.message, true);
    }
  };

  const handleResolveSwap = async (swapId, approve) => {
    try {
      await apiFetch(serverUrl, "/api/duty/swaps/resolve", user.id, {
        method: "POST",
        body: JSON.stringify({ swapId, approve }),
      });
      onNotify?.(approve ? "당번 교대 승인" : "당번 교대 반려", approve ? "당번 담당자가 즉시 교체되었습니다." : "교대 요청이 반려되었습니다.");
      loadAll(month);
    } catch (err) {
      onNotify?.("처리 실패", err.message, true);
    }
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const visibleRows = useMemo(
    () => assignments.filter((a) => (activeTypeId === "ALL" || a.typeId === activeTypeId) && (!onlyMine || a.teacherId === user.id)),
    [assignments, activeTypeId, onlyMine, user.id]
  );
  const rowsByDate = useMemo(() => {
    const map = {};
    visibleRows.forEach((r) => {
      if (!map[r.date]) map[r.date] = [];
      map[r.date].push(r);
    });
    return map;
  }, [visibleRows]);

  const weeks = useMemo(() => buildWeekdayWeeks(month), [month]);
  const activeTypeObj = enabledTypes.find((t) => t.id === activeTypeId);
  const myCount = assignments.filter((a) => a.teacherId === user.id).length;
  const pendingSwaps = swaps.filter((s) => s.status === "PENDING");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="card" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldCheck size={18} color="#3b5bdb" /> 생활·안전지도 (급식 · 등하교 정문지도)
            </h2>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              지도 유형별 월간 달력 · 칩 클릭으로 1:1 맞교대 또는 구두 확인 즉시 교체 · 하루 전(D-1) 및 당일 알림
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>이달 {assignments.length}건</span>
            <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>내 당번 {myCount}건</span>
            {pendingSwaps.length > 0 && <span className="badge badge-amber">교대 대기 {pendingSwaps.length}건</span>}
            {isDutyAdmin && (
              <button type="button" className="btn btn-sm" onClick={() => setConfigOpen(true)}>
                <Settings2 size={13} /> 지도 유형·구역·면제 설정
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => downloadAuthenticatedFile(serverUrl, `/api/duty/export?month=${encodeURIComponent(month)}&format=xlsx`, `생활안전지도_${month}.xlsx`).catch((e) => onNotify?.("엑셀 실패", e.message, true))}>
              <FileSpreadsheet size={13} /> 엑셀
            </button>
            <button type="button" className="btn btn-sm" onClick={() => downloadAuthenticatedFile(serverUrl, `/api/duty/export?month=${encodeURIComponent(month)}&format=print`, `생활안전지도_${month}.html`, { openInTab: true }).catch((e) => onNotify?.("인쇄 실패", e.message, true))}>
              <Printer size={13} /> 인쇄
            </button>
          </div>
        </div>

        {/* 지도 유형별 자동 생성 탭 바 (수기 추가 항목 자동 반영) */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div className="segmented-control" role="tablist" aria-label="생활·안전지도 유형 탭">
            {enabledTypes.map((tp) => (
              <button
                key={tp.id}
                type="button"
                role="tab"
                className={`segmented-btn ${activeTypeId === tp.id ? "active" : ""}`}
                onClick={() => setActiveTypeId(tp.id)}
              >
                {tp.name} {tp.timeRange ? `(${tp.timeRange})` : ""}
              </button>
            ))}
            <button type="button" role="tab" className={`segmented-btn ${activeTypeId === "ALL" ? "active" : ""}`} onClick={() => setActiveTypeId("ALL")}>
              전체 보기
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input className="input" type="month" style={{ width: 145 }} value={month} onChange={(e) => setMonth(e.target.value)} />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 600 }}>
              <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
              내 당번만
            </label>
            <div className="segmented-control">
              <button type="button" className={`segmented-btn ${viewMode === "calendar" ? "active" : ""}`} onClick={() => setViewMode("calendar")}><CalendarDays size={12} /> 달력</button>
              <button type="button" className={`segmented-btn ${viewMode === "list" ? "active" : ""}`} onClick={() => setViewMode("list")}><List size={12} /> 목록</button>
            </div>
          </div>
        </div>

        {isDutyAdmin && (
          <div className="surface-flat" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <b style={{ fontSize: 12.5 }}>{activeTypeObj ? `[${activeTypeObj.name}]` : "[전체 유형]"} 자동 순환 편성:</b>
              <input className="input" type="date" style={{ width: 136 }} value={autoStart} onChange={(e) => setAutoStart(e.target.value)} />
              <span>~</span>
              <input className="input" type="date" style={{ width: 136 }} value={autoEnd} onChange={(e) => setAutoEnd(e.target.value)} />
              <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}>
                <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
                기존 덮어쓰기
              </label>
              <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleAutoAssign}>
                <Sparkles size={13} /> 공정 자동 편성
              </button>
            </div>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmClear(true)}>
              <RotateCcw size={12} /> 이달 {activeTypeObj ? activeTypeObj.name : "전체"} 당번표 비우기
            </button>
          </div>
        )}
      </div>

      {addSlot && isDutyAdmin && (
        <form onSubmit={handleQuickAdd} className="card" style={{ borderColor: "#93c5fd", background: "#eff6ff", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <b style={{ fontSize: 12.5 }}>{addSlot.date} 당번 수기 추가:</b>
          <select className="select" style={{ width: 145 }} value={addSlot.typeId} onChange={(e) => setAddSlot({ ...addSlot, typeId: e.target.value })}>
            {enabledTypes.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
          </select>
          <input className="input" style={{ width: 120 }} value={addSlot.zone} onChange={(e) => setAddSlot({ ...addSlot, zone: e.target.value })} placeholder="구역 (예: 정문)" />
          <select className="select" style={{ width: 160 }} value={addSlot.teacherId} onChange={(e) => setAddSlot({ ...addSlot, teacherId: e.target.value })} required>
            <option value="">담당 교사 선택</option>
            {faculty.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.subject || t.position})</option>)}
          </select>
          <button type="submit" className="btn btn-sm btn-primary">추가</button>
          <button type="button" className="btn btn-sm" onClick={() => setAddSlot(null)}>취소</button>
        </form>
      )}

      {viewMode === "calendar" ? (
        <div className="card" style={{ padding: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6, marginBottom: 6, textAlign: "center", fontSize: 12.5, fontWeight: 700, color: "#475569" }}>
            {["월", "화", "수", "목", "금"].map((d) => <div key={d} style={{ padding: "4px 0", background: "#f1f5f9", borderRadius: 6 }}>{d}</div>)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {weeks.map((week, wi) => (
              <div key={wi} style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6 }}>
                {week.map((dateStr, di) => {
                  if (!dateStr) return <div key={di} style={{ minHeight: 92, background: "#f8fafc", borderRadius: 8 }} />;
                  const dayNum = Number(dateStr.slice(8, 10));
                  const isToday = dateStr === todayStr;
                  const items = rowsByDate[dateStr] || [];
                  return (
                    <div
                      key={dateStr}
                      style={{
                        minHeight: 96,
                        padding: 7,
                        borderRadius: 8,
                        border: isToday ? "2px solid #3b5bdb" : "1px solid #e2e8f0",
                        background: isToday ? "#f8faff" : "#ffffff",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 12, fontWeight: 800, color: isToday ? "#3b5bdb" : "#334155", fontVariantNumeric: "tabular-nums" }}>
                          {dayNum}일 {isToday && <span className="badge badge-blue" style={{ fontSize: 10 }}>오늘</span>}
                        </span>
                        {isDutyAdmin && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: "1px 5px", fontSize: 11 }}
                            title="당번 수기 추가"
                            onClick={() => setAddSlot({ date: dateStr, typeId: activeTypeObj?.id || enabledTypes[0]?.id || "", zone: activeTypeObj?.zones?.[0] || "정문", teacherId: "" })}
                          >
                            <Plus size={11} />
                          </button>
                        )}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        {items.map((item) => {
                          const isMine = item.teacherId === user.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setSelectedItem(item)}
                              style={{
                                textAlign: "left",
                                padding: "4px 6px",
                                borderRadius: 6,
                                border: isMine ? "1px solid #16a34a" : "1px solid #cbd5e1",
                                background: isMine ? "#dcfce7" : item.isSwapped ? "#fef3c7" : "#f8fafc",
                                fontSize: 11.5,
                                cursor: "pointer",
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: 4,
                              }}
                              title="클릭하여 당번 확인·교체"
                            >
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {activeTypeId === "ALL" && <span style={{ color: "#475569", marginRight: 3 }}>[{item.typeName.slice(0, 2)}]</span>}
                                <span style={{ color: "#64748b" }}>{item.zone}</span> <b>{item.teacherName}</b>
                              </span>
                              {item.isSwapped && <span style={{ fontSize: 10, color: "#b45309", fontWeight: 700 }}>교대</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="card" style={{ padding: "12px 16px" }}>
          <table className="table table-compact">
            <thead>
              <tr><th>일자</th><th>지도 유형</th><th>시간대</th><th>구역</th><th>담당 교사</th></tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.id} onClick={() => setSelectedItem(row)} style={{ cursor: "pointer", background: row.teacherId === user.id ? "#f0fdf4" : undefined }}>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{row.date}</td>
                  <td><span className="badge badge-blue">{row.typeName}</span></td>
                  <td style={{ fontSize: 12, color: "#475569" }}>{row.timeRange || "-"}</td>
                  <td>{row.zone}</td>
                  <td><b>{row.teacherName}</b> {row.isSwapped && <span className="badge badge-amber">교대됨</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {swaps.length > 0 && (
        <div className="card" style={{ padding: "12px 16px" }}>
          <h3 style={{ margin: "0 0 8px", fontSize: 14.5 }}>당번 교체 · 구두 확인 변경 이력</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {swaps.slice(0, 12).map((sw) => {
              const canResolve = sw.status === "PENDING" && (isDutyAdmin || sw.toTeacherId === user.id);
              return (
                <div key={sw.id} className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: 12.5 }}>
                  <div>
                    {sw.verbalConfirmed && <span className="badge badge-green" style={{ marginRight: 5 }}>구두확인 즉시교체</span>}
                    <b>{sw.date} {sw.typeName}({sw.zone})</b> · {sw.fromTeacherName}
                    {sw.targetDate ? ` ↔ ${sw.targetDate}(${sw.targetZone}) ${sw.toTeacherName}` : ` → ${sw.toTeacherName}`}
                    {sw.reason ? <span style={{ color: "#64748b" }}> ({sw.reason})</span> : null}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className={`badge ${sw.status === "APPROVED" ? "badge-green" : sw.status === "REJECTED" ? "badge-gray" : "badge-amber"}`}>
                      {sw.status === "APPROVED" ? "교체 완료" : sw.status === "REJECTED" ? "반려됨" : "승인 대기"}
                    </span>
                    {canResolve && (
                      <>
                        <button type="button" className="btn btn-sm btn-green" onClick={() => handleResolveSwap(sw.id, true)}><Check size={12} /> 승인</button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleResolveSwap(sw.id, false)}><X size={12} /> 반려</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <DutySwapModal
        open={Boolean(selectedItem)}
        onOpenChange={(o) => !o && setSelectedItem(null)}
        assignment={selectedItem}
        allAssignments={assignments}
        faculty={faculty}
        user={user}
        isDutyAdmin={isDutyAdmin}
        serverUrl={serverUrl}
        onDone={() => loadAll(month)}
        onNotify={onNotify}
      />

      <DutyConfigModal
        open={configOpen}
        onOpenChange={setConfigOpen}
        config={config}
        teachers={teachers}
        serverUrl={serverUrl}
        user={user}
        onSaved={() => loadAll(month)}
        onNotify={onNotify}
      />

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        danger
        title="이달 생활·안전지도 당번표 초기화 확인"
        description={`${month}의 ${activeTypeObj ? `[${activeTypeObj.name}]` : "전체 지도 유형"} 당번 배정을 모두 비우시겠습니까? (지도 유형·구역 설정은 그대로 유지됩니다.)`}
        confirmLabel="당번표 비우기"
        onConfirm={handleClearMonth}
      />
    </div>
  );
}
