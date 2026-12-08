import React, { useState } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { AlertTriangle, Trash2 } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// ResetInternalExamModal은 현재 편성된 교내 시험 설정·과목 시간표·감독 배정표를 깔끔하게 비우는 확인 모달입니다.
export default function ResetInternalExamModal({ open, onOpenChange, serverUrl, user, slotsCount = 0, specsCount = 0, onResetDone, onNotify }) {
  const [resetAnnualCounts, setResetAnnualCounts] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const res = await apiFetch(serverUrl, "/api/internal-exam/reset", user.id, {
        method: "POST",
        body: JSON.stringify({ resetAnnualCounts }),
      });
      onNotify?.(
        "교내 시험감독 초기화 완료",
        `감독 슬롯 ${res.deletedSlots || 0}건과 시험 시간표 ${res.deletedSpecs || 0}건을 비웠습니다.${res.resetAnnualCounts ? " (연간 누적 횟수 포함)" : " (연간 누적 횟수 보존)"}`
      );
      setResetAnnualCounts(false);
      onOpenChange(false);
      onResetDone?.();
    } catch (err) {
      onNotify?.("시험감독 초기화 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="radix-alert-overlay" />
        <AlertDialog.Content className="radix-alert-content">
          <AlertDialog.Title className="radix-alert-title">
            <AlertTriangle size={18} color="#e03131" />
            <span>교내 시험감독 배정을 초기화할까요?</span>
          </AlertDialog.Title>
          <AlertDialog.Description className="radix-alert-description">
            현재 편성된 <b>시험 일정·과목 시간표({specsCount}건)·감독 배정표({slotsCount}건)</b>가 모두 비워지고, 새 시험 편성 대기 상태로 돌아갑니다.
          </AlertDialog.Description>
          <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", marginTop: 8, borderRadius: 8, background: "#fff5f5", border: "1px solid #ffc9c9", fontSize: 12.5, color: "#7f1d1d", cursor: "pointer" }}>
            <input type="checkbox" checked={resetAnnualCounts} onChange={(e) => setResetAnnualCounts(e.target.checked)} disabled={busy} />
            <span>교사별 연간 누적 감독 횟수도 함께 0으로 초기화 (보통은 체크 해제 유지)</span>
          </label>
          <div className="radix-alert-actions">
            <AlertDialog.Cancel asChild>
              <button type="button" className="btn btn-sm" disabled={busy}>취소</button>
            </AlertDialog.Cancel>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={handleConfirm}>
              <Trash2 size={13} /> {busy ? "초기화 중..." : "시험감독 초기화"}
            </button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
