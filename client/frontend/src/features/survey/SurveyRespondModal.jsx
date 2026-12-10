import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Download, Eye, Lock, Paperclip, Send, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// SurveyRespondModal은 7종 문항(단일·복수·5점척도·표형그리드·드롭다운·단답·서술)과 첨부 이미지/표를 렌더링하는 응답·미리보기 모달입니다.
export default function SurveyRespondModal({ open, onOpenChange, serverUrl, user, survey, previewMode = false, onSubmitted, onNotify }) {
  const [answers, setAnswers] = useState({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) setAnswers({});
  }, [open, survey?.id]);

  if (!survey) return null;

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
      onNotify?.("최대 선택 개수 초과", `이 문항은 최대 ${q.maxSelect}개까지 선택할 수 있습니다.`, true);
      return;
    }
    setAns(q.id, { choices: [...cur, opt] });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (previewMode) {
      onNotify?.("미리보기 안내", "미리보기 모드에서는 실제 응답이 저장되지 않습니다.");
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(serverUrl, "/api/surveys/respond", user.id, {
        method: "POST",
        body: JSON.stringify({ surveyId: survey.id, answers }),
      });
      onNotify?.("설문 응답 완료", `'${survey.title}' 응답이 안전하게 제출되었습니다.`);
      onOpenChange(false);
      onSubmitted?.();
    } catch (err) {
      onNotify?.("응답 제출 실패", err.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ width: "min(760px, 96vw)", maxHeight: "90vh", overflowY: "auto", padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 10 }}>
            <div>
              <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 900, display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                {previewMode && <span className="badge badge-amber"><Eye size={11} /> 미리보기</span>}
                {survey.title?.trim() || "제목 없는 설문"}
              </Dialog.Title>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
                작성: {survey.creatorName || user?.name || "작성자"}
                {(survey.startAt || survey.deadline) ? ` · 기간: ${survey.startAt || "즉시"} ~ ${survey.deadline || "상시"}` : ""}
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => onOpenChange(false)}><X size={14} /></button>
          </div>

          {previewMode && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 10px", borderRadius: 8, background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1e40af", fontSize: 12, fontWeight: 700, marginBottom: 10 }}>
              <Eye size={13} /> 응답자 화면 미리보기입니다. 선택지를 직접 눌러보며 점검할 수 있으며, 실제 응답은 저장되지 않습니다.
            </div>
          )}

          {survey.anonymous && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 10px", borderRadius: 8, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534", fontSize: 12, fontWeight: 700, marginBottom: 10 }}>
              <Lock size={13} /> 익명 설문입니다. 참여 여부와 응답 내용이 분리 저장되어 관리자도 응답자를 확인할 수 없습니다.
            </div>
          )}

          {survey.description && <p style={{ margin: "0 0 10px", fontSize: 13, color: "#334155", whiteSpace: "pre-wrap" }}>{survey.description}</p>}
          {survey.bannerImage && <img src={`${serverUrl}${survey.bannerImage}`} alt="설문 안내" style={{ maxWidth: "100%", maxHeight: 240, borderRadius: 10, marginBottom: 10, border: "1px solid #e2e8f0" }} />}
          {Array.isArray(survey.bannerTable) && survey.bannerTable.length > 0 && (
            <div className="table-wrap" style={{ marginBottom: 12 }}>
              <table className="table table-compact" style={{ fontSize: 12 }}>
                <tbody>
                  {survey.bannerTable.map((rw, ri) => (
                    <tr key={ri} style={{ background: ri === 0 ? "#f8fafc" : "#fff", fontWeight: ri === 0 ? 700 : 400 }}>
                      {rw.map((cl, ci) => <td key={ci}>{cl}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {Array.isArray(survey.attachments) && survey.attachments.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 5, padding: "8px 10px", borderRadius: 9, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "#334155", display: "flex", alignItems: "center", gap: 5 }}>
                <Paperclip size={13} /> 참고 첨부파일 ({survey.attachments.length}개)
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {survey.attachments.map((att, ai) => (
                  <a key={ai} href={`${serverUrl}${att.url}?download=${encodeURIComponent(att.name)}`} className="btn btn-sm" style={{ textDecoration: "none", fontSize: 12 }}>
                    <Download size={12} /> {att.name}
                  </a>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {(survey.questions || []).map((q, idx) => (
              <div key={q.id} className="card" style={{ padding: 13, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 13.5, fontWeight: 800 }}>
                  <span className="badge badge-blue" style={{ marginRight: 6 }}>Q{idx + 1}</span>
                  {q.title?.trim() || "(질문 내용 미입력)"}
                  {q.required && <span style={{ color: "#e11d48", marginLeft: 4 }}>*</span>}
                  {q.type === "MULTI" && q.maxSelect > 0 && <span className="badge badge-gray" style={{ marginLeft: 6, fontSize: 10.5 }}>최대 {q.maxSelect}개</span>}
                </div>
                {q.imageUrl && <img src={`${serverUrl}${q.imageUrl}`} alt="문항 이미지" style={{ maxWidth: "100%", maxHeight: 220, borderRadius: 8, border: "1px solid #e2e8f0" }} />}

                {q.type === "SINGLE" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    {(q.options || []).map((opt) => (
                      <label key={opt} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, cursor: "pointer", padding: "4px 6px", borderRadius: 6, background: answers[q.id]?.choice === opt ? "#eff6ff" : "transparent" }}>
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
                        <label key={opt} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, cursor: "pointer", padding: "4px 6px", borderRadius: 6, background: checked ? "#eff6ff" : "transparent" }}>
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
                    <div style={{ display: "flex", gap: 6, justifyContent: "space-between", flexWrap: "wrap" }}>
                      {Array.from({ length: (q.scaleMax || 5) - (q.scaleMin || 1) + 1 }, (_, i) => (q.scaleMin || 1) + i).map((val) => {
                        const active = answers[q.id]?.scale === val;
                        return (
                          <button
                            key={val}
                            type="button"
                            className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                            style={{ flex: 1, minWidth: 46, justifyContent: "center", fontWeight: 800 }}
                            onClick={() => setAns(q.id, { scale: val })}
                          >
                            {val}점
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#64748b" }}>
                      <span>{q.scaleMinLabel || "1점"}</span>
                      <span>{q.scaleMaxLabel || "5점"}</span>
                    </div>
                  </div>
                )}

                {q.type === "GRID" && (
                  <div className="table-wrap">
                    <table className="table table-compact" style={{ fontSize: 12, textAlign: "center" }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign: "left" }}>항목</th>
                          {(q.gridCols || []).map((col) => <th key={col}>{col}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {(q.gridRows || []).map((row) => (
                          <tr key={row}>
                            <td style={{ textAlign: "left", fontWeight: 700 }}>{row}</td>
                            {(q.gridCols || []).map((col) => (
                              <td key={col}>
                                <input
                                  type="radio"
                                  name={`${q.id}-${row}`}
                                  checked={answers[q.id]?.grid?.[row] === col}
                                  onChange={() => setAns(q.id, { grid: { ...(answers[q.id]?.grid || {}), [row]: col } })}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {q.type === "SHORT" && (
                  <input className="input" value={answers[q.id]?.text || ""} onChange={(e) => setAns(q.id, { text: e.target.value })} placeholder="답변을 입력해 주세요" />
                )}

                {q.type === "LONG" && (
                  <textarea className="input" rows={3} value={answers[q.id]?.text || ""} onChange={(e) => setAns(q.id, { text: e.target.value })} placeholder="자유롭게 의견을 작성해 주세요" />
                )}
              </div>
            ))}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              {previewMode ? (
                <button type="button" className="btn btn-primary" onClick={() => onOpenChange(false)}>
                  미리보기 닫기
                </button>
              ) : (
                <>
                  <button type="button" className="btn" onClick={() => onOpenChange(false)}>취소</button>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    <Send size={14} /> {submitting ? "제출 중..." : "설문 제출하기"}
                  </button>
                </>
              )}
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
