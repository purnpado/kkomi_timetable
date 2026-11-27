import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CalendarPlus, DoorOpen, X } from "lucide-react";

const PURPOSES = ["협의회", "행사", "수업·보충", "분리고사실", "동아리", "기타"];

export const PERIOD_SLOTS = [
  { id: 1, label: "1교시" },
  { id: 2, label: "2교시" },
  { id: 3, label: "3교시" },
  { id: 4, label: "4교시" },
  { id: 5, label: "5교시" },
  { id: 6, label: "6교시" },
  { id: 7, label: "7교시" },
  { id: 8, label: "점심시간" },
  { id: 9, label: "방과후" },
];

export function periodLabel(p) {
  return PERIOD_SLOTS.find((s) => s.id === Number(p))?.label || `${p}교시`;
}

// RoomBookingModal은 특별실 빈 칸 클릭 시 용도·제목·비고를 입력해 즉시 예약 또는 담당교사 승인 요청을 보내는 Radix Dialog입니다.
export default function RoomBookingModal({ open, onOpenChange, target, user, busy, onSubmit }) {
  const [purpose, setPurpose] = useState("협의회");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");

  const needsApproval = Boolean(
    target?.requireApproval && target?.managerTeacherId && target.managerTeacherId !== user?.id
  );

  useEffect(() => {
    if (open) {
      setPurpose("협의회");
      setTitle("");
      setNote("");
    }
  }, [open, target?.roomName, target?.date, target?.period]);

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (!target || !title.trim()) return;
    onSubmit({
      roomName: target.roomName,
      bookingDate: target.date,
      period: Number(target.period),
      purpose,
      title: title.trim(),
      note: note.trim(),
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 440, width: "92vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
              <DoorOpen size={16} color="#3b5bdb" /> 특별실 예약 등록
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기"><X size={14} /></button>
            </Dialog.Close>
          </div>

          {target && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              <span className="badge badge-blue">{target.roomName}</span>
              <span className="badge badge-gray">{target.date}</span>
              <span className="badge badge-green">{periodLabel(target.period)}</span>
              {target.managerTeacherName && <span className="badge badge-gray">담당: {target.managerTeacherName}</span>}
            </div>
          )}

          {needsApproval && (
            <div style={{ padding: "7px 10px", borderRadius: 8, background: "#fffbeb", border: "1px solid #fde68a", fontSize: 12, color: "#92400e", marginBottom: 10 }}>
              <b>승인 필요 특별실:</b> 신청 시 임시 선점되며, 담당교사(<b>{target.managerTeacherName}</b>) 승인 후 최종 확정됩니다.
            </div>
          )}

          <form onSubmit={handleFormSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 5 }}>사용 용도</div>
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {PURPOSES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`btn btn-sm ${purpose === p ? "btn-primary" : ""}`}
                    onClick={() => setPurpose(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <label style={{ fontSize: 12, fontWeight: 700, display: "flex", flexDirection: "column", gap: 4 }}>
              예약 제목 (필수)
              <input
                className="input"
                placeholder="예: 국어과 교과협의회, 2학년 분리고사실, 독서동아리"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                autoFocus
              />
            </label>

            <label style={{ fontSize: 12, fontWeight: 700, display: "flex", flexDirection: "column", gap: 4 }}>
              비고 / 준비사항 (선택)
              <input
                className="input"
                placeholder="예: 빔프로젝터·마이크 사용, 25명"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 6 }}>
              <Dialog.Close asChild>
                <button type="button" className="btn btn-sm">취소</button>
              </Dialog.Close>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !title.trim()}>
                <CalendarPlus size={13} /> {busy ? "처리 중..." : needsApproval ? "담당교사 승인 요청" : "즉시 예약 확정"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
