import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeftRight, ShieldCheck, UserPlus, X } from "lucide-react";
import { apiFetch, isFacultyTeacher } from "../../events/eventStore";

// TeacherReplaceModal은 학기 중 휴직·기간제 교체 또는 다음 학년도 전출→전입 교체 시
// 시간표·시수표·담임·공강 제약·예정 시험감독·권한을 후임 교사로 원클릭 이관하는 모달입니다.
export default function TeacherReplaceModal({
  open,
  onOpenChange,
  serverUrl,
  user,
  teachers = [],
  initialFromTeacher = null,
  onCompleted,
  onNotify,
}) {
  const faculty = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const [fromId, setFromId] = useState("");
  const [targetMode, setTargetMode] = useState("NEW"); // NEW | EXISTING
  const [toId, setToId] = useState("");
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newPosition, setNewPosition] = useState("기간제교사");
  const [newTransferDate, setNewTransferDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transferTimetable, setTransferTimetable] = useState(true);
  const [transferHomeroomAndRole, setTransferHomeroomAndRole] = useState(true);
  const [transferFutureExams, setTransferFutureExams] = useState(true);
  const [fromAction, setFromAction] = useState("DEACTIVATE"); // DEACTIVATE | DELETE | KEEP
  const [inactiveReason, setInactiveReason] = useState("휴직");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const activeList = faculty.filter((t) => !t.inactive);
    const defaultFrom = initialFromTeacher?.id || activeList[0]?.id || faculty[0]?.id || "";
    setFromId(defaultFrom);
    setTargetMode("NEW");
    setToId("");
    setNewName("");
    setNewUsername("");
    setNewPosition("기간제교사");
    const today = new Date().toISOString().slice(0, 10);
    setNewTransferDate(today);
    setEffectiveDate(today);
    setTransferTimetable(true);
    setTransferHomeroomAndRole(true);
    setTransferFutureExams(true);
    setFromAction("DEACTIVATE");
    setInactiveReason("휴직");
  }, [open, initialFromTeacher?.id]);

  const fromTeacher = useMemo(() => faculty.find((t) => t.id === fromId) || null, [faculty, fromId]);
  const candidateTargets = useMemo(() => faculty.filter((t) => t.id !== fromId && !t.inactive), [faculty, fromId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!fromId) {
      onNotify?.("전임 교사 선택 필요", "교체할 전임 교사를 선택해 주세요.", true);
      return;
    }
    if (targetMode === "NEW" && !newName.trim()) {
      onNotify?.("후임 교사 이름 필요", "새로 등록할 후임 교사의 이름을 입력해 주세요.", true);
      return;
    }
    if (targetMode === "EXISTING" && !toId) {
      onNotify?.("후임 교사 선택 필요", "이관받을 후임 교사를 선택해 주세요.", true);
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        fromTeacherId: fromId,
        toTeacherId: targetMode === "EXISTING" ? toId : "",
        newTeacher: targetMode === "NEW" ? {
          name: newName.trim(),
          username: newUsername.trim(),
          position: newPosition.trim() || "기간제교사",
          transferDate: newTransferDate,
        } : undefined,
        transferTimetable,
        transferHomeroomAndRole,
        transferFutureExams,
        effectiveDate,
        fromAction,
        inactiveReason: inactiveReason.trim() || "휴직/전출",
      };
      const res = await apiFetch(serverUrl, "/api/teachers/replace", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onNotify?.(
        "교사 교체 · 인수인계 완료",
        `${res.fromTeacherName} → ${res.toTeacher?.name} (시간표 ${res.movedCells}교시 · 시수 ${res.movedLoads}건 · 공강 ${res.movedConstraints}건 · 예정감독 ${res.movedExamSlots}건 이관)`
      );
      onOpenChange(false);
      onCompleted?.();
    } catch (err) {
      onNotify?.("교사 교체 실패", err.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ width: "min(620px, 95vw)", maxHeight: "90vh", overflowY: "auto", padding: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, fontWeight: 900, display: "flex", alignItems: "center", gap: 6 }}>
              <ArrowLeftRight size={16} color="#cc4a1b" /> 교사 교체 · 인수인계 (휴직 · 전출입)
            </Dialog.Title>
            <button type="button" className="btn btn-sm" onClick={() => onOpenChange(false)}><X size={14} /></button>
          </div>

          <div style={{ padding: "8px 11px", borderRadius: 9, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534", fontSize: 12, marginBottom: 12, display: "flex", alignItems: "center", gap: 6 }}>
            <ShieldCheck size={14} style={{ flexShrink: 0 }} />
            <span>교체 기준일 이전의 결보강·시험감독 실적은 <b>전임 교사 기록으로 그대로 보존</b>되어 학기말 정산·공문이 안전하게 유지됩니다.</span>
          </div>

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="card" style={{ padding: 11, display: "flex", flexDirection: "column", gap: 7 }}>
              <b style={{ fontSize: 13 }}>1. 전임 교사 (휴직 · 전출 · 가칭)</b>
              <select className="select" value={fromId} onChange={(e) => setFromId(e.target.value)} required>
                <option value="">전임 교사 선택...</option>
                {faculty.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.subject}{t.homeroomClass ? ` · ${t.homeroomClass}담임` : ""}{t.inactive ? ` · 비활성:${t.inactiveReason || "휴직"}` : ""})
                  </option>
                ))}
              </select>
            </div>

            <div className="card" style={{ padding: 11, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <b style={{ fontSize: 13 }}>2. 후임 교사 (기간제 · 신규 전입)</b>
                <div style={{ display: "flex", gap: 4 }}>
                  <button type="button" className={`btn btn-sm ${targetMode === "NEW" ? "btn-primary" : ""}`} onClick={() => setTargetMode("NEW")}>
                    <UserPlus size={12} /> 신규 교사 바로 등록
                  </button>
                  <button type="button" className={`btn btn-sm ${targetMode === "EXISTING" ? "btn-primary" : ""}`} onClick={() => setTargetMode("EXISTING")}>
                    기존 교사 선택
                  </button>
                </div>
              </div>

              {targetMode === "NEW" ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
                  <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="후임 교사 성명 *" required />
                  <input className="input" value={newPosition} onChange={(e) => setNewPosition(e.target.value)} placeholder="직위 (예: 기간제교사)" />
                  <input className="input" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="아이디 (비우면 자동생성)" />
                  <input className="input" type="date" value={newTransferDate} onChange={(e) => setNewTransferDate(e.target.value)} title="부임일/전입일" />
                  {fromTeacher && (
                    <div style={{ gridColumn: "1 / -1", fontSize: 11.5, color: "#64748b" }}>
                      ※ 담당 과목(<b>{fromTeacher.subject}</b>)과 초기 비밀번호(<code>1234</code>)가 자동 설정됩니다.
                    </div>
                  )}
                </div>
              ) : (
                <select className="select" value={toId} onChange={(e) => setToId(e.target.value)} required>
                  <option value="">이미 등록된 후임 교사 선택...</option>
                  {candidateTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.subject}{t.homeroomClass ? ` · ${t.homeroomClass}담임` : ""})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="card" style={{ padding: 11, display: "flex", flexDirection: "column", gap: 7, fontSize: 12.5 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                <b style={{ fontSize: 13 }}>3. 이관 항목 및 기준일</b>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
                  교체 기준일:
                  <input className="input" type="date" style={{ padding: "3px 6px", fontSize: 12 }} value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
                </label>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={transferTimetable} onChange={(e) => setTransferTimetable(e.target.checked)} />
                정규 시간표 · 교사별 시수표 일괄 이관
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={transferHomeroomAndRole} onChange={(e) => setTransferHomeroomAndRole(e.target.checked)} />
                담임 학급 · 소속 부서 · 전용실 · 공강 제약 · 업무 권한 이관
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={transferFutureExams} onChange={(e) => setTransferFutureExams(e.target.checked)} />
                기준일({effectiveDate}) 이후 예정된 교내 시험감독 배정 이관
              </label>
            </div>

            <div className="card" style={{ padding: 11, display: "flex", flexDirection: "column", gap: 7, fontSize: 12.5 }}>
              <b style={{ fontSize: 13 }}>4. 전임 교사 계정 처리</b>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="radio" name="fromAction" checked={fromAction === "DEACTIVATE"} onChange={() => setFromAction("DEACTIVATE")} />
                <b>비활성(휴직/전출)</b> — 로그인 차단·대타 제외·과거 정산 이력 보존 (학기 중 권장)
              </label>
              {fromAction === "DEACTIVATE" && (
                <input className="input" style={{ width: 220, marginLeft: 20, padding: "4px 8px", fontSize: 12 }} value={inactiveReason} onChange={(e) => setInactiveReason(e.target.value)} placeholder="사유 (예: 육아휴직, 전출, 계약만료)" />
              )}
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="radio" name="fromAction" checked={fromAction === "DELETE"} onChange={() => setFromAction("DELETE")} />
                <b>명단에서 완전 삭제</b> (다음 학년도 준비실 전출자·가칭 정리용)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input type="radio" name="fromAction" checked={fromAction === "KEEP"} onChange={() => setFromAction("KEEP")} />
                <b>활성 유지</b> (계정은 유지하고 시간표·담임만 이관)
              </label>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn" onClick={() => onOpenChange(false)}>취소</button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                <ArrowLeftRight size={14} /> {submitting ? "교체 처리 중..." : "교사 교체 · 인수인계 실행"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
