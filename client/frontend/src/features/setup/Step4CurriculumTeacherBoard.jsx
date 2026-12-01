import React, { useMemo, useState } from "react";
import { BookOpen, Crown, Plus, Sparkles, UserPlus, Users, X } from "lucide-react";
import { apiFetch, isFacultyTeacher } from "../../events/eventStore";
import { deriveShortSubject, findSubjectMeta, generateUniqueUsername } from "../../constants/curriculum2022";
import { isCreativeSubject } from "../../constants/curriculumPresets2022";

const NON_SUBJECT_PRESETS = [
  { label: "시간강사", teacherType: "PART_TIME", subject: "시간강사", position: "시간강사", hasClasses: true, substituteExempt: true },
  { label: "교장", teacherType: "OTHER", subject: "교장", position: "교장", hasClasses: false, substituteExempt: true },
  { label: "교감", teacherType: "OTHER", subject: "교감", position: "교감", hasClasses: false, substituteExempt: true },
  { label: "보건", teacherType: "HEALTH", subject: "보건", position: "보건교사", hasClasses: false, substituteExempt: true },
  { label: "특수", teacherType: "SPECIAL", subject: "특수학급", position: "특수교사", hasClasses: false, substituteExempt: true },
  { label: "전문상담", teacherType: "COUNSELOR", subject: "상담", position: "전문상담교사", hasClasses: false, substituteExempt: true },
  { label: "사서", teacherType: "LIBRARIAN", subject: "사서", position: "사서교사", hasClasses: false, substituteExempt: true },
  { label: "영양", teacherType: "NUTRITION", subject: "영양", position: "영양교사", hasClasses: false, substituteExempt: true },
  { label: "행정실", teacherType: "OTHER", subject: "행정", position: "행정실무사", hasClasses: false, substituteExempt: true },
];

function matchesSubject(teacher, subjectName) {
  const s = String(subjectName || "").trim();
  if (!s) return false;
  const list = [teacher.subject, ...(teacher.subSubjects || [])].map((v) => String(v || "").trim()).filter(Boolean);
  return list.some((nm) => nm === s || nm.includes(s) || s.includes(nm));
}

