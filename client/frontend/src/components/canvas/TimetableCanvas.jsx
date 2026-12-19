import React, { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download } from "lucide-react";
import { AlertBox, StatusDot } from "../ui/SmartVisualKit";

const DAYS = ["월", "화", "수", "목", "금"];

function subjectColor(subject = "") {
  if (subject.includes("국어")) return { bg: "#fff5f5", bar: "#fa5252" };
  if (subject.includes("수학")) return { bg: "#edf2ff", bar: "#4c6ef5" };
  if (subject.includes("영어")) return { bg: "#e6fcf5", bar: "#12b886" };
  if (subject.includes("과학")) return { bg: "#f3f0ff", bar: "#7950f2" };
  if (subject.includes("사회") || subject.includes("역사")) return { bg: "#fff9db", bar: "#fab005" };
  if (subject.includes("정보")) return { bg: "#e3fafc", bar: "#15aabf" };
  if (subject.includes("창체") || subject.includes("자율") || subject.includes("자유학기")) return { bg: "#e6fcf5", bar: "#0ca678" };
  return { bg: "#f1f3f5", bar: "#868e96" };
}

function formatHeaderMD(weekStart, dayIdx) {
  if (!weekStart) return "";
  const d = new Date(`${weekStart}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  d.setDate(d.getDate() + dayIdx);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function formatDateISO(weekStart, dayIdx) {
  if (!weekStart) return "";
  const d = new Date(`${weekStart}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  d.setDate(d.getDate() + dayIdx);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isCreativeLesson(subject = "") {
  return ["창체", "창의적", "자율", "자치", "동아리", "진로", "봉사", "스포츠"].some((kw) => String(subject).includes(kw));
}

function findCreativeTopicForCell(weekEvents, dateISO, period, cell) {
  if (!dateISO || !cell || !isCreativeLesson(cell.subject)) return "";
  const grade = Number(cell.grade || String(cell.className || "").split("-")[0] || 0);
  const match = (weekEvents || []).find((ev) => {
    if (!ev || ev.status === "REJECTED") return false;
    const startD = ev.eventDate || "";
    const endD = ev.endDate || startD;
    if (!startD || dateISO < startD || dateISO > endD) return false;
    const sp = Number(ev.startPeriod || 0);
    const ep = Number(ev.endPeriod || sp);
    if (sp > 0 && (period < sp || period > ep)) return false;
    const classes = ev.targetClasses || [];
    const grades = ev.targetGrades || [];
    if (classes.length > 0 && !classes.includes(cell.className)) return false;
    if (grades.length > 0 && grade > 0 && !grades.includes(grade)) return false;
    return true;
  });
  return match?.title || "";
}

// TimetableCanvas는 HTML5 Canvas 60fps Pointer Events 기반 HiDPI 시간표 그리드입니다.
// 비동기 신호등 판정 중에도 블록이 마우스를 지연 없이 즉시 추적하며, 7~8교시·비수업(X) 및 주차별 창체·범교과 주제를 반영합니다.
export default function TimetableCanvas({
  cells,
  teachersMap,
  bellSchedule = [],
  schoolConfig = null,
  weekEvents = [],
  filterClass,
  weekStart = "",
  onSelectCell,
  onEvaluateDrop,
  onRequestCommit,
}) {
  const wrapperRef = useRef(null);
  const canvasRef = useRef(null);
  const evalCacheRef = useRef({});
  const evalSeqRef = useRef(0);
  const [canvasWidth, setCanvasWidth] = useState(860);
  const [hoverInfo, setHoverInfo] = useState(null);
  const [dragState, setDragState] = useState(null);
  const isCanvasDragging = Boolean(dragState);
  useEffect(() => {
    if (isCanvasDragging) {
      document.body.dataset.kkomiCanvasDragging = "1";
    } else {
      delete document.body.dataset.kkomiCanvasDragging;
    }
    return () => { delete document.body.dataset.kkomiCanvasDragging; };
  }, [isCanvasDragging]);
  const [copyMsg, setCopyMsg] = useState("");

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const syncWidth = () => {
      const w = Math.floor(el.getBoundingClientRect().width) - 2;
      if (w > 0) setCanvasWidth(Math.max(640, Math.min(1120, w)));
    };
    syncWidth();
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleCells = useMemo(
    () => (cells || []).filter((c) => !filterClass || filterClass === "ALL" || c.className === filterClass),
    [cells, filterClass]
  );
  const uncertainCount = useMemo(() => visibleCells.filter((c) => Boolean(c?.lessonUncertain)).length, [visibleCells]);
  const notHeldCount = useMemo(() => visibleCells.filter((c) => Boolean(c?.lessonNotHeld)).length, [visibleCells]);

  const periods = useMemo(() => {
    let maxP = 7;
    (bellSchedule || []).forEach((b) => {
      if (!b.isBreak && b.period > maxP && b.period <= 8) maxP = b.period;
    });
    const limits = schoolConfig?.dailyPeriodLimits || {};
    Object.values(limits).forEach((dayMap) => {
      Object.values(dayMap || {}).forEach((p) => {
        if (Number(p) > maxP && Number(p) <= 8) maxP = Number(p);
      });
    });
    visibleCells.forEach((c) => {
      if (c.period > maxP && c.period <= 8) maxP = c.period;
    });
    return Array.from({ length: maxP }, (_, i) => i + 1);
  }, [bellSchedule, schoolConfig, visibleCells]);

  const activeGrade = useMemo(() => {
    if (!filterClass || filterClass === "ALL") return 0;
    const g = Number(String(filterClass).split("-")[0]);
    return Number.isFinite(g) && g > 0 ? g : 0;
  }, [filterClass]);

  const cellAt = (day, period) => visibleCells.find((c) => c.dayOfWeek === day && c.period === period);
  const canvasHeight = 38 + periods.length * 62;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvasWidth;
    const height = canvasHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const headerW = 96;
    const headerH = 38;
    const colW = (width - headerW) / 5;
    const rowH = (height - headerH) / periods.length;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    DAYS.forEach((d, idx) => {
      const x = headerW + idx * colW;
      ctx.fillStyle = "#e8edff";
      ctx.fillRect(x, 0, colW, headerH);
      ctx.strokeStyle = "#cbd5e1";
      ctx.strokeRect(x, 0, colW, headerH);
      ctx.fillStyle = "#1e293b";
      ctx.font = "bold 13px Pretendard, sans-serif";
      ctx.textAlign = "center";
      const md = weekStart ? ` (${formatHeaderMD(weekStart, idx)})` : "";
      ctx.fillText(`${d}요일${md}`, x + colW / 2, 24);
    });

    periods.forEach((p, rIdx) => {
      const y = headerH + rIdx * rowH;
      const bell = (bellSchedule || []).find((b) => b.period === p && !b.isBreak);
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(0, y, headerW, rowH);
      ctx.strokeStyle = "#cbd5e1";
      ctx.strokeRect(0, y, headerW, rowH);
      ctx.fillStyle = "#0f172a";
      ctx.font = "bold 12px Pretendard, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${p}교시`, headerW / 2, y + rowH / 2 - (bell ? 3 : -4));
      if (bell) {
        ctx.fillStyle = "#64748b";
        ctx.font = "10px Pretendard, sans-serif";
        ctx.fillText(`${bell.startTime}~${bell.endTime}`, headerW / 2, y + rowH / 2 + 12);
      }

      DAYS.forEach((_, dIdx) => {
        const day = dIdx + 1;
        const x = headerW + dIdx * colW;
        const cell = cellAt(day, p);
        const dayLimit = activeGrade ? Number(schoolConfig?.dailyPeriodLimits?.[activeGrade]?.[day] || 0) : 0;
        const isOffPeriod = Boolean(dayLimit > 0 && p > dayLimit && !cell);
        const isDraggingSrc = Boolean(dragState?.sourceCell?.id && cell?.id === dragState.sourceCell.id);
        const isHovered = hoverInfo && hoverInfo.day === day && hoverInfo.period === p;
        const sameTeacherHover = hoverInfo?.cell && cell && cell.teacherId === hoverInfo.cell.teacherId;
        const sc = cell ? subjectColor(cell.subject) : null;

        const isUncertain = Boolean(cell?.lessonUncertain);
        const isNotHeld = Boolean(cell?.lessonNotHeld);
        let bg = isOffPeriod ? "#f8fafc" : "#ffffff";
        if (cell?.blockedBy) bg = "#fff1f2";
        else if (isNotHeld) bg = "#fff5f5";
        else if (isUncertain) bg = "#fffbeb";
        else if (cell?.changeNote) bg = "#fff9db";
        else if (cell?.electiveGroup) bg = "#f3f0ff";
        else if (sameTeacherHover) bg = "#d0ebff";
        else if (sc) bg = sc.bg;

        if (dragState && dragState.targetDay === day && dragState.targetPeriod === p && dragState.evalResult) {
          if (dragState.evalResult.signal === "GREEN") bg = "#d3f9d8";
          else if (dragState.evalResult.signal === "YELLOW") bg = "#fff3bf";
          else if (dragState.evalResult.signal === "RED") bg = "#ffe3e3";
        }

        ctx.fillStyle = bg;
        ctx.fillRect(x + 1, y + 1, colW - 2, rowH - 2);
        if ((isNotHeld || isUncertain) && !cell?.blockedBy) {
          ctx.fillStyle = isNotHeld ? "#e03131" : "#d97706";
          ctx.fillRect(x + 1, y + 1, 4, rowH - 2);
        } else if (sc && !cell?.blockedBy) {
          ctx.fillStyle = sc.bar;
          ctx.fillRect(x + 1, y + 1, 4, rowH - 2);
        }
        ctx.save();
        if ((isNotHeld || isUncertain) && !isHovered) {
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = isNotHeld ? "#e03131" : "#d97706";
          ctx.lineWidth = 1.5;
        } else {
          ctx.strokeStyle = isHovered ? "#3b5bdb" : "#e2e8f0";
          ctx.lineWidth = isHovered ? 2 : 1;
        }
        ctx.strokeRect(x, y, colW, rowH);
        ctx.restore();

        if (isOffPeriod) {
          ctx.fillStyle = "#94a3b8";
          ctx.font = "11px Pretendard, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("X (수업 없음)", x + colW / 2, y + rowH / 2 + 4);
        } else if (cell) {
          ctx.save();
          if (isDraggingSrc) ctx.globalAlpha = 0.35;
          const tName = teachersMap[cell.teacherId]?.name || cell.teacherId;
          ctx.textAlign = "left";
          ctx.fillStyle = cell.blockedBy ? "#c92a2a" : "#0f172a";
          ctx.font = "bold 12.5px Pretendard, sans-serif";
          ctx.fillText(`${cell.subject}`, x + 10, y + 20);
          ctx.fillStyle = "#475569";
          ctx.font = "11px Pretendard, sans-serif";
          const isSpecialRoom = cell.room && cell.room !== `${cell.className}교실`;
          const subLine = cell.blockedBy
            ? `행사블록: ${cell.blockedBy}`
            : `${cell.className} · ${tName}${isSpecialRoom ? ` (${cell.room})` : ""}`;
          const subMaxChars = Math.max(16, Math.floor((colW - 18) / 7.5));
          ctx.fillText(subLine.slice(0, subMaxChars), x + 10, y + 36);
          const creativeTopic = !cell.blockedBy ? findCreativeTopicForCell(weekEvents, formatDateISO(weekStart, dIdx), p, cell) : "";
          if (isNotHeld) {
            ctx.fillStyle = "#c92a2a";
            ctx.font = "bold 10px Pretendard, sans-serif";
            ctx.fillText("✕ 원수업 미실시 확인".slice(0, subMaxChars + 3), x + 10, y + 50);
          } else if (isUncertain) {
            ctx.fillStyle = "#b45309";
            ctx.font = "bold 10px Pretendard, sans-serif";
            ctx.fillText("⚠ 원수업 실시 확인 필요".slice(0, subMaxChars + 3), x + 10, y + 50);
          } else if (cell.changeNote) {
            ctx.fillStyle = "#b86e00";
            ctx.font = "bold 10px Pretendard, sans-serif";
            ctx.fillText(cell.changeNote.slice(0, subMaxChars + 3), x + 10, y + 50);
          } else if (creativeTopic) {
            ctx.fillStyle = "#087f5b";
            ctx.font = "bold 10.5px Pretendard, sans-serif";
            ctx.fillText(`주제: ${creativeTopic}`.slice(0, subMaxChars + 3), x + 10, y + 50);
          } else if (cell.coTeacherId || (cell.coTeacherIds && cell.coTeacherIds.length > 0) || cell.electiveGroup || cell.blockGroupID) {
            ctx.fillStyle = "#5f3dc4";
            ctx.font = "10.5px Pretendard, sans-serif";
            const coCount = new Set([cell.coTeacherId, ...(cell.coTeacherIds || [])].filter(Boolean)).size;
            const tag = cell.electiveGroup
              ? `선택·동시: ${cell.electiveGroup}`
              : cell.blockGroupID
                ? `연강블록${coCount > 0 ? ` · 코티칭${coCount + 1}인` : ""}`
                : `코티칭 ${coCount + 1}인 수업`;
            ctx.fillText(tag.slice(0, subMaxChars + 3), x + 10, y + 50);
          }
          ctx.restore();
        }
      });
    });

    if (dragState?.sourceCell) {
      ctx.save();
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = "#3b5bdb";
      const boxW = Math.min(150, Math.max(118, colW - 8));
      ctx.fillRect(dragState.x - boxW / 2, dragState.y - 24, boxW, 48);
      ctx.strokeStyle = "#1e3a8a";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(dragState.x - boxW / 2, dragState.y - 24, boxW, 48);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 12px Pretendard, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${dragState.sourceCell.subject} (${dragState.sourceCell.className})`, dragState.x, dragState.y + 4);
      ctx.restore();
    }
  }, [visibleCells, periods, activeGrade, schoolConfig, weekEvents, hoverInfo, dragState, teachersMap, bellSchedule, weekStart, canvasWidth, canvasHeight]);

  const coordToSlot = (clientX, clientY) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const headerW = 96;
    const headerH = 38;
    const colW = (canvasWidth - headerW) / 5;
    const rowH = (canvasHeight - headerH) / periods.length;
    if (x < headerW || y < headerH) return { x, y, day: 0, period: 0 };
    const day = Math.min(5, Math.max(1, Math.floor((x - headerW) / colW) + 1));
    const period = Math.min(periods.length, Math.max(1, Math.floor((y - headerH) / rowH) + 1));
    return { x, y, day, period };
  };

  const handlePointerDown = (e) => {
    if (e.button !== 0) return;
    const { x, y, day, period } = coordToSlot(e.clientX, e.clientY);
    const src = cellAt(day, period);
    if (!src) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    evalCacheRef.current = {};
    evalSeqRef.current += 1;
    setDragState({ sourceCell: src, x, y, targetDay: day, targetPeriod: period, evalResult: null });
  };

  const handlePointerMove = (e) => {
    const { x, y, day, period } = coordToSlot(e.clientX, e.clientY);
    if (!dragState) {
      setHoverInfo({ day, period, cell: cellAt(day, period) || null });
      return;
    }
    const slotKey = `${day}-${period}`;
    const isSameOrigin = dragState.sourceCell.dayOfWeek === day && dragState.sourceCell.period === period;
    const cached = isSameOrigin ? null : evalCacheRef.current[slotKey] || null;
    const changedSlot = day !== dragState.targetDay || period !== dragState.targetPeriod;

    // 마우스 좌표·고스트 미리보기는 서버 응답을 기다리지 않고 즉시 동기 업데이트
    setDragState((prev) =>
      prev
        ? {
            ...prev,
            x,
            y,
            targetDay: day,
            targetPeriod: period,
            evalResult: isSameOrigin ? null : changedSlot ? cached : prev.evalResult,
          }
        : null
    );

    if (changedSlot && !isSameOrigin && !cached && day > 0 && period > 0 && onEvaluateDrop) {
      const seq = ++evalSeqRef.current;
      onEvaluateDrop(dragState.sourceCell, day, period).then((res) => {
        if (!res) return;
        evalCacheRef.current[slotKey] = res;
        if (evalSeqRef.current === seq) {
          setDragState((prev) => (prev ? { ...prev, evalResult: res } : null));
        }
      });
    }
  };

  const handlePointerUp = async (e) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    const cur = dragState;
    setDragState(null);
    if (!cur?.sourceCell || cur.targetDay <= 0 || cur.targetPeriod <= 0) return;
    const samePos = cur.sourceCell.dayOfWeek === cur.targetDay && cur.sourceCell.period === cur.targetPeriod;
    if (samePos) {
      onSelectCell?.(cur.sourceCell);
      return;
    }
    let evalRes = cur.evalResult || evalCacheRef.current[`${cur.targetDay}-${cur.targetPeriod}`] || null;
    if (!evalRes && onEvaluateDrop) {
      evalRes = await onEvaluateDrop(cur.sourceCell, cur.targetDay, cur.targetPeriod);
    }
    if (evalRes && evalRes.signal !== "RED") {
      const target = cellAt(cur.targetDay, cur.targetPeriod);
      await onRequestCommit(cur.sourceCell, target, cur.targetDay, cur.targetPeriod, evalRes);
    }
  };

  const copyCanvasPNG = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        setCopyMsg("주간 시간표 이미지가 클립보드에 복사되었습니다!");
      } catch {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `꼬미시간_시간표_${filterClass || "전체"}.png`;
        a.click();
        URL.revokeObjectURL(url);
        setCopyMsg("PNG 이미지 파일로 저장되었습니다!");
      }
      setTimeout(() => setCopyMsg(""), 3500);
    });
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, flexWrap: "wrap" }}>
          <span className="badge badge-green"><StatusDot tone="green" label="이동/맞교환 가능" /></span>
          <span className="badge badge-amber"><StatusDot tone="amber" label="삼각·사각 연쇄교환 가능" /></span>
          <span className="badge badge-red"><StatusDot tone="red" label="충돌 불가" /></span>
          {uncertainCount > 0 && (
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>⚠ 원수업 확인 필요 {uncertainCount}건</span>
          )}
          {notHeldCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>✕ 원수업 미실시 확인 {notHeldCount}건</span>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {copyMsg && <span className="badge badge-blue">{copyMsg}</span>}
          <button className="btn btn-sm" onClick={copyCanvasPNG}>
            <Copy size={13} /> 학급 주간 시간표 PNG 복사
          </button>
          <button className="btn btn-sm" onClick={copyCanvasPNG}>
            <Download size={13} /> PNG 저장
          </button>
        </div>
      </div>

      {(uncertainCount > 0 || notHeldCount > 0) && (
        <div style={{ marginBottom: 8 }}>
          <AlertBox
            tone={notHeldCount > 0 ? "red" : "amber"}
            title={notHeldCount > 0 && uncertainCount > 0 ? "원수업 미실시 확인 및 실시 확인 필요 교시가 있습니다" : notHeldCount > 0 ? "원수업 미실시 확인 교시가 포함되어 있습니다" : "원수업 실시 확인 필요 교시가 포함되어 있습니다"}
            items={[
              ...(uncertainCount > 0 ? [{ badge: `확인 필요 ${uncertainCount}건`, tone: "amber", message: "미실시 정정 보강의 원수업은 실제 진행 여부가 확인되지 않아 노란 점선으로 구분되며 시수 합계에서 제외됩니다." }] : []),
              ...(notHeldCount > 0 ? [{ badge: `미실시 확인 ${notHeldCount}건`, tone: "red", message: "일과계가 미실시로 확인한 원수업은 빨간 점선으로 구분되며 나이스 자료·교사별 시수 합계에서 실시 수업으로 세지 않습니다." }] : []),
            ]}
          />
        </div>
      )}

      <div ref={wrapperRef} style={{ position: "relative", overflowX: "auto", border: "1px solid #cbd5e1", borderRadius: 10, background: "#fff" }}>
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDragState(null)}
          onMouseLeave={() => {
            if (!dragState) setHoverInfo(null);
          }}
          style={{ display: "block", touchAction: "none", userSelect: "none", cursor: dragState ? "grabbing" : "grab" }}
        />
        {dragState?.evalResult && (
          <div
            style={{
              margin: 8,
              padding: "8px 12px",
              borderRadius: 8,
              fontSize: 12.5,
              fontWeight: 700,
              background: dragState.evalResult.signal === "GREEN" ? "#e6fcf5" : dragState.evalResult.signal === "YELLOW" ? "#fff9db" : "#fff5f5",
              color: dragState.evalResult.signal === "GREEN" ? "#087f5b" : dragState.evalResult.signal === "YELLOW" ? "#b86e00" : "#c92a2a",
            }}
          >
            <div>[{dragState.evalResult.signal}] {dragState.evalResult.reason}</div>
            {dragState.evalResult.chainSteps?.length > 1 && (
              <div style={{ marginTop: 4, fontSize: 11.5, fontWeight: 500 }}>
                {dragState.evalResult.chainSteps.map((s) => s.description).join("  ➜  ")}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
