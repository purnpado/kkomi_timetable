import React, { useEffect, useMemo, useState } from "react";
import { Download, KeyRound, Pencil, Search, ShieldAlert, Sparkles, Trash2, Upload, UserPlus, X } from "lucide-react";
import {
  apiFetch,
  effectiveTeacherType,
  getTeacherTypeMeta,
  hasRegularClasses,
  hasRole,
  isFacultyTeacher,
  isSubstituteExcluded,
  isSystemAdminAccount,
  TEACHER_TYPES,
} from "../../events/eventStore";
import {
  deriveShortSubject,
  findSubjectMeta,
  generateUniqueUsername,
  getAllSubjects,
  getCurriculumGroups,
} from "../../constants/curriculum2022";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import AppTooltip from "../../components/ui/AppTooltip";
import TeacherQuickBatchPanel from "./TeacherQuickBatchPanel";
import { effectiveItinerantType, renderItinerantBadge, TeacherItinerantSelector } from "./TeacherItinerantField";

const DEFAULT_POSITIONS = new Set(TEACHER_TYPES.map((m) => m.defaultPosition));
const DEFAULT_SUBJECTS = new Set(TEACHER_TYPES.map((m) => m.defaultSubject));
const ALL_2022_SUBJECTS = getAllSubjects("ALL");

