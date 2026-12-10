import React, { useEffect, useState } from "react";
import { CheckCircle2, ClipboardCheck, Download, Lock, Paperclip, Send, UserCheck } from "lucide-react";

function getOrCreateClientKey() {
  const k = "kkomi_pub_survey_client";
  let v = localStorage.getItem(k);
  if (!v) {
    v = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(k, v);
  }
  return v;
}

function formatBytes(bytes = 0) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

// PublicSurveyPage는 교육메신저 링크(?survey=토큰)로 로그인 없이 바로 응답하는 PC·모바일 공용 설문 화면입니다.
export default function PublicSurveyPage({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState({});
  const [nameInputMode, setNameInputMode] = useState("DROPDOWN"); // DROPDOWN | MANUAL
  const [teacherId, setTeacherId] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualDept, setManualDept] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/surveys/public?token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || "설문을 불러올 수 없습니다");
        return body;
      })
      .then((res) => {
        if (!alive) return;
        setData(res);
        const mode = res?.survey?.publicNameMode || "BOTH";
        if (mode === "MANUAL" || (res?.teachers || []).length === 0) setNameInputMode("MANUAL");
        else setNameInputMode("DROPDOWN");
      })
      .catch((err) => { if (alive) setError(err.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [token]);

  const setAns = (qId, patch) => {
    setAnswers((prev) => ({ ...prev, [qId]: { ...(prev[qId] || {}), ...patch } }));
  };

  const toggleMulti = (q, opt) => {
    const cur = answers[q.id]?.choices || [];
    if (cur.includes(opt)) {
      setAns(q.id, { choices: cur.filter((c) => c !== opt) });
      return;
    }
    if (q.maxSelect > 0 && cur.length >= q.maxSelect) {
      setSubmitErr(`'${q.title}' 문항은 최대 ${q.maxSelect}개까지 선택할 수 있습니다.`);
      return;
    }
    setSubmitErr("");
    setAns(q.id, { choices: [...cur, opt] });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitErr("");
    setSubmitting(true);
    try {
      const payload = {
        token,
        clientKey: getOrCreateClientKey(),
        teacherId: nameInputMode === "DROPDOWN" ? teacherId : "",
        manualName: nameInputMode === "MANUAL" ? manualName.trim() : "",
        manualDept: nameInputMode === "MANUAL" ? manualDept.trim() : "",
        answers,
      };
      const res = await fetch("/api/surveys/public/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "응답 제출에 실패했습니다");
      setDone(true);
    } catch (err) {
      setSubmitErr(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8f6f2", padding: 20 }}>
        <div className="card" style={{ padding: 28, textAlign: "center" }}>설문 정보를 불러오는 중입니다...</div>
      </div>
    );
  }

  if (error || !data?.survey) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8f6f2", padding: 20 }}>
        <div className="card" style={{ maxWidth: 460, width: "100%", padding: 28, textAlign: "center" }}>
          <ClipboardCheck size={32} color="#94a3b8" style={{ marginBottom: 8 }} />
          <h2 style={{ margin: "0 0 8px", fontSize: 17 }}>설문을 열 수 없습니다</h2>
          <p style={{ margin: 0, fontSize: 13, color: "#64748b" }}>{error || "유효하지 않은 설문 링크입니다."}</p>
        </div>
      </div>
    );
  }

  const sv = data.survey;
  const teachers = data.teachers || [];

  if (done) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8f6f2", padding: 20 }}>
        <div className="card" style={{ maxWidth: 480, width: "100%", padding: 32, textAlign: "center" }}>
          <CheckCircle2 size={44} color="#16a34a" style={{ marginBottom: 10 }} />
          <h2 style={{ margin: "0 0 8px", fontSize: 19, fontWeight: 900 }}>설문 응답이 제출되었습니다</h2>
          <p style={{ margin: 0, fontSize: 13.5, color: "#475569", lineHeight: 1.55 }}>
            <b>{sv.title}</b>에 참여해 주셔서 감사합니다.<br />이 브라우저 창은 닫으셔도 됩니다.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f8f6f2", padding: "24px 14px 48px" }}>
      <div style={{ maxWidth: 740, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="card" style={{ padding: 20, borderTop: "5px solid #cc4a1b", display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <span className="badge badge-blue">{data.schoolName || "꼬미시간"} 교직원 설문</span>
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
              <span className={`badge ${sv.anonymous ? "badge-green" : "badge-amber"}`}>
                {sv.anonymous ? <><Lock size={10} /> 익명 설문</> : "기명 설문"}
              </span>
              {(sv.startAt || sv.deadline) && (
                <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                  기간: {sv.startAt || "즉시"} ~ {sv.deadline || "상시"}
                </span>
              )}
            </div>
          </div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 900 }}>{sv.title}</h1>
          <div style={{ fontSize: 12, color: "#64748b" }}>작성: {sv.creatorName}{sv.department ? ` (${sv.department})` : ""}</div>
          {sv.description && <p style={{ margin: 0, fontSize: 13.5, color: "#334155", whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{sv.description}</p>}
          {sv.bannerImage && <img src={sv.bannerImage} alt="설문 안내" style={{ maxWidth: "100%", maxHeight: 280, borderRadius: 10, border: "1px solid #e2e8f0" }} />}
          {Array.isArray(sv.bannerTable) && sv.bannerTable.length > 0 && (
            <div className="table-wrap">
              <table className="table table-compact" style={{ fontSize: 12 }}>
                <tbody>
                  {sv.bannerTable.map((rw, ri) => (
                    <tr key={ri} style={{ background: ri === 0 ? "#f8fafc" : "#fff", fontWeight: ri === 0 ? 700 : 400 }}>
                      {rw.map((cl, ci) => <td key={ci}>{cl}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {Array.isArray(sv.attachments) && sv.attachments.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 5, padding: "9px 11px", borderRadius: 9, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "#334155", display: "flex", alignItems: "center", gap: 5 }}>
                <Paperclip size={13} /> 참고 첨부파일 ({sv.attachments.length}개)
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {sv.attachments.map((att, ai) => (
                  <a
                    key={ai}
                    href={`${att.url}?download=${encodeURIComponent(att.name)}`}
                    className="btn btn-sm"
                    style={{ textDecoration: "none", fontSize: 12 }}
                  >
                    <Download size={12} /> {att.name} {att.size ? `(${formatBytes(att.size)})` : ""}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>

        {data.notStarted ? (
          <div className="card" style={{ padding: 24, textAlign: "center", color: "#92400e", background: "#fffbeb", borderColor: "#fde68a" }}>
            <b>설문 시작 전입니다.</b> ({sv.startAt}부터 참여하실 수 있습니다.)
          </div>
        ) : data.closed ? (
          <div className="card" style={{ padding: 24, textAlign: "center", color: "#64748b" }}>
            <b>이미 마감된 설문입니다.</b>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {!sv.anonymous && (
              <div className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 9 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                  <b style={{ fontSize: 13.5, display: "flex", alignItems: "center", gap: 5 }}>
                    <UserCheck size={15} color="#2563eb" /> 응답자 정보 (기명 설문) <span style={{ color: "#e11d48" }}>*</span>
                  </b>
                  {(sv.publicNameMode === "BOTH" || !sv.publicNameMode) && teachers.length > 0 && (
                    <div style={{ display: "flex", gap: 4 }}>
                      <button type="button" className={`btn btn-sm ${nameInputMode === "DROPDOWN" ? "btn-primary" : ""}`} onClick={() => setNameInputMode("DROPDOWN")}>
                        교사 명단 선택
                      </button>
                      <button type="button" className={`btn btn-sm ${nameInputMode === "MANUAL" ? "btn-primary" : ""}`} onClick={() => setNameInputMode("MANUAL")}>
                        직접 입력
                      </button>
                    </div>
                  )}
                </div>
                {nameInputMode === "DROPDOWN" && teachers.length > 0 ? (
                  <select className="select" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required>
                    <option value="">본인 성명을 선택해 주세요...</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}{t.subject ? ` (${t.subject}` : ""}{t.department ? `${t.subject ? " · " : " ("}${t.department}` : ""}{t.subject || t.department ? ")" : ""}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                    <input className="input" value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="성명 입력 *" required />
                    <input className="input" value={manualDept} onChange={(e) => setManualDept(e.target.value)} placeholder="부서 / 교과 / 학년 (선택)" />
                  </div>
                )}
              </div>
            )}

            {(sv.questions || []).map((q, idx) => (
              <div key={q.id} className="card" style={{ padding: 15, display: "flex", flexDirection: "column", gap: 9 }}>
                <div style={{ fontSize: 14, fontWeight: 800 }}>
                  <span className="badge badge-blue" style={{ marginRight: 6 }}>Q{idx + 1}</span>
                  {q.title}
                  {q.required && <span style={{ color: "#e11d48", marginLeft: 4 }}>*</span>}
                  {q.type === "MULTI" && q.maxSelect > 0 && <span className="badge badge-gray" style={{ marginLeft: 6, fontSize: 10.5 }}>최대 {q.maxSelect}개</span>}
                </div>
                {q.imageUrl && <img src={q.imageUrl} alt="문항 이미지" style={{ maxWidth: "100%", maxHeight: 240, borderRadius: 8, border: "1px solid #e2e8f0" }} />}
                {q.type === "SINGLE" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    {(q.options || []).map((opt) => (
                      <label key={opt} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, cursor: "pointer", padding: "5px 7px", borderRadius: 7, background: answers[q.id]?.choice === opt ? "#eff6ff" : "transparent" }}>
                        <input type="radio" name={q.id} checked={answers[q.id]?.choice === opt} onChange={() => setAns(q.id, { choice: opt })} />
                        {opt}
                      </label>
                    ))}
                  </div>
                )}
                {q.type === "MULTI" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    {(q.options || []).map((opt) => {
                      const checked = (answers[q.id]?.choices || []).includes(opt);
                      return (
                        <label key={opt} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, cursor: "pointer", padding: "5px 7px", borderRadius: 7, background: checked ? "#eff6ff" : "transparent" }}>
                          <input type="checkbox" checked={checked} onChange={() => toggleMulti(q, opt)} />
                          {opt}
                        </label>
                      );
                    })}
                  </div>
                )}
                {q.type === "DROPDOWN" && (
                  <select className="select" value={answers[q.id]?.choice || ""} onChange={(e) => setAns(q.id, { choice: e.target.value })}>
                    <option value="">선택해 주세요</option>
                    {(q.options || []).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                )}
                {q.type === "SCALE" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      {Array.from({ length: (q.scaleMax || 5) - (q.scaleMin || 1) + 1 }, (_, i) => (q.scaleMin || 1) + i).map((val) => (
                        <button key={val} type="button" className={`btn btn-sm ${answers[q.id]?.scale === val ? "btn-primary" : ""}`} style={{ flex: 1, justifyContent: "center", fontWeight: 800 }} onClick={() => setAns(q.id, { scale: val })}>
                          {val}점
                        </button>
                      ))}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#64748b" }}>
                      <span>{q.scaleMinLabel || "1점"}</span><span>{q.scaleMaxLabel || "5점"}</span>
                    </div>
                  </div>
                )}
                {q.type === "GRID" && (
                  <div className="table-wrap">
                    <table className="table table-compact" style={{ fontSize: 12, textAlign: "center" }}>
                      <thead><tr><th style={{ textAlign: "left" }}>항목</th>{(q.gridCols || []).map((c) => <th key={c}>{c}</th>)}</tr></thead>
                      <tbody>
                        {(q.gridRows || []).map((row) => (
                          <tr key={row}>
                            <td style={{ textAlign: "left", fontWeight: 700 }}>{row}</td>
                            {(q.gridCols || []).map((c) => (
                              <td key={c}><input type="radio" name={`${q.id}-${row}`} checked={answers[q.id]?.grid?.[row] === c} onChange={() => setAns(q.id, { grid: { ...(answers[q.id]?.grid || {}), [row]: c } })} /></td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {q.type === "SHORT" && <input className="input" value={answers[q.id]?.text || ""} onChange={(e) => setAns(q.id, { text: e.target.value })} placeholder="답변을 입력해 주세요" />}
                {q.type === "LONG" && <textarea className="input" rows={3} value={answers[q.id]?.text || ""} onChange={(e) => setAns(q.id, { text: e.target.value })} placeholder="자유롭게 의견을 작성해 주세요" />}
              </div>
            ))}

            {submitErr && (
              <div style={{ padding: "10px 12px", borderRadius: 9, background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", fontSize: 12.5, fontWeight: 700 }}>
                {submitErr}
              </div>
            )}

            <button type="submit" className="btn btn-primary" style={{ justifyContent: "center", padding: "12px 16px", fontSize: 15, fontWeight: 800 }} disabled={submitting}>
              <Send size={15} /> {submitting ? "제출 중..." : "설문 응답 제출하기"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
