import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../events/eventStore";

const EMPTY_HISTORY = {
  canUndo: false,
  canRedo: false,
  undoCount: 0,
  redoCount: 0,
  lastUndo: "",
  lastRedo: "",
};

// useTimetableHistory는 시간표 담당자용 20단계 실행취소(Ctrl+Z)·다시실행(Ctrl+Y) 상태와 단축키를 관리합니다.
export function useTimetableHistory({ serverUrl, userId, isAdmin, cells, onRefresh, onNotify }) {
  const [historyStatus, setHistoryStatus] = useState(EMPTY_HISTORY);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const loadHistory = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const st = await apiFetch(serverUrl, "/api/timetable/history", userId);
      setHistoryStatus(st || EMPTY_HISTORY);
    } catch { /* ignore */ }
  }, [isAdmin, serverUrl, userId]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory, cells]);

  const handleUndo = useCallback(async () => {
    if (!isAdmin || !historyStatus.canUndo) return;
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/undo", userId, { method: "POST" });
      if (res?.history) setHistoryStatus(res.history);
      onNotifyRef.current?.("실행취소 (Undo) 완료", "시간표가 직전 상태로 복원되었습니다.");
      onRefreshRef.current?.();
    } catch (err) {
      onNotifyRef.current?.("실행취소 실패", err.message, true);
    }
  }, [isAdmin, historyStatus.canUndo, serverUrl, userId]);

  const handleRedo = useCallback(async () => {
    if (!isAdmin || !historyStatus.canRedo) return;
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/redo", userId, { method: "POST" });
      if (res?.history) setHistoryStatus(res.history);
      onNotifyRef.current?.("다시실행 (Redo) 완료", "실행취소했던 시간표 변경이 다시 적용되었습니다.");
      onRefreshRef.current?.();
    } catch (err) {
      onNotifyRef.current?.("다시실행 실패", err.message, true);
    }
  }, [isAdmin, historyStatus.canRedo, serverUrl, userId]);

  useEffect(() => {
    if (!isAdmin) return undefined;
    const onKeyDown = (e) => {
      const el = e.target;
      if (el?.tagName === "INPUT" || el?.tagName === "TEXTAREA" || el?.tagName === "SELECT" || el?.isContentEditable) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isAdmin, handleUndo, handleRedo]);

  return { historyStatus, loadHistory, handleUndo, handleRedo };
}
