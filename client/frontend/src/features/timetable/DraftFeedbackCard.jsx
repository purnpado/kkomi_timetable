import React, { useEffect, useState } from "react";
import { MessageSquarePlus } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";

// DraftFeedbackCard는 가편성 시간표에 대한 교사들의 조정 요청(기피교시·연강·특별실 등)을 수집·처리합니다.
export default function DraftFeedbackCard({ serverUrl, user, onNotify }) {
  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const [feedbacks, setFeedbacks] = useState([]);
  const [fbTarget, setFbTarget] = useState("");
  const [fbCat, setFbCat] = useState("기피교시");
  const [fbMsg, setFbMsg] = useState("");

  const loadFeedbacks = async () => {
    try {
      const list = await apiFetch(serverUrl, "/api/timetable/feedbacks", user.id);
      setFeedbacks(Array.isArray(list) ? list : []);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    if (serverUrl && user?.id) loadFeedbacks();
  }, [serverUrl, user?.id]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await apiFetch(serverUrl, "/api/timetable/feedbacks", user.id, {
        method: "POST",
        body: JSON.stringify({ targetRef: fbTarget, category: fbCat, message: fbMsg }),
      });
      setFbMsg("");
      onNotify?.("가편성 피드백 등록", "일과계 검토 목록에 의견이 등록되었습니다.");
      loadFeedbacks();
    } catch (err) {
      onNotify?.("피드백 등록 실패", err.message, true);
    }
  };

  const handleResolve = async (id) => {
    try {
      await apiFetch(serverUrl, "/api/timetable/feedbacks/resolve", user.id, {
        method: "POST",
        body: JSON.stringify({ id, resolution: "가편성 시간표 반영 완료" }),
      });
      loadFeedbacks();
    } catch (err) {
      onNotify?.("완료 처리 실패", err.message, true);
    }
  };

  const openCount = feedbacks.filter((f) => f.status !== "RESOLVED").length;

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
          <MessageSquarePlus size={15} color="#3b5bdb" /> 가편성 시간표 검토 피드백
        </h3>
        <div style={{ display: "flex", gap: 6 }}>
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>전체 {feedbacks.length}건</span>
          {openCount > 0 && <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>미반영 {openCount}건</span>}
        </div>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        <input className="input" style={{ width: 130 }} value={fbTarget} onChange={(e) => setFbTarget(e.target.value)} placeholder="대상 (예: 2-3 수4)" />
        <select className="select" style={{ width: 112 }} value={fbCat} onChange={(e) => setFbCat(e.target.value)}>
          <option value="기피교시">기피교시</option>
          <option value="연강">연강 조정</option>
          <option value="특별실">특별실</option>
          <option value="기타">기타</option>
        </select>
        <input className="input" style={{ flex: 1, minWidth: 160 }} value={fbMsg} onChange={(e) => setFbMsg(e.target.value)} placeholder="조정 요청 내용" required />
        <button type="submit" className="btn btn-sm btn-primary">등록</button>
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
              <div style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
                <span className={`badge ${f.status === "RESOLVED" ? "badge-green" : "badge-amber"}`}>{f.status === "RESOLVED" ? "반영완료" : "검토중"}</span>
                {isAdmin && f.status !== "RESOLVED" && (
                  <button type="button" className="btn btn-sm btn-green" onClick={() => handleResolve(f.id)}>완료</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
