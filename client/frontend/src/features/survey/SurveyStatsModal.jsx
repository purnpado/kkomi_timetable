import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BarChart3, Download, Lock, Users, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";

// SurveyStatsModal은 교직원 설문조사의 실시간 응답률·문항별 시각화 막대/표·기명 원자료·엑셀 출력을 제공합니다.
export default function SurveyStatsModal({ open, onOpenChange, serverUrl, user, surveyId, onNotify }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !surveyId) return;
    let alive = true;
    setLoading(true);
    apiFetch(serverUrl, `/api/surveys/stats?id=${encodeURIComponent(surveyId)}`, user.id)
      .then((res) => { if (alive) setReport(res); })
      .catch((err) => { if (alive) onNotify?.("통계 조회 실패", err.message, true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, surveyId, serverUrl, user?.id]);

  const handleExportXLSX = () => {
    if (!surveyId) return;
    const fname = `설문통계_${(report?.survey?.title || surveyId).replace(/\s+/g, "_")}.xlsx`;
    downloadAuthenticatedFile(serverUrl, `/api/surveys/export-xlsx?id=${encodeURIComponent(surveyId)}`, fname)
      .catch((err) => onNotify?.("엑셀 다운로드 실패", err.message, true));
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ width: "min(860px, 96vw)", maxHeight: "90vh", overflowY: "auto", padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, fontWeight: 900, display: "flex", alignItems: "center", gap: 6 }}>
              <BarChart3 size={18} color="#2563eb" /> {report?.survey?.title || "설문 통계 결과"}
            </Dialog.Title>
            <div style={{ display: "flex", gap: 6 }}>
              {report && (
                <button type="button" className="btn btn-sm btn-green" onClick={handleExportXLSX}>
                  <Download size={13} /> 엑셀(.xlsx) 다운로드
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => onOpenChange(false)}><X size={14} /></button>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 28, textAlign: "center", color: "#64748b" }}>통계를 집계하는 중입니다...</div>
          ) : !report ? null : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, padding: "10px 12px" }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                    <Users size={12} /> 응답 {report.responseCount} / {report.targetCount}명 ({report.responseRatePct}%)
                  </span>
                  <span className={`badge ${report.survey.anonymous ? "badge-green" : "badge-amber"}`}>
                    {report.survey.anonymous ? <><Lock size={11} /> 익명 (응답자 비식별)</> : "기명 설문"}
                  </span>
                </div>
                <div style={{ width: 180, height: 8, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                  <div style={{ width: `${Math.min(100, report.responseRatePct || 0)}%`, height: "100%", background: "#2563eb", transition: "width 0.3s ease" }} />
                </div>
              </div>

              {(report.questions || []).map((q, idx) => {
                const optList = q.type === "SCALE" ? (q.scaleDist || []) : (q.options || []);
                const maxCnt = optList.reduce((m, o) => Math.max(m, o.count || 0), 0);
                return (
                  <div key={q.questionId} className="card" style={{ padding: 13, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <div style={{ fontSize: 13.5, fontWeight: 800 }}>
                        <span className="badge badge-blue" style={{ marginRight: 6 }}>Q{idx + 1}</span>
                        {q.title}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {q.type === "SCALE" && <span className="badge badge-green">평균 {q.scaleAvg}점</span>}
                        <span className="badge badge-gray">응답 {q.answered}건</span>
                      </div>
                    </div>

                    {["SINGLE", "MULTI", "DROPDOWN", "SCALE"].includes(q.type) && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {optList.map((opt) => {
                          const isTop = maxCnt > 0 && opt.count === maxCnt;
                          return (
                            <div key={opt.label} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, fontWeight: isTop ? 800 : 600 }}>
                                <span>{opt.label}{isTop ? " ★" : ""}</span>
                                <span style={{ fontVariantNumeric: "tabular-nums", color: isTop ? "#1d4ed8" : "#475569" }}>
                                  {opt.count}명 ({opt.pct}%)
                                </span>
                              </div>
                              <div style={{ height: 8, borderRadius: 999, background: "#f1f5f9", overflow: "hidden" }}>
                                <div style={{ width: `${Math.min(100, opt.pct || 0)}%`, height: "100%", background: isTop ? "#2563eb" : "#93c5fd", borderRadius: 999 }} />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {q.type === "GRID" && (
                      <div className="table-wrap">
                        <table className="table table-compact" style={{ fontSize: 12, textAlign: "center" }}>
                          <thead>
                            <tr>
                              <th style={{ textAlign: "left" }}>항목</th>
                              {(q.gridCols || []).map((c) => <th key={c}>{c}</th>)}
                              <th>합계</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(q.gridRows || []).map((gr) => (
                              <tr key={gr.row}>
                                <td style={{ textAlign: "left", fontWeight: 700 }}>{gr.row}</td>
                                {(q.gridCols || []).map((c) => {
                                  const v = gr.counts?.[c] || 0;
                                  const alpha = gr.total > 0 ? Math.min(0.42, (v / gr.total) * 0.45) : 0;
                                  return (
                                    <td key={c} style={{ background: v > 0 ? `rgba(37, 99, 235, ${alpha})` : "transparent", fontWeight: v > 0 ? 800 : 400, fontVariantNumeric: "tabular-nums" }}>
                                      {v}
                                    </td>
                                  );
                                })}
                                <td style={{ fontWeight: 700 }}>{gr.total}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {["SHORT", "LONG"].includes(q.type) && (
                      (q.texts || []).length === 0 ? (
                        <div style={{ fontSize: 12, color: "#94a3b8" }}>등록된 의견이 없습니다.</div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 200, overflowY: "auto" }}>
                          {q.texts.map((txt, ti) => (
                            <div key={ti} style={{ padding: "6px 9px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12.5 }}>
                              {txt}
                            </div>
                          ))}
                        </div>
                      )
                    )}
                  </div>
                );
              })}

              {!report.survey.anonymous && (report.namedRows || []).length > 0 && (
                <div className="card" style={{ padding: 13 }}>
                  <h4 style={{ margin: "0 0 8px", fontSize: 13.5 }}>교사별 응답 원자료 ({report.namedRows.length}명)</h4>
                  <div className="table-wrap">
                    <table className="table table-compact" style={{ fontSize: 11.5 }}>
                      <thead>
                        <tr>
                          <th>성명</th>
                          <th>부서</th>
                          {(report.survey.questions || []).map((q, i) => <th key={q.id}>Q{i + 1}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {report.namedRows.map((nr, ri) => (
                          <tr key={ri}>
                            <td><b>{nr.respondentName}</b></td>
                            <td>{nr.respondentDept || "-"}</td>
                            {(report.survey.questions || []).map((q) => <td key={q.id}>{nr.values?.[q.id] || "-"}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
