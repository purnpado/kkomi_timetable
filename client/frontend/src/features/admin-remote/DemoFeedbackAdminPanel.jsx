import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquareText, RefreshCw, Send, Settings2, Trash2 } from "lucide-react";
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

// DemoFeedbackAdminPanel은 절대관리자 전용 체험 피드백함 및 텔레그램 봇 실시간 알림 설정 패널입니다.
export default function DemoFeedbackAdminPanel({ serverUrl, user, onNotify }) {
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ TOTAL: 0, NEW: 0, REVIEWING: 0, DONE: 0 });
  const [config, setConfig] = useState({
    telegramEnabled: false,
    telegramChatId: "",
    hasTelegramToken: false,
    tokenSource: "",
  });
  const [tgOpen, setTgOpen] = useState(false);
  const [botTokenInput, setBotTokenInput] = useState("");
  const [chatIdInput, setChatIdInput] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);
  const [testingTg, setTestingTg] = useState(false);
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [noteDrafts, setNoteDrafts] = useState({});
  const [loading, setLoading] = useState(false);

  const loadFeedbacks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(serverUrl, "/api/demo-feedback", user.id);
      const list = res.items || [];
      const cfg = res.config || { telegramEnabled: false, telegramChatId: "", hasTelegramToken: false, tokenSource: "" };
      setItems(list);
      setCounts(res.counts || { TOTAL: list.length, NEW: 0, REVIEWING: 0, DONE: 0 });
      setConfig(cfg);
      setChatIdInput(cfg.telegramChatId || "");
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

  const saveTelegramConfig = async (overrides = {}) => {
    setSavingCfg(true);
    try {
      const payload = {
        telegramEnabled: overrides.telegramEnabled ?? config.telegramEnabled,
        telegramChatId: overrides.telegramChatId ?? chatIdInput,
        telegramBotToken: overrides.telegramBotToken ?? botTokenInput,
        clearBotToken: Boolean(overrides.clearBotToken),
      };
      const saved = await apiFetch(serverUrl, "/api/demo-feedback/config", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setConfig(saved);
      setBotTokenInput("");
      setChatIdInput(saved.telegramChatId || "");
      onNotify?.(
        "텔레그램 알림 설정 저장",
        saved.telegramEnabled ? "새 피드백이 접수되면 텔레그램으로 즉시 전달됩니다." : "텔레그램 실시간 전달을 껐습니다."
      );
    } catch (err) {
      onNotify?.("설정 저장 실패", err.message, true);
    } finally {
      setSavingCfg(false);
    }
  };

  const handleTestTelegram = async () => {
    setTestingTg(true);
    try {
      await apiFetch(serverUrl, "/api/demo-feedback/telegram-test", user.id, { method: "POST" });
      onNotify?.("텔레그램 테스트 발송 성공", "지정된 텔레그램 채팅방으로 테스트 메시지를 전송했습니다.");
    } catch (err) {
      onNotify?.("텔레그램 테스트 실패", err.message, true);
    } finally {
      setTestingTg(false);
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
  const tgConnected = config.hasTelegramToken && Boolean(config.telegramChatId);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="card" style={{ padding: "14px 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
                <MessageSquareText size={16} color="#3b5bdb" /> 체험 사이트 피드백함
              </h3>
              <span className={`badge ${tgConnected ? "badge-green" : "badge-amber"}`}>
                {tgConnected
                  ? `텔레그램 연결됨 (${config.tokenSource === "env" ? "환경변수" : "저장됨"})`
                  : "텔레그램 미설정"}
              </span>
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              스냅샷 복원·초기화 시에도 피드백은 영구 보존되며, 접수 즉시 텔레그램으로 전달할 수 있습니다.
            </div>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <label
              style={{
                display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700,
                padding: "4px 10px", borderRadius: 999, cursor: "pointer",
                background: config.telegramEnabled ? "#ebfbee" : "#f1f5f9",
                border: `1px solid ${config.telegramEnabled ? "#8ce99a" : "#cbd5e1"}`,
              }}
            >
              <input
                type="checkbox"
                checked={Boolean(config.telegramEnabled)}
                disabled={savingCfg}
                onChange={(e) => saveTelegramConfig({ telegramEnabled: e.target.checked })}
              />
              텔레그램 실시간 전달
            </label>
            <button
              type="button"
              className="btn btn-sm"
              style={tgOpen ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
              onClick={() => setTgOpen((v) => !v)}
            >
              <Settings2 size={13} /> 텔레그램 설정
            </button>
            <button type="button" className="btn btn-sm" onClick={loadFeedbacks} disabled={loading}>
              <RefreshCw size={13} /> 새로고침
            </button>
          </div>
        </div>

        {tgOpen && (
          <div className="surface-flat" style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                className="input"
                type="password"
                style={{ flex: 1, minWidth: 220, padding: "6px 8px", fontSize: 12.5 }}
                placeholder={config.hasTelegramToken ? "봇 토큰 저장됨 (변경 시에만 새 토큰 입력)" : "텔레그램 봇 토큰 (BotFather 발급)"}
                value={botTokenInput}
                onChange={(e) => setBotTokenInput(e.target.value)}
              />
              <input
                className="input"
                style={{ width: 190, padding: "6px 8px", fontSize: 12.5 }}
                placeholder="수신 채팅 ID (예: 123456789)"
                value={chatIdInput}
                onChange={(e) => setChatIdInput(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={savingCfg}
                onClick={() => saveTelegramConfig()}
              >
                설정 저장
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={testingTg || !tgConnected}
                onClick={handleTestTelegram}
              >
                <Send size={12} /> {testingTg ? "발송 중..." : "테스트 발송"}
              </button>
            </div>
            <div style={{ fontSize: 11.5, color: "#64748b" }}>
              서버 환경변수(<code>KKOMI_TELEGRAM_BOT_TOKEN</code>, <code>KKOMI_TELEGRAM_CHAT_ID</code>)로도 자동 연동되며, 저장된 토큰 원문은 화면에 다시 표시되지 않습니다.
            </div>
          </div>
        )}

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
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
                  {it.telegramSent && (
                    <span className="badge badge-green"><CheckCircle2 size={11} /> 텔레그램 전달됨</span>
                  )}
                  {!it.telegramSent && it.telegramError && (
                    <span className="badge badge-red" title={it.telegramError}>텔레그램 전송 실패</span>
                  )}
                  <span style={{ fontSize: 12, color: "#475569" }}>
                    <b>{it.nickname || it.actorName || "익명 체험자"}</b>
                    {it.contact ? ` · ${it.contact}` : ""} · {it.createdAt}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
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
                  placeholder="관리자 처리 메모 입력 (예: 다음 버전 반영 예정)"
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