// Step4CurriculumTeacherBoard는 3단계 교육과정 편제표의 과목 행마다 교사 성명만 쉼표/Enter로 입력해
// 즉시 교사를 생성(기존 교사 이름이면 자동 겸임 연결)하고 비교과·관리직도 원클릭 등록하는 스마트 보드입니다.
export default function Step4CurriculumTeacherBoard({ serverUrl, user, config, teachers = [], onRefresh, onNotify }) {
  const [inputs, setInputs] = useState({});
  const [nonSubjPresetIdx, setNonSubjPresetIdx] = useState(0);
  const [nonSubjNames, setNonSubjNames] = useState("");
  const [savingKey, setSavingKey] = useState("");

  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);

  const subjectRows = useMemo(() => {
    const semMap = config?.semesterCurriculums || {};
    const mergedByName = new Map();
    const sources = [
      ...(config?.curriculumSubjects || []),
      ...(Array.isArray(semMap[1] || semMap["1"]) ? (semMap[1] || semMap["1"]) : []),
      ...(Array.isArray(semMap[2] || semMap["2"]) ? (semMap[2] || semMap["2"]) : []),
    ];
    sources.forEach((s) => {
      if (!s || isCreativeSubject(s)) return;
      if (![1, 2, 3].some((g) => Number(s?.gradeHours?.[g] || 0) > 0)) return;
      const key = String(s.subject || "").trim();
      if (!key || mergedByName.has(key)) return;
      mergedByName.set(key, s);
    });
    const subjects = Array.from(mergedByName.values());
    return subjects.map((s) => {
      const totalHours = [1, 2, 3].reduce(
        (acc, g) => acc + Number(s.gradeHours?.[g] || 0) * Number(config?.gradeClassCounts?.[g] || 0),
        0
      );
      const matched = facultyTeachers
        .filter((t) => matchesSubject(t, s.subject))
        .sort((a, b) => Number(Boolean(b.isSubjectHead)) - Number(Boolean(a.isSubjectHead)));
      const avgHours = matched.length > 0 ? (totalHours / matched.length).toFixed(1) : "-";
      return {
        id: s.id || s.subject,
        group: s.group || "교과",
        subject: s.subject,
        shortSubject: s.shortSubject || deriveShortSubject(s.subject),
        dedicatedRoom: s.dedicatedRoom || "",
        totalHours,
        matched,
        avgHours,
      };
    });
  }, [config, facultyTeachers]);

  const nonSubjectTeachers = useMemo(
    () => facultyTeachers.filter((t) => (t.teacherType && t.teacherType !== "SUBJECT") || t.hasClasses === false),
    [facultyTeachers]
  );

  const missingCount = subjectRows.filter((r) => r.matched.length === 0).length;

  const handleAddForSubject = async (row) => {
    const raw = String(inputs[row.subject] || "").trim();
    if (!raw || savingKey) return;
    const names = raw
      .split(/[,，\n\t]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;

    setSavingKey(row.subject);
    try {
      const workingTeachers = [...(teachers || [])];
      const payload = [];
      let linkedSubCount = 0;
      let createdCount = 0;
      const meta = findSubjectMeta(row.subject);

      for (const nm of names) {
        const existing = workingTeachers.find((t) => isFacultyTeacher(t) && String(t.name || "").trim() === nm);
        if (existing) {
          if (matchesSubject(existing, row.subject)) continue;
          const nextSubs = Array.from(new Set([...(existing.subSubjects || []), row.subject]));
          const updated = { ...existing, subSubjects: nextSubs };
          payload.push(updated);
          linkedSubCount++;
        } else {
          const uname = generateUniqueUsername(nm, workingTeachers);
          const created = {
            id: `t-${uname}`,
            username: uname,
            name: nm,
            teacherType: meta?.teacherType || "SUBJECT",
            hasClasses: meta?.teacherType ? Boolean(meta.hasClasses) : true,
            substituteExempt: meta?.teacherType ? Boolean(meta.substituteExempt) : false,
            subject: row.subject,
            shortSubject: row.shortSubject || meta?.shortName || deriveShortSubject(row.subject),
            position: meta?.defaultPosition || "평교사",
            defaultRoom: row.dedicatedRoom || meta?.defaultRoom || "",
            transferDate: `${config?.academicYear || 2026}-03-01`,
            roles: ["TEACHER"],
          };
          workingTeachers.push(created);
          payload.push(created);
          createdCount++;
        }
      }

      if (payload.length === 0) {
        onNotify("이미 등록된 교사", `${row.subject}에 이미 등록된 성명입니다.`);
        setInputs((prev) => ({ ...prev, [row.subject]: "" }));
        return;
      }

      await apiFetch(serverUrl, "/api/teachers/batch", user.id, {
        method: "POST",
        body: JSON.stringify({ teachers: payload }),
      });
      const parts = [];
      if (createdCount > 0) parts.push(`신규 ${createdCount}명 생성`);
      if (linkedSubCount > 0) parts.push(`기존 교사 ${linkedSubCount}명 겸임 연결`);
      onNotify(`${row.subject} 교사 반영 완료`, parts.join(" · ") + " (초기 비번 1234)");
      setInputs((prev) => ({ ...prev, [row.subject]: "" }));
      await onRefresh?.();
    } catch (err) {
      onNotify("교사 추가 실패", err.message, true);
    } finally {
      setSavingKey("");
    }
  };

  const handleAddNonSubject = async (e) => {
    e.preventDefault();
    const raw = nonSubjNames.trim();
    if (!raw || savingKey) return;
    const preset = NON_SUBJECT_PRESETS[nonSubjPresetIdx] || NON_SUBJECT_PRESETS[0];
    const names = raw
      .split(/[,，\n\t]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;

    setSavingKey("__NON_SUBJECT__");
    try {
      const workingTeachers = [...(teachers || [])];
      const payload = [];
      for (const nm of names) {
        if (workingTeachers.some((t) => isFacultyTeacher(t) && String(t.name || "").trim() === nm)) continue;
        const uname = generateUniqueUsername(nm, workingTeachers);
        const created = {
          id: `t-${uname}`,
          username: uname,
          name: nm,
          teacherType: preset.teacherType,
          hasClasses: preset.hasClasses,
          substituteExempt: preset.substituteExempt,
          subject: preset.subject,
          shortSubject: deriveShortSubject(preset.subject),
          position: preset.position,
          transferDate: `${config?.academicYear || 2026}-03-01`,
          roles: ["TEACHER"],
        };
        workingTeachers.push(created);
        payload.push(created);
      }
      if (payload.length === 0) {
        onNotify("중복 성명", "이미 등록된 교직원입니다.");
        setNonSubjNames("");
        return;
      }
      await apiFetch(serverUrl, "/api/teachers/batch", user.id, {
        method: "POST",
        body: JSON.stringify({ teachers: payload }),
      });
      onNotify(`${preset.label} 교직원 등록 완료`, `${payload.length}명이 등록되었습니다 (초기 비번 1234).`);
      setNonSubjNames("");
      await onRefresh?.();
    } catch (err) {
      onNotify("비교과 등록 실패", err.message, true);
    } finally {
      setSavingKey("");
    }
  };

  const handleQuickRemove = async (t) => {
    if (!t || t.id === user?.id) return;
    try {
      await apiFetch(serverUrl, `/api/teachers?id=${encodeURIComponent(t.id)}`, user.id, { method: "DELETE" });
      onNotify("교직원 삭제", `${t.name} 선생님이 명렬에서 제거되었습니다.`);
      await onRefresh?.();
    } catch (err) {
      onNotify("삭제 실패", err.message, true);
    }
  };

  const handleToggleSubjectHead = async (t, subjectName) => {
    if (!t || savingKey) return;
    const nextVal = !Boolean(t.isSubjectHead);
    setSavingKey(`head-${t.id}`);
    try {
      await apiFetch(serverUrl, "/api/teachers", user.id, {
        method: "POST",
        body: JSON.stringify({ teacher: { ...t, isSubjectHead: nextVal }, password: "" }),
      });
      onNotify(
        nextVal ? "교과부장 지정" : "교과부장 해제",
        `${t.name} 선생님이 ${subjectName} 교과부장으로 ${nextVal ? "지정" : "해제"}되었습니다.`
      );
      await onRefresh?.();
    } catch (err) {
      onNotify("교과부장 변경 실패", err.message, true);
    } finally {
      setSavingKey("");
    }
  };

  const handleClickSubjectTeacher = async (t, subjectName, isSub) => {
    if (!t || savingKey) return;
    if (isSub) {
      setSavingKey(`rm-${t.id}-${subjectName}`);
      try {
        const nextSubs = (t.subSubjects || []).filter((s) => s !== subjectName);
        await apiFetch(serverUrl, "/api/teachers", user.id, {
          method: "POST",
          body: JSON.stringify({ teacher: { ...t, subSubjects: nextSubs }, password: "" }),
        });
        onNotify("겸임 과목 해제", `${t.name} 선생님의 ${subjectName} 겸임 배치가 해제되었습니다.`);
        await onRefresh?.();
      } catch (err) {
        onNotify("겸임 해제 실패", err.message, true);
      } finally {
        setSavingKey("");
      }
      return;
    }
    if (t.id === user?.id) {
      onNotify("삭제 불가", "현재 로그인 중인 본인 계정은 삭제할 수 없습니다.", true);
      return;
    }
    setSavingKey(`rm-${t.id}`);
    try {
      await handleQuickRemove(t);
    } finally {
      setSavingKey("");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <div className="setup-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Sparkles size={16} color="#3b5bdb" />
              <h3 style={{ margin: 0, fontSize: 15.5 }}>4-1. 편제표 과목별 교사 빠른 생성</h3>
              <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                총 {facultyTeachers.length}명 등록됨
              </span>
              <span className={`badge ${missingCount > 0 ? "badge-red" : "badge-green"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                {missingCount > 0 ? `미배치 ${missingCount}과목` : "전 편제과목 확보 완료"}
              </span>
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              과목 옆 입력칸에 담당 교사 성명만 쉼표(,)로 적고 <b>Enter</b>를 누르면 자동 생성됩니다. (<b>왕관 클릭 시 교과부장 지정</b> · <b>교사명 클릭 시 즉시 삭제/겸임 해제</b>)
            </div>
          </div>
        </div>

        {subjectRows.length === 0 ? (
          <div style={{ textAlign: "center", padding: "22px 12px", color: "#64748b", fontSize: 13 }}>
            <BookOpen size={18} style={{ verticalAlign: "middle", marginRight: 6 }} />
            3단계(교육과정 편제표)에 등록된 과목이 없습니다. 먼저 3단계에서 편제표를 불러오거나 아래 상세 등록을 이용해 주세요.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 150 }}>편제 과목</th>
                  <th style={{ width: 135 }}>총 시수 · 인당</th>
                  <th>등록된 교사</th>
                  <th style={{ width: 290 }}>성명 빠른 추가 (Enter)</th>
                </tr>
              </thead>
              <tbody>
                {subjectRows.map((row) => (
                  <tr key={row.id} style={row.matched.length === 0 ? { background: "#fff5f5" } : undefined}>
                    <td>
                      <div style={{ fontWeight: 800, fontSize: 13 }}>{row.subject}</div>
                      <div style={{ fontSize: 11, color: "#64748b" }}>
                        {row.group}{row.dedicatedRoom ? ` · ${row.dedicatedRoom}` : ""}
                      </div>
                    </td>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <span className={`badge ${row.matched.length === 0 ? "badge-red" : "badge-green"}`}>
                        {row.matched.length === 0 ? "미배치" : `${row.matched.length}명`}
                      </span>
                      <div style={{ fontSize: 11.5, color: "#475569", marginTop: 3 }}>
                        주 {row.totalHours}h · 평균 {row.avgHours}{row.avgHours !== "-" ? "h" : ""}
                      </div>
                    </td>
                    <td>
                      {row.matched.length === 0 ? (
                        <span style={{ fontSize: 12, color: "#c92a2a" }}>담당 교사를 입력해 주세요</span>
                      ) : (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                          {row.matched.map((t) => {
                            const isSub = t.subject !== row.subject && (t.subSubjects || []).includes(row.subject);
                            const isSelf = !isSub && t.id === user?.id;
                            const isHead = Boolean(t.isSubjectHead) && !isSub;
                            return (
                              <span
                                key={t.id}
                                className={`badge ${isHead ? "badge-amber" : isSub ? "badge-gray" : "badge-blue"}`}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                  padding: "3px 7px",
                                }}
                              >
                                {!isSub && (
                                  <button
                                    type="button"
                                    disabled={Boolean(savingKey)}
                                    title={isHead ? "교과부장 해제" : "교과부장으로 지정"}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleSubjectHead(t, row.subject);
                                    }}
                                    style={{
                                      border: 0,
                                      background: "transparent",
                                      padding: 0,
                                      display: "inline-flex",
                                      alignItems: "center",
                                      cursor: "pointer",
                                      color: isHead ? "#d9480f" : "#94a3b8",
                                    }}
                                  >
                                    <Crown size={12} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={Boolean(savingKey) || isSelf}
                                  title={isSelf ? "현재 로그인한 본인 계정은 삭제할 수 없습니다" : isSub ? `${t.name} 겸임 해제 (클릭)` : `${t.name} 선생님 삭제 (클릭)`}
                                  onClick={() => handleClickSubjectTeacher(t, row.subject, isSub)}
                                  style={{
                                    border: 0,
                                    background: "transparent",
                                    padding: 0,
                                    color: "inherit",
                                    font: "inherit",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 3,
                                    cursor: isSelf ? "default" : "pointer",
                                  }}
                                >
                                  {t.name}{isHead ? "·교과부장" : isSub ? "(겸임)" : ""}
                                  {!isSelf && <X size={11} style={{ opacity: 0.75 }} />}
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <input
                          className="input"
                          style={{ padding: "5px 8px", fontSize: 12.5 }}
                          placeholder="예: 김민수, 이지은"
                          value={inputs[row.subject] || ""}
                          onChange={(e) => setInputs((prev) => ({ ...prev, [row.subject]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddForSubject(row);
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          style={{ whiteSpace: "nowrap" }}
                          disabled={savingKey === row.subject || !String(inputs[row.subject] || "").trim()}
                          onClick={() => handleAddForSubject(row)}
                        >
                          <Plus size={13} /> 추가
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="setup-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <UserPlus size={16} color="#3b5bdb" />
              <h3 style={{ margin: 0, fontSize: 15 }}>4-2. 비교과 · 관리직 빠른 추가</h3>
              <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                {nonSubjectTeachers.length}명 등록됨
              </span>
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              교장·교감·보건·특수·상담·사서·영양·행정실 교직원을 선택하고 이름만 입력하면 시간표·결보강 제외 설정까지 자동 반영됩니다.
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {NON_SUBJECT_PRESETS.map((p, idx) => (
            <button
              key={p.label}
              type="button"
              className={`btn btn-sm ${nonSubjPresetIdx === idx ? "btn-primary" : ""}`}
              onClick={() => setNonSubjPresetIdx(idx)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleAddNonSubject} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: nonSubjectTeachers.length > 0 ? 10 : 0 }}>
          <input
            className="input"
            placeholder={`${NON_SUBJECT_PRESETS[nonSubjPresetIdx].label} 교직원 성명 입력 (쉼표로 여러 명 가능)`}
            value={nonSubjNames}
            onChange={(e) => setNonSubjNames(e.target.value)}
          />
          <button type="submit" className="btn btn-sm btn-primary" style={{ whiteSpace: "nowrap" }} disabled={savingKey === "__NON_SUBJECT__" || !nonSubjNames.trim()}>
            <Plus size={13} /> {NON_SUBJECT_PRESETS[nonSubjPresetIdx].label} 추가
          </button>
        </form>

        {nonSubjectTeachers.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 11.5, color: "#64748b", display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Users size={12} /> 등록 현황:
            </span>
            {nonSubjectTeachers.map((t) => (
              <span key={t.id} className="badge badge-gray" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                {t.name} ({t.position || t.subject})
                <button
                  type="button"
                  aria-label={`${t.name} 삭제`}
                  onClick={() => handleQuickRemove(t)}
                  style={{ border: 0, background: "transparent", color: "#64748b", cursor: "pointer", padding: 0, display: "inline-flex" }}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
