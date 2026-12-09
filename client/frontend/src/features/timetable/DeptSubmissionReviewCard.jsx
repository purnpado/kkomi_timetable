import React, { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ClipboardList, Send } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";

const SUB_STATUS_META = {
  SUBMITTED: { label: "제출됨", cls: "badge-amber" },
  APPROVED: { label: "취합완료", cls: "badge-green" },
  REVISION_REQUESTED: { label: "보완요청", cls: "badge-red" },
};

// DeptSubmissionReviewCard는 교과부장 시수표 제출·취합 현황을 깔끔한 카드 그리드로 표시하고,
// 과목 카드를 클릭하면 해당 교과의 반 배정표 화면으로 바로 이동할 수 있게 합니다.
export default function DeptSubmissionReviewCard({
  serverUrl,
  user,
  schoolConfig = null,
  submissions = [],
  onOpenSubjectBoard = null,
  onReload,
  onRefresh,
  onNotify,
}) {
  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const defaultDept = user?.subject && user.subject !== "시스템" ? user.subject : "";
  const [deptName, setDeptName] = useState(defaultDept);
  const [gradeScope, setGradeScope] = useState("전학년");
  const [subNote, setSubNote] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [reviewNotes, setReviewNotes] = useState({});

  const deptSuggestions = useMemo(() => {
    const set = new Set();
    (schoolConfig?.curriculumSubjects || []).forEach((c) => {
      if (c?.group && !c.isNonGraded) set.add(c.group);
      if (c?.subject && !c.isNonGraded) set.add(c.subject);
    });
    return Array.from(set).sort();
  }, [schoolConfig?.curriculumSubjects]);

  const counts = useMemo(() => {
    const list = submissions || [];
    return {
      all: list.length,
      pending: list.filter((s) => s.status !== "APPROVED").length,
      approved: list.filter((s) => s.status === "APPROVED").length,
    };
  }, [submissions]);

  const filtered = useMemo(() => {
    const list = submissions || [];
    if (statusFilter === "PENDING") return list.filter((s) => s.status !== "APPROVED");
    if (statusFilter === "APPROVED") return list.filter((s) => s.status === "APPROVED");
    return list;
  }, [submissions, statusFilter]);

  const handleDeptSubmit = async (e) => {
    e.preventDefault();
    try {
      await apiFetch(serverUrl, "/api/timetable/dept-submissions", user.id, {
        method: "POST",
        body: JSON.stringify({ department: deptName, gradeScope, note: subNote }),
      });
      setSubNote("");
      onNotify?.("교과 시수표 제출 완료", `${deptName} 교과 시수표 취합 제출이 등록되었습니다.`);
      onReload?.();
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
      onReload?.();
    } catch (err) {
      onNotify?.("검토 처리 실패", err.message, true);
    }
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
            <ClipboardList size={16} color="#cc4a1b" /> 교과부장 시수표 제출 · 취합 현황
          </h3>
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>전체 {counts.all}건</span>
          {counts.pending > 0 && (
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>미확인 {counts.pending}건</span>
          )}
          <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>취합완료 {counts.approved}건</span>
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          {[
            { key: "ALL", label: "전체" },
            { key: "PENDING", label: `미확인 (${counts.pending})` },
            { key: "APPROVED", label: `완료 (${counts.approved})` },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              className={`btn btn-sm ${statusFilter === f.key ? "btn-primary" : ""}`}
              onClick={() => setStatusFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <datalist id="workflow-dept-options">
        {deptSuggestions.map((d) => <option key={d} value={d} />)}
      </datalist>
      <form onSubmit={handleDeptSubmit} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <input className="input" list="workflow-dept-options" style={{ width: 120 }} value={deptName} onChange={(e) => setDeptName(e.target.value)} placeholder="교과명 선택·입력" required />
        <input className="input" style={{ width: 88 }} value={gradeScope} onChange={(e) => setGradeScope(e.target.value)} placeholder="대상학년" />
        <input className="input" style={{ flex: 1, minWidth: 160 }} value={subNote} onChange={(e) => setSubNote(e.target.value)} placeholder="특이사항(연강·전용실·교과 협의 메모 등)" />
        <button type="submit" className="btn btn-sm btn-primary"><Send size={12} /> 간편 제출</button>
      </form>

      {filtered.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b", padding: "14px 6px", textAlign: "center", background: "#f8fafc", borderRadius: 10 }}>
          표시할 교과 시수표 제출 내역이 없습니다. 교과부장이 [② 교과별 배정·제출]에서 배당표를 제출하면 여기에 표시됩니다.
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))", gap: 10 }}>
          {filtered.map((s) => {
            const stMeta = SUB_STATUS_META[s.status] || { label: s.status || "제출됨", cls: "badge-gray" };
            const loadCount = Array.isArray(s.loads) ? s.loads.length : Number(s.loadCount || 0);
            return (
              <div
                key={s.id}
                style={{
                  padding: "12px 13px",
                  background: s.status === "APPROVED" ? "#f8fafc" : "#fffcf5",
                  border: s.status === "REVISION_REQUESTED" ? "1.5px solid #fca5a5" : "1px solid #e2e8f0",
                  borderRadius: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      {onOpenSubjectBoard ? (
                        <button
                          type="button"
                          onClick={() => onOpenSubjectBoard(s.department)}
                          style={{
                            border: "none",
                            background: "none",
                            padding: 0,
                            cursor: "pointer",
                            fontWeight: 800,
                            fontSize: 14.5,
                            color: "#1e3a8a",
                            textDecoration: "underline",
                            textUnderlineOffset: 3,
                          }}
                          title={`${s.department} 반 배정표 화면으로 바로 이동`}
                        >
                          {s.department}
                        </button>
                      ) : (
                        <b style={{ fontSize: 14.5 }}>{s.department}</b>
                      )}
                      <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>{s.totalHours}시수</span>
                      {loadCount > 0 && <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>{loadCount}건</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 3 }}>
                      {s.gradeScope} · 제출 {s.submitter}{s.submittedAt ? ` · ${s.submittedAt.slice(5, 16)}` : ""}
                    </div>
                  </div>
                  <span className={`badge ${stMeta.cls}`} style={{ flexShrink: 0 }}>{stMeta.label}</span>
                </div>

                <div style={{ fontSize: 12, color: "#334155", lineHeight: 1.4 }}>
                  {s.note || "특이사항 없음"}
                </div>

                {s.reviewNote && (
                  <div style={{ fontSize: 11.5, color: s.status === "REVISION_REQUESTED" ? "#c92a2a" : "#15803d", fontWeight: 600 }}>
                    검토({s.reviewedBy || "수업계"}): {s.reviewNote}
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: "auto", paddingTop: 4, borderTop: "1px dashed #e2e8f0" }}>
                  {onOpenSubjectBoard ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onOpenSubjectBoard(s.department)}
                    >
                      반 배정표 열기 <ArrowRight size={12} />
                    </button>
                  ) : <span />}

                  {isAdmin && s.status !== "APPROVED" && (
                    <div style={{ display: "flex", gap: 4, alignItems: "center", flex: 1, justifyContent: "flex-end", flexWrap: "wrap" }}>
                      <input
                        className="input"
                        style={{ flex: 1, minWidth: 110, maxWidth: 180, padding: "3px 7px", fontSize: 11.5 }}
                        placeholder="검토/보완 의견"
                        value={reviewNotes[s.id] || ""}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [s.id]: e.target.value }))}
                      />
                      <button type="button" className="btn btn-sm btn-green" onClick={() => handleReviewSub(s.id, "APPROVED")}>
                        <CheckCircle2 size={12} /> 취합
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => handleReviewSub(s.id, "REVISION_REQUESTED")}>
                        보완
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
