import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, CheckCircle2, Loader2, Lock, Sparkles, Wrench, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

const DAYS = ["", "월", "화", "수", "목", "금"];
const TYPE_LABELS = {
  MOVE: "빈교시 이동",
  SWAP: "1:1 맞교환",
  TRIANGLE: "삼각 연쇄",
  QUAD: "사각 연쇄",
  BLOCK_MOVE: "블록 이동",
};

// TeacherStreakFixModal은 3·4연강 및 요일 편중 교사의 주간 시간표를 바로 띄워
// 옮길 수업을 클릭하면 이동·맞교환 가능한 공강 교시를 초록색으로 표시하고 1클릭으로 즉시 정규 시간표에 반영합니다.
export default function TeacherStreakFixModal({
  open,
  onOpenChange,
  serverUrl,
  user,
  teacher,
  initialCellId = "",
  cells = [],
  teachers = [],
  onJumpToBuilder,
  onRefresh,
  onHistoryRefresh,
  onNotify,
}) {
  const [selectedCellId, setSelectedCellId] = useState(initialCellId || "");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [options, setOptions] = useState([]);

  const teachersMap = useMemo(() => {
    const m = {};
    (teachers || []).forEach((t) => { m[t.id] = t; });
    return m;
  }, [teachers]);

  const regularCells = useMemo(
    () => (cells || []).filter((c) => !c.effectiveDate),
    [cells]
  );

  const teacherCells = useMemo(() => {
    if (!teacher?.id) return [];
    return regularCells.filter(
      (c) => c.teacherId === teacher.id || (c.coTeacherIds || []).includes(teacher.id)
    );
  }, [regularCells, teacher?.id]);

  const { cellGrid, dayCounts, streakSlotKeys, maxPeriod, streakCount3, streakCount4 } = useMemo(() => {
    const grid = {};
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let mp = 7;
    teacherCells.forEach((c) => {
      grid[`${c.dayOfWeek}-${c.period}`] = c;
      if (counts[c.dayOfWeek] !== undefined) counts[c.dayOfWeek] += 1;
      if (c.period > mp && c.period <= 8) mp = c.period;
    });
    const sKeys = new Set();
    let c3 = 0;
    let c4 = 0;
    for (let d = 1; d <= 5; d += 1) {
      let run = [];
      const flushRun = () => {
        if (run.length >= 3) {
          run.forEach((k) => sKeys.add(k));
          if (run.length >= 4) c4 += 1;
          else c3 += 1;
        }
        run = [];
      };
      for (let p = 1; p <= mp; p += 1) {
        if (p === 5) flushRun();
        if (grid[`${d}-${p}`]) {
          run.push(`${d}-${p}`);
        } else {
          flushRun();
        }
      }
      flushRun();
    }
    return { cellGrid: grid, dayCounts: counts, streakSlotKeys: sKeys, maxPeriod: mp, streakCount3: c3, streakCount4: c4 };
  }, [teacherCells]);

  useEffect(() => {
    if (!open) return;
    if (initialCellId && teacherCells.some((c) => c.id === initialCellId)) {
      setSelectedCellId(initialCellId);
    } else if (!teacherCells.some((c) => c.id === selectedCellId)) {
      const firstStreak = teacherCells.find((c) => streakSlotKeys.has(`${c.dayOfWeek}-${c.period}`) && !c.isLocked);
      setSelectedCellId(firstStreak?.id || teacherCells.find((c) => !c.isLocked)?.id || "");
    }
  }, [open, initialCellId, teacher?.id]);

  const selectedCell = useMemo(
    () => teacherCells.find((c) => c.id === selectedCellId) || null,
    [teacherCells, selectedCellId]
  );

  useEffect(() => {
    if (!open || !selectedCell?.id) {
      setOptions([]);
      return;
    }
    let alive = true;
    setLoading(true);
    apiFetch(serverUrl, "/api/timetable/explore-swaps", user.id, {
      method: "POST",
      body: JSON.stringify({
        sourceCellId: selectedCell.id,
        scope: "REGULAR",
        includeCrossWk: false,
        includeBlocks: true,
        maxResults: 60,
      }),
    })
      .then((res) => {
        if (alive) setOptions(res?.options || []);
      })
      .catch(() => {
        if (alive) setOptions([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [open, selectedCell?.id, serverUrl, user?.id, regularCells.length]);

  // 교사 시간표 빈 교시 칸에 가장 점수가 높은 교체/이동 경로를 매핑
  const targetSlotBestOption = useMemo(() => {
    const map = {};
    (options || []).forEach((opt) => {
      const first = opt.steps?.[0];
      if (!first?.toDay || !first?.toPeriod) return;
      const k = `${first.toDay}-${first.toPeriod}`;
      if (!map[k] || (opt.score || 0) > (map[k].score || 0)) {
        map[k] = opt;
      }
    });
    return map;
  }, [options]);

  const handleApplyOption = async (opt) => {
    if (!selectedCell || applying) return;
    setApplying(true);
    const firstStep = opt.steps?.[0] || {};
    const lastStep = opt.steps?.[opt.steps.length - 1] || {};
    try {
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify({
          requestType: opt.optionType,
          scope: "",
          requesterId: user.id,
          requesterName: teachersMap[selectedCell.teacherId]?.name || user.name,
          partnerId: opt.partnerId || lastStep.teacherId || selectedCell.teacherId,
          partnerName: opt.partnerName || lastStep.teacherName || "본인/연쇄이동",
          partnerAgreed: true,
          autoApprove: true,
          sourceCell: selectedCell,
          targetCell: {
            ...selectedCell,
            id: "",
            dayOfWeek: firstStep.toDay || selectedCell.dayOfWeek,
            period: firstStep.toPeriod || selectedCell.period,
          },
          chainSteps: opt.steps || [],
          reason: `[교사연강수정:${TYPE_LABELS[opt.optionType] || opt.optionType}] ${opt.title}`,
        }),
      });
      onNotify?.("교사 시간표 수정 완료", `${teacher?.name} 선생님 · ${opt.title} 반영됨 (Ctrl+Z로 복원 가능)`);
      setSelectedCellId("");
      onHistoryRefresh?.();
      onRefresh?.();
    } catch (err) {
      onNotify?.("시간표 수정 실패", err.message, true);
    } finally {
      setApplying(false);
    }
  };

  if (!teacher) return null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 860, width: "95vw", maxHeight: "90vh", overflowY: "auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Dialog.Title style={{ margin: 0, fontSize: 16.5, fontWeight: 800 }}>
                {teacher.name} 선생님 주간 시간표 ({teacher.subject})
              </Dialog.Title>
              <span className="badge badge-blue">주 {teacherCells.length}시간</span>
              {streakCount4 > 0 && <span className="badge badge-red">4연강+ {streakCount4}회</span>}
              {streakCount3 > 0 && <span className="badge badge-amber">3연강 {streakCount3}회</span>}
              {streakCount4 === 0 && streakCount3 === 0 && (
                <span className="badge badge-green"><CheckCircle2 size={11} /> 3연강 이상 0회</span>
              )}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              {selectedCell && onJumpToBuilder && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onOpenChange(false);
                    onJumpToBuilder(selectedCell);
                  }}
                >
                  <Wrench size={12} /> 4. 학급 그리드에서 열기
                </button>
              )}
              <Dialog.Close asChild>
                <button type="button" className="btn btn-sm" aria-label="닫기"><X size={14} /></button>
              </Dialog.Close>
            </div>
          </div>

          {/* 요일별 시수 요약 & 사용 안내 */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, padding: "8px 12px", borderRadius: 10, background: "var(--surface-alt)", border: "1px solid var(--border)", marginBottom: 10, fontSize: 12 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontWeight: 700, color: "#475569" }}>요일별 시수:</span>
              {[1, 2, 3, 4, 5].map((d) => (
                <span
                  key={d}
                  className={`badge ${dayCounts[d] >= 5 ? "badge-red" : dayCounts[d] === 0 ? "badge-amber" : "badge-gray"}`}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {DAYS[d]} {dayCounts[d]}h
                </span>
              ))}
            </div>
            <span style={{ color: "#475569" }}>
              <b>① 옮길 수업 클릭</b> → <b>② 초록색 이동 가능 교시 클릭</b> 시 즉시 반영됩니다.
            </span>
          </div>

          {/* 교사 주간 시간표 그리드 */}
          <div style={{ overflowX: "auto", marginBottom: 12 }}>
            <table className="table" style={{ tableLayout: "fixed", width: "100%", fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ width: 58, textAlign: "center" }}>교시</th>
                  {[1, 2, 3, 4, 5].map((d) => (
                    <th key={d} style={{ textAlign: "center" }}>{DAYS[d]}요일 ({dayCounts[d]}h)</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: maxPeriod }, (_, idx) => idx + 1).map((p) => (
                  <tr key={p}>
                    <td style={{ textAlign: "center", fontWeight: 700, background: "#f8fafc" }}>{p}교시</td>
                    {[1, 2, 3, 4, 5].map((d) => {
                      const k = `${d}-${p}`;
                      const cell = cellGrid[k];
                      const isStreak = streakSlotKeys.has(k);
                      const isSelected = Boolean(cell && cell.id === selectedCell?.id);
                      const moveOpt = !cell ? targetSlotBestOption[k] : null;
                      if (cell) {
                        return (
                          <td key={k} style={{ padding: 4 }}>
                            <button
                              type="button"
                              disabled={Boolean(cell.isLocked) || applying}
                              onClick={() => setSelectedCellId(cell.id)}
                              style={{
                                width: "100%",
                                textAlign: "left",
                                padding: "6px 8px",
                                borderRadius: 8,
                                cursor: cell.isLocked ? "not-allowed" : "pointer",
                                border: isSelected
                                  ? "2px solid #2563eb"
                                  : isStreak
                                    ? "2px solid #f59e0b"
                                    : "1px solid #cbd5e1",
                                background: isSelected
                                  ? "#dbeafe"
                                  : isStreak
                                    ? "#fffbeb"
                                    : "#ffffff",
                                opacity: cell.isLocked ? 0.72 : 1,
                              }}
                            >
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                                <b style={{ color: "#0f172a", fontSize: 12.5 }}>{cell.className}반</b>
                                {cell.isLocked ? (
                                  <Lock size={11} color="#64748b" />
                                ) : isStreak ? (
                                  <span className="badge badge-amber" style={{ fontSize: 9.5, padding: "0 4px" }}>연강</span>
                                ) : null}
                              </div>
                              <div style={{ fontSize: 11, color: "#475569", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {cell.subject}
                              </div>
                            </button>
                          </td>
                        );
                      }
                      return (
                        <td key={k} style={{ padding: 4, verticalAlign: "middle" }}>
                          {moveOpt ? (
                            <button
                              type="button"
                              disabled={applying}
                              onClick={() => handleApplyOption(moveOpt)}
                              style={{
                                width: "100%",
                                padding: "6px 6px",
                                borderRadius: 8,
                                cursor: "pointer",
                                border: "1.5px dashed #16a34a",
                                background: "#f0fdf4",
                                color: "#15803d",
                                fontSize: 11,
                                fontWeight: 700,
                                textAlign: "center",
                              }}
                              title={moveOpt.title}
                            >
                              <div><Sparkles size={11} style={{ verticalAlign: "middle" }} /> {TYPE_LABELS[moveOpt.optionType] || "이동 가능"}</div>
                              <div style={{ fontSize: 10, fontWeight: 500, color: "#166534", marginTop: 1 }}>
                                {moveOpt.partnerName ? `${moveOpt.partnerName} 교환` : "빈 교시 이동"}
                              </div>
                            </button>
                          ) : (
                            <div style={{ textAlign: "center", color: "#cbd5e1", fontSize: 11 }}>공강</div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 선택한 수업의 추천 경로 요약 */}
          <div style={{ padding: "10px 12px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <b style={{ fontSize: 12.5, color: "#1e293b" }}>
                {selectedCell
                  ? `선택한 수업: ${DAYS[selectedCell.dayOfWeek]}요일 ${selectedCell.period}교시 ${selectedCell.className}반 ${selectedCell.subject} — 이동·교환 추천 (${options.length}건)`
                  : "위 교사 시간표에서 옮기고 싶은 수업을 클릭하세요."}
              </b>
              {loading && <span style={{ fontSize: 11.5, color: "#3b82f6", display: "inline-flex", alignItems: "center", gap: 4 }}><Loader2 size={12} className="spin" /> 경로 탐색 중...</span>}
            </div>
            {selectedCell && !loading && options.length === 0 && (
              <div style={{ fontSize: 12, color: "#64748b" }}>
                즉시 이동/교환 가능한 경로가 없습니다. 같은 연강의 다른 교시를 선택해 보세요.
              </div>
            )}
            {options.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 150, overflowY: "auto" }}>
                {options.slice(0, 6).map((opt, idx) => (
                  <div key={idx} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "5px 8px", borderRadius: 8, background: "#fff", border: "1px solid #e2e8f0", fontSize: 11.8 }}>
                    <span>
                      <span className="badge badge-green" style={{ marginRight: 6 }}>{TYPE_LABELS[opt.optionType] || opt.optionType}</span>
                      {opt.title}
                    </span>
                    <button type="button" className="btn btn-sm btn-green" disabled={applying} onClick={() => handleApplyOption(opt)}>
                      즉시 반영 <ArrowRight size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
