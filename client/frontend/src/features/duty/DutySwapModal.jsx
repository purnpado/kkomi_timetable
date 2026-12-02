import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeftRight, CheckCircle2, Save, Trash2, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// DutySwapModal은 달력에서 당번 칩 클릭 시 담당자 즉시 변경·삭제, 1:1 맞교대/대리 교대 요청, 구두 확인 즉시 교체를 처리합니다.
export default function DutySwapModal({
  open,
  onOpenChange,
  assignment,
  allAssignments = [],
  faculty = [],
  user,
  isDutyAdmin,
  serverUrl,
  onDone,
  onNotify,
}) {
  const [adminTeacherId, setAdminTeacherId] = useState("");
  const [swapMode, setSwapMode] = useState("EXCHANGE"); // EXCHANGE(1:1 맞교대) | HANDOVER(대신 서주기)
  const [targetAssignmentId, setTargetAssignmentId] = useState("");
  const [toTeacherId, setToTeacherId] = useState("");
  const [verbalConfirmed, setVerbalConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && assignment) {
      setAdminTeacherId(assignment.teacherId || "");
      setSwapMode("EXCHANGE");
      setTargetAssignmentId("");
      setToTeacherId("");
      setVerbalConfirmed(false);
      setReason("");
    }
  }, [open, assignment]);

  if (!assignment) return null;

  const isMine = assignment.teacherId === user?.id;
  const exchangeCandidates = allAssignments.filter(
    (a) => a.id !== assignment.id && a.typeId === assignment.typeId && a.teacherId !== assignment.teacherId
  );

  const handleAdminUpdate = async () => {
    if (!adminTeacherId) return;
    setBusy(true);
    try {
      await apiFetch(serverUrl, "/api/duty/assignments", user.id, {
        method: "POST",
        body: JSON.stringify({ ...assignment, teacherId: adminTeacherId }),
      });
      onNotify?.("담당 교사 변경 완료", `${assignment.date} ${assignment.typeName}(${assignment.zone}) 담당자가 변경되었습니다.`);
      onOpenChange(false);
      onDone?.();
    } catch (err) {
      onNotify?.("변경 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleAdminDelete = async () => {
    setBusy(true);
    try {
      await apiFetch(serverUrl, `/api/duty/assignments?id=${encodeURIComponent(assignment.id)}`, user.id, { method: "DELETE" });
      onNotify?.("당번 삭제 완료", `${assignment.date} ${assignment.typeName}(${assignment.zone}) 배정이 삭제되었습니다.`);
      onOpenChange(false);
      onDone?.();
    } catch (err) {
      onNotify?.("삭제 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleSwapSubmit = async (e) => {
    e.preventDefault();
    if (swapMode === "EXCHANGE" && !targetAssignmentId) return;
    if (swapMode === "HANDOVER" && !toTeacherId) return;
    setBusy(true);
    try {
      await apiFetch(serverUrl, "/api/duty/swaps", user.id, {
        method: "POST",
        body: JSON.stringify({
          assignmentId: assignment.id,
          targetAssignmentId: swapMode === "EXCHANGE" ? targetAssignmentId : "",
          toTeacherId: swapMode === "HANDOVER" ? toTeacherId : "",
          reason,
          verbalConfirmed,
        }),
      });
      onNotify?.(
        verbalConfirmed ? "구두 확인 즉시 교체 완료" : "당번 교대 요청 전송",
        verbalConfirmed
          ? "당번이 즉시 변경되었으며 상대 교사·생활지도 담당교사에게 알림이 기록되었습니다."
          : "상대 교사 또는 생활지도 담당교사가 승인하면 즉시 반영됩니다."
      );
      onOpenChange(false);
      onDone?.();
    } catch (err) {
      onNotify?.("교체 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ maxWidth: 500 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 15.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <ArrowLeftRight size={16} color="#3b5bdb" /> 당번 확인 · 교체 ({assignment.date})
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm"><X size={14} /></button>
            </Dialog.Close>
          </div>

          <div className="surface-flat" style={{ fontSize: 12.5, marginBottom: 12 }}>
            <b>{assignment.typeName}</b> · {assignment.zone} {assignment.timeRange ? `(${assignment.timeRange})` : ""}<br />
            현재 담당: <b>{assignment.teacherName}</b> {assignment.isSwapped && <span className="badge badge-amber">교대됨</span>}
          </div>

          {isDutyAdmin && (
            <div className="surface-flat" style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12, background: "#f8fafc" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#1e293b" }}>생활지도 담당교사 즉시 수정</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <select className="select" style={{ flex: 1 }} value={adminTeacherId} onChange={(e) => setAdminTeacherId(e.target.value)}>
                  {faculty.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.subject || t.position})</option>)}
                </select>
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleAdminUpdate}><Save size={12} /> 즉시 변경</button>
                <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={handleAdminDelete}><Trash2 size={12} /> 삭제</button>
              </div>
            </div>
          )}

          {isMine ? (
            <form onSubmit={handleSwapSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="segmented-control" role="group" aria-label="교대 방식 선택">
                <button type="button" className={`segmented-btn ${swapMode === "EXCHANGE" ? "active" : ""}`} onClick={() => setSwapMode("EXCHANGE")}>
                  1:1 맞교대 (다른 날짜와 교환)
                </button>
                <button type="button" className={`segmented-btn ${swapMode === "HANDOVER" ? "active" : ""}`} onClick={() => setSwapMode("HANDOVER")}>
                  대신 서주기 (교사 지정)
                </button>
              </div>

              {swapMode === "EXCHANGE" ? (
                <select className="select" value={targetAssignmentId} onChange={(e) => setTargetAssignmentId(e.target.value)} required>
                  <option value="">맞바꿀 상대방 당번 날짜 선택 ({exchangeCandidates.length}건)</option>
                  {exchangeCandidates.map((c) => (
                    <option key={c.id} value={c.id}>{c.date} · {c.zone} ({c.teacherName})</option>
                  ))}
                </select>
              ) : (
                <select className="select" value={toTeacherId} onChange={(e) => setToTeacherId(e.target.value)} required>
                  <option value="">대신 서줄 교사 선택</option>
                  {faculty.filter((t) => t.id !== user.id).map((t) => (
                    <option key={t.id} value={t.id}>{t.name} ({t.subject || t.position})</option>
                  ))}
                </select>
              )}

              <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="사유 (예: 관외 출장, 구두 합의 완료)" />

              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: verbalConfirmed ? "1px solid #16a34a" : "1px solid #cbd5e1",
                  background: verbalConfirmed ? "#f0fdf4" : "#f8fafc",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                <input type="checkbox" checked={verbalConfirmed} onChange={(e) => setVerbalConfirmed(e.target.checked)} style={{ marginTop: 2 }} />
                <span>
                  <b>구두 확인 완료 · 즉시 교체</b><br />
                  <span style={{ color: "#64748b", fontSize: 11.5 }}>
                    상대 선생님과 이미 구두 합의한 경우 승인 대기 없이 바로 반영하며, 상대 교사·생활지도 담당교사에게 알림과 이력이 남습니다.
                  </span>
                </span>
              </label>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn" onClick={() => onOpenChange(false)}>닫기</button>
                <button type="submit" className={`btn ${verbalConfirmed ? "btn-green" : "btn-primary"}`} disabled={busy}>
                  {verbalConfirmed ? <><CheckCircle2 size={14} /> 구두 확인 즉시 교체</> : <><ArrowLeftRight size={14} /> 승인 요청 보내기</>}
                </button>
              </div>
            </form>
          ) : !isDutyAdmin ? (
            <div style={{ fontSize: 12, color: "#64748b" }}>본인에게 배정된 당번을 클릭하면 1:1 맞교대 또는 구두 확인 즉시 교체를 진행할 수 있습니다.</div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
