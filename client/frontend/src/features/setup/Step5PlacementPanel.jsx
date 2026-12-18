import React, { useMemo, useState } from "react";
import { Briefcase, Building2, GraduationCap, GripVertical, Search, Shield } from "lucide-react";
import { apiFetch, hasRole, isFacultyTeacher, isSystemAdminAccount } from "../../events/eventStore";
import RoleMatrixPanel from "../admin-remote/RoleMatrixPanel";
import { DepartmentPlacementBoard, HomeroomPlacementBoard, SpecialRoomPlacementBoard } from "./Step5PlacementBoards";

// Step5PlacementPanel은 5단계(생성된 교직원 카드를 학급 담임·특별실 담당·업무부서로 드래그 앤 드롭/클릭 배치 및 시스템 권한 설정) 허브입니다.
export default function Step5PlacementPanel({
  serverUrl,
  user,
  config,
  savedCrossSubjectSubCredit = null,
  teachers = [],
  onChangeConfig,
  onRefresh,
  onNotify,
}) {
  const [boardTab, setBoardTab] = useState("homeroom"); // homeroom | rooms | departments | roles
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [selectedTeacherId, setSelectedTeacherId] = useState("");
  const [assignAsSubDept, setAssignAsSubDept] = useState(false);

  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const systemAdmin = useMemo(() => (teachers || []).find(isSystemAdminAccount), [teachers]);
  const roleTargets = useMemo(() => (systemAdmin ? [...facultyTeachers, systemAdmin] : facultyTeachers), [facultyTeachers, systemAdmin]);

  const totalClasses = [1, 2, 3].reduce((acc, g) => acc + Number(config?.gradeClassCounts?.[g] || 0), 0);
  const homeroomAssigned = facultyTeachers.filter((t) => String(t.homeroomClass || "").trim()).length;
  const roomsTotal = (config?.specialRooms || []).length;
  const roomsAssigned = (config?.specialRooms || []).filter((r) => Boolean(r.managerTeacherId)).length;
  const deptAssigned = facultyTeachers.filter((t) => String(t.department || "").trim()).length;
  const departments = useMemo(
    () => (Array.isArray(config?.departments) ? config.departments.map((d) => String(d || "").trim()).filter(Boolean) : []),
    [config?.departments]
  );

  const poolTeachers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyTeachers.filter((t) => {
      if (onlyUnassigned) {
        if (boardTab === "homeroom" && String(t.homeroomClass || "").trim()) return false;
        if (boardTab === "departments" && String(t.department || "").trim()) return false;
      }
      if (!q) return true;
      return [t.name, t.subject, t.department, t.homeroomClass, t.position].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [facultyTeachers, searchQuery, onlyUnassigned, boardTab]);

  const saveTeacherPatch = async (teacherObj, patch, toastTitle, toastMsg) => {
    try {
      await apiFetch(serverUrl, "/api/teachers", user.id, {
        method: "POST",
        body: JSON.stringify({
          teacher: { ...teacherObj, ...patch },
          password: "",
        }),
      });
      if (toastTitle) onNotify(toastTitle, toastMsg);
      await onRefresh?.();
    } catch (err) {
      onNotify("배치 저장 실패", err.message, true);
    }
  };

  const handleAssignHomeroom = async (teacherId, className) => {
    const target = facultyTeachers.find((t) => t.id === teacherId);
    if (!target) return;
    if (target.homeroomClass === className) {
      setSelectedTeacherId("");
      return;
    }
    const prevHolder = facultyTeachers.find((t) => t.id !== teacherId && t.homeroomClass === className);
    const batch = [{ ...target, homeroomClass: className }];
    if (prevHolder) batch.push({ ...prevHolder, homeroomClass: "" });
    try {
      await apiFetch(serverUrl, "/api/teachers/batch", user.id, {
        method: "POST",
        body: JSON.stringify({ teachers: batch }),
      });
      onNotify("담임 배정 완료", `${className}반 담임으로 ${target.name} 선생님이 배치되었습니다.`);
      setSelectedTeacherId("");
      await onRefresh?.();
    } catch (err) {
      onNotify("담임 배정 실패", err.message, true);
    }
  };

  const handleResetAllHomerooms = async () => {
    const targets = facultyTeachers.filter((t) => String(t.homeroomClass || "").trim());
    if (targets.length === 0) return;
    if (!window.confirm(`배정된 학급 담임 ${targets.length}명을 모두 해제(초기화)하시겠습니까?`)) return;
    try {
      await apiFetch(serverUrl, "/api/teachers/batch", user.id, {
        method: "POST",
        body: JSON.stringify({ teachers: targets.map((t) => ({ ...t, homeroomClass: "" })) }),
      });
      onNotify("담임 배치 초기화", `${targets.length}명의 학급 담임 배정이 초기화되었습니다.`);
      await onRefresh?.();
    } catch (err) {
      onNotify("담임 초기화 실패", err.message, true);
    }
  };

  const handleResetAllDepartments = async () => {
    const targets = facultyTeachers.filter((t) => String(t.department || "").trim() || (t.subDepartments || []).length > 0);
    if (targets.length === 0) return;
    if (!window.confirm(`배정된 업무부서(${targets.length}명)를 모두 해제(초기화)하시겠습니까?`)) return;
    try {
      await apiFetch(serverUrl, "/api/teachers/batch", user.id, {
        method: "POST",
        body: JSON.stringify({
          teachers: targets.map((t) => ({ ...t, department: "", subDepartments: [], isDepartmentHead: false })),
        }),
      });
      onNotify("업무부서 배치 초기화", `${targets.length}명의 업무부서 배정이 초기화되었습니다.`);
      await onRefresh?.();
    } catch (err) {
      onNotify("부서 초기화 실패", err.message, true);
    }
  };

  const handleClearHomeroom = async (teacher) => {
    await saveTeacherPatch(teacher, { homeroomClass: "" }, "담임 해제", `${teacher.name} 선생님의 담임 배정이 해제되었습니다.`);
  };

  const persistRooms = async (nextRooms, toastTitle, toastMsg) => {
    const nextConfig = { ...config, specialRooms: nextRooms };
    // 1단계에서 타교과 대강 인정 기준을 아직 저장하지 않은 상태라면, 특별실 저장 시 409 충돌이나 의도치 않은 기준 반영을 막습니다.
    const serverPayload =
      typeof savedCrossSubjectSubCredit === "boolean" &&
      Boolean(nextConfig.crossSubjectSubCredit) !== savedCrossSubjectSubCredit
        ? { ...nextConfig, crossSubjectSubCredit: savedCrossSubjectSubCredit }
        : nextConfig;
    onChangeConfig(nextConfig, { alreadySaved: true });
    try {
      await apiFetch(serverUrl, "/api/timetable/config", user.id, {
        method: "POST",
        body: JSON.stringify(serverPayload),
      });
      if (toastTitle) onNotify(toastTitle, toastMsg);
      await onRefresh?.();
    } catch (err) {
      onNotify("특별실 저장 실패", err.message, true);
    }
  };

  const handleAssignRoom = async (roomId, teacherId) => {
    const target = facultyTeachers.find((t) => t.id === teacherId);
    if (!target) return;
    const room = (config.specialRooms || []).find((r) => r.id === roomId);
    const nextRooms = (config.specialRooms || []).map((r) =>
      r.id === roomId ? { ...r, managerTeacherId: target.id, managerTeacherName: target.name } : r
    );
    setSelectedTeacherId("");
    await persistRooms(nextRooms, "특별실 담당 배정", `${room?.name || "특별실"} 담당교사로 ${target.name} 선생님이 지정되었습니다.`);
  };

  const handleClearRoom = async (roomId) => {
    const nextRooms = (config.specialRooms || []).map((r) =>
      r.id === roomId ? { ...r, managerTeacherId: "", managerTeacherName: "" } : r
    );
    await persistRooms(nextRooms, "특별실 담당 해제", "담당교사 지정이 해제되었습니다.");
  };

  const handleToggleRoomApproval = async (roomId) => {
    const nextRooms = (config.specialRooms || []).map((r) =>
      r.id === roomId ? { ...r, requireApproval: !r.requireApproval } : r
    );
    await persistRooms(nextRooms, "예약 승인 방식 변경", "특별실 예약 승인 설정이 저장되었습니다.");
  };

  const handleAssignDept = async (teacherId, dept, asSub) => {
    const target = facultyTeachers.find((t) => t.id === teacherId);
    if (!target) return;
    setSelectedTeacherId("");
    if (asSub && target.department && target.department !== dept) {
      const nextSubs = Array.from(new Set([...(target.subDepartments || []), dept]));
      await saveTeacherPatch(target, { subDepartments: nextSubs }, "겸임 부서 배치", `${target.name} 선생님이 ${dept}(겸임)에 배치되었습니다.`);
      return;
    }
    const nextSubs = (target.subDepartments || []).filter((d) => d !== dept);
    await saveTeacherPatch(target, { department: dept, subDepartments: nextSubs }, "업무부서 배치", `${target.name} 선생님이 ${dept}에 배치되었습니다.`);
  };

  const handleRemoveDept = async (teacher, dept) => {
    if (teacher.department === dept) {
      await saveTeacherPatch(teacher, { department: "", isDepartmentHead: false }, "부서 해제", `${teacher.name} 선생님의 ${dept} 배치가 해제되었습니다.`);
    } else {
      const nextSubs = (teacher.subDepartments || []).filter((d) => d !== dept);
      await saveTeacherPatch(teacher, { subDepartments: nextSubs }, "겸임 부서 해제", `${teacher.name} 선생님의 ${dept}(겸임) 배치가 해제되었습니다.`);
    }
  };

  const handleToggleHead = async (teacher) => {
    const nextHead = !teacher.isDepartmentHead;
    await saveTeacherPatch(
      teacher,
      { isDepartmentHead: nextHead },
      nextHead ? "부장교사 지정" : "부장교사 해제",
      `${teacher.name} 선생님 (${teacher.department || "부서"}) ${nextHead ? "부장으로 지정" : "부장 해제"}되었습니다.`
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="card" style={{ padding: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className={`btn btn-sm ${boardTab === "homeroom" ? "btn-primary" : ""}`} onClick={() => setBoardTab("homeroom")}>
              <GraduationCap size={14} /> 학급 담임 ({homeroomAssigned}/{totalClasses})
            </button>
            <button type="button" className={`btn btn-sm ${boardTab === "rooms" ? "btn-primary" : ""}`} onClick={() => setBoardTab("rooms")}>
              <Building2 size={14} /> 특별실 담당 ({roomsAssigned}/{roomsTotal})
            </button>
            <button type="button" className={`btn btn-sm ${boardTab === "departments" ? "btn-primary" : ""}`} onClick={() => setBoardTab("departments")}>
              <Briefcase size={14} /> 업무부서 ({deptAssigned}/{facultyTeachers.length}명)
            </button>
            {hasRole(user, "MASTER") && (
              <button type="button" className={`btn btn-sm ${boardTab === "roles" ? "btn-primary" : ""}`} onClick={() => setBoardTab("roles")}>
                <Shield size={14} /> 시스템 권한
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {boardTab === "homeroom" && homeroomAssigned > 0 && (
              <button type="button" className="btn btn-sm btn-danger" onClick={handleResetAllHomerooms}>
                담임 전체 초기화
              </button>
            )}
            {boardTab === "departments" && (
              <>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                  <input type="checkbox" checked={assignAsSubDept} onChange={(e) => setAssignAsSubDept(e.target.checked)} />
                  기존 부서 유지하며 겸임 부서로 추가
                </label>
                {deptAssigned > 0 && (
                  <button type="button" className="btn btn-sm btn-danger" onClick={handleResetAllDepartments}>
                    부서 전체 초기화
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {boardTab === "roles" ? (
        <div className="card">
          <RoleMatrixPanel
            serverUrl={serverUrl}
            user={user}
            facultyTeachers={facultyTeachers}
            systemAdmin={systemAdmin}
            roleTargets={roleTargets}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(230px, 270px) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
          <div className="card" style={{ padding: 12, position: "sticky", top: 12 }}>
            <div style={{ fontWeight: 800, fontSize: 13.5, marginBottom: 6 }}>
              교직원 목록 ({poolTeachers.length}명)
            </div>
            <div style={{ fontSize: 11.5, color: "#64748b", marginBottom: 8 }}>
              오른쪽 칸으로 <b>끌어다 놓거나</b>, 교사를 클릭한 뒤 대상 칸을 클릭하세요.
            </div>
            <div style={{ position: "relative", marginBottom: 6 }}>
              <Search size={13} style={{ position: "absolute", left: 8, top: 9, color: "#94a3b8" }} />
              <input
                className="input"
                style={{ paddingLeft: 26, fontSize: 12.5 }}
                placeholder="성명·과목·부서 검색"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            {(boardTab === "homeroom" || boardTab === "departments") && (
              <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "#475569", marginBottom: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={onlyUnassigned} onChange={(e) => setOnlyUnassigned(e.target.checked)} />
                미배정 교직원만 보기
              </label>
            )}
            <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 460, overflowY: "auto" }}>
              {poolTeachers.map((t) => {
                const isSel = selectedTeacherId === t.id;
                return (
                  <div
                    key={t.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", t.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={() => setSelectedTeacherId((prev) => (prev === t.id ? "" : t.id))}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: isSel ? "2px solid #3b5bdb" : "1px solid var(--border)",
                      background: isSel ? "#edf2ff" : "var(--surface-alt)",
                      cursor: "grab",
                      userSelect: "none",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                      <GripVertical size={13} color="#94a3b8" />
                      <span style={{ fontWeight: 700, fontSize: 12.5, whiteSpace: "nowrap" }}>{t.name}</span>
                      <span style={{ fontSize: 11, color: "#64748b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {t.subject || t.position}
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                      {boardTab === "homeroom" && t.homeroomClass && <span className="badge badge-green">{t.homeroomClass}</span>}
                      {boardTab === "departments" && t.department && <span className="badge badge-blue">{t.department}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            {boardTab === "homeroom" && (
              <HomeroomPlacementBoard
                gradeClassCounts={config?.gradeClassCounts}
                teachers={facultyTeachers}
                selectedTeacherId={selectedTeacherId}
                onAssignHomeroom={handleAssignHomeroom}
                onClearHomeroom={handleClearHomeroom}
              />
            )}
            {boardTab === "rooms" && (
              <SpecialRoomPlacementBoard
                specialRooms={config?.specialRooms}
                selectedTeacherId={selectedTeacherId}
                onAssignRoom={handleAssignRoom}
                onClearRoom={handleClearRoom}
                onToggleApproval={handleToggleRoomApproval}
              />
            )}
            {boardTab === "departments" && (
              <DepartmentPlacementBoard
                departments={departments}
                teachers={facultyTeachers}
                selectedTeacherId={selectedTeacherId}
                assignAsSubDept={assignAsSubDept}
                onAssignDept={handleAssignDept}
                onRemoveDept={handleRemoveDept}
                onToggleHead={handleToggleHead}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
