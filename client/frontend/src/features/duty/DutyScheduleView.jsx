import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, CalendarDays, Check, FileSpreadsheet, Printer, Settings2, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import DutyConfigModal from "./DutyConfigModal";

function currentMonthStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(ym) {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${ym}-01`, end: `${ym}-${String(last).padStart(2, "0")}` };
}

function formatDateWithDay(dStr) {
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  const d = new Date(`${dStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dStr;
  return `${dStr} (${days[d.getDay()]})`;
}

// DutyScheduleView는 급식지도·등하교 정문지도 등 생활·안전지도 당번표 자동 순환 편성, 1:1 교대 및 출력을 제공합니다.
export default function DutyScheduleView({ serverUrl, user, teachers = [], onNotify }) {
  const [month, setMonth] = useState(currentMonthStr);
  const [config, setConfig] = useState(null);
  const [assignments, setAssignments] = useState([]);
  const [swaps, setSwaps] = useState([]);
  const [configOpen, setConfigOpen] = useState(false);
  const [filterType, setFilterType] = useState("ALL");
  const [onlyMine, setOnlyMine] = useState(false);
  const [autoStart, setAutoStart] = useState(() => monthRange(currentMonthStr()).start);
  const [autoEnd, setAutoEnd] = useState(() => monthRange(currentMonthStr()).end);
  const [overwrite, setOverwrite] = useState(false);
  const [swapTarget, setSwapTarget] = useState(null);
  const [swapToId, setSwapToId] = useState("");
  const [swapReason, setSwapReason] = useState("");
  const [busy, setBusy] = useState(false);

  const isDutyAdmin = hasRole(user, "DUTY_ADMIN");
  const faculty = useMemo(
    () => teachers.filter((t) => t.username !== "admin" && t.username !== "purnpadosori" && !t.isParentHonorary),
    [teachers]
  );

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
      const res = await apiFetch(serverUrl, "/api/duty/auto-assign", user.id, {
        method: "POST",
        body: JSON.stringify({ startDate: autoStart, endDate: autoEnd, overwrite }),
      });
      onNotify?.("생활·안전지도 자동 순환 편성 완료", `총 ${res.count || 0}건의 당번이 공휴일·시험일을 제외하고 공정 배정되었습니다.`);
      await loadAll(month);
    } catch (err) {
      onNotify?.("자동 편성 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleChangeTeacher = async (row, newTeacherId) => {
    try {
      await apiFetch(serverUrl, "/api/duty/assignments", user.id, {
        method: "POST",
        body: JSON.stringify({ ...row, teacherId: newTeacherId }),
      });
      onNotify?.("당번 담당 교사 변경", `${row.date} ${row.typeName}(${row.zone}) 담당자가 변경되었습니다.`);
      loadAll(month);
    } catch (err) {
      onNotify?.("변경 실패", err.message, true);
    }
  };

  const handleDeleteRow = async (id) => {
    try {
      await apiFetch(serverUrl, `/api/duty/assignments?id=${encodeURIComponent(id)}`, user.id, { method: "DELETE" });
      loadAll(month);
    } catch (err) {
      onNotify?.("삭제 실패", err.message, true);
    }
  };

  const handleSubmitSwap = async (e) => {
    e.preventDefault();
    if (!swapTarget || !swapToId) return;
    try {
      await apiFetch(serverUrl, "/api/duty/swaps", user.id, {
        method: "POST",
        body: JSON.stringify({ assignmentId: swapTarget.id, toTeacherId: swapToId, reason: swapReason }),
      });
      onNotify?.("당번 교대 요청 전송", "상대 교사 또는 생활지도 담당교사가 승인하면 즉시 교체됩니다.");
      setSwapTarget(null);
      setSwapToId("");
      setSwapReason("");
      loadAll(month);
    } catch (err) {
      onNotify?.("교대 요청 실패", err.message, true);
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
  const visibleRows = assignments.filter((a) => {
    if (filterType !== "ALL" && a.typeId !== filterType) return false;
    if (onlyMine && a.teacherId !== user.id) return false;
    return true;
  });
  const myCount = assignments.filter((a) => a.teacherId === user.id).length;
  const pendingSwaps = swaps.filter((s) => s.status === "PENDING");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="card" style={{ padding: "14px 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldCheck size={18} color="#3b5bdb" /> 생활·안전지도 (급식 · 등하교 정문지도)
            </h2>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              공휴일·시험일 자동 제외 · 교사별 누적 균등 순환 배정 · 하루 전(D-1) 및 당일 대시보드 알림
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>이달 배정 {assignments.length}건</span>
            <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>내 당번 {myCount}건</span>
            {pendingSwaps.length > 0 && <span className="badge badge-amber">교대 대기 {pendingSwaps.length}건</span>}
            {isDutyAdmin && (
              <button type="button" className="btn btn-sm" onClick={() => setConfigOpen(true)}>
                <Settings2 size={13} /> 유형·구역·면제 설정
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => downloadAuthenticatedFile(serverUrl, `/api/duty/export?month=${encodeURIComponent(month)}&format=xlsx`, `생활안전지도_${month}.xlsx`).catch((err) => onNotify?.("엑셀 출력 실패", err.message, true))}
            >
              <FileSpreadsheet size={13} /> 엑셀
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => downloadAuthenticatedFile(serverUrl, `/api/duty/export?month=${encodeURIComponent(month)}&format=print`, `생활안전지도_${month}.html`, { openInTab: true }).catch((err) => onNotify?.("인쇄 열기 실패", err.message, true))}
            >
              <Printer size={13} /> 인쇄
            </button>
          </div>
        </div>

        {isDutyAdmin && (
          <div className="surface-flat" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
            <CalendarDays size={15} color="#3b5bdb" />
            <b style={{ fontSize: 12.5 }}>자동 순환 편성:</b>
            <input className="input" type="date" style={{ width: 138 }} value={autoStart} onChange={(e) => setAutoStart(e.target.value)} />
            <span>~</span>
            <input className="input" type="date" style={{ width: 138 }} value={autoEnd} onChange={(e) => setAutoEnd(e.target.value)} />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}>
              <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
              기존 배정 덮어쓰기
            </label>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleAutoAssign}>
              <Sparkles size={13} /> 공정 자동 순환 편성
            </button>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input className="input" type="month" style={{ width: 150 }} value={month} onChange={(e) => setMonth(e.target.value)} />
            <select className="select" style={{ width: 150 }} value={filterType} onChange={(e) => setFilterType(e.target.value)}>
              <option value="ALL">전체 지도 유형</option>
              {(config?.types || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 600 }}>
              <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
              내 당번만 보기
            </label>
          </div>
        </div>
      </div>

      {swapTarget && (
        <form onSubmit={handleSubmitSwap} className="card" style={{ borderColor: "#93c5fd", background: "#eff6ff", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <ArrowLeftRight size={15} color="#2563eb" />
          <span style={{ fontSize: 12.5 }}>
            <b>{swapTarget.date} {swapTarget.typeName}({swapTarget.zone})</b> 당번 교대 요청:
          </span>
          <select className="select" style={{ width: 160 }} value={swapToId} onChange={(e) => setSwapToId(e.target.value)} required>
            <option value="">교대할 교사 선택</option>
            {faculty.filter((t) => t.id !== user.id).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.subject || t.position})</option>)}
          </select>
          <input className="input" style={{ width: 220 }} value={swapReason} onChange={(e) => setSwapReason(e.target.value)} placeholder="사유 (예: 관외 출장)" />
          <button type="submit" className="btn btn-sm btn-primary">요청 전송</button>
          <button type="button" className="btn btn-sm" onClick={() => setSwapTarget(null)}>취소</button>
        </form>
      )}

      <div className="card" style={{ padding: "12px 16px" }}>
        {visibleRows.length === 0 ? (
          <div style={{ padding: "28px 12px", textAlign: "center", color: "#64748b", fontSize: 13 }}>
            {month}에 등록된 생활·안전지도 당번이 없습니다. {isDutyAdmin ? "상단의 [공정 자동 순환 편성] 버튼을 눌러 한 번에 생성해 보세요." : ""}
          </div>
        ) : (
          <table className="table table-compact">
            <thead>
              <tr><th>일자</th><th>지도 유형</th><th>시간대</th><th>구역</th><th>담당 교사</th><th style={{ textAlign: "right" }}>작업</th></tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const isMine = row.teacherId === user.id;
                const isToday = row.date === todayStr;
                return (
                  <tr key={row.id} style={isToday ? { background: "#fffbeb" } : isMine ? { background: "#f0fdf4" } : undefined}>
                    <td style={{ fontVariantNumeric: "tabular-nums", fontWeight: isToday ? 800 : 600 }}>
                      {formatDateWithDay(row.date)} {isToday && <span className="badge badge-red">오늘</span>}
                    </td>
                    <td><span className="badge badge-blue">{row.typeName}</span></td>
                    <td style={{ fontVariantNumeric: "tabular-nums", fontSize: 12, color: "#475569" }}>{row.timeRange || "-"}</td>
                    <td>{row.zone}</td>
                    <td>
                      {isDutyAdmin ? (
                        <select className="select" style={{ padding: "3px 6px", fontSize: 12 }} value={row.teacherId} onChange={(e) => handleChangeTeacher(row, e.target.value)}>
                          {faculty.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                      ) : (
                        <b>{row.teacherName}</b>
                      )}
                      {row.isSwapped && <span className="badge badge-amber" style={{ marginLeft: 5 }}>교대됨</span>}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: 4 }}>
                        {isMine && (
                          <button type="button" className="btn btn-sm" onClick={() => setSwapTarget(row)}>
                            <ArrowLeftRight size={12} /> 교대 요청
                          </button>
                        )}
                        {isDutyAdmin && (
                          <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteRow(row.id)}>
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {swaps.length > 0 && (
        <div className="card" style={{ padding: "12px 16px" }}>
          <h3 style={{ margin: "0 0 8px", fontSize: 14.5 }}>당번 1:1 교대 요청 내역</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {swaps.slice(0, 10).map((sw) => {
              const canResolve = sw.status === "PENDING" && (isDutyAdmin || sw.toTeacherId === user.id);
              return (
                <div key={sw.id} className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, fontSize: 12.5 }}>
                  <div>
                    <b>{sw.date} {sw.typeName}({sw.zone})</b> · {sw.fromTeacherName} → <b>{sw.toTeacherName}</b>
                    {sw.reason ? <span style={{ color: "#64748b" }}> ({sw.reason})</span> : null}
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span className={`badge ${sw.status === "APPROVED" ? "badge-green" : sw.status === "REJECTED" ? "badge-gray" : "badge-amber"}`}>
                      {sw.status === "APPROVED" ? "승인됨" : sw.status === "REJECTED" ? "반려됨" : "승인 대기"}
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
    </div>
  );
}
