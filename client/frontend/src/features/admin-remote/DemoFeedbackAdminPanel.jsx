import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink, MessageSquareText, RefreshCw, Trash2 } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

const CAT_BADGE = {
  BUG: { label: "오류 제보", cls: "badge-red" },
  FEATURE: { label: "기능 제안", cls: "badge-blue" },
  PRAISE: { label: "사용 소감", cls: "badge-green" },
  ETC: { label: "기타 의견", cls: "badge-gray" },
};

const STATUS_LABEL = {
  NEW: "신규 접수",
  REVIEWING: "검토 중",
  DONE: "반영 완료",
};

const LEVEL_LABEL = {
  MIDDLE: "중학교",
  HIGH: "고등학교",
  OTHER: "기타",
};

// DemoFeedbackAdminPanel은 절대관리자 전용 체험 피드백함 및 Gitea 이슈 자동 등록 설정 패널입니다.
export default function DemoFeedbackAdminPanel({ serverUrl, user, onNotify }) {
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ TOTAL: 0, NEW: 0, REVIEWING: 0, DONE: 0 });
  const [config, setConfig] = useState({ giteaIssueAutoCreate: false });
  const [hasGiteaToken, setHasGiteaToken] = useState(false);
  const [giteaRepo, setGiteaRepo] = useState("");
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [noteDrafts, setNoteDrafts] = useState({});
  const [loading, setLoading] = useState(false);

  const loadFeedbacks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(serverUrl, "/api/demo-feedback", user.id);
      const list = res.items || [];
      setItems(list);
      setCounts(res.counts || { TOTAL: list.length, NEW: 0, REVIEWING: 0, DONE: 0 });
      setConfig(res.config || { giteaIssueAutoCreate: false });
      setHasGiteaToken(Boolean(res.hasGiteaToken));
      setGiteaRepo(res.giteaRepo || "");
      const drafts = {};
      list.forEach((it) => { drafts[it.id] = it.adminNote || ""; });
      setNoteDrafts(drafts);
    } catch (err) {
      onNotify?.("피드백함 조회 실패", err.message, true);
    } finally {
      setLoading(false);
    }
  }, [serverUrl, user?.id, onNotify]);

  useEffect(() => {
    loadFeedbacks();
  }, [loadFeedbacks]);

  const toggleGiteaAutoIssue = async (checked) => {
    try {
      const saved = await apiFetch(serverUrl, "/api/demo-feedback/config", user.id, {
        method: "POST",
        body: JSON.stringify({ giteaIssueAutoCreate: checked }),
      });
      setConfig(saved);
      onNotify?.("피드백 연동 설정 저장", checked ? "새 피드백 접수 시 Gitea 이슈가 자동 등록됩니다." : "Gitea 이슈 자동 등록을 껐습니다.");
    } catch (err) {
      onNotify?.("설정 저장 실패", err.message, true);
    }
  };

  const handleUpdateItem = async (id, status, adminNote) => {
    try {
      await apiFetch(serverUrl, "/api/demo-feedback", user.id, {
        method: "PATCH",
        body: JSON.stringify({ id, status, adminNote }),
      });
      onNotify?.("피드백 상태 저장", "처리 상태와 메모가 저장되었습니다.");
      loadFeedbacks();
    } catch (err) {
      onNotify?.("상태 저장 실패", err.message, true);
    }
  };

  const handleDeleteItem = async (id) => {
    try {
      await apiFetch(serverUrl, `/api/demo-feedback?id=${encodeURIComponent(id)}`, user.id, {
        method: "DELETE",
      });
      onNotify?.("피드백 삭제 완료", "선택한 피드백 항목이 삭제되었습니다.");
      loadFeedbacks();
    } catch (err) {
      onNotify?.("삭제 실패", err.message, true);
    }
  };

  const visibleItems = filterStatus === "ALL" ? items : items.filter((it) => it.status === filterStatus);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
              <MessageSquareText size={16} color="#3b5bdb" /> 체험 사이트 피드백함 (스냅샷 복원 시 영구 보존)
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              기준 스냅샷 복원이나 체험 데이터 초기화를 실행해도 접수된 피드백은 삭제되지 않고 안전하게 보관됩니다.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                fontWeight: 700,
                padding: "4px 10px",
                borderRadius: 999,
                background: config.giteaIssueAutoCreate ? "#ebfbee" : "#f1f5f9",
                border: `1px solid ${config.giteaIssueAutoCreate ? "#8ce99a" : "#cbd5e1"}`,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={Boolean(config.giteaIssueAutoCreate)}
                onChange={(e) => toggleGiteaAutoIssue(e.target.checked)}
              />
              Gitea 이슈 자동 등록
            </label>
            <span className={`badge ${hasGiteaToken ? "badge-green" : "badge-amber"}`}>
              {hasGiteaToken ? `Gitea 토큰 연결됨 (${giteaRepo})` : "Gitea 토큰 미설정 (업데이트 탭에서 등록)"}
            </span>
            <button type="button" className="btn btn-sm" onClick={loadFeedbacks} disabled={loading}>
              <RefreshCw size={13} /> 새로고침
            </button>
          </div>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 12 }}>
          {[
            { id: "ALL", label: `전체 ${counts.TOTAL || 0}` },
            { id: "NEW", label: `신규 접수 ${counts.NEW || 0}` },
            { id: "REVIEWING", label: `검토 중 ${counts.REVIEWING || 0}` },
            { id: "DONE", label: `반영 완료 ${counts.DONE || 0}` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className={`btn btn-sm ${filterStatus === f.id ? "btn-primary" : ""}`}
              onClick={() => setFilterStatus(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {visibleItems.length === 0 ? (
        <div className="card" style={{ textAlign: "center", color: "#64748b", padding: 28 }}>
          접수된 체험 피드백이 없습니다.
        </div>
      ) : (
        visibleItems.map((it) => {
          const cat = CAT_BADGE[it.category] || CAT_BADGE.ETC;
          return (
            <div key={it.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span className={`badge ${cat.cls}`}>{cat.label}</span>
                  <span className="badge badge-gray">{it.pageLabel || it.pageTab || "일반"}</span>
                  {it.schoolLevel && <span className="badge badge-gray">{LEVEL_LABEL[it.schoolLevel] || it.schoolLevel}</span>}
                  {it.appVersion && <span className="badge badge-blue">v{it.appVersion}</span>}
                  <span style={{ fontSize: 12, color: "#475569" }}>
                    <b>{it.nickname || it.actorName || "익명 체험자"}</b>
                    {it.contact ? ` · ${it.contact}` : ""} · {it.createdAt}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {it.giteaIssueUrl && (
                    <a href={it.giteaIssueUrl} target="_blank" rel="noreferrer" className="btn btn-sm">
                      <ExternalLink size={12} /> Gitea 이슈
                    </a>
                  )}
                  <select
                    className="select"
                    style={{ width: 106, padding: "3px 6px", fontSize: 12 }}
                    value={it.status || "NEW"}
                    onChange={(e) => handleUpdateItem(it.id, e.target.value, noteDrafts[it.id] ?? it.adminNote ?? "")}
                  >
                    {Object.entries(STATUS_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => handleDeleteItem(it.id)} aria-label="삭제">
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.55, color: "#0f172a", background: "#f8fafc", padding: "10px 12px", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                {it.message}
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  className="input"
                  style={{ flex: 1, fontSize: 12.5, padding: "5px 8px" }}
                  placeholder="관리자 처리 메모 입력 (예: v0.2.1-rc.7 반영 예정)"
                  value={noteDrafts[it.id] ?? ""}
                  onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => handleUpdateItem(it.id, it.status || "NEW", noteDrafts[it.id] ?? "")}
                >
                  메모 저장
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
