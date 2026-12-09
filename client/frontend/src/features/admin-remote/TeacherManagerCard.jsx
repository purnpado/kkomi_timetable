import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Download, FileText, Printer, Sparkles, Upload, UserPlus, X } from "lucide-react";
import {
  apiFetch,
  effectiveTeacherType,
  getTeacherTypeMeta,
  hasRegularClasses,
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
import TeacherQuickBatchPanel from "./TeacherQuickBatchPanel";
import TeacherDirectoryTable from "./TeacherDirectoryTable";
import TeacherReplaceModal from "./TeacherReplaceModal";
import { effectiveItinerantType, TeacherItinerantSelector } from "./TeacherItinerantField";

const DEFAULT_POSITIONS = new Set(TEACHER_TYPES.map((m) => m.defaultPosition));
const DEFAULT_SUBJECTS = new Set(TEACHER_TYPES.map((m) => m.defaultSubject));
const ALL_2022_SUBJECTS = getAllSubjects("ALL");

// TeacherManagerCard는 최고관리자 또는 시간표 담당교사가 클라이언트에서 신규 교사 등록·수정,
// 2022 개정 교육과정 교과목 기반 스마트 단건·일괄 등록, 비교과 유형 설정, 명렬표 엑셀 입출력을 수행하는 관리 카드입니다.
export default function TeacherManagerCard({ serverUrl, user, teachers, onRefresh, onNotify, showSystemAdminSection = false, defaultSchoolLevel = "HIGH" }) {
  const [entryMode, setEntryMode] = useState(() => ((teachers || []).some(isFacultyTeacher) ? "NONE" : "SINGLE")); // NONE | SINGLE | BATCH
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
  const [subSubjectsText, setSubSubjectsText] = useState("");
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
  const [replaceModal, setReplaceModal] = useState({ open: false, teacher: null });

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
      return [t.name, t.username, t.subject, ...(t.subSubjects || []), t.homeroomClass, t.defaultRoom, t.position]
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
    setSubSubjectsText("");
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
    setSubSubjectsText(Array.isArray(t.subSubjects) ? t.subSubjects.join(", ") : "");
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
            subSubjects: subSubjectsText.split(",").map((s) => s.trim()).filter(Boolean),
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

  const handleBatchDeleteTeachers = async (ids) => {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      const res = await apiFetch(serverUrl, "/api/teachers", user.id, {
        method: "DELETE",
        body: JSON.stringify({ ids }),
      });
      if (ids.includes(editingId)) resetForm();
      onNotify("교사 일괄 삭제 완료", `선택한 ${res?.deletedCount ?? ids.length}명의 교직원이 삭제되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("교사 일괄 삭제 실패", err.message, true);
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
          <button
            type="button"
            className={`btn btn-sm ${entryMode === "SINGLE" ? "btn-primary" : ""}`}
            onClick={() => {
              if (entryMode === "SINGLE") {
                resetForm();
                setEntryMode("NONE");
              } else {
                setEntryMode("SINGLE");
              }
            }}
          >
            <UserPlus size={13} /> {entryMode === "SINGLE" ? "단건 등록 닫기" : "단건 등록"}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${entryMode === "BATCH" ? "btn-primary" : ""}`}
            onClick={() => setEntryMode((prev) => (prev === "BATCH" ? "NONE" : "BATCH"))}
          >
            <Sparkles size={13} /> {entryMode === "BATCH" ? "일괄 등록 닫기" : "2022 개정 스마트 일괄 등록"}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setReplaceModal({ open: true, teacher: null })}
          >
            <ArrowLeftRight size={13} /> 교사 교체·인수인계
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=teachers", "교사명렬표.xlsx")
                .catch((err) => onNotify("명렬표 다운로드 실패", err.message, true))
            }
          >
            <Download size={13} /> 엑셀 (.xlsx)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadAuthenticatedFile(serverUrl, "/api/export/hwpx?kind=teachers", "교사명렬표_업무분장.hwpx")
                .catch((err) => onNotify("한글 출력 실패", err.message, true))
            }
          >
            <FileText size={13} /> 한글 (.hwpx)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              downloadAuthenticatedFile(serverUrl, "/api/export/print?kind=teachers", "교사명렬표_인쇄판.html", { openInTab: true })
                .catch((err) => onNotify("인쇄 열기 실패", err.message, true))
            }
          >
            <Printer size={13} /> 인쇄/PDF
          </button>
          <label className="btn btn-sm" style={{ cursor: "pointer" }}>
            <Upload size={13} /> 명렬표 엑셀 업로드
            <input type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => handleImportTeachersXLSX(e.target.files?.[0])} />
          </label>
        </div>
      </div>

      {entryMode === "BATCH" && (
        <TeacherQuickBatchPanel serverUrl={serverUrl} user={user} existingTeachers={facultyTeachers} defaultSchoolLevel={schoolLevel} onRefresh={onRefresh} onNotify={onNotify} />
      )}
      {entryMode === "SINGLE" && (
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
            <input
              className="input"
              style={{ gridColumn: "span 2" }}
              placeholder="겸임·부전공·스포츠 과목 (쉼표 구분)"
              value={subSubjectsText}
              onChange={(e) => setSubSubjectsText(e.target.value)}
            />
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

      <TeacherDirectoryTable
        user={user}
        filteredTeachers={filteredTeachers}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        typeFilter={typeFilter}
        setTypeFilter={setTypeFilter}
        systemAdmin={systemAdmin}
        showSystemAdminSection={showSystemAdminSection}
        confirmTarget={confirmTarget}
        setConfirmTarget={setConfirmTarget}
        onStartEdit={handleStartEdit}
        onStartReplace={(t) => setReplaceModal({ open: true, teacher: t })}
        onDeleteTeacher={handleDeleteTeacher}
        onBatchDeleteTeachers={handleBatchDeleteTeachers}
        onResetPassword={handleResetPassword}
      />
      <TeacherReplaceModal
        open={replaceModal.open}
        onOpenChange={(o) => setReplaceModal((prev) => ({ ...prev, open: o }))}
        serverUrl={serverUrl}
        user={user}
        teachers={teachers}
        initialFromTeacher={replaceModal.teacher}
        onCompleted={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}
