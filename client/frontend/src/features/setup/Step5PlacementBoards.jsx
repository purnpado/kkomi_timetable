import React, { useState } from "react";
import { Building2, Crown, GraduationCap, X } from "lucide-react";

function useDropHighlight() {
  const [overKey, setOverKey] = useState("");
  const bindDrop = (key, onDropTeacherId) => ({
    onDragOver: (e) => {
      e.preventDefault();
      if (overKey !== key) setOverKey(key);
    },
    onDragLeave: () => {
      if (overKey === key) setOverKey("");
    },
    onDrop: (e) => {
      e.preventDefault();
      setOverKey("");
      const tid = e.dataTransfer.getData("text/plain");
      if (tid) onDropTeacherId(tid);
    },
  });
  return { overKey, bindDrop };
}

// HomeroomPlacementBoard는 학년별 학급 카드에 교사를 드래그 앤 드롭 또는 클릭으로 배치하는 담임 배치판입니다.
export function HomeroomPlacementBoard({ gradeClassCounts = {}, teachers = [], selectedTeacherId, onAssignHomeroom, onClearHomeroom }) {
  const { overKey, bindDrop } = useDropHighlight();
  const byClass = {};
  teachers.forEach((t) => {
    const cls = String(t.homeroomClass || "").trim();
    if (cls) byClass[cls] = t;
  });

  const grades = [1, 2, 3].filter((g) => Number(gradeClassCounts?.[g] || 0) > 0);
  if (grades.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", padding: 28, color: "#64748b", fontSize: 13 }}>
        2단계에서 학년별 학급 수를 먼저 설정해 주세요.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {grades.map((g) => {
        const count = Number(gradeClassCounts?.[g] || 0);
        const classList = Array.from({ length: count }, (_, idx) => `${g}-${idx + 1}`);
        const assignedCnt = classList.filter((c) => Boolean(byClass[c])).length;
        return (
          <div key={g} className="card" style={{ padding: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontWeight: 800, fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <GraduationCap size={15} color="#3b5bdb" /> {g}학년 담임 배치
              </span>
              <span className={`badge ${assignedCnt === count ? "badge-green" : "badge-amber"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                {assignedCnt} / {count}학급 배정
              </span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))", gap: 8 }}>
              {classList.map((cls) => {
                const assigned = byClass[cls];
                const isOver = overKey === cls;
                return (
                  <div
                    key={cls}
                    {...bindDrop(cls, (tid) => onAssignHomeroom(tid, cls))}
                    onClick={() => {
                      if (selectedTeacherId) onAssignHomeroom(selectedTeacherId, cls);
                    }}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 10,
                      border: isOver
                        ? "2px dashed #3b5bdb"
                        : assigned
                          ? "1px solid #8ce99a"
                          : selectedTeacherId
                            ? "1px dashed #748ffc"
                            : "1px solid #ffc9c9",
                      background: isOver ? "#edf2ff" : assigned ? "#ebfbee" : "#fff5f5",
                      cursor: selectedTeacherId ? "pointer" : "default",
                      transition: "border-color 120ms ease, background 120ms ease",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                      <b style={{ fontSize: 13 }}>{cls}반</b>
                      {assigned ? (
                        <button
                          type="button"
                          aria-label={`${cls}반 담임 해제`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onClearHomeroom(assigned);
                          }}
                          style={{ border: 0, background: "transparent", color: "#495057", cursor: "pointer", padding: 0, display: "inline-flex" }}
                        >
                          <X size={13} />
                        </button>
                      ) : (
                        <span className="badge badge-red" style={{ fontSize: 10 }}>미배정</span>
                      )}
                    </div>
                    {assigned ? (
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: "#087f5b" }}>
                        {assigned.name} <span style={{ fontWeight: 500, fontSize: 11, color: "#475569" }}>({assigned.subject || "교원"})</span>
                      </div>
                    ) : (
                      <div style={{ fontSize: 11.5, color: "#94a3b8" }}>
                        {selectedTeacherId ? "클릭해 배정" : "교사를 끌어다 놓기"}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// SpecialRoomPlacementBoard는 2단계에서 등록한 특별실 카드에 예약 담당교사를 드래그 앤 드롭/클릭 배치합니다.
export function SpecialRoomPlacementBoard({ specialRooms = [], selectedTeacherId, onAssignRoom, onClearRoom, onToggleApproval }) {
  const { overKey, bindDrop } = useDropHighlight();

  if (specialRooms.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", padding: 28, color: "#64748b", fontSize: 13 }}>
        2단계에서 특별실(과학실·컴퓨터실·음악실 등)을 먼저 등록해 주세요.
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 10 }}>
      {specialRooms.map((rm) => {
        const isOver = overKey === rm.id;
        const hasManager = Boolean(rm.managerTeacherId);
        return (
          <div
            key={rm.id}
            {...bindDrop(rm.id, (tid) => onAssignRoom(rm.id, tid))}
            onClick={() => {
              if (selectedTeacherId) onAssignRoom(rm.id, selectedTeacherId);
            }}
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              border: isOver
                ? "2px dashed #3b5bdb"
                : hasManager
                  ? "1px solid #91a7ff"
                  : selectedTeacherId
                    ? "1px dashed #748ffc"
                    : "1px solid var(--border)",
              background: isOver ? "#edf2ff" : hasManager ? "#f8faff" : "#fff",
              cursor: selectedTeacherId ? "pointer" : "default",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 6 }}>
              <span style={{ fontWeight: 800, fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Building2 size={14} color="#3b5bdb" /> {rm.name}
              </span>
              <span className="badge badge-gray">{rm.subject || "공용"}</span>
            </div>

            {hasManager ? (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
                <span className="badge badge-blue">담당: {rm.managerTeacherName || rm.managerTeacherId}</span>
                <button
                  type="button"
                  aria-label={`${rm.name} 담당 해제`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearRoom(rm.id);
                  }}
                  style={{ border: 0, background: "transparent", color: "#64748b", cursor: "pointer", padding: 0 }}
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 8 }}>
                {selectedTeacherId ? "클릭해 담당교사 배정" : "담당교사를 끌어다 놓기"}
              </div>
            )}

            <button
              type="button"
              className={`badge ${rm.requireApproval ? "badge-amber" : "badge-green"}`}
              style={{ border: 0, cursor: "pointer", fontSize: 11 }}
              onClick={(e) => {
                e.stopPropagation();
                onToggleApproval(rm.id);
              }}
            >
              {rm.requireApproval ? "예약 시 담당자 승인 필요" : "예약 시 즉시 확정"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

// DepartmentPlacementBoard는 우리 학교 업무부서 카드에 교직원을 끌어다 놓고 부장 여부를 원클릭 토글하는 배치판입니다.
export function DepartmentPlacementBoard({
  departments = [],
  teachers = [],
  selectedTeacherId,
  assignAsSubDept,
  onAssignDept,
  onRemoveDept,
  onToggleHead,
}) {
  const { overKey, bindDrop } = useDropHighlight();

  if (departments.length === 0) {
    return (
      <div className="card" style={{ textAlign: "center", padding: 28, color: "#64748b", fontSize: 13 }}>
        2단계에서 우리 학교 업무부서 목록을 먼저 등록해 주세요.
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(235px, 1fr))", gap: 10 }}>
      {departments.map((dept) => {
        const isOver = overKey === dept;
        const members = teachers
          .filter((t) => t.department === dept || (t.subDepartments || []).includes(dept))
          .sort((a, b) => Number(Boolean(b.isDepartmentHead)) - Number(Boolean(a.isDepartmentHead)));
        return (
          <div
            key={dept}
            {...bindDrop(dept, (tid) => onAssignDept(tid, dept, assignAsSubDept))}
            onClick={() => {
              if (selectedTeacherId) onAssignDept(selectedTeacherId, dept, assignAsSubDept);
            }}
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              border: isOver
                ? "2px dashed #3b5bdb"
                : selectedTeacherId
                  ? "1px dashed #748ffc"
                  : "1px solid var(--border)",
              background: isOver ? "#edf2ff" : "#fff",
              cursor: selectedTeacherId ? "pointer" : "default",
              minHeight: 110,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <b style={{ fontSize: 13.5 }}>{dept}</b>
              <span className={`badge ${members.length > 0 ? "badge-blue" : "badge-gray"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                {members.length}명
              </span>
            </div>

            {members.length === 0 ? (
              <div style={{ fontSize: 12, color: "#94a3b8", padding: "12px 0", textAlign: "center" }}>
                {selectedTeacherId ? "클릭해 부서 배치" : "교직원을 끌어다 놓기"}
              </div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {members.map((t) => {
                  const isSub = t.department !== dept;
                  return (
                    <span
                      key={`${dept}-${t.id}`}
                      className={`badge ${t.isDepartmentHead && !isSub ? "badge-amber" : isSub ? "badge-gray" : "badge-blue"}`}
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "4px 7px" }}
                    >
                      {!isSub && (
                        <button
                          type="button"
                          title={t.isDepartmentHead ? "부장 해제" : "부장으로 지정"}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleHead(t);
                          }}
                          style={{
                            border: 0,
                            background: "transparent",
                            color: t.isDepartmentHead ? "#d9480f" : "#94a3b8",
                            cursor: "pointer",
                            padding: 0,
                            display: "inline-flex",
                          }}
                        >
                          <Crown size={12} />
                        </button>
                      )}
                      <span>
                        {t.name}
                        {t.isDepartmentHead && !isSub ? "·부장" : isSub ? "(겸임)" : ""}
                      </span>
                      <button
                        type="button"
                        aria-label={`${t.name} 부서 해제`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveDept(t, dept);
                        }}
                        style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", padding: 0, display: "inline-flex" }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
