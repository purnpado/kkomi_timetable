import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Eraser, GripVertical, Hand, Plus, RefreshCw } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

const CREATIVE_KW = ["창체", "창의적", "동아리", "스포츠", "자율", "자치", "진로", "범교과"];
function isCreativeName(subj) {
  const s = String(subj || "").trim();
  return CREATIVE_KW.some((kw) => s.includes(kw));
}

// ManualTimetablePalette는 소규모학교에서 시수표 기반 또는 직접 선택한 과목·교사를
// 드래그앤드롭·1클릭 브러시로 시간표 칸에 바로 배치하는 수동 편성 팔레트입니다.
export default function ManualTimetablePalette({
  serverUrl,
  user,
  className,
  classCells = [],
  regularTeachers = [],
  teachersMap = {},
  activeBrush,
  setActiveBrush,
  onStartDragBrush,
  onEndDragBrush,
}) {
  const [loads, setLoads] = useState([]);
  const [quickTeacherId, setQuickTeacherId] = useState(regularTeachers[0]?.id || "");
  const [quickSubject, setQuickSubject] = useState("");
  const [customItems, setCustomItems] = useState([]);
  const [syncingLoads, setSyncingLoads] = useState(false);

  useEffect(() => {
    if (!serverUrl || !user?.id) return;
    let alive = true;
    apiFetch(serverUrl, "/api/timetable/loads", user.id)
      .then((res) => {
        if (!alive) return;
        const list = Array.isArray(res) ? res : (Array.isArray(res?.loads) ? res.loads : []);
        setLoads(list);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [serverUrl, user?.id, className]);

  useEffect(() => {
    if (!quickTeacherId && regularTeachers.length > 0) {
      setQuickTeacherId(regularTeachers[0].id);
      setQuickSubject(regularTeachers[0].subject || "");
    }
  }, [regularTeachers, quickTeacherId]);

  // 현재 학급에 배정된 시수표 항목 + 빠른 추가 항목 + 이미 배치된 횟수 집계
  const paletteItems = useMemo(() => {
    const map = new Map();
    const placedCount = {};
    const creativePlacedByTeacher = {};
    (classCells || []).forEach((c) => {
      const k = `${c.teacherId}::${c.subject}`;
      placedCount[k] = (placedCount[k] || 0) + 1;
      if (isCreativeName(c.subject) || c.subjectCode === "창체") {
        creativePlacedByTeacher[c.teacherId] = (creativePlacedByTeacher[c.teacherId] || 0) + 1;
      }
    });

    (loads || []).forEach((ld) => {
      const hrs = Number(ld?.classHours?.[className] || 0);
      if (hrs <= 0) return;
      const key = `${ld.teacherId}::${ld.subject}`;
      const prev = map.get(key);
      const exactPlaced = placedCount[key] || 0;
      const placed = exactPlaced > 0 ? exactPlaced : (isCreativeName(ld.subject) ? (creativePlacedByTeacher[ld.teacherId] || 0) : 0);
      map.set(key, {
        key,
        teacherId: ld.teacherId,
        teacherName: teachersMap[ld.teacherId]?.name || ld.teacherId,
        subject: ld.subject,
        room: ld.dedicatedRoom || teachersMap[ld.teacherId]?.defaultRoom || `${className}교실`,
        targetHours: (prev?.targetHours || 0) + hrs,
        placed,
      });
    });

    customItems.forEach((ci) => {
      if (!map.has(ci.key)) {
        map.set(ci.key, {
          ...ci,
          teacherName: teachersMap[ci.teacherId]?.name || ci.teacherId,
          placed: placedCount[ci.key] || 0,
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      const aRem = Math.max(0, a.targetHours - a.placed);
      const bRem = Math.max(0, b.targetHours - b.placed);
      if ((aRem > 0) !== (bRem > 0)) return aRem > 0 ? -1 : 1;
      return a.subject.localeCompare(b.subject, "ko");
    });
  }, [loads, className, classCells, customItems, teachersMap]);

  const totalTarget = paletteItems.reduce((s, x) => s + (x.targetHours || 0), 0);
  const totalPlaced = (classCells || []).length;

  const handleQuickAdd = (e) => {
    e.preventDefault();
    const subj = quickSubject.trim() || teachersMap[quickTeacherId]?.subject || "";
    if (!quickTeacherId || !subj) return;
    const item = {
      key: `${quickTeacherId}::${subj}`,
      teacherId: quickTeacherId,
      teacherName: teachersMap[quickTeacherId]?.name || quickTeacherId,
      subject: subj,
      room: teachersMap[quickTeacherId]?.defaultRoom || `${className}교실`,
      targetHours: 0,
    };
    setCustomItems((prev) => (prev.some((x) => x.key === item.key) ? prev : [item, ...prev]));
    setActiveBrush(item);
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <b style={{ fontSize: 14.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Hand size={15} color="#f97316" /> {className}반 수동 편성 팔레트
        </b>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            배치 {totalPlaced}교시{totalTarget > 0 ? ` / 시수 ${totalTarget}h` : ""}
          </span>
          {totalPlaced > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ fontSize: 11, padding: "2px 7px" }}
              disabled={syncingLoads}
              title="수동으로 작성한 전체 시간표(창체 포함)를 1단계 시수표와 교사별 시수 합계에 반영합니다"
              onClick={async () => {
                setSyncingLoads(true);
                try {
                  await apiFetch(serverUrl, "/api/timetable/sync-loads-from-cells", user.id, { method: "POST" });
                  const next = await apiFetch(serverUrl, "/api/timetable/loads", user.id);
                  if (Array.isArray(next)) setLoads(next);
                  else if (Array.isArray(next?.loads)) setLoads(next.loads);
                } catch {
                  // 오류 시 조용히 복구
                } finally {
                  setSyncingLoads(false);
                }
              }}
            >
              <RefreshCw size={11} /> {syncingLoads ? "반영 중..." : "시수표 반영"}
            </button>
          )}
        </div>
      </div>

      <div style={{ fontSize: 11.5, color: "#64748b", lineHeight: 1.45, padding: "7px 9px", borderRadius: 10, background: "#fff7ed", border: "1px solid #fed7aa" }}>
        과목 카드를 왼쪽 시간표 칸으로 <b>드래그해 놓거나</b>, 카드를 <b>선택한 뒤 빈 칸을 클릭</b>하세요. 담당 교사가 다른 반 수업 중인 칸은 <b>빨간색으로 자동 차단</b>됩니다.
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button
          type="button"
          className={`btn btn-sm ${activeBrush?.isEraser ? "btn-danger" : ""}`}
          onClick={() => setActiveBrush(activeBrush?.isEraser ? null : { isEraser: true })}
        >
          <Eraser size={12} /> {activeBrush?.isEraser ? "지우개 켜짐 (칸 클릭 삭제)" : "지우개 모드"}
        </button>
        {activeBrush && !activeBrush.isEraser && (
          <button type="button" className="btn btn-sm" onClick={() => setActiveBrush(null)}>
            선택 해제 ({activeBrush.subject})
          </button>
        )}
      </div>

      {/* 시수표 미입력 소규모학교용 빠른 과목·교사 추가 */}
      <form onSubmit={handleQuickAdd} style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
        <select
          className="select"
          style={{ flex: 1, minWidth: 110, padding: "4px 6px", fontSize: 12 }}
          value={quickTeacherId}
          onChange={(e) => {
            setQuickTeacherId(e.target.value);
            const t = teachersMap[e.target.value];
            if (t?.subject) setQuickSubject(t.subject);
          }}
        >
          {regularTeachers.map((t) => (
            <option key={t.id} value={t.id}>{t.name} ({t.subject})</option>
          ))}
        </select>
        <input
          className="input"
          style={{ width: 92, padding: "4px 7px", fontSize: 12 }}
          placeholder="과목명"
          value={quickSubject}
          onChange={(e) => setQuickSubject(e.target.value)}
        />
        <button type="submit" className="btn btn-sm btn-primary"><Plus size={12} /> 선택</button>
      </form>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 400, overflowY: "auto" }}>
        {paletteItems.length === 0 ? (
          <div style={{ fontSize: 12, color: "#64748b", padding: "14px 10px", textAlign: "center", borderRadius: 10, border: "1px dashed var(--border)" }}>
            이 반에 배정된 시수표가 없습니다.<br />위에서 <b>교사·과목을 직접 선택</b>해 바로 배치해 보세요!
          </div>
        ) : (
          paletteItems.map((item) => {
            const done = item.targetHours > 0 && item.placed >= item.targetHours;
            const remain = Math.max(0, item.targetHours - item.placed);
            const selected = activeBrush?.key === item.key;
            return (
              <div
                key={item.key}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  onStartDragBrush?.(item);
                }}
                onDragEnd={() => onEndDragBrush?.()}
                onClick={() => setActiveBrush(selected ? null : item)}
                style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8,
                  padding: "8px 10px", borderRadius: 11, cursor: "grab",
                  background: selected ? "#fff7ed" : done ? "#f0fdf4" : "#ffffff",
                  border: selected ? "2px solid #f97316" : done ? "1.5px solid #bbf7d0" : "1.5px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                  <GripVertical size={13} color="#94a3b8" />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 800 }}>{item.subject}</div>
                    <div style={{ fontSize: 11.5, color: "#64748b" }}>{item.teacherName} · {item.room}</div>
                  </div>
                </div>
                {item.targetHours > 0 ? (
                  done ? (
                    <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
                      <CheckCircle2 size={11} /> {item.placed}/{item.targetHours}h
                    </span>
                  ) : (
                    <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
                      남은 {remain}h ({item.placed}/{item.targetHours})
                    </span>
                  )
                ) : (
                  <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>{item.placed}교시</span>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
