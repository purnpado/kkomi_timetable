import React, { useState } from "react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";

const labels = { REFERENCE: "참고 표시 (미차감)", DEDUCT: "시수 차감", DEDUCT_WITH_DEBT: "시수 차감 및 결손 관리" };

export default function SourceNotHeldPolicy({ serverUrl, user, mode, onChanged }) {
  const current = mode || "REFERENCE";
  const [selected, setSelected] = useState(current);
  const [impact, setImpact] = useState(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const preview = async () => {
    setBusy(true); setError(""); setImpact(null);
    try { setImpact(await apiFetch(serverUrl, `/api/timetable/ledger/source-not-held-policy?mode=${encodeURIComponent(selected)}`, user.id)); }
    catch (e) { setError(toFriendlyApiError(e, "영향을 확인하지 못했습니다.")); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setError("");
    try {
      const result = await apiFetch(serverUrl, "/api/timetable/ledger/source-not-held-policy", user.id, { method: "POST", body: JSON.stringify({ mode: selected, reason: reason.trim(), impactKey: impact.impactKey }) });
      setImpact(null); setReason(""); onChanged?.(result);
    } catch (e) { setImpact(null); setError(toFriendlyApiError(e, "설정을 저장하지 못했습니다. 영향을 다시 확인해 주세요.")); }
    finally { setBusy(false); }
  };
  return <section className="card">
    <h3>원수업 미실시 원장 반영</h3>
    <p>현재 기준: <strong>{labels[current] || current}</strong></p>
    <label>변경할 기준 <select className="input" value={selected} onChange={(e) => { setSelected(e.target.value); setImpact(null); }}>
      {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>{" "}
    <button type="button" className="btn" disabled={busy || selected === current} onClick={preview}>영향 미리보기</button>
    {error && <p role="alert">{error}</p>}
    {impact && <div>
      <p>기존 확인 건에도 적용됩니다. 실제 시수 변화 <strong>{impact.actualHoursDelta}</strong>시간 · 결손 변화 <strong>{impact.debtCountDelta}</strong>건 · 차감 대상 <strong>{impact.deductibleCount}</strong>건</p>
      <div style={{ overflowX: "auto" }}><table><thead><tr><th>날짜</th><th>학급 · 교시</th><th>과목</th><th>차감 대상</th><th>보충완료</th></tr></thead><tbody>
        {(impact.items || []).map((item) => <tr key={item.requestId}><td>{item.date}</td><td>{item.className} · {item.period}교시</td><td>{item.subject}</td><td>{item.deductible ? "대상" : `제외 (${item.skipReason || "확인 필요"})`}</td><td>{item.debtResolved ? "완료 기록 있음" : "없음"}</td></tr>)}
      </tbody></table></div>
      <label>변경 사유 <input className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>{" "}
      <button type="button" className="btn" disabled={busy || !reason.trim()} onClick={save}>기준 변경 저장</button>
    </div>}
  </section>;
}
