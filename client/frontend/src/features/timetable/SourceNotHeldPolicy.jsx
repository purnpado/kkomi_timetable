import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Eye, History, RefreshCw, Save, SlidersHorizontal } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { countReasonChars, MAX_NOT_HELD_REASON_LEN } from "./makeupNotHeldUtils";
import {
  classifyImpactWarningMeta,
  formatSignedDelta,
  formatSourceNotHeldPolicyError,
  getSourceNotHeldModeMeta,
  getSourceNotHeldSkipMeta,
  normalizeSourceNotHeldMode,
  SOURCE_NOT_HELD_MODE_META,
  SOURCE_NOT_HELD_POLICY_REASON_CHIPS,
  summarizeImpactDebtWarnings,
  validateSourceNotHeldPolicySave,
} from "./sourceNotHeldPolicyUtils";

const MODE_OPTIONS = Object.values(SOURCE_NOT_HELD_MODE_META);

// SourceNotHeldPolicy는 일과계 전용으로 원수업 미실시 확인의 학기 원장 반영 기준을
// 영향 미리보기(GET)·사유 입력·409 충돌 복구·변경 이력 조회와 함께 안전하게 변경합니다.
export default function SourceNotHeldPolicy({
  serverUrl,
  user,
  mode,
  teachersMap = {},
  ledgerSummary = null,
  onChanged,
  onConflictRefresh,
  onNotify,
}) {
  const current = normalizeSourceNotHeldMode(mode);
  const currentMeta = getSourceNotHeldModeMeta(current);

  const [selected, setSelected] = useState(current);
  const [impact, setImpact] = useState(null);
  const [history, setHistory] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [reason, setReason] = useState("");
  const [errorInfo, setErrorInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  // 서버에서 현재 기준이 로드되거나 외부 변경으로 바뀌면 선택값과 기존 미리보기를 동기화합니다.
  useEffect(() => {
    setSelected(current);
    setImpact(null);
    setErrorInfo(null);
  }, [current]);

  const selectedMeta = getSourceNotHeldModeMeta(selected);
  const charCount = countReasonChars(reason);
  const charOver = charCount > MAX_NOT_HELD_REASON_LEN;

  const saveValidation = useMemo(
    () => validateSourceNotHeldPolicySave({ currentMode: current, selectedMode: selected, impact, reason }),
    [current, selected, impact, reason]
  );

  const previewWarnings = useMemo(() => {
    if (!impact) return [];
    const list = [
      {
        badge: "소급 적용",
        tone: "amber",
        message: "변경 시 이미 기록된 원수업 미실시 확인 건에도 즉시 반영됩니다. 아래 영향 건수와 변화량을 확인한 뒤 저장하세요.",
      },
    ];
    for (const w of summarizeImpactDebtWarnings(impact)) {
      const meta = classifyImpactWarningMeta(w);
      list.push({ badge: meta.badge, tone: meta.tone, message: w });
    }
    return list;
  }, [impact]);

  const preview = async (targetMode = selected) => {
    setBusy(true);
    setErrorInfo(null);
    setImpact(null);
    try {
      const res = await apiFetch(
        serverUrl,
        `/api/timetable/ledger/source-not-held-policy?mode=${encodeURIComponent(targetMode)}`,
        user.id
      );
      if (Array.isArray(res?.history)) setHistory(res.history);
      if (normalizeSourceNotHeldMode(res?.currentMode) === normalizeSourceNotHeldMode(res?.nextMode)) {
        setErrorInfo({
          status: 409,
          isConflict: true,
          isAlreadySameMode: true,
          needsRePreview: false,
          title: "이미 같은 기준으로 적용되어 있습니다",
          message: `현재 서버 기준이 이미 '${getSourceNotHeldModeMeta(res?.currentMode).label}' 상태입니다.`,
          hint: "원장을 새로고침해 최신 상태를 반영하세요.",
        });
        onConflictRefresh?.();
        return;
      }
      setImpact(res);
    } catch (e) {
      setErrorInfo(formatSourceNotHeldPolicyError(e, "preview"));
    } finally {
      setBusy(false);
    }
  };

  const toggleHistory = async () => {
    const nextOpen = !showHistory;
    setShowHistory(nextOpen);
    if (!nextOpen || history !== null) return;
    setHistoryLoading(true);
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/ledger/source-not-held-policy", user.id);
      setHistory(Array.isArray(res?.history) ? res.history : []);
    } catch (e) {
      setErrorInfo(formatSourceNotHeldPolicyError(e, "preview"));
    } finally {
      setHistoryLoading(false);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    if (!saveValidation.valid || busy) return;
    setBusy(true);
    setErrorInfo(null);
    try {
      const result = await apiFetch(serverUrl, "/api/timetable/ledger/source-not-held-policy", user.id, {
        method: "POST",
        body: JSON.stringify({
          mode: selected,
          reason: reason.trim(),
          impactKey: impact.impactKey,
        }),
      });
      setImpact(null);
      setReason("");
      if (result?.change) {
        setHistory((prev) => (Array.isArray(prev) ? [...prev, result.change] : [result.change]));
      }
      onChanged?.(result);
    } catch (err) {
      setImpact(null);
      const formatted = formatSourceNotHeldPolicyError(err, "save");
      setErrorInfo(formatted);
      if (formatted.isConflict && formatted.isAlreadySameMode) {
        onNotify?.(formatted.title, formatted.message, true);
        onConflictRefresh?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const impactItems = Array.isArray(impact?.items) ? impact.items : [];
  const reversedHistory = Array.isArray(history) ? [...history].reverse() : [];

  return (
    <section
      className="card"
      aria-labelledby="source-not-held-policy-heading"
      aria-busy={busy}
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3
            id="source-not-held-policy-heading"
            style={{ margin: 0, fontSize: 15, display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <SlidersHorizontal size={15} color="#3b5bdb" aria-hidden="true" /> 원수업 미실시 원장 반영 기준
          </h3>
          <span className="badge badge-gray">일과계 전용</span>
          <HelpTip
            label="원수업 미실시 원장 반영 기준"
            text="참고 표시는 기존 시수 계산을 유지하고, 시수 차감은 행사/결손에 더해 실제 시수를 줄이며, 시수 차감 및 결손 관리는 보충완료 추적 부채까지 생성합니다. 변경 전 영향 미리보기와 사유 입력이 필요합니다."
          />
        </div>

        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={showHistory}
          aria-controls="source-not-held-policy-history"
          disabled={historyLoading}
          onClick={toggleHistory}
        >
          {showHistory ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
          <History size={12} aria-hidden="true" /> 변경 이력{Array.isArray(history) ? ` (${history.length}건)` : ""}
        </button>
      </div>

      {/* 현재 적용 기준 요약 바 (이름표 줄) */}
      <div style={{ padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
        <span style={{ fontWeight: 700, color: "#475569" }}>현재 기준</span>
        <span style={{ color: "#cbd5e1" }} aria-hidden="true">|</span>
        <span className={`badge badge-${currentMeta.tone}`}>{currentMeta.symbol} {currentMeta.label}</span>
        <span style={{ color: "#475569" }}>{currentMeta.description}</span>
        {ledgerSummary?.hasConflict && <span className="badge badge-red">실시·미실시 충돌 {ledgerSummary.conflictCount}건</span>}
        {ledgerSummary?.hasTermUnknown && <span className="badge badge-amber">학기 기간 미설정 {ledgerSummary.termUnknownCount}건</span>}
      </div>

      {/* 변경 기준 선택 및 영향 미리보기 실행 바 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <label htmlFor="source-not-held-mode-select" style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b" }}>
          변경할 기준
        </label>
        <select
          id="source-not-held-mode-select"
          className="input"
          style={{ width: "auto", minWidth: 200 }}
          disabled={busy}
          value={selected}
          aria-describedby="source-not-held-mode-desc"
          onChange={(e) => {
            setSelected(e.target.value);
            setImpact(null);
            setErrorInfo(null);
          }}
        >
          {MODE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy || selected === current}
          onClick={() => preview(selected)}
        >
          <Eye size={13} aria-hidden="true" /> {busy ? "확인 중..." : "영향 미리보기"}
        </button>
        <span id="source-not-held-mode-desc" style={{ fontSize: 12, color: "#64748b" }}>
          {selected === current ? "현재 적용 중인 기준입니다." : selectedMeta.description}
        </span>
      </div>

      {/* 오류 및 409 충돌 복구 안내 */}
      {errorInfo && (
        <div role="alert" aria-live="assertive" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <AlertBox
            tone="red"
            title={errorInfo.title}
            items={[
              {
                badge: errorInfo.status ? `HTTP ${errorInfo.status}` : "오류",
                tone: "red",
                message: errorInfo.hint ? `${errorInfo.message} — ${errorInfo.hint}` : errorInfo.message,
              },
            ]}
          />
          {errorInfo.isConflict && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              {errorInfo.needsRePreview && selected !== current && (
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => preview(selected)}>
                  <RefreshCw size={12} aria-hidden="true" /> 최신 영향 다시 미리보기
                </button>
              )}
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setErrorInfo(null); onConflictRefresh?.(); }}>
                <RefreshCw size={12} aria-hidden="true" /> 원장 새로고침
              </button>
            </div>
          )}
        </div>
      )}

      {/* 영향 미리보기 결과 및 변경 사유 입력 */}
      {impact && (
        <div
          aria-live="polite"
          style={{
            padding: 12,
            borderRadius: 10,
            background: "#f8fafc",
            border: "1px solid #cbd5e1",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontVariantNumeric: "tabular-nums" }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: "#0f172a" }}>영향 미리보기</span>
              <span className="badge badge-blue">
                {getSourceNotHeldModeMeta(impact.currentMode).shortLabel} → {getSourceNotHeldModeMeta(impact.nextMode).shortLabel}
              </span>
              <span
                className={`badge ${impact.actualHoursDelta < 0 ? "badge-red" : impact.actualHoursDelta > 0 ? "badge-green" : "badge-gray"}`}
              >
                실제 시수 변화 {formatSignedDelta(impact.actualHoursDelta, "시간")}
              </span>
              <span
                className={`badge ${impact.debtCountDelta > 0 ? "badge-amber" : impact.debtCountDelta < 0 ? "badge-blue" : "badge-gray"}`}
              >
                결손 변화 {formatSignedDelta(impact.debtCountDelta, "건")}
              </span>
              <span className="badge badge-gray">
                차감 대상 {impact.deductibleCount || 0} / {impactItems.length}건
              </span>
            </div>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setImpact(null)}>
              미리보기 닫기
            </button>
          </div>

          <AlertBox tone="amber" title="반영 기준 변경 전 확인 사항" items={previewWarnings} />

          {impactItems.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#475569", padding: "6px 2px" }}>
              현재 효력 있는 원수업 미실시 확인 건이 없습니다. 기준을 변경해도 기존 시수·결손은 변하지 않으며 앞으로 확인하는 건부터 적용됩니다.
            </div>
          ) : (
            <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid #e2e8f0", borderRadius: 8, background: "#fff" }}>
              <table className="table" style={{ margin: 0 }} aria-label="원수업 미실시 반영 기준 변경 영향 목록">
                <thead>
                  <tr>
                    <th scope="col">날짜</th>
                    <th scope="col">학급 · 교시</th>
                    <th scope="col">원수업 (담당)</th>
                    <th scope="col">차감 판정</th>
                    <th scope="col">보충완료 기록</th>
                  </tr>
                </thead>
                <tbody>
                  {impactItems.map((item) => {
                    const skipMeta = item.deductible ? null : getSourceNotHeldSkipMeta(item.skipReason);
                    const teacherLabel =
                      teachersMap[item.sourceTeacherId]?.name || item.sourceTeacherId || "-";
                    return (
                      <tr key={item.requestId}>
                        <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{item.date}</td>
                        <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          {item.className}반 · {item.period}교시
                        </td>
                        <td>
                          <b>{item.subject}</b>{" "}
                          <span style={{ color: "#64748b", fontSize: 12 }}>({teacherLabel})</span>
                        </td>
                        <td>
                          {item.deductible ? (
                            <span className="badge badge-green">✓ 차감 대상</span>
                          ) : (
                            <span className={`badge badge-${skipMeta.tone}`} title={skipMeta.description}>
                              {skipMeta.symbol} 제외 · {skipMeta.label}
                            </span>
                          )}
                        </td>
                        <td>
                          {item.debtResolved ? (
                            <span className="badge badge-blue">완료 기록 있음</span>
                          ) : (
                            <span style={{ color: "#64748b", fontSize: 12 }}>없음</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <label htmlFor="source-not-held-policy-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                변경 사유 (필수)
              </label>
              <span
                style={{
                  fontSize: 11.5,
                  fontVariantNumeric: "tabular-nums",
                  color: charOver ? "#c92a2a" : "#64748b",
                  fontWeight: charOver ? 700 : 500,
                }}
              >
                {charCount} / {MAX_NOT_HELD_REASON_LEN}자
              </span>
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {SOURCE_NOT_HELD_POLICY_REASON_CHIPS.map((chip) => (
                <button key={chip} type="button" className="btn btn-sm" style={{ fontSize: 11.5 }} disabled={busy} onClick={() => setReason(chip)}>{chip}</button>
              ))}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input
                id="source-not-held-policy-reason"
                className="input"
                style={{ flex: "1 1 280px" }}
                maxLength={MAX_NOT_HELD_REASON_LEN + 20}
                value={reason}
                disabled={busy}
                aria-invalid={reason.length > 0 && !saveValidation.valid}
                aria-describedby="source-not-held-policy-reason-help"
                placeholder="원장 반영 기준 변경 사유를 입력하세요 (감사 기록에 영구 보존, 500자 이내)"
                onChange={(e) => setReason(e.target.value)}
              />
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !saveValidation.valid}>
                <Save size={13} aria-hidden="true" /> {busy ? "저장 중..." : "기준 변경 저장"}
              </button>
            </div>
            <div id="source-not-held-policy-reason-help" style={{ fontSize: 11.5, color: charOver ? "#c92a2a" : "#64748b" }}>
              {charOver ? (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <AlertTriangle size={12} aria-hidden="true" /> {saveValidation.error}
                </span>
              ) : (
                "변경 이력과 사유는 일과계 전용 기록 및 감사 로그에 누적 보존됩니다."
              )}
            </div>
          </form>
        </div>
      )}

      {/* 변경 이력 (접기) */}
      {showHistory && (
        <div id="source-not-held-policy-history" style={{ borderTop: "1px solid #e2e8f0", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#334155" }}>반영 기준 변경 이력</div>
          {historyLoading ? (
            <div style={{ fontSize: 12, color: "#64748b" }}>이력을 불러오는 중...</div>
          ) : reversedHistory.length === 0 ? (
            <div style={{ fontSize: 12, color: "#64748b" }}>아직 반영 기준 변경 이력이 없습니다.</div>
          ) : (
            <div style={{ maxHeight: 200, overflow: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
              <table className="table" style={{ margin: 0 }} aria-label="원수업 미실시 원장 반영 기준 변경 이력">
                <thead>
                  <tr>
                    <th scope="col">변경 시각</th>
                    <th scope="col">변경 내용</th>
                    <th scope="col">영향 · 차감</th>
                    <th scope="col">처리자</th>
                    <th scope="col">사유</th>
                  </tr>
                </thead>
                <tbody>
                  {reversedHistory.map((h, idx) => (
                    <tr key={`${h.decidedAt || idx}-${idx}`}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontSize: 12 }}>{h.decidedAt || "-"}</td>
                      <td style={{ whiteSpace: "nowrap" }}><span className="badge badge-gray">{getSourceNotHeldModeMeta(h.prevMode).shortLabel} → {getSourceNotHeldModeMeta(h.newMode).shortLabel}</span></td>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", fontSize: 12 }}>영향 {Array.isArray(h.affectedIds) ? h.affectedIds.length : 0}건 · 차감 {h.deductedCount || 0}건</td>
                      <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>{h.decidedBy || h.decidedById || "-"}</td>
                      <td style={{ fontSize: 12 }}>{h.reason || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
