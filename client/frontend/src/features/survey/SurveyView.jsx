import React, { useEffect, useMemo, useState } from "react";
import { BarChart3, CheckCircle2, ClipboardCheck, Edit3, Eye, Lock, PlusCircle, Trash2, Users } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import SurveyBuilderModal from "./SurveyBuilderModal";
import SurveyRespondModal from "./SurveyRespondModal";
import SurveyStatsModal from "./SurveyStatsModal";

// SurveyView는 전 교직원(일반교사 포함)이 설문을 만들고 응답·통계·엑셀 출력을 수행하는 교직원 설문조사 화면입니다.
export default function SurveyView({ serverUrl, user, schoolConfig, onNotify }) {
  const [surveys, setSurveys] = useState([]);
  const [filter, setFilter] = useState("OPEN"); // OPEN | CLOSED | MINE
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingSurvey, setEditingSurvey] = useState(null);
  const [respondTarget, setRespondTarget] = useState(null);
  const [previewTarget, setPreviewTarget] = useState(null);
  const [statsSurveyId, setStatsSurveyId] = useState("");
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const loadSurveys = async () => {
    if (!serverUrl || !user?.id) return;
    try {
      const list = await apiFetch(serverUrl, "/api/surveys", user.id);
      setSurveys(Array.isArray(list) ? list : []);
    } catch (err) {
      onNotify?.("설문 목록 조회 실패", err.message, true);
    }
  };

  useEffect(() => {
    loadSurveys();
  }, [serverUrl, user?.id]);

  const departments = useMemo(
    () => (schoolConfig?.departments || []).map((d) => String(d || "").trim()).filter(Boolean),
    [schoolConfig?.departments]
  );

  const filtered = useMemo(() => {
    if (filter === "OPEN") return surveys.filter((s) => !s.effectiveClosed);
    if (filter === "CLOSED") return surveys.filter((s) => s.effectiveClosed);
    return surveys.filter((s) => s.creatorId === user?.id);
  }, [surveys, filter, user?.id]);

  const counts = useMemo(() => ({
    open: surveys.filter((s) => !s.effectiveClosed).length,
    unanswered: surveys.filter((s) => !s.effectiveClosed && !s.respondedByMe).length,
    closed: surveys.filter((s) => s.effectiveClosed).length,
    mine: surveys.filter((s) => s.creatorId === user?.id).length,
  }), [surveys, user?.id]);

  const handleToggleStatus = async (sv) => {
    const next = sv.effectiveClosed ? "OPEN" : "CLOSED";
    try {
      await apiFetch(serverUrl, "/api/surveys/status", user.id, {
        method: "POST",
        body: JSON.stringify({ id: sv.id, status: next }),
      });
      onNotify?.(next === "CLOSED" ? "설문 마감 완료" : "설문 재개 완료", `'${sv.title}' 상태가 변경되었습니다.`);
      loadSurveys();
    } catch (err) {
      onNotify?.("상태 변경 실패", err.message, true);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(serverUrl, `/api/surveys?id=${encodeURIComponent(deleteTarget.id)}`, user.id, { method: "DELETE" });
      onNotify?.("설문 삭제 완료", `'${deleteTarget.title}' 설문이 삭제되었습니다.`);
      setDeleteTarget(null);
      loadSurveys();
    } catch (err) {
      onNotify?.("설문 삭제 실패", err.message, true);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="toolbar-strip no-print">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", gap: 4 }}>
            <button type="button" className={`btn btn-sm ${filter === "OPEN" ? "btn-primary" : ""}`} onClick={() => setFilter("OPEN")}>
              진행 중 ({counts.open})
            </button>
            <button type="button" className={`btn btn-sm ${filter === "CLOSED" ? "btn-primary" : ""}`} onClick={() => setFilter("CLOSED")}>
              마감됨 ({counts.closed})
            </button>
            <button type="button" className={`btn btn-sm ${filter === "MINE" ? "btn-primary" : ""}`} onClick={() => setFilter("MINE")}>
              내가 만든 설문 ({counts.mine})
            </button>
          </div>
          {counts.unanswered > 0 && (
            <span className="badge badge-amber">미참여 설문 {counts.unanswered}건</span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => { setEditingSurvey(null); setBuilderOpen(true); }}
        >
          <PlusCircle size={14} /> 새 설문 만들기
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="card" style={{ padding: 32, textAlign: "center", color: "#64748b" }}>
          <ClipboardCheck size={28} style={{ opacity: 0.45, marginBottom: 8 }} />
          <div style={{ fontWeight: 700, fontSize: 14 }}>표시할 교직원 설문조사가 없습니다.</div>
          <div style={{ fontSize: 12.5, marginTop: 4 }}>우측 상단 [새 설문 만들기] 버튼으로 일반 교사 누구나 간편하게 설문을 시작할 수 있습니다.</div>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 12 }}>
          {filtered.map((sv) => {
            const pct = sv.targetCount > 0 ? Math.round((sv.responseCount / sv.targetCount) * 100) : 0;
            return (
              <div key={sv.id} className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                    <span className={`badge ${sv.effectiveClosed ? "badge-gray" : "badge-green"}`}>
                      {sv.effectiveClosed ? "마감됨" : "진행 중"}
                    </span>
                    <span className={`badge ${sv.anonymous ? "badge-blue" : "badge-amber"}`}>
                      {sv.anonymous ? <><Lock size={10} /> 익명</> : "기명"}
                    </span>
                    {sv.respondedByMe && (
                      <span className="badge badge-green"><CheckCircle2 size={10} /> 참여 완료</span>
                    )}
                  </div>
                  <span style={{ fontSize: 11, color: "#64748b" }}>{sv.questions?.length || 0}문항</span>
                </div>

                <div>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>{sv.title}</h3>
                  {sv.description && (
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 4, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {sv.description}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#475569" }}>
                    <span><Users size={11} style={{ verticalAlign: "middle" }} /> 응답 {sv.responseCount}/{sv.targetCount}명 ({pct}%)</span>
                    <span>작성: {sv.creatorName}{sv.deadline ? ` · ~${sv.deadline}` : ""}</span>
                  </div>
                  <div style={{ height: 6, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                    <div style={{ width: `${Math.min(100, pct)}%`, height: "100%", background: sv.effectiveClosed ? "#94a3b8" : "#2563eb" }} />
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto" }}>
                  {!sv.effectiveClosed && (!sv.respondedByMe || (!sv.anonymous && sv.allowEdit)) && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => setRespondTarget(sv)}>
                      <ClipboardCheck size={12} /> {sv.respondedByMe ? "응답 수정" : "설문 참여하기"}
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => setPreviewTarget(sv)}>
                    <Eye size={12} /> 미리보기
                  </button>
                  {sv.canViewStats && (
                    <button type="button" className="btn btn-sm" onClick={() => setStatsSurveyId(sv.id)}>
                      <BarChart3 size={12} /> 결과·통계
                    </button>
                  )}
                  {sv.canManage && (
                    <>
                      <button type="button" className="btn btn-sm" onClick={() => { setEditingSurvey(sv); setBuilderOpen(true); }}>
                        <Edit3 size={12} /> 수정
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => handleToggleStatus(sv)}>
                        {sv.effectiveClosed ? "재개" : "마감"}
                      </button>
                      <button type="button" className="btn btn-sm" style={{ color: "#e11d48" }} onClick={() => setDeleteTarget(sv)}>
                        <Trash2 size={12} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SurveyBuilderModal
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        serverUrl={serverUrl}
        user={user}
        editingSurvey={editingSurvey}
        departments={departments}
        onSaved={loadSurveys}
        onNotify={onNotify}
      />
      <SurveyRespondModal
        open={Boolean(respondTarget)}
        onOpenChange={(o) => { if (!o) setRespondTarget(null); }}
        serverUrl={serverUrl}
        user={user}
        survey={respondTarget}
        onSubmitted={loadSurveys}
        onNotify={onNotify}
      />
      <SurveyRespondModal
        open={Boolean(previewTarget)}
        onOpenChange={(o) => { if (!o) setPreviewTarget(null); }}
        serverUrl={serverUrl}
        user={user}
        survey={previewTarget}
        previewMode
        onNotify={onNotify}
      />
      <SurveyStatsModal
        open={Boolean(statsSurveyId)}
        onOpenChange={(o) => { if (!o) setStatsSurveyId(""); }}
        serverUrl={serverUrl}
        user={user}
        surveyId={statsSurveyId}
        onNotify={onNotify}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="설문조사 삭제"
        description={deleteTarget ? `'${deleteTarget.title}' 설문과 모든 응답 기록을 삭제하시겠습니까?` : ""}
        confirmLabel="삭제"
        danger
        busy={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
