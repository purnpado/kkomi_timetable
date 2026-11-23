import React, { useEffect, useMemo, useState } from "react";
import { ClipboardPaste, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import {
  deriveShortSubject,
  findSubjectMeta,
  getCurriculumGroups,
  parseBulkTeacherText,
} from "../../constants/curriculum2022";
import { apiFetch, getTeacherTypeMeta } from "../../events/eventStore";
import { renderItinerantBadge, TeacherItinerantSelector } from "./TeacherItinerantField";

// TeacherQuickBatchPanel은 2022 개정 교육과정 교과목 칩 선택 또는 엑셀 붙여넣기로
// 여러 명의 교사를 한 번에 명렬표 대기열에 담아 일괄 등록하는 스마트 패널입니다.
export default function TeacherQuickBatchPanel({ serverUrl, user, existingTeachers, defaultSchoolLevel = "HIGH", onRefresh, onNotify }) {
  const [schoolLevel, setSchoolLevel] = useState(defaultSchoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH");

  useEffect(() => {
    setSchoolLevel(defaultSchoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH");
  }, [defaultSchoolLevel]);
  const groups = useMemo(() => getCurriculumGroups(schoolLevel), [schoolLevel]);
  const [selectedGroup, setSelectedGroup] = useState("국어");
  const [selectedSubject, setSelectedSubject] = useState("공통국어");
  const [defaultRoom, setDefaultRoom] = useState("");
  const [defaultPosition, setDefaultPosition] = useState("평교사");
  const [defaultTransferDate, setDefaultTransferDate] = useState("2026-03-01");
  const [itinerantType, setItinerantType] = useState("");
  const [itinerantSelDays, setItinerantSelDays] = useState([]);
  const [itinerantExtHours, setItinerantExtHours] = useState(0);
  const [itinerantSchool, setItinerantSchool] = useState("");
  const [inputMode, setInputMode] = useState("BY_SUBJECT"); // BY_SUBJECT | PASTE_TABLE
  const [namesText, setNamesText] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [pendingList, setPendingList] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  const activeGroupItems = useMemo(() => {
    const found = groups.find((g) => g.group === selectedGroup) || groups[0];
    return found?.items || [];
  }, [groups, selectedGroup]);

  const handleSelectLevel = (nextLevel) => {
    setSchoolLevel(nextLevel);
    const nextGroups = getCurriculumGroups(nextLevel);
    const firstGrp = nextGroups[0];
    if (firstGrp) {
      setSelectedGroup(firstGrp.group);
      const firstItem = firstGrp.items[0];
      if (firstItem) handleSelectSubjectChip(firstItem);
    }
  };

  const handleSelectSubjectChip = (item) => {
    setSelectedSubject(item.name);
    setDefaultRoom(item.defaultRoom || "");
    setDefaultPosition(item.defaultPosition || "평교사");
  };

  const handleAddBySubject = () => {
    const cleanSubj = selectedSubject.trim();
    if (!namesText.trim() || !cleanSubj) return;
    const parsed = parseBulkTeacherText(namesText, cleanSubj, defaultTransferDate, existingTeachers, pendingList).map(
      (row) => ({
        ...row,
        defaultRoom: defaultRoom.trim(),
        position: defaultPosition.trim() || row.position,
        itinerantType,
        itinerantDays: itinerantType === "INCOMING" ? [...itinerantSelDays] : [],
        itinerantOutDays: itinerantType === "OUTGOING" ? [...itinerantSelDays] : [],
        itinerantExternalHours: itinerantType ? Number(itinerantExtHours || 0) : 0,
        itinerantSchool: itinerantType ? itinerantSchool.trim() : "",
      })
    );
    if (parsed.length === 0) return;
    setPendingList((prev) => [...prev, ...parsed]);
    setNamesText("");
  };

  const handleAddFromPaste = () => {
    if (!pasteText.trim()) return;
    const parsed = parseBulkTeacherText(pasteText, selectedSubject || "국어", defaultTransferDate, existingTeachers, pendingList);
    if (parsed.length === 0) {
      onNotify("인식된 항목 없음", "성명 또는 '성명 [탭] 과목 [탭] 담임 [탭] 직위' 형식으로 붙여넣어 주세요.", true);
      return;
    }
    setPendingList((prev) => [...prev, ...parsed]);
    setPasteText("");
  };

  const updatePendingRow = (idx, field, val) => {
    setPendingList((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, [field]: val };
        if (field === "subject") {
          const meta = findSubjectMeta(val);
          next.shortSubject = meta?.shortName || deriveShortSubject(val);
          if (meta?.teacherType) {
            next.teacherType = meta.teacherType;
            next.hasClasses = meta.hasClasses;
            next.substituteExempt = meta.substituteExempt;
          }
        }
        return next;
      })
    );
  };

  const handleBatchSubmit = async () => {
    if (pendingList.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const payload = pendingList.map((row) => ({
        id: row.isExistingUpdate ? row.id : `t-${String(row.username || row.name).trim()}`,
        username: String(row.username || "").trim(),
        name: String(row.name || "").trim(),
        teacherType: row.teacherType || "SUBJECT",
        hasClasses: typeof row.hasClasses === "boolean" ? row.hasClasses : true,
        substituteExempt: typeof row.substituteExempt === "boolean" ? row.substituteExempt : false,
        subject: String(row.subject || "").trim(),
        shortSubject: String(row.shortSubject || "").trim(),
        position: String(row.position || "평교사").trim(),
        homeroomClass: String(row.homeroomClass || "").trim(),
        defaultRoom: String(row.defaultRoom || "").trim(),
        transferDate: row.transferDate || "2026-03-01",
        itinerantType: row.itinerantType || "",
        itinerantDays: row.itinerantDays || [],
        itinerantOutDays: row.itinerantOutDays || [],
        itinerantExternalHours: Number(row.itinerantExternalHours || 0),
        itinerantSchool: row.itinerantSchool || "",
        roles: ["TEACHER"],
      }));
      const res = await apiFetch(serverUrl, "/api/teachers/batch", user.id, {
        method: "POST",
        body: JSON.stringify({ teachers: payload }),
      });
      onNotify("스마트 일괄 등록 완료", `2022 개정 교과 기준으로 총 ${res.savedCount}명의 교원 명렬이 반영되었습니다.`);
      setPendingList([]);
      onRefresh();
    } catch (err) {
      onNotify("일괄 등록 실패", err.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ marginBottom: 14, padding: 12, borderRadius: 12, background: "#f8faff", border: "1px solid #c5d2ff", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Sparkles size={15} color="#3b5bdb" />
          <b style={{ fontSize: 13.5 }}>2022 개정 교육과정 스마트 명렬 일괄 등록</b>
          <span className="badge badge-blue">초기 비밀번호 1234 자동 설정</span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className={`btn btn-sm ${inputMode === "BY_SUBJECT" ? "btn-primary" : ""}`} onClick={() => setInputMode("BY_SUBJECT")}>
            교과별 빠른 추가
          </button>
          <button type="button" className={`btn btn-sm ${inputMode === "PASTE_TABLE" ? "btn-primary" : ""}`} onClick={() => setInputMode("PASTE_TABLE")}>
            <ClipboardPaste size={13} /> 엑셀·한글 표 붙여넣기
          </button>
        </div>
      </div>

      {inputMode === "BY_SUBJECT" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 10, borderRadius: 10, background: "#fff", border: "1px solid #dce3f0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>학교급:</span>
            <button type="button" className={`btn btn-sm ${schoolLevel === "HIGH" ? "btn-primary" : ""}`} onClick={() => handleSelectLevel("HIGH")}>고등학교 (2022 개정)</button>
            <button type="button" className={`btn btn-sm ${schoolLevel === "MIDDLE" ? "btn-primary" : ""}`} onClick={() => handleSelectLevel("MIDDLE")}>중학교 (2022 개정)</button>
          </div>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
            {groups.map((grp) => (
              <button
                key={grp.group}
                type="button"
                className={`btn btn-sm ${selectedGroup === grp.group ? "btn-primary" : ""}`}
                style={{ fontSize: 11.5, padding: "4px 9px" }}
                onClick={() => {
                  setSelectedGroup(grp.group);
                  if (grp.items[0]) handleSelectSubjectChip(grp.items[0]);
                }}
              >
                {grp.group}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 5, flexWrap: "wrap", padding: "6px 8px", borderRadius: 8, background: "#f8fafc" }}>
            {activeGroupItems.map((item) => (
              <button
                key={item.name}
                type="button"
                className={`btn btn-sm ${selectedSubject === item.name ? "btn-green" : ""}`}
                style={{ fontSize: 11.5, padding: "4px 9px" }}
                onClick={() => handleSelectSubjectChip(item)}
              >
                {item.name} <span style={{ opacity: 0.75, fontSize: 10.5 }}>({item.shortName})</span>
              </button>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) repeat(3, minmax(110px, 1fr))", gap: 8 }}>
            <input
              className="input"
              placeholder={`${selectedSubject} 담당 교사 성명을 쉼표로 입력 (예: 김민수, 이지은, 박서준)`}
              value={namesText}
              onChange={(e) => setNamesText(e.target.value)}
            />
            <input className="input" placeholder="선택 과목" value={selectedSubject} onChange={(e) => setSelectedSubject(e.target.value)} />
            <input className="input" placeholder="전용교과교실 (선택)" value={defaultRoom} onChange={(e) => setDefaultRoom(e.target.value)} />
            <input className="input" type="date" value={defaultTransferDate} onChange={(e) => setDefaultTransferDate(e.target.value)} title="공통 전입일" />
          </div>
          <TeacherItinerantSelector
            compact
            itinerantType={itinerantType}
            onTypeChange={(nt) => {
              setItinerantType(nt);
              if (!nt) {
                setItinerantSelDays([]);
                setItinerantExtHours(0);
              }
            }}
            selectedDays={itinerantSelDays}
            onDaysChange={setItinerantSelDays}
            externalHours={itinerantExtHours}
            onHoursChange={setItinerantExtHours}
            schoolName={itinerantSchool}
            onSchoolChange={setItinerantSchool}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>
              과목 선택 후 해당 교과 선생님 이름만 쉼표(,)로 나열해 추가하면 아이디·단축명·비교과 구분이 자동 채워집니다.
            </span>
            <button type="button" className="btn btn-sm btn-primary" onClick={handleAddBySubject} disabled={!namesText.trim()}>
              <Plus size={13} /> 대기 목록에 추가
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 10, borderRadius: 10, background: "#fff", border: "1px solid #dce3f0" }}>
          <textarea
            className="input"
            rows={4}
            placeholder={"엑셀이나 한글 표에서 복사한 명렬을 그대로 붙여넣으세요. (탭 또는 쉼표 구분)\n예:\n김민수\t공통국어\t1-1\t평교사\n이지은\t통합과학\t1-2\t과학실1\n박특수\t특수학급"}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>
              지원 열 순서: <code>성명</code> · <code>담당과목(선택)</code> · <code>담임학급(선택)</code> · <code>직위(선택)</code> · <code>전용실(선택)</code>
            </span>
            <button type="button" className="btn btn-sm btn-primary" onClick={handleAddFromPaste} disabled={!pasteText.trim()}>
              <Plus size={13} /> 파싱해 대기 목록에 추가
            </button>
          </div>
        </div>
      )}

      {pendingList.length > 0 && (
        <div style={{ background: "#fff", borderRadius: 10, border: "1px solid #dce3f0", padding: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <b style={{ fontSize: 13 }}>등록 예정 대기 목록 ({pendingList.length}명)</b>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setPendingList([])}>목록 비우기</button>
              <button type="button" className="btn btn-sm btn-green" onClick={handleBatchSubmit} disabled={submitting}>
                <Send size={13} /> {submitting ? "등록 중..." : `${pendingList.length}명 일괄 서버 등록`}
              </button>
            </div>
          </div>
          <div style={{ maxHeight: 210, overflowY: "auto" }}>
            <table className="table">
              <thead>
                <tr><th>구분</th><th>성명</th><th>아이디</th><th>담당과목</th><th>단축</th><th>담임</th><th>전용교실</th><th>순회근무</th><th>삭제</th></tr>
              </thead>
              <tbody>
                {pendingList.map((row, idx) => {
                  const meta = getTeacherTypeMeta(row.teacherType);
                  return (
                    <tr key={`${row.username}-${idx}`}>
                      <td>
                        <span className={`badge ${row.isExistingUpdate ? "badge-amber" : "badge-blue"}`}>
                          {row.isExistingUpdate ? "기존갱신" : "신규"}
                        </span>{" "}
                        <span className="badge badge-gray">{meta.shortLabel}</span>
                      </td>
                      <td>
                        <input className="input" style={{ padding: "4px 6px", fontSize: 12 }} value={row.name} onChange={(e) => updatePendingRow(idx, "name", e.target.value)} />
                      </td>
                      <td>
                        <input className="input" style={{ padding: "4px 6px", fontSize: 12 }} value={row.username} onChange={(e) => updatePendingRow(idx, "username", e.target.value)} />
                      </td>
                      <td>
                        <input className="input" style={{ padding: "4px 6px", fontSize: 12 }} value={row.subject} onChange={(e) => updatePendingRow(idx, "subject", e.target.value)} />
                      </td>
                      <td style={{ fontSize: 12, color: "#475569" }}>{row.shortSubject}</td>
                      <td>
                        <input className="input" style={{ padding: "4px 6px", fontSize: 12, width: 64 }} value={row.homeroomClass} onChange={(e) => updatePendingRow(idx, "homeroomClass", e.target.value)} placeholder="1-1" />
                      </td>
                      <td>
                        <input className="input" style={{ padding: "4px 6px", fontSize: 12, width: 88 }} value={row.defaultRoom} onChange={(e) => updatePendingRow(idx, "defaultRoom", e.target.value)} placeholder="학급교실" />
                      </td>
                      <td>{renderItinerantBadge(row)}</td>
                      <td>
                        <button type="button" className="btn btn-sm btn-danger" style={{ padding: "4px 7px" }} onClick={() => setPendingList((prev) => prev.filter((_, i) => i !== idx))}>
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
