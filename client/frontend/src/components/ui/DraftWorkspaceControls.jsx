import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, ArrowLeft, FlaskConical, Rocket, ShieldCheck, Trash2, X } from "lucide-react";
import { apiFetch, getWorkspaceMode, hasRole, setWorkspaceMode } from "../../events/eventStore";

// useDraftWorkspaceState는 다음 학년도 준비실(병행 작업 공간) 상태 조회와 모드 전환을 관리합니다.
export function useDraftWorkspaceState(serverUrl, user, onRefresh, onNotify) {
  const [mode, setMode] = useState(() => getWorkspaceMode());
  const [meta, setMeta] = useState({ active: false, academicYear: 0, liveYear: 0 });
  const [modalOpen, setModalOpen] = useState(false);

  const canAccess = Boolean(
    user &&
      (hasRole(user, "MASTER") ||
        hasRole(user, "TIMETABLE_ADMIN") ||
        hasRole(user, "EVENT_ADMIN") ||
        hasRole(user, "INTERNAL_EXAM_ADMIN") ||
        hasRole(user, "EXTERNAL_EXAM_ADMIN"))
  );
  const canManage = Boolean(user && (hasRole(user, "MASTER") || hasRole(user, "TIMETABLE_ADMIN")));
  const isMaster = Boolean(user && hasRole(user, "MASTER"));

  const reloadMeta = async () => {
    if (!user?.id || !serverUrl) return;
    try {
      const res = await apiFetch(serverUrl, "/api/workspace/draft", user.id, { headers: { "X-Workspace": "live" } });
      if (res) {
        setMeta(res);
        if (!res.active && getWorkspaceMode() === "draft") {
          setWorkspaceMode("live");
          setMode("live");
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    reloadMeta();
  }, [serverUrl, user?.id]);

  const switchMode = (next) => {
    const applied = setWorkspaceMode(next);
    setMode(applied);
    onRefresh?.();
    onNotify?.(
      applied === "draft" ? `${meta.academicYear || ""}학년도 준비실 입장` : "운영 모드로 복귀",
      applied === "draft"
        ? "준비실에서 작업한 내용은 현재 운영 중인 교실보드·교사 화면에 영향을 주지 않습니다."
        : "현재 운영 중인 학년도 데이터로 돌아왔습니다."
    );
  };

  return { mode, meta, modalOpen, setModalOpen, canAccess, canManage, isMaster, reloadMeta, switchMode };
}

// DraftWorkspaceTopButton은 상단바 우측에 표시되는 준비실 입장/관리 버튼입니다.
export function DraftWorkspaceTopButton({ ws }) {
  if (!ws?.canAccess) return null;
  if (ws.mode === "draft") {
    return (
      <button
        type="button"
        className="btn btn-sm"
        style={{ background: "#7c3aed", color: "#fff", borderColor: "#7c3aed", fontWeight: 800 }}
        onClick={() => ws.setModalOpen(true)}
      >
        <FlaskConical size={13} /> {ws.meta.academicYear || "다음"} 준비실 작업 중
      </button>
    );
  }
  return (
    <button
      type="button"
      className="btn btn-sm"
      style={ws.meta.active ? { color: "#6d28d9", borderColor: "#c4b5fd", background: "#f5f3ff", fontWeight: 800 } : undefined}
      onClick={() => ws.setModalOpen(true)}
      title="올해 운영을 유지한 채 다음 학년도 1학기 시간표·편제·행사를 별도 공간에서 미리 작업합니다"
    >
      <FlaskConical size={13} /> {ws.meta.active ? `${ws.meta.academicYear} 준비실` : "다음 학년도 준비실"}
    </button>
  );
}

// DraftWorkspaceBanner는 준비실 작업 중일 때 화면 최상단에 항상 표시되는 식별 배너입니다.
export function DraftWorkspaceBanner({ ws }) {
  if (!ws?.canAccess || ws.mode !== "draft") return null;
  return (
    <div
      className="no-print"
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        padding: "9px 14px",
        borderRadius: 12,
        background: "linear-gradient(90deg, #5b21b6, #7c3aed)",
        color: "#fff",
        marginBottom: 10,
        boxShadow: "0 4px 14px rgba(109,40,217,0.22)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
        <span style={{ padding: "2px 9px", borderRadius: 999, background: "rgba(255,255,255,0.2)", fontWeight: 900, fontSize: 12 }}>
          🧪 {ws.meta.academicYear}학년도 1학기 준비실
        </span>
        <span style={{ fontWeight: 700 }}>
          병행 작업 중 — 실제 {ws.meta.liveYear || "운영"}학년도 교실보드·교사 화면에는 전혀 영향을 주지 않습니다.
        </span>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn btn-sm"
          style={{ background: "#fff", color: "#4c1d95", borderColor: "#fff", fontWeight: 800 }}
          onClick={() => ws.switchMode("live")}
        >
          <ArrowLeft size={13} /> 운영 모드로 복귀
        </button>
        {ws.isMaster && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ background: "#fbbf24", color: "#0f172a", borderColor: "#fbbf24", fontWeight: 900 }}
            onClick={() => ws.setModalOpen(true)}
          >
            <Rocket size={13} /> 공식 전환·관리
          </button>
        )}
      </div>
    </div>
  );
}

