import React, { useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Trash2, X } from "lucide-react";

// CalendarResetModal은 행사 담당교사가 주중·월중 행사를 전체·창체 전용·선택 월 단위로 안전하게 초기화하는 모달입니다.
export default function CalendarResetModal({ open, onOpenChange, events = [], activeMonth, onConfirm, busy }) {
  const [scope, setScope] = useState("all");
  const [includeTrips, setIncludeTrips] = useState(false);

  const stats = useMemo(() => {
    const list = events || [];
    const filterTrip = (ev) => includeTrips || ev.linkType !== "TEACHER_TRIP";
    const allCnt = list.filter(filterTrip).length;
    const actCnt = list.filter((ev) => filterTrip(ev) && String(ev.department || "").trim() === "창의적체험활동").length;
    const monthCnt = list.filter((ev) => filterTrip(ev) && String(ev.eventDate || "").startsWith(activeMonth)).length;
    const tripCnt = list.filter((ev) => ev.linkType === "TEACHER_TRIP").length;
    return { allCnt, actCnt, monthCnt, tripCnt };
  }, [events, activeMonth, includeTrips]);

  const targetCount = scope === "all" ? stats.allCnt : scope === "department" ? stats.actCnt : stats.monthCnt;

  const options = [
    {
      id: "all",
      title: "전체 주중·월중 행사 초기화",
      desc: "등록된 학사일정·창체 행사를 모두 비웁니다.",
      count: stats.allCnt,
    },
    {
      id: "department",
      title: "창의적체험활동 행사만 초기화",
      desc: "부서가 '창의적체험활동'인 일정만 비웁니다 (엑셀 재업로드용).",
      count: stats.actCnt,
    },
    {
      id: "month",
      title: `현재 보고 있는 월(${activeMonth})만 초기화`,
      desc: `${activeMonth}에 시작하는 행사만 삭제합니다.`,
      count: stats.monthCnt,
    },
  ];

  const handleSubmit = () => {
    if (targetCount === 0 || busy) return;
    onConfirm({
      scope,
      month: scope === "month" ? activeMonth : "",
      department: scope === "department" ? "창의적체험활동" : "",
      includeTrips,
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 480, width: "92vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6, color: "#be123c" }}>
              <Trash2 size={16} /> 주중·월중 행사 초기화
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기"><X size={14} /></button>
            </Dialog.Close>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            {options.map((opt) => {
              const selected = scope === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  style={{
                    textAlign: "left",
                    padding: "10px 12px",
                    borderRadius: 10,
                    cursor: "pointer",
                    border: selected ? "2px solid #e11d48" : "1px solid var(--border)",
                    background: selected ? "rgba(225,29,72,0.06)" : "transparent",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 800 }}>{opt.title}</div>
                    <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>{opt.desc}</div>
                  </div>
                  <span className={`badge ${opt.count > 0 ? "badge-red" : "badge-gray"}`} style={{ fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
                    {opt.count}건
                  </span>
                </button>
              );
            })}
          </div>

          {stats.tripCnt > 0 && (
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, marginBottom: 12, color: "#475569" }}>
              <input type="checkbox" checked={includeTrips} onChange={(e) => setIncludeTrips(e.target.checked)} />
              교사 출장·근무상황 일정({stats.tripCnt}건)도 함께 삭제
            </label>
          )}

          <div style={{ padding: "8px 10px", borderRadius: 8, background: "#fff1f2", border: "1px solid #fecdd3", color: "#9f1239", fontSize: 12, display: "flex", alignItems: "center", gap: 6, marginBottom: 14 }}>
            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
            <span>초기화한 행사는 되돌릴 수 없습니다. 삭제 대상: <b>{targetCount}건</b></span>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" disabled={busy}>취소</button>
            </Dialog.Close>
            <button
              type="button"
              className="btn btn-sm"
              style={{ background: "#e11d48", color: "#fff", borderColor: "#e11d48" }}
              disabled={busy || targetCount === 0}
              onClick={handleSubmit}
            >
              <Trash2 size={13} /> {busy ? "초기화 중..." : `${targetCount}건 초기화 실행`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