// TeacherManagerCard는 최고관리자 또는 시간표 담당교사가 클라이언트에서 신규 교사 등록·수정,
// 2022 개정 교육과정 교과목 기반 스마트 단건·일괄 등록, 비교과 유형 설정, 명렬표 엑셀 입출력을 수행하는 관리 카드입니다.
export default function TeacherManagerCard({ serverUrl, user, teachers, onRefresh, onNotify, showSystemAdminSection = false, defaultSchoolLevel = "HIGH" }) {
  const [entryMode, setEntryMode] = useState("SINGLE"); // SINGLE | BATCH
  const [schoolLevel, setSchoolLevel] = useState(defaultSchoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH");

  useEffect(() => {
    setSchoolLevel(defaultSchoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH");
  }, [defaultSchoolLevel]);
  const [selectedGroup, setSelectedGroup] = useState("국어");
  const [editingId, setEditingId] = useState("");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [teacherType, setTeacherType] = useState("SUBJECT");
  const [hasClasses, setHasClasses] = useState(true);
  const [substituteExempt, setSubstituteExempt] = useState(false);
  const [subject, setSubject] = useState("국어");
  const [shortSubject, setShortSubject] = useState("국어");
  const [position, setPosition] = useState("평교사");
  const [homeroomClass, setHomeroomClass] = useState("");
  const [defaultRoom, setDefaultRoom] = useState("");
  const [transferDate, setTransferDate] = useState("2026-03-01");
  const [itinerantType, setItinerantType] = useState("");
  const [itinerantSelDays, setItinerantSelDays] = useState([]);
  const [itinerantExtHours, setItinerantExtHours] = useState(0);
  const [itinerantSchool, setItinerantSchool] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL"); // ALL | SUBJECT | NON_SUBJECT
  const [confirmTarget, setConfirmTarget] = useState(null);

  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const systemAdmin = useMemo(() => (teachers || []).find(isSystemAdminAccount), [teachers]);
  const curriculumGroups = useMemo(() => getCurriculumGroups(schoolLevel), [schoolLevel]);
  const activeGroupSubjects = useMemo(() => {
    const found = curriculumGroups.find((g) => g.group === selectedGroup) || curriculumGroups[0];
    return found?.items || [];
  }, [curriculumGroups, selectedGroup]);
  const filteredTeachers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyTeachers.filter((t) => {
      const effType = effectiveTeacherType(t);
      if (typeFilter === "SUBJECT" && effType !== "SUBJECT") return false;
      if (typeFilter === "NON_SUBJECT" && effType === "SUBJECT") return false;
      if (!q) return true;
      return [t.name, t.username, t.subject, t.homeroomClass, t.defaultRoom, t.position]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [facultyTeachers, searchQuery, typeFilter]);

  const resetForm = () => {
    setEditingId("");
    setName("");
    setUsername("");
    setUsernameEdited(false);
    setTeacherType("SUBJECT");
    setHasClasses(true);
    setSubstituteExempt(false);
    setSubject("국어");
    setShortSubject("국어");
    setPosition("평교사");
    setHomeroomClass("");
    setDefaultRoom("");
    setTransferDate("2026-03-01");
    setItinerantType("");
    setItinerantSelDays([]);
    setItinerantExtHours(0);
    setItinerantSchool("");
  };

  const applySubjectMeta = (nextSubj) => {
    setSubject(nextSubj);
    const meta = findSubjectMeta(nextSubj);
    if (!meta) {
      setShortSubject(deriveShortSubject(nextSubj));
      return;
    }
    setShortSubject(meta.shortName || deriveShortSubject(nextSubj));
    if (meta.teacherType) {
      setTeacherType(meta.teacherType);
      setHasClasses(Boolean(meta.hasClasses));
      setSubstituteExempt(Boolean(meta.substituteExempt));
      if (!editingId && (!position || DEFAULT_POSITIONS.has(position))) {
        setPosition(meta.defaultPosition || "평교사");
      }
    } else {
      setTeacherType("SUBJECT");
      setHasClasses(true);
      setSubstituteExempt(false);
      if (!editingId && (!position || DEFAULT_POSITIONS.has(position))) {
        setPosition("평교사");
      }
    }
    if (!editingId) setDefaultRoom(meta.defaultRoom || "");
  };

  const handleTeacherTypeChange = (nextType) => {
    const meta = getTeacherTypeMeta(nextType);
    setTeacherType(nextType);
    setHasClasses(meta.defaultHasClasses);
    setSubstituteExempt(meta.defaultSubstituteExempt);
    if (!editingId) {
      if (!position || DEFAULT_POSITIONS.has(position)) setPosition(meta.defaultPosition);
      if (!subject || DEFAULT_SUBJECTS.has(subject)) applySubjectMeta(meta.defaultSubject);
    }
  };

  const handleNameChange = (nextName) => {
    setName(nextName);
    if (!editingId && !usernameEdited) {
      setUsername(generateUniqueUsername(nextName, teachers));
    }
  };

  const handleStartEdit = (t) => {
    setEntryMode("SINGLE");
    const effType = effectiveTeacherType(t);
    setEditingId(t.id);
    setName(t.name || "");
    setUsername(t.username || "");
    setUsernameEdited(true);
    setTeacherType(effType);
    setHasClasses(hasRegularClasses(t));
    setSubstituteExempt(isSubstituteExcluded(t));
    setSubject(t.subject || "");
    setShortSubject(t.shortSubject || deriveShortSubject(t.subject || ""));
    setPosition(t.position || "평교사");
    setHomeroomClass(t.homeroomClass || "");
    setDefaultRoom(t.defaultRoom || "");
    setTransferDate(t.transferDate || "2026-03-01");
    const effItin = effectiveItinerantType(t);
    setItinerantType(effItin);
    setItinerantSelDays(effItin === "OUTGOING" ? [...(t.itinerantOutDays || [])] : [...(t.itinerantDays || [])]);
    setItinerantExtHours(Number(t.itinerantExternalHours || 0));
    setItinerantSchool(t.itinerantSchool || "");
  };

  const handleSaveTeacher = async (e) => {
    e.preventDefault();
    if (!name.trim() || !username.trim()) return;
    const prevTeacher = editingId ? facultyTeachers.find((t) => t.id === editingId) : null;
    const itinerantDays = itinerantType === "INCOMING" ? itinerantSelDays : [];
    const itinerantOutDays = itinerantType === "OUTGOING" ? itinerantSelDays : [];
    try {
      await apiFetch(serverUrl, "/api/teachers", user.id, {
        method: "POST",
        body: JSON.stringify({
          teacher: {
            ...(prevTeacher || {}),
            id: editingId || `t-${username.trim()}`,
            username: username.trim(),
            name: name.trim(),
            teacherType,
            hasClasses,
            substituteExempt,
            position: position.trim() || getTeacherTypeMeta(teacherType).defaultPosition,
            subject: subject.trim() || getTeacherTypeMeta(teacherType).defaultSubject,
            shortSubject: shortSubject.trim() || deriveShortSubject(subject),
            defaultRoom: defaultRoom.trim(),
            homeroomClass: homeroomClass.trim(),
            transferDate,
            itinerantType,
            itinerantDays,
            itinerantOutDays,
            itinerantExternalHours: itinerantType ? Number(itinerantExtHours || 0) : 0,
            itinerantSchool: itinerantType ? itinerantSchool.trim() : "",
            roles: prevTeacher?.roles || ["TEACHER"],
          },
          password: editingId ? "" : "1234",
        }),
      });
      onNotify(
        editingId ? "교원 정보 수정 완료" : "교사 명렬표 반영 완료",
        editingId
          ? `${name} 선생님의 교원 유형 및 기초 정보가 갱신되었습니다.`
          : `${name} 선생님이 등록되었습니다 (최초 로그인 시 기본 비밀번호 변경 안내).`
      );
      resetForm();
      onRefresh();
    } catch (err) {
      onNotify("교사 저장 실패", err.message, true);
    }
  };

  const handleImportTeachersXLSX = async (file) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await apiFetch(serverUrl, "/api/teachers/import-xlsx", user.id, { method: "POST", body: form });
      onNotify("교사 명렬표 엑셀 업로드 완료", `총 ${res.importedCount}명의 교원 정보가 반영되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("명렬표 업로드 실패", err.message, true);
    }
  };

  const handleDeleteTeacher = async (tid, tname) => {
    try {
      await apiFetch(serverUrl, `/api/teachers?id=${encodeURIComponent(tid)}`, user.id, { method: "DELETE" });
      if (editingId === tid) resetForm();
      onNotify("교사 삭제 완료", `${tname} 선생님이 명렬표에서 삭제되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("교사 삭제 실패", err.message, true);
    }
  };

  const handleResetPassword = async (tid, tname) => {
    try {
      await apiFetch(serverUrl, "/api/auth/reset-password", user.id, {
        method: "POST",
        body: JSON.stringify({ teacherId: tid }),
      });
      onNotify("비밀번호 초기화 완료", `${tname} 계정의 비밀번호가 초기값(1234)으로 재설정되었습니다.`);
    } catch (err) {
      onNotify("비밀번호 초기화 실패", err.message, true);
    }
  };

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>
          <UserPlus size={15} style={{ verticalAlign: "middle" }} /> 교사·비교과·교과교실 기초 명렬표 ({facultyTeachers.length}명)
        </h3>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className={`btn btn-sm ${entryMode === "SINGLE" ? "btn-primary" : ""}`} onClick={() => setEntryMode("SINGLE")}>
            단건 등록
          </button>
          <button type="button" className={`btn btn-sm ${entryMode === "BATCH" ? "btn-primary" : ""}`} onClick={() => setEntryMode("BATCH")}>
            <Sparkles size={13} /> 2022 개정 스마트 일괄 등록
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=teachers", "교사명렬표.xlsx")
                .catch((err) => onNotify("명렬표 다운로드 실패", err.message, true))
            }
          >
            <Download size={13} /> 교사 명렬표 엑셀 (.xlsx)
          </button>
          <label className="btn btn-sm" style={{ cursor: "pointer" }}>
            <Upload size={13} /> 명렬표 엑셀 업로드
            <input type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => handleImportTeachersXLSX(e.target.files?.[0])} />
          </label>
        </div>
      </div>

      {entryMode === "BATCH" ? (
        <TeacherQuickBatchPanel serverUrl={serverUrl} user={user} existingTeachers={facultyTeachers} defaultSchoolLevel={schoolLevel} onRefresh={onRefresh} onNotify={onNotify} />
      ) : (
        <form onSubmit={handleSaveTeacher} style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14, padding: 10, borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", paddingBottom: 6, borderBottom: "1px solid #e2e8f0" }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>2022 개정 교과:</span>
            <button type="button" className={`btn btn-sm ${schoolLevel === "HIGH" ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => { setSchoolLevel("HIGH"); setSelectedGroup(getCurriculumGroups("HIGH")[0]?.group || "국어"); }}>고등학교</button>
            <button type="button" className={`btn btn-sm ${schoolLevel === "MIDDLE" ? "btn-primary" : ""}`} style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => { setSchoolLevel("MIDDLE"); setSelectedGroup(getCurriculumGroups("MIDDLE")[0]?.group || "국어"); }}>중학교</button>
            <select className="select" style={{ width: 140, padding: "4px 8px", fontSize: 11.5 }} value={selectedGroup} onChange={(e) => setSelectedGroup(e.target.value)}>
              {curriculumGroups.map((g) => <option key={g.group} value={g.group}>{g.group}</option>)}
            </select>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {activeGroupSubjects.map((item) => (
                <button key={item.name} type="button" className={`btn btn-sm ${subject === item.name ? "btn-green" : ""}`} style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => applySubjectMeta(item.name)}>
                  {item.name}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: 8 }}>
            <input className="input" placeholder="성명 (예: 박새별)" value={name} onChange={(e) => handleNameChange(e.target.value)} required />
            <input
              className="input"
              placeholder="아이디 (자동 생성)"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                setUsernameEdited(true);
              }}
              disabled={Boolean(editingId)}
              required
            />
            <select className="select" value={teacherType} onChange={(e) => handleTeacherTypeChange(e.target.value)}>
              {TEACHER_TYPES.map((tp) => <option key={tp.value} value={tp.value}>{tp.label}</option>)}
            </select>
            <input
              className="input"
              list="kkomi-curriculum-2022"
              placeholder="담당과목 (예: 공통국어)"
              value={subject}
              onChange={(e) => applySubjectMeta(e.target.value)}
              required
            />
            <input className="input" placeholder="단축명(2자)" value={shortSubject} onChange={(e) => setShortSubject(e.target.value)} maxLength={4} />
            <input className="input" placeholder="직위 (예: 평교사)" value={position} onChange={(e) => setPosition(e.target.value)} />
            <input className="input" placeholder="담임학급 (예: 1-3)" value={homeroomClass} onChange={(e) => setHomeroomClass(e.target.value)} />
            <input className="input" placeholder="전용교과교실" value={defaultRoom} onChange={(e) => setDefaultRoom(e.target.value)} />
            <input className="input" type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} title="현임교 전입일" />
          </div>
          <TeacherItinerantSelector
            compact
            itinerantType={itinerantType}
            onTypeChange={(nt) => {
              setItinerantType(nt);
              if (!nt) {
                setItinerantSelDays([]);
                setItinerantExtHours(0);
              } else if (nt === "OUTGOING" && position === "순회교사") {
                setPosition("평교사");
              } else if (nt === "INCOMING" && position === "평교사") {
                setPosition("순회교사");
              }
            }}
            selectedDays={itinerantSelDays}
            onDaysChange={setItinerantSelDays}
            externalHours={itinerantExtHours}
            onHoursChange={setItinerantExtHours}
            schoolName={itinerantSchool}
            onSchoolChange={setItinerantSchool}
          />
          <datalist id="kkomi-curriculum-2022">
            {ALL_2022_SUBJECTS.map((item) => <option key={item.name} value={item.name}>{`${item.group} · ${item.shortName}`}</option>)}
          </datalist>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", fontSize: 12.5 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <input type="checkbox" checked={hasClasses} onChange={(e) => setHasClasses(e.target.checked)} />
                정규 수업 담당 (시간표 자동 편성 포함)
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <input type="checkbox" checked={substituteExempt} onChange={(e) => setSubstituteExempt(e.target.checked)} />
                결보강 대타 후보에서 제외
              </label>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              {editingId && (
                <button type="button" className="btn btn-sm" onClick={resetForm}>
                  <X size={13} /> 편집 취소
                </button>
              )}
              <button type="submit" className="btn btn-sm btn-primary">
                {editingId ? "교원 정보 수정 저장" : "교사 등록/갱신"}
              </button>
            </div>
          </div>
        </form>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320 }}>
          <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#64748b" }} />
          <input className="input" style={{ paddingLeft: 28, paddingTop: 5, paddingBottom: 5, fontSize: 12.5 }} placeholder="성명·과목·담임·전용실 검색" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
        </div>
        <div style={{ display: "flex", gap: 5 }}>
          {[["ALL", "전체"], ["SUBJECT", "교과"], ["NON_SUBJECT", "비교과·특수"]].map(([val, lbl]) => (
            <button key={val} type="button" className={`btn btn-sm ${typeFilter === val ? "btn-primary" : ""}`} onClick={() => setTypeFilter(val)}>
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div style={{ maxHeight: 260, overflowY: "auto" }}>
        <table className="table">
          <thead>
            <tr><th>성명 (아이디)</th><th>구분 · 과목</th><th>담임 / 전용실</th><th>수업 · 대타</th><th>전입일 · 순회</th><th>관리</th></tr>
          </thead>
          <tbody>
            {filteredTeachers.map((t) => {
              const effType = effectiveTeacherType(t);
              const meta = getTeacherTypeMeta(effType);
              const clsOn = hasRegularClasses(t);
              const subEx = isSubstituteExcluded(t);
              return (
                <tr key={t.id}>
                  <td><b>{t.name}</b> <span style={{ fontSize: 11.5, color: "#64748b" }}>({t.username})</span></td>
                  <td>
                    <span className={`badge ${effType === "SUBJECT" ? "badge-blue" : effType === "SPECIAL" ? "badge-amber" : "badge-gray"}`} style={{ marginRight: 5 }}>
                      {meta.shortLabel}
                    </span>
                    {t.subject}
                  </td>
                  <td>{t.homeroomClass || "-"} / {t.defaultRoom || "학급교실"}</td>
                  <td>
                    <span className={`badge ${clsOn ? "badge-green" : "badge-gray"}`} style={{ marginRight: 4 }}>
                      {clsOn ? "수업있음" : "수업없음"}
                    </span>
                    {subEx && <span className="badge badge-red">대타제외</span>}
                  </td>
                  <td>{t.transferDate || "-"} · {renderItinerantBadge(t)}</td>
                  <td style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-sm" onClick={() => handleStartEdit(t)}>
                      <Pencil size={12} /> 수정
                    </button>
                    {hasRole(user, "MASTER") && (
                      <AppTooltip content="비밀번호를 초기값(1234)으로 재설정합니다">
                        <button type="button" className="btn btn-sm" onClick={() => setConfirmTarget({ type: "reset-pw", id: t.id, name: t.name })}>
                          <KeyRound size={12} /> 비번초기화
                        </button>
                      </AppTooltip>
                    )}
                    {t.id !== user.id && hasRole(user, "MASTER") && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmTarget({ type: "delete", id: t.id, name: t.name })}>
                        <Trash2 size={12} /> 삭제
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showSystemAdminSection && systemAdmin && hasRole(user, "MASTER") && (
        <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, background: "#f8fafc", border: "1px dashed #cbd5e1", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ fontSize: 12.5, color: "#475569", display: "flex", alignItems: "center", gap: 6 }}>
            <ShieldAlert size={15} color="#3b5bdb" />
            <span>
              <b>시스템 전용 계정:</b> 최고관리자 (<code>{systemAdmin.username}</code>) — 교원 명렬표·시간표·결보강·시험감독 자동 배정에서 완전 분리됩니다.
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setConfirmTarget({ type: "reset-pw", id: systemAdmin.id, name: "최고관리자" })}>
            <KeyRound size={12} /> 시스템 계정 비번 초기화
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        onOpenChange={(open) => !open && setConfirmTarget(null)}
        danger={confirmTarget?.type === "delete"}
        title={confirmTarget?.type === "delete" ? "교사 계정 삭제 확인" : "비밀번호 초기화 확인"}
        description={
          confirmTarget?.type === "delete"
            ? `${confirmTarget?.name} 선생님을 교사 명렬표에서 삭제하시겠습니까?\n기존 시간표/시험감독 배정에 영향이 있을 수 있습니다.`
            : `${confirmTarget?.name} 계정의 비밀번호를 초기값(1234)으로 재설정하시겠습니까?\n기존 로그인 세션이 만료되며 다음 로그인 시 변경 안내가 표시됩니다.`
        }
        confirmLabel={confirmTarget?.type === "delete" ? "삭제 실행" : "비밀번호 초기화"}
        onConfirm={async () => {
          const target = confirmTarget;
          setConfirmTarget(null);
          if (!target) return;
          if (target.type === "delete") {
            await handleDeleteTeacher(target.id, target.name);
          } else {
            await handleResetPassword(target.id, target.name);
          }
        }}
      />
    </div>
  );
}