// DraftWorkspaceModal은 다음 학년도 준비실 생성·입장·복귀·공식 승격·폐기를 통합 관리합니다.
export function DraftWorkspaceModal({ ws, serverUrl, user, onRefresh, onNotify }) {
  const [targetYear, setTargetYear] = useState((ws?.meta?.liveYear || new Date().getFullYear()) + 1);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ws?.meta?.liveYear) setTargetYear(ws.meta.liveYear + 1);
  }, [ws?.meta?.liveYear]);

  if (!ws?.canAccess) return null;

  const handleCreate = async () => {
    setBusy(true);
    try {
      await apiFetch(serverUrl, "/api/workspace/draft/create", user.id, {
        method: "POST",
        headers: { "X-Workspace": "live" },
        body: JSON.stringify({ academicYear: Number(targetYear) || 2027 }),
      });
      await ws.reloadMeta();
      ws.switchMode("draft");
      ws.setModalOpen(false);
    } catch (err) {
      onNotify?.("준비실 생성 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handlePromote = async () => {
    setBusy(true);
    try {
      const res = await apiFetch(serverUrl, "/api/workspace/draft/promote", user.id, {
        method: "POST",
        headers: { "X-Workspace": "live" },
      });
      setWorkspaceMode("live");
      await ws.reloadMeta();
      ws.setModalOpen(false);
      onNotify?.(
        `${ws.meta.academicYear}학년도 공식 전환 완료`,
        `${res.promotedCount}건이 공식 운영으로 반영되었습니다 (이전 자료 백업: ${res.preBackupFile}).`
      );
      try {
        await onRefresh?.();
      } catch (refreshErr) {
        console.warn("공식 전환 후 화면 새로고침 실패:", refreshErr);
      }
    } catch (err) {
      onNotify?.("공식 전환 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    setBusy(true);
    try {
      await apiFetch(serverUrl, "/api/workspace/draft/discard", user.id, {
        method: "DELETE",
        headers: { "X-Workspace": "live" },
      });
      setWorkspaceMode("live");
      await ws.reloadMeta();
      ws.setModalOpen(false);
      onNotify?.("준비실 정리 완료", "다음 학년도 준비실이 삭제되었습니다 (운영 데이터 영향 없음).");
      try {
        await onRefresh?.();
      } catch (refreshErr) {
        console.warn("준비실 정리 후 화면 새로고침 실패:", refreshErr);
      }
    } catch (err) {
      onNotify?.("준비실 삭제 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={ws.modalOpen} onOpenChange={ws.setModalOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 520, width: "92vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
              <FlaskConical size={16} color="#7c3aed" /> 다음 학년도 준비실 (병행 작업 공간)
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기" disabled={busy}><X size={14} /></button>
            </Dialog.Close>
          </div>

          {!ws.meta.active ? (
            <>
              <div style={{ fontSize: 13, color: "#334155", lineHeight: 1.55, marginBottom: 12 }}>
                현재 운영 중인 <b>{ws.meta.liveYear || "올해"}학년도</b>(교실보드·전 교원 시간표·행사)를 그대로 유지한 채,
                별도의 독립 공간에서 <b>다음 학년도 1학기 편제표·교사·시간표·학사일정</b>을 미리 작업할 수 있습니다.
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", borderRadius: 10, background: "#f5f3ff", border: "1px solid #ddd6fe", marginBottom: 14 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color: "#4c1d95" }}>준비할 학년도</span>
                <input
                  className="input"
                  type="number"
                  min={2020}
                  max={2040}
                  style={{ width: 92, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}
                  value={targetYear}
                  onChange={(e) => setTargetYear(Number(e.target.value) || 2027)}
                />
                <span className="badge badge-blue">1학기 · 교사/기본설정 자동 복사</span>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <Dialog.Close asChild><button type="button" className="btn btn-sm" disabled={busy}>닫기</button></Dialog.Close>
                {ws.canManage && (
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleCreate}>
                    <FlaskConical size={13} /> {busy ? "생성 중..." : `${targetYear}학년도 준비실 만들고 입장`}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                <span className="badge badge-blue">{ws.meta.academicYear}학년도 1학기 준비실 활성</span>
                <span className="badge badge-gray">생성: {ws.meta.createdAt} ({ws.meta.createdBy})</span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                {ws.mode === "draft" ? (
                  <button type="button" className="btn btn-sm" onClick={() => { ws.switchMode("live"); ws.setModalOpen(false); }}>
                    <ArrowLeft size={13} /> {ws.meta.liveYear}학년도 운영 모드로 복귀
                  </button>
                ) : (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => { ws.switchMode("draft"); ws.setModalOpen(false); }}>
                    <FlaskConical size={13} /> {ws.meta.academicYear}학년도 준비실로 입장
                  </button>
                )}
              </div>
              {ws.isMaster && (
                <div style={{ padding: 11, borderRadius: 10, background: "#fffbeb", border: "1px solid #fde68a", marginBottom: 12, fontSize: 12.5, color: "#92400e", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 800 }}>
                    <ShieldCheck size={15} /> 새 학기 시작 시 공식 운영으로 전환 (자동 암호화 백업 후 반영)
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-sm btn-green" disabled={busy} onClick={handlePromote}>
                      <Rocket size={13} /> {busy ? "전환 중..." : `${ws.meta.academicYear}학년도로 공식 전환(승격)`}
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={handleDiscard}>
                      <Trash2 size={13} /> 준비실 폐기
                    </button>
                  </div>
                </div>
              )}
              <div style={{ fontSize: 11.5, color: "#64748b", display: "flex", alignItems: "center", gap: 5 }}>
                <AlertTriangle size={12} /> 공식 전환 직전 현재 {ws.meta.liveYear}학년도 전체 데이터는 자동으로 AES-256 백업됩니다.
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
