import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Lock, MessageSquarePlus, Send, ShieldCheck } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import CreativeActivityBatchCard from "./CreativeActivityBatchCard";

const PHASES = [
  { key: "COLLECTING", label: "1단계 · 교과별 시수 취합", desc: "교과부장 시수표 입력·제출" },
  { key: "DRAFT_REVIEW", label: "2단계 · 가편성 검토", desc: "교사 피드백 수집·조정" },
  { key: "LOCKED", label: "3단계 · 최종 확정 잠금", desc: "정규 수정 잠금 · 일회성만 허용" },
];

const SUB_STATUS_META = {
  SUBMITTED: { label: "제출됨", cls: "badge-amber" },
  APPROVED: { label: "취합완료", cls: "badge-green" },
  REVISION_REQUESTED: { label: "보완요청", cls: "badge-red" },
};

function formatClassHoursMap(classHours = {}) {
  const entries = Object.entries(classHours || {}).filter(([, h]) => Number(h) > 0);
  entries.sort(([a], [b]) => a.localeCompare(b, "ko", { numeric: true }));
  return entries.map(([cls, h]) => `${cls}(${h})`).join(", ") || "-";
}

// TimetableWorkflowPanel은 창체 동시/고정 편성, 교과별 시수 취합(상세 검토 포함), 가편성 검토 피드백, 최종 확정 잠금을 관리합니다.
export default function TimetableWorkflowPanel({ serverUrl, user, schoolConfig = null, teachers = [], onRefresh, onNotify }) {
  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const [workflow, setWorkflow] = useState({ phase: "COLLECTING", note: "" });
  const [submissions, setSubmissions] = useState([]);
  const [feedbacks, setFeedbacks] = useState([]);
  const [caSlots, setCaSlots] = useState([]);
  const [expandedSubId, setExpandedSubId] = useState("");
  const [reviewNotes, setReviewNotes] = useState({});

  const defaultDept = user?.subject && user.subject !== "시스템" ? user.subject : "";
  const [deptName, setDeptName] = useState(defaultDept);
  const [gradeScope, setGradeScope] = useState("전학년");
  const [subNote, setSubNote] = useState("");
  const [fbTarget, setFbTarget] = useState("");
  const [fbCat, setFbCat] = useState("기피교시");
  const [fbMsg, setFbMsg] = useState("");

  const teacherNameMap = useMemo(() => {
    const m = {};
    (teachers || []).forEach((t) => { m[t.id] = t.name; });
    return m;
  }, [teachers]);

  const deptSuggestions = useMemo(() => {
    const set = new Set();
    (schoolConfig?.curriculumSubjects || []).forEach((c) => {
      if (c?.group && !c.isNonGraded) set.add(c.group);
      if (c?.subject && !c.isNonGraded) set.add(c.subject);
    });
    return Array.from(set).sort();
  }, [schoolConfig?.curriculumSubjects]);

  const loadAll = async () => {
    try {
      const [wf, subs, fbs, loadData] = await Promise.all([
        apiFetch(serverUrl, "/api/timetable/workflow", user.id),
        apiFetch(serverUrl, "/api/timetable/dept-submissions", user.id),
        apiFetch(serverUrl, "/api/timetable/feedbacks", user.id),
        apiFetch(serverUrl, "/api/timetable/loads", user.id),
      ]);
      setWorkflow(wf || { phase: "COLLECTING" });
      setSubmissions(subs || []);
      setFeedbacks(fbs || []);
      setCaSlots(loadData?.config?.creativeActivities || []);
    } catch (err) {
      onNotify?.("워크플로우 조회 실패", err.message, true);
    }
  };

  useEffect(() => { loadAll(); }, [serverUrl, user?.id]);

  const handlePhaseChange = async (nextPhase) => {
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/workflow/phase", user.id, {
        method: "POST",
        body: JSON.stringify({ phase: nextPhase, note: `${user.name} 단계 전환` }),
      });
      setWorkflow(res);
      onNotify?.("편성 단계 전환 완료", `${PHASES.find((p) => p.key === nextPhase)?.label || nextPhase} 상태로 변경되었습니다.`);
      onRefresh?.();
    } catch (err) {
      onNotify?.("단계 전환 실패", err.message, true);
    }
  };

  const handleDeptSubmit = async (e) => {
    e.preventDefault();
    try {
      await apiFetch(serverUrl, "/api/timetable/dept-submissions", user.id, {
        method: "POST",
        body: JSON.stringify({ department: deptName, gradeScope, note: subNote }),
      });
      setSubNote("");
      onNotify?.("교과 시수표 제출 완료", `${deptName} 교과 시수표 취합 제출이 등록되었습니다.`);
      loadAll();
    } catch (err) {
      onNotify?.("제출 실패", err.message, true);
    }
  };

  const handleReviewSub = async (id, status) => {
    const customNote = String(reviewNotes[id] || "").trim();
    const reviewNote = customNote || (status === "APPROVED" ? "취합 확인 및 마스터 반영" : "시수 배당 보완 요망");
    try {
      const updated = await apiFetch(serverUrl, "/api/timetable/dept-submissions/review", user.id, {
        method: "POST",
        body: JSON.stringify({ id, status, reviewNote }),
      });
      if (status === "APPROVED") {
        onNotify?.(
          "교과 시수표 취합 및 마스터 반영 완료",
          updated?.loads?.length > 0
            ? `${updated.department} ${updated.loadCount}건(${updated.totalHours}시간)이 마스터 시수표에 병합되었습니다.`
            : `${updated.department} 제출 건을 취합 완료 처리했습니다.`
        );
        onRefresh?.();
      } else {
        onNotify?.("보완 요청 완료", `${updated.department} 교과에 보완 사유(${reviewNote})를 전달했습니다.`);
      }
      loadAll();
    } catch (err) {
      onNotify?.("검토 처리 실패", err.message, true);
    }
  };

  const handleFeedbackSubmit = async (e) => {
    e.preventDefault();
    try {
      await apiFetch(serverUrl, "/api/timetable/feedbacks", user.id, {
        method: "POST",
        body: JSON.stringify({ targetRef: fbTarget, category: fbCat, message: fbMsg }),
      });
      setFbMsg("");
      onNotify?.("가편성 피드백 등록", "일과계 검토 목록에 의견이 등록되었습니다.");
      loadAll();
    } catch (err) {
      onNotify?.("피드백 등록 실패", err.message, true);
    }
  };

  const handleResolveFb = async (id) => {
    try {
      await apiFetch(serverUrl, "/api/timetable/feedbacks/resolve", user.id, {
        method: "POST",
        body: JSON.stringify({ id, resolution: "가편성 시간표 반영 완료" }),
      });
      loadAll();
    } catch (err) {
      onNotify?.("완료 처리 실패", err.message, true);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
              <ShieldCheck size={17} color="#3b5bdb" /> 시간표 편성 3단계 상태 관리 & 최종 확정(Lock)
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
              최종 확정 잠금 상태에서는 실수로 인한 정규 시간표 영구 수정을 차단하며, 일회성(특정 주·일자) 결보강·교환만 허용됩니다.
            </div>
          </div>
          {workflow.phase === "LOCKED" && (
            <span className="badge badge-red"><Lock size={12} /> 정규 시간표 잠금 중 ({workflow.lockedBy})</span>
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginTop: 12 }}>
          {PHASES.map((p) => {
            const active = workflow.phase === p.key;
            return (
              <div key={p.key} style={{ padding: 12, borderRadius: 10, border: active ? "2px solid #3b5bdb" : "1px solid #cbd5e1", background: active ? "#edf2ff" : "#fff" }}>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{p.label}</div>
                <div style={{ fontSize: 11.5, color: "#475569", margin: "4px 0 8px" }}>{p.desc}</div>
                {isAdmin && (
                  <button type="button" className={`btn btn-sm ${active ? "btn-primary" : ""}`} disabled={active} onClick={() => handlePhaseChange(p.key)}>
                    {active ? "현재 단계" : "이 단계로 전환"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {isAdmin && (
        <CreativeActivityBatchCard
          serverUrl={serverUrl}
          user={user}
          schoolConfig={schoolConfig}
          teachers={teachers}
          caSlots={caSlots}
          setCaSlots={setCaSlots}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}

      <div className="grid-2">
        <div className="card">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>교과부장 시수표 제출 · 취합 현황 ({submissions.length}건)</h3>
          <datalist id="workflow-dept-options">
            {deptSuggestions.map((d) => <option key={d} value={d} />)}
          </datalist>
          <form onSubmit={handleDeptSubmit} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            <input className="input" list="workflow-dept-options" style={{ width: 108 }} value={deptName} onChange={(e) => setDeptName(e.target.value)} placeholder="교과명 선택·입력" required />
            <input className="input" style={{ width: 82 }} value={gradeScope} onChange={(e) => setGradeScope(e.target.value)} placeholder="대상학년" />
            <input className="input" style={{ flex: 1, minWidth: 120 }} value={subNote} onChange={(e) => setSubNote(e.target.value)} placeholder="특이사항(연강·전용실 등)" />
            <button type="submit" className="btn btn-sm btn-primary"><Send size={12} /> 제출</button>
          </form>

          {submissions.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b", padding: "12px 4px" }}>
              아직 제출된 교과 시수표가 없습니다. 교과부장이 [교과별 시수 배정] 탭에서 배당표를 제출하면 여기에 표시됩니다.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {submissions.map((s) => {
                const stMeta = SUB_STATUS_META[s.status] || { label: s.status || "제출됨", cls: "badge-gray" };
                const isExpanded = expandedSubId === s.id;
                const loads = Array.isArray(s.loads) ? s.loads : [];
                return (
                  <div key={s.id} style={{ padding: "9px 10px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12.5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <div>
                        <b>{s.department}</b> ({s.gradeScope} · {s.submitter}) · <b>{s.totalHours}시수</b>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ marginLeft: 6, padding: "1px 7px", height: 22, fontSize: 11 }}
                          onClick={() => setExpandedSubId(isExpanded ? "" : s.id)}
                        >
                          {isExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                          {loads.length > 0 ? `배당표 ${loads.length}건 보기` : "상세 보기"}
                        </button>
                        <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                          {s.note || "특이사항 없음"}
                          {s.submittedAt ? ` · 제출 ${s.submittedAt.slice(5, 16)}` : ""}
                        </div>
                        {s.reviewNote && (
                          <div style={{ fontSize: 11, color: s.status === "REVISION_REQUESTED" ? "#c92a2a" : "#15803d", marginTop: 2 }}>
                            검토 의견({s.reviewedBy || "수업계"}): {s.reviewNote}
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <span className={`badge ${stMeta.cls}`}>{stMeta.label}</span>
                      </div>
                    </div>

                    {isExpanded && (
                      <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid #e2e8f0" }}>
                        {loads.length === 0 ? (
                          <div style={{ fontSize: 11.5, color: "#64748b" }}>
                            첨부된 상세 배당표 행이 없는 간편 제출 건입니다. (현재 마스터 시수표 기준 {s.totalHours}시수)
                          </div>
                        ) : (
                          <div style={{ maxHeight: 220, overflowY: "auto", marginBottom: 8 }}>
                            <table className="table table-compact" style={{ fontSize: 11.5 }}>
                              <thead>
                                <tr>
                                  <th>교사</th>
                                  <th>학년</th>
                                  <th>과목</th>
                                  <th>학급별 배당 시수</th>
                                  <th>합계</th>
                                  <th>특별실·연강</th>
                                </tr>
                              </thead>
                              <tbody>
                                {loads.map((ld, i) => (
                                  <tr key={ld.id || i}>
                                    <td><b>{teacherNameMap[ld.teacherId] || ld.teacherId}</b></td>
                                    <td>{ld.grade}학년</td>
                                    <td>{ld.subject}</td>
                                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{formatClassHoursMap(ld.classHours)}</td>
                                    <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{ld.totalHours}h</td>
                                    <td style={{ color: "#64748b" }}>
                                      {ld.dedicatedRoom || "일반"}{ld.blockHours > 1 ? ` · ${ld.blockHours}연강` : ""}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {isAdmin && s.status !== "APPROVED" && (
                          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                            <input
                              className="input"
                              style={{ flex: 1, minWidth: 160, padding: "4px 7px", fontSize: 11.5 }}
                              placeholder="검토/보완 의견 (예: 2학년 시수 확인 완료 또는 보완 사유)"
                              value={reviewNotes[s.id] || ""}
                              onChange={(e) => setReviewNotes((prev) => ({ ...prev, [s.id]: e.target.value }))}
                            />
                            <button type="button" className="btn btn-sm btn-green" onClick={() => handleReviewSub(s.id, "APPROVED")}>
                              취합 확인 · 마스터 반영
                            </button>
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => handleReviewSub(s.id, "REVISION_REQUESTED")}>
                              보완 요청
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>
            <MessageSquarePlus size={15} style={{ verticalAlign: "middle" }} /> 가편성 시간표 검토 피드백 ({feedbacks.length}건)
          </h3>
          <form onSubmit={handleFeedbackSubmit} style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <input className="input" style={{ width: 130 }} value={fbTarget} onChange={(e) => setFbTarget(e.target.value)} placeholder="대상 (예: 2-3 수4)" />
              <select className="select" style={{ width: 110 }} value={fbCat} onChange={(e) => setFbCat(e.target.value)}>
                <option value="기피교시">기피교시</option>
                <option value="연강">연강 조정</option>
                <option value="특별실">특별실</option>
                <option value="기타">기타</option>
              </select>
              <input className="input" style={{ flex: 1 }} value={fbMsg} onChange={(e) => setFbMsg(e.target.value)} placeholder="조정 요청 내용" required />
              <button type="submit" className="btn btn-sm btn-primary">등록</button>
            </div>
          </form>
          {feedbacks.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b", padding: "12px 4px" }}>
              등록된 가편성 검토 피드백이 아직 없습니다.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {feedbacks.map((f) => (
                <div key={f.id} style={{ padding: "8px 10px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12.5, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <div>
                    <span className="badge badge-gray" style={{ marginRight: 5 }}>{f.category}</span>
                    <b>{f.authorName}</b> ({f.targetRef || "전체"}): {f.message}
                  </div>
                  <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    <span className={`badge ${f.status === "RESOLVED" ? "badge-green" : "badge-amber"}`}>{f.status === "RESOLVED" ? "반영완료" : "검토중"}</span>
                    {isAdmin && f.status !== "RESOLVED" && (
                      <button type="button" className="btn btn-sm btn-green" onClick={() => handleResolveFb(f.id)}>완료</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
