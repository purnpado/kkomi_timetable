import React from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { Lock, Sliders, Trash2, Unlock } from "lucide-react";

const DAYS = ["", "월", "화", "수", "목", "금"];

// BaseTimetableGrid는 학급별 주간 기초 시간표 표(우클릭 메뉴·수동 드래그앤드롭·실시간 교사 충돌 경고 포함)입니다.
export default function BaseTimetableGrid({
  className,
  grade,
  periods,
  bellSchedule,
  schoolConfig,
  teachersMap,
  findSlot,
  selectedDay,
  selectedPeriod,
  manualMode,
  activeBrush,
  effectiveBrush,
  findTeacherConflict,
  onSelectSlot,
  onQuickPlaceBrush,
  onSetDragSlot,
  onDropSlotCell,
  onToggleLockCell,
  onRegisterHardAvoid,
  onRequestDeleteSlot,
}) {
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>
        {className || "-"}반 기초 시간표 편성표 (최대 {periods.length}교시 · {manualMode ? "드래그/클릭 수동 편성 중" : "우클릭 메뉴"})
      </h3>
      <table className="table">
        <thead>
          <tr><th>교시</th>{DAYS.slice(1).map((d) => <th key={d}>{d}요일</th>)}</tr>
        </thead>
        <tbody>
          {periods.map((p) => {
            const bell = (bellSchedule || []).find((b) => b.period === p && !b.isBreak);
            const lunchBell = p === 4 ? (bellSchedule || []).find((b) => b.isBreak || b.period === 0) : null;
            return (
              <React.Fragment key={p}>
                <tr>
                  <td>
                    <b>{p}교시</b>
                    {bell && <div style={{ fontSize: 10.5, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>{bell.startTime}~{bell.endTime}</div>}
                  </td>
                  {[1, 2, 3, 4, 5].map((d) => {
                    const slot = findSlot(d, p);
                    const isSel = selectedDay === d && selectedPeriod === p;
                    const dayLimit = Number(schoolConfig?.dailyPeriodLimits?.[grade]?.[d] || 0);
                    const isOff = Boolean(dayLimit > 0 && p > dayLimit && !slot);
                    const conflict = manualMode && effectiveBrush && !effectiveBrush.isEraser ? findTeacherConflict(effectiveBrush.teacherId, d, p) : null;
                    return (
                      <ContextMenu.Root key={d}>
                        <ContextMenu.Trigger asChild>
                          <td
                            draggable={Boolean(manualMode && slot)}
                            onDragStart={() => slot && onSetDragSlot(slot)}
                            onDragEnd={() => onSetDragSlot(null)}
                            onDragOver={(e) => { if (manualMode) e.preventDefault(); }}
                            onDrop={() => manualMode && onDropSlotCell(d, p)}
                            onClick={() => (manualMode && activeBrush ? onQuickPlaceBrush(d, p, activeBrush) : onSelectSlot(d, p))}
                            style={{
                              cursor: conflict ? "not-allowed" : "pointer",
                              background: conflict ? "#fff1f2" : isSel ? "#edf2ff" : isOff ? "#f8fafc" : slot ? "#f8fafc" : "#fff",
                              outline: conflict ? "1.5px solid #f43f5e" : isSel ? "2px solid #3b5bdb" : "none",
                              minWidth: 96,
                            }}
                          >
                            {slot ? (
                              <div>
                                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                                  <span style={{ fontWeight: 700, fontSize: 12.5 }}>{slot.subject}</span>
                                  {slot.isLocked && <span className="cell-locked-badge"><Lock size={9} /> 고정</span>}
                                </div>
                                <div style={{ fontSize: 11, color: "#475569" }}>{teachersMap[slot.teacherId]?.name || slot.teacherId}</div>
                                {conflict && <div style={{ fontSize: 10, color: "#be123c", fontWeight: 800 }}>⛔ {conflict.className} 수업 중</div>}
                              </div>
                            ) : conflict ? (
                              <span style={{ fontSize: 10.5, color: "#be123c", fontWeight: 800 }}>⛔ {conflict.className} 수업 중</span>
                            ) : isOff ? (
                              <span style={{ fontSize: 11, color: "#94a3b8" }}>X (수업 없음)</span>
                            ) : (
                              <span style={{ fontSize: 11, color: manualMode && activeBrush && !activeBrush.isEraser ? "#c2410c" : "#94a3b8", fontWeight: manualMode && activeBrush ? 700 : 400 }}>
                                {manualMode && activeBrush && !activeBrush.isEraser ? `+ ${activeBrush.subject}` : "+ 빈 교시"}
                              </span>
                            )}
                          </td>
                        </ContextMenu.Trigger>
                        <ContextMenu.Portal>
                          <ContextMenu.Content className="radix-menu-content">
                            <ContextMenu.Label className="radix-menu-label">{className}반 {DAYS[d]}요일 {p}교시</ContextMenu.Label>
                            <ContextMenu.Item className="radix-menu-item" onSelect={() => onSelectSlot(d, p)}>이 교시 편집 선택</ContextMenu.Item>
                            {slot && (
                              <>
                                <ContextMenu.Item className="radix-menu-item" onSelect={() => onToggleLockCell(slot)}>
                                  {slot.isLocked ? <Unlock size={13} /> : <Lock size={13} />}
                                  <span>{slot.isLocked ? "이동금지 잠금 해제" : "이동금지 잠금 설정"}</span>
                                </ContextMenu.Item>
                                <ContextMenu.Item className="radix-menu-item" onSelect={() => onRegisterHardAvoid(slot)}>
                                  <Sliders size={13} /> 담당교사 고정 공강 등록
                                </ContextMenu.Item>
                                <ContextMenu.Separator className="radix-menu-separator" />
                                <ContextMenu.Item className="radix-menu-item radix-menu-item-danger" onSelect={() => onRequestDeleteSlot(slot)}>
                                  <Trash2 size={13} /> 이 교시 삭제
                                </ContextMenu.Item>
                              </>
                            )}
                          </ContextMenu.Content>
                        </ContextMenu.Portal>
                      </ContextMenu.Root>
                    );
                  })}
                </tr>
                {lunchBell && (
                  <tr style={{ background: "#f0fdf4" }}>
                    <td colSpan={6} style={{ textAlign: "center", padding: "7px 10px", fontSize: 12, fontWeight: 700, color: "#087f5b", fontVariantNumeric: "tabular-nums" }}>
                      {lunchBell.label || "점심시간"} · {lunchBell.startTime}~{lunchBell.endTime}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
