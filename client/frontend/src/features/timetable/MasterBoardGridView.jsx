import React, { useEffect, useMemo, useRef, useState } from "react";
import { FileSpreadsheet, Grid3x3, Printer, Search, Users } from "lucide-react";
import { hasRegularClasses, isFacultyTeacher } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { TeacherNameTrigger } from "../../components/ui/TeacherProfileModal";

const DAYS = ["", "월", "화", "수", "목", "금"];
const PRINT_PACKS = [
  { kind: "all-classes", label: "1. 전체 학급 장판지" },
  { kind: "by-class", label: "2. 학급별 일괄 인쇄" },
  { kind: "by-teacher", label: "3. 교사별 일괄 인쇄" },
  { kind: "by-room", label: "4. 특별실별 인쇄" },
  { kind: "daily-changes", label: "5. 일일 변동 현황판" },
];

function shortSubject(subj = "") {
  const s = String(subj).trim();
  return s.length > 3 ? s.slice(0, 3) : s;
}

// MasterBoardGridView는 전학급·전교사 시간표를 한눈에 보는 장판지 그리드 뷰와
// 키보드 방향키(↑↓←→) 이동 · Enter 선택/맞교환 · 5종 일괄 인쇄 · 나이스 일괄 엑셀 내보내기를 제공합니다.
export default function MasterBoardGridView({
  serverUrl,
  cells = [],
  teachers = [],
  teachersMap = {},
  weekStart = "",
  initialBoardMode = "CLASS",
  embedded = false,
  onSelectClass = null,
  onEvaluateDrop,
  onRequestCommit,
  onNotify,
}) {
  const [boardMode, setBoardMode] = useState(initialBoardMode === "TEACHER" ? "TEACHER" : "CLASS"); // CLASS | TEACHER
  const [gradeFilter, setGradeFilter] = useState(0); // 0=전학년, 1~3
  const [searchText, setSearchText] = useState("");
  const [highlightTeacherId, setHighlightTeacherId] = useState("");
  const [cursor, setCursor] = useState({ rowIdx: 0, colIdx: 0 });
  const [pickedSource, setPickedSource] = useState(null); // { cell, rowIdx, colIdx }
  const gridRef = useRef(null);

  const maxPeriod = useMemo(() => {
    let mp = 6;
    (cells || []).forEach((c) => {
      if (c.period > mp && c.period <= 8) mp = c.period;
    });
    return mp;
  }, [cells]);

  const columns = useMemo(() => {
    const out = [];
    for (let d = 1; d <= 5; d += 1) {
      for (let p = 1; p <= maxPeriod; p += 1) {
        out.push({ day: d, period: p, key: `${d}-${p}` });
      }
    }
    return out;
  }, [maxPeriod]);

  const rows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (boardMode === "CLASS") {
      const set = new Set();
      (cells || []).forEach((c) => {
        if (gradeFilter > 0 && c.grade !== gradeFilter) return;
        set.add(c.className);
      });
      return Array.from(set)
        .sort()
        .filter((cls) => !q || cls.toLowerCase().includes(q))
        .map((cls) => ({ id: cls, label: `${cls}반`, sub: "" }));
    }
    const faculty = (teachers || []).filter((t) => isFacultyTeacher(t) && hasRegularClasses(t));
    return faculty
      .filter((t) => !q || `${t.name} ${t.subject} ${t.homeroomClass || ""}`.toLowerCase().includes(q))
      .sort((a, b) => (a.subject || "").localeCompare(b.subject || "") || (a.name || "").localeCompare(b.name || ""))
      .map((t) => ({ id: t.id, label: t.name, sub: t.subject || "" }));
  }, [boardMode, cells, teachers, gradeFilter, searchText]);

  const cellLookup = useMemo(() => {
    const m = {};
    (cells || []).forEach((c) => {
      if (boardMode === "CLASS") {
        m[`${c.className}|${c.dayOfWeek}-${c.period}`] = c;
      } else {
        m[`${c.teacherId}|${c.dayOfWeek}-${c.period}`] = c;
        (c.coTeacherIds || []).forEach((tid) => { m[`${tid}|${c.dayOfWeek}-${c.period}`] = c; });
      }
    });
    return m;
  }, [cells, boardMode]);

  const uncertainCount = useMemo(
    () => (cells || []).filter((c) => Boolean(c?.lessonUncertain)).length,
    [cells]
  );
  const notHeldCount = useMemo(
    () => (cells || []).filter((c) => Boolean(c?.lessonNotHeld)).length,
    [cells]
  );

  useEffect(() => {
    setCursor((prev) => ({
      rowIdx: Math.min(prev.rowIdx, Math.max(0, rows.length - 1)),
      colIdx: Math.min(prev.colIdx, Math.max(0, columns.length - 1)),
    }));
  }, [rows.length, columns.length]);

  const executeSwapOrMove = async (srcCell, targetDay, targetPeriod, targetCell) => {
    if (!onEvaluateDrop || !onRequestCommit) return;
    try {
      const evalRes = await onEvaluateDrop(srcCell, targetDay, targetPeriod);
      if (!evalRes || evalRes.signal === "RED" || evalRes.status === "RED") {
        onNotify?.("이동·교환 불가", evalRes?.reason || "동시간대 충돌 또는 제약으로 이동할 수 없습니다.", true);
        return;
      }
      // 전교사 모드에서 빈 교시를 선택한 경우에도 원본 학급의 해당 교시 셀을 정확히 찾아 맞교환 대상으로 전달
      const resolvedTarget =
        (boardMode === "CLASS"
          ? targetCell
          : (cells || []).find((c) => c.className === srcCell.className && c.dayOfWeek === targetDay && c.period === targetPeriod)) || null;
      await onRequestCommit(srcCell, resolvedTarget, targetDay, targetPeriod, evalRes);
    } catch (err) {
      onNotify?.("이동·교환 오류", err.message, true);
    }
  };

  const handleCellActivate = async (rIdx, cIdx) => {
    setCursor({ rowIdx: rIdx, colIdx: cIdx });
    const row = rows[rIdx];
    const col = columns[cIdx];
    if (!row || !col) return;
    const cell = cellLookup[`${row.id}|${col.key}`] || null;

    if (!pickedSource) {
      if (!cell) {
        onNotify?.("빈 교시", "이동하거나 맞교환할 원본 수업 셀을 먼저 선택하세요.");
        return;
      }
      setPickedSource({ cell, rowIdx: rIdx, colIdx: cIdx });
      setHighlightTeacherId(cell.teacherId);
      return;
    }

    if (pickedSource.rowIdx === rIdx && pickedSource.colIdx === cIdx) {
      setPickedSource(null);
      return;
    }
    if (boardMode === "CLASS" && pickedSource.cell.className !== row.id) {
      onNotify?.("같은 학급 선택 필요", "장판지 키보드·클릭 교체는 같은 학급 줄 안에서 목표 교시를 선택해 주세요.", true);
      setPickedSource(null);
      return;
    }
    const srcCell = pickedSource.cell;
    setPickedSource(null);
    await executeSwapOrMove(srcCell, col.day, col.period, cell);
  };

  const handleKeyDown = (e) => {
    if (rows.length === 0 || columns.length === 0) return;
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((p) => ({ ...p, rowIdx: Math.max(0, p.rowIdx - 1) }));
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((p) => ({ ...p, rowIdx: Math.min(rows.length - 1, p.rowIdx + 1) }));
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setCursor((p) => ({ ...p, colIdx: Math.max(0, p.colIdx - 1) }));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setCursor((p) => ({ ...p, colIdx: Math.min(columns.length - 1, p.colIdx + 1) }));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleCellActivate(cursor.rowIdx, cursor.colIdx);
    } else if (e.key === "Escape") {
      setPickedSource(null);
      setHighlightTeacherId("");
    }
  };

  const openPrintPack = (kind) => {
    const qs = weekStart ? `&weekStart=${encodeURIComponent(weekStart)}` : "";
    downloadAuthenticatedFile(serverUrl, `/api/export/print?kind=${encodeURIComponent(kind)}${qs}`, `시간표인쇄_${kind}.html`, { openInTab: true })
      .catch((err) => onNotify?.("인쇄 창 열기 실패", err.message, true));
  };

  const downloadNEIS = () => {
    const qs = weekStart ? `&weekStart=${encodeURIComponent(weekStart)}` : "";
    downloadAuthenticatedFile(serverUrl, `/api/export/xlsx?kind=neis-pack${qs}`, "나이스_일괄시간표.xlsx")
      .catch((err) => onNotify?.("나이스 엑셀 출력 실패", err.message, true));
  };

  return (
    <div className={embedded ? undefined : "card"} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className={`btn btn-sm ${boardMode === "CLASS" ? "btn-primary" : ""}`} onClick={() => { setBoardMode("CLASS"); setPickedSource(null); }}>
            <Grid3x3 size={13} /> 전학급 장판지
          </button>
          <button type="button" className={`btn btn-sm ${boardMode === "TEACHER" ? "btn-primary" : ""}`} onClick={() => { setBoardMode("TEACHER"); setPickedSource(null); }}>
            <Users size={13} /> 전교사 장판지
          </button>
          {boardMode === "CLASS" && (
            <select className="select" style={{ width: 96 }} value={gradeFilter} onChange={(e) => setGradeFilter(Number(e.target.value))}>
              <option value={0}>전 학년</option>
              <option value={1}>1학년</option>
              <option value={2}>2학년</option>
              <option value={3}>3학년</option>
            </select>
          )}
          <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
            <Search size={13} style={{ position: "absolute", left: 8, color: "#64748b" }} />
            <input className="input" style={{ width: 150, paddingLeft: 26, fontSize: 12 }} placeholder={boardMode === "CLASS" ? "학급 검색 (예: 1-3)" : "교사·과목 검색"} value={searchText} onChange={(e) => setSearchText(e.target.value)} />
          </div>
          {pickedSource ? (
            <span className="badge badge-amber">
              선택됨: {pickedSource.cell.className}반 {DAYS[pickedSource.cell.dayOfWeek]}{pickedSource.cell.period}교시 ({pickedSource.cell.subject}) → 목표 칸 Enter/클릭 (Esc 취소)
            </span>
          ) : (
            <HelpTip
              label="키보드 조작법"
              text="방향키(↑↓←→)로 칸을 이동하고 Enter로 수업을 선택·맞교환할 수 있습니다. Esc를 누르면 선택이 취소됩니다."
            />
          )}
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="btn btn-sm btn-green" onClick={downloadNEIS}>
            <FileSpreadsheet size={13} /> 나이스 일괄 엑셀(.xlsx)
          </button>
          <select
            className="select"
            style={{ width: 175, fontWeight: 700 }}
            value=""
            onChange={(e) => { if (e.target.value) openPrintPack(e.target.value); }}
          >
            <option value="">5종 일괄 인쇄 선택...</option>
            {PRINT_PACKS.map((p) => <option key={p.kind} value={p.kind}>{p.label}</option>)}
          </select>
        </div>
      </div>

      {(uncertainCount > 0 || notHeldCount > 0) && (
        <AlertBox
          tone={notHeldCount > 0 ? "red" : "amber"}
          title={
            notHeldCount > 0 && uncertainCount > 0
              ? "원수업 미실시 확인 및 실시 확인 필요 교시가 있습니다"
              : notHeldCount > 0
                ? "원수업 미실시 확인 교시가 있습니다"
                : "원수업 실시 확인 필요 교시가 있습니다"
          }
          items={[
            ...(uncertainCount > 0
              ? [
                  {
                    badge: `원수업 실시 확인 필요 ${uncertainCount}건`,
                    tone: "amber",
                    message:
                      "수업 대체 보강이 미실시로 정정된 원수업 칸은 노란 점선과 [확인필요]로 표시됩니다. 실제 실시 확정 수업이 아니며 나이스 일괄 엑셀·교사별 시수 합계에서 제외됩니다.",
                  },
                ]
              : []),
            ...(notHeldCount > 0
              ? [
                  {
                    badge: `원수업 미실시 확인 ${notHeldCount}건`,
                    tone: "red",
                    message:
                      "일과계가 미실시로 확인한 원수업 칸은 빨간 점선과 [미실시확인]으로 표시되며 나이스 일괄 엑셀·교사별 시수 합계에서 실시 수업으로 세지 않습니다.",
                  },
                ]
              : []),
          ]}
        />
      )}

      <div
        ref={gridRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        style={{ overflowX: "auto", maxHeight: "64vh", border: "1px solid #cbd5e1", borderRadius: 10, outline: "none" }}
      >
        <table className="table" style={{ fontSize: 11, borderCollapse: "collapse", minWidth: 1100 }}>
          <thead style={{ position: "sticky", top: 0, zIndex: 2, background: "#f1f5f9" }}>
            <tr>
              <th style={{ position: "sticky", left: 0, zIndex: 3, background: "#e2e8f0", minWidth: 74 }}>
                {boardMode === "CLASS" ? "학급" : "교사"}
              </th>
              {[1, 2, 3, 4, 5].map((d) => (
                <th key={d} colSpan={maxPeriod} style={{ textAlign: "center", borderLeft: "2px solid #94a3b8" }}>
                  {DAYS[d]}요일
                </th>
              ))}
            </tr>
            <tr>
              <th style={{ position: "sticky", left: 0, zIndex: 3, background: "#e2e8f0" }}>구분</th>
              {columns.map((col) => (
                <th key={col.key} style={{ textAlign: "center", padding: "3px 2px", minWidth: 44, borderLeft: col.period === 1 ? "2px solid #94a3b8" : undefined }}>
                  {col.period}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length + 1} style={{ textAlign: "center", padding: "36px 16px", color: "#64748b", fontSize: 13 }}>
                  표시할 시간표 데이터가 없습니다. [시간표 편성] 메뉴에서 시간표를 편성하거나 검색 조건을 초기화해 주세요.
                </td>
              </tr>
            ) : rows.map((row, rIdx) => (
              <tr key={row.id}>
                <th style={{ position: "sticky", left: 0, zIndex: 1, background: "#f8fafc", textAlign: "left", padding: "4px 6px", whiteSpace: "nowrap" }}>
                  {boardMode === "CLASS" && onSelectClass ? (
                    <button
                      type="button"
                      onClick={() => onSelectClass(row.id)}
                      title={`${row.label} 상세 주간 시간표 보기`}
                      style={{ background: "none", border: 0, padding: 0, cursor: "pointer", fontWeight: 800, color: "#2563eb", fontSize: 11.5, textDecoration: "underline", fontFamily: "inherit" }}
                    >
                      {row.label}
                    </button>
                  ) : (
                    <TeacherNameTrigger teacherId={row.id} name={row.label} />
                  )}
                  {row.sub && <span style={{ fontSize: 10, color: "#64748b", marginLeft: 4 }}>{row.sub}</span>}
                </th>
                {columns.map((col, cIdx) => {
                  const cell = cellLookup[`${row.id}|${col.key}`];
                  const isCur = cursor.rowIdx === rIdx && cursor.colIdx === cIdx;
                  const isPicked = pickedSource && pickedSource.rowIdx === rIdx && pickedSource.colIdx === cIdx;
                  const isHi = Boolean(highlightTeacherId && cell && cell.teacherId === highlightTeacherId);
                  const isUncertain = Boolean(cell?.lessonUncertain);
                  const isNotHeld = Boolean(cell?.lessonNotHeld);
                  const cellTitle = cell
                    ? `${cell.className}반 ${DAYS[col.day]}${col.period}교시 · ${cell.subject} (${teachersMap[cell.teacherId]?.name || cell.teacherId})${isNotHeld ? " · [원수업 미실시 확인 — 시수 제외]" : isUncertain ? " · [원수업 실시 확인 필요 — 미실시 보강의 원수업]" : ""}`
                    : "빈 교시";
                  return (
                    <td
                      key={col.key}
                      onClick={() => handleCellActivate(rIdx, cIdx)}
                      title={cellTitle}
                      style={{
                        padding: "3px 2px",
                        textAlign: "center",
                        cursor: "pointer",
                        borderLeft: col.period === 1 ? "2px solid #94a3b8" : undefined,
                        background: isPicked ? "#fef08a" : isHi ? "#dbeafe" : isNotHeld ? "#fff5f5" : isUncertain ? "#fffbeb" : cell ? "#ffffff" : "#f8fafc",
                        outline: isCur ? "2px solid #2563eb" : isNotHeld ? "1.5px dashed #e03131" : isUncertain ? "1.5px dashed #d97706" : undefined,
                        outlineOffset: "-2px",
                      }}
                    >
                      {cell ? (
                        <div>
                          <div
                            style={{
                              fontWeight: 700,
                              fontSize: 10.5,
                              color: isNotHeld ? "#c92a2a" : isUncertain ? "#92400e" : "#0f172a",
                              textDecoration: isNotHeld ? "line-through" : undefined,
                            }}
                          >
                            {shortSubject(cell.subject)}
                          </div>
                          <div style={{ fontSize: 9.5, color: "#475569" }}>
                            {boardMode === "CLASS" ? (teachersMap[cell.teacherId]?.name || "") : cell.className}
                          </div>
                          {isNotHeld ? (
                            <div style={{ fontSize: 8.5, fontWeight: 800, color: "#c92a2a", lineHeight: 1.15 }}>
                              미실시확인
                            </div>
                          ) : isUncertain ? (
                            <div style={{ fontSize: 8.5, fontWeight: 800, color: "#b45309", lineHeight: 1.15 }}>
                              확인필요
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <span style={{ color: "#cbd5e1", fontSize: 9 }}>·</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
