import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Trash2, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// ClearTimetableCellsModal은 시수표는 보존한 채 배치된 정규 시간표 칸만 일괄 비우는 안전 확인 모달입니다.
export default function ClearTimetableCellsModal({ open, onOpenChange, serverUrl, user, totalCells = 0, lockedCells = 0, onCleared, onNotify }) {
  const [keepLocked, setKeepLocked] = useState(true);
  const [busy, setBusy] = useState(false);

  const targetCount = keepLocked ? Math.max(0, totalCells - lockedCells) : totalCells;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/clear-cells", user.id, {
        method: "POST",
        body: JSON.stringify({ keepLocked }),
      });
      onNotify?.(
        "시간표 비우기 완료",
        `${res.deletedCount}교시를 비웠습니다 (${res.keptCount}교시 유지 · 시수표 100% 보존 · Ctrl+Z 실행취소 가능).`
      );
      onOpenChange(false);
      onCleared?.();
    } catch (err) {
      onNotify?.("시간표 비우기 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ maxWidth: 460, width: "92vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6, color: "#b91c1c" }}>
              <AlertTriangle size={17} /> 시간표만 전체 비우기
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기" disabled={busy}><X size={14} /></button>
            </Dialog.Close>
          </div>
          <Dialog.Description style={{ margin: "0 0 12px", fontSize: 13, color: "#475569", lineHeight: 1.5 }}>
            1단계에서 입력한 <b>시수표·공강 제약·교사 정보는 그대로 유지</b>하고, 시간표 그리드에 배치된 수업 칸만 비워 수동 드래그 편성을 바로 시작할 수 있습니다. (실행취소 <code>Ctrl+Z</code> 지원)
          </Dialog.Description>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
            <span className="badge badge-blue">전체 배치 {totalCells}교시</span>
            <span className="badge badge-amber">고정(잠금) {lockedCells}교시</span>
            <span className="badge badge-red">삭제 예정 {targetCount}교시</span>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 11px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12.5, cursor: "pointer", marginBottom: 14 }}>
            <input type="checkbox" checked={keepLocked} onChange={(e) => setKeepLocked(e.target.checked)} disabled={busy} />
            <span><b>고정(잠금) 창체·교시는 유지</b>하고 일반 수업만 비우기</span>
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" disabled={busy}>취소</button>
            </Dialog.Close>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy || targetCount === 0} onClick={handleConfirm}>
              <Trash2 size={13} /> {busy ? "비우는 중..." : `${targetCount}교시 비우기`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
