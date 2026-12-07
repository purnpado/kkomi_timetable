import React, { useMemo, useState } from "react";
import { RefreshCw, Users } from "lucide-react";
import { apiFetch, isFacultyTeacher } from "../../events/eventStore";

// TeacherTotalHoursCard는 교사별 교과 시수 + 창체·비교과 시수 = 총 시수 합계를 한눈에 보여주고,
// 수동 작성한 시간표(timetable_cells)를 시수표(teaching_loads)로 일괄 동기화하는 버튼을 제공합니다.
export default function TeacherTotalHoursCard({ serverUrl, user, teachers = [], summary = null, isAdmin = false, onSynced, onNotify }) {
  const [syncing, setSyncing] = useState(false);

  const rows = useMemo(() => {
    const totals = summary?.teacherTotals || {};
    const subjMap = summary?.teacherSubjectTotals || {};
    const caMap = summary?.teacherCreativeTotals || {};
    return (teachers || [])
      .filter(isFacultyTeacher)
      .map((t) => {
        const total = Number(totals[t.id] || 0);
        const creative = Number(caMap[t.id] || 0);
        const subject = Number(subjMap[t.id] ?? Math.max(0, total - creative));
        return {
          id: t.id,
          name: t.name,
          subjectName: t.subject || "-",
          homeroom: t.homeroomClass || "",
          subjectHours: subject,
          creativeHours: creative,
          totalHours: total,
        };
      })
      .filter((r) => r.totalHours > 0)
      .sort((a, b) => b.totalHours - a.totalHours || a.name.localeCompare(b.name, "ko"));
  }, [teachers, summary]);

  const unsynced = Number(summary?.unsyncedCellCount || 0);
  const fromCells = summary?.sourceMode === "cells";

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/sync-loads-from-cells", user.id, { method: "POST" });
      onNotify?.("시간표 → 시수표 동기화 완료", `현재 시간표 기준으로 총 ${res.syncedCount}건의 교사별·학급별 시수표가 반영되었습니다.`);
      onSynced?.();
    } catch (err) {
      onNotify?.("시수표 동기화 실패", err.message, true);
    } finally {
      setSyncing(false);
    }
  };

  if (rows.length === 0 && unsynced === 0) return null;

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px dashed #cbd5e1", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Users size={15} color="#3b5bdb" />
          <b style={{ fontSize: 13.5 }}>교사별 주당 시수 합계 (교과 + 창체)</b>
          <span className="badge badge-gray" style={{ fontSize: 11 }}>{rows.length}명</span>
          {fromCells && (
            <span className="badge badge-blue" style={{ fontSize: 11 }}>
              수동 작성 시간표 기준 집계 중
            </span>
          )}
        </div>
        {isAdmin && unsynced > 0 && (
          <button type="button" className="btn btn-sm btn-primary" disabled={syncing} onClick={handleSync}>
            <RefreshCw size={12} /> {syncing ? "동기화 중..." : `현재 시간표를 시수표에 반영 (${unsynced}교시 차이)`}
          </button>
        )}
      </div>

      {rows.length > 0 && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(185px, 1fr))", gap: 6 }}>
          {rows.map((r) => (
            <div key={r.id} style={{ padding: "7px 10px", borderRadius: 9, background: "#f8fafc", border: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, fontSize: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, color: "#0f172a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {r.name} <span style={{ fontWeight: 500, color: "#64748b", fontSize: 11 }}>({r.subjectName})</span>
                </div>
                <div style={{ fontSize: 11, color: "#475569", fontVariantNumeric: "tabular-nums" }}>
                  교과 {r.subjectHours}h{r.creativeHours > 0 ? <b style={{ color: "#0284c7" }}> + 창체 {r.creativeHours}h</b> : ""}
                </div>
              </div>
              <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
                총 {r.totalHours}h
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
