import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BarChart3, Download, Lock, Printer, Users, X } from "lucide-react";
import { apiFetch, printDesktopWindow } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import { SegmentedControl } from "../../components/ui/MotionPrimitives";
import {
  CHART_PALETTE,
  DonutChoiceChart,
  GridStackedBarChart,
  MotionCountUp,
  ResponseGaugeChart,
  ScaleHistogramChart,
} from "./SurveyStatsCharts";

// SurveyStatsModal은 교직원 설문조사의 실시간 응답률 게이지, 문항별 도넛·세로 히스토그램·100% 누적 막대·히트맵 차트,
// 기명 원자료, 인쇄/PDF 및 엑셀 출력을 제공합니다.
export default function SurveyStatsModal({ open, onOpenChange, serverUrl, user, surveyId, onNotify }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [viewMode, setViewMode] = useState("CHART"); // CHART | BAR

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
        <Dialog.Content className="radix-dialog-content" style={{ width: "min(900px, 96vw)", maxHeight: "90vh", overflowY: "auto", padding: 20 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, fontWeight: 900, display: "flex", alignItems: "center", gap: 6 }}>
              <BarChart3 size={18} color="#2563eb" /> {report?.survey?.title || "설문 통계 결과"}
            </Dialog.Title>
            <div className="no-print" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {report && (
                <>
                  <SegmentedControl
                    ariaLabel="통계 차트 보기 전환"
                    value={viewMode}
                    onChange={setViewMode}
                    options={[
                      { value: "CHART", label: "차트 보기" },
                      { value: "BAR", label: "표·막대" },
                    ]}
                  />
                  <button type="button" className="btn btn-sm" onClick={() => printDesktopWindow()}>
                    <Printer size={13} /> 인쇄/PDF
                  </button>
                  <button type="button" className="btn btn-sm btn-green" onClick={handleExportXLSX}>
                    <Download size={13} /> 엑셀(.xlsx)
                  </button>
                </>
              )}
              <button type="button" className="btn btn-sm" onClick={() => onOpenChange(false)}><X size={14} /></button>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 28, textAlign: "center", color: "#64748b" }}>통계를 집계하는 중입니다...</div>
          ) : !report ? null : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                className="surface-flat"
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, padding: "10px 14px" }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", gap: 7, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                      <Users size={12} /> 응답 <MotionCountUp value={report.responseCount} /> / {report.targetCount}명 (<MotionCountUp value={report.responseRatePct} decimals={1} suffix="%" />)
                    </span>
                    <span className={`badge ${report.survey.anonymous ? "badge-green" : "badge-amber"}`}>
                      {report.survey.anonymous ? <><Lock size={11} /> 익명 (응답자 비식별)</> : "기명 설문"}
                    </span>
                    <span className="badge badge-gray">{(report.questions || []).length}문항</span>
                  </div>
                  <div style={{ fontSize: 12, color: "#64748b" }}>
                    작성: {report.survey.creatorName}{report.survey.deadline ? ` · 마감: ${report.survey.deadline}` : ""}
                  </div>
                </div>
                <ResponseGaugeChart
                  pct={report.responseRatePct}
                  label="전체 응답률"
                  subLabel={`${report.responseCount} / ${report.targetCount}명 참여`}
                />
              </div>

              {(report.questions || []).map((q, idx) => {
                const optList = q.type === "SCALE" ? (q.scaleDist || []) : (q.options || []);
                const maxCnt = optList.reduce((m, o) => Math.max(m, o.count || 0), 0);
                return (
                  <div key={q.questionId} className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <div style={{ fontSize: 13.5, fontWeight: 800 }}>
                        <span className="badge badge-blue" style={{ marginRight: 6 }}>Q{idx + 1}</span>
                        {q.title}
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {q.type === "SCALE" && <span className="badge badge-green">평균 <MotionCountUp value={q.scaleAvg} decimals={2} suffix="점" /></span>}
                        <span className="badge badge-gray">응답 {q.answered}건</span>
                      </div>
                    </div>

                    {viewMode === "CHART" && (q.type === "SINGLE" || q.type === "DROPDOWN") ? (
                      <DonutChoiceChart options={optList} totalAnswered={q.answered} />
                    ) : viewMode === "CHART" && q.type === "SCALE" ? (
                      <ScaleHistogramChart scaleDist={q.scaleDist || []} scaleAvg={q.scaleAvg || 0} />
                    ) : ["SINGLE", "MULTI", "DROPDOWN", "SCALE"].includes(q.type) ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                        {(q.type === "MULTI" ? [...optList].sort((a, b) => (b.count || 0) - (a.count || 0)) : optList).map((opt, oIdx) => {
                          const isTop = maxCnt > 0 && opt.count === maxCnt;
                          const color = isTop ? "#2563eb" : CHART_PALETTE[(oIdx + 1) % CHART_PALETTE.length];
                          return (
                            <div key={opt.label} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, fontWeight: isTop ? 800 : 600 }}>
                                <span>{opt.label}{isTop ? " ★" : ""}</span>
                                <span style={{ fontVariantNumeric: "tabular-nums", color: isTop ? "#1d4ed8" : "#475569" }}>
                                  {opt.count}명 ({opt.pct}%)
                                </span>
                              </div>
                              <div style={{ height: 9, borderRadius: 999, background: "#f1f5f9", overflow: "hidden" }}>
                                <div
                                  className="mp-bar-grow"
                                  style={{ width: `${Math.min(100, opt.pct || 0)}%`, height: "100%", background: isTop ? "#2563eb" : color, opacity: isTop ? 1 : 0.72, borderRadius: 999, animationDelay: `${oIdx * 70}ms` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {q.type === "GRID" && (
                      viewMode === "CHART" ? (
                        <GridStackedBarChart gridCols={q.gridCols || []} gridRows={q.gridRows || []} />
                      ) : (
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
                              {(q.gridRows || []).map((gr, rIdx) => (
                                <tr key={gr.row}>
                                  <td style={{ textAlign: "left", fontWeight: 700 }}>{gr.row}</td>
                                  {(q.gridCols || []).map((c, cIdx) => {
                                    const v = gr.counts?.[c] || 0;
                                    const alpha = gr.total > 0 ? Math.min(0.45, (v / gr.total) * 0.48) : 0;
                                    return (
                                      <td
                                        key={c}
                                        className="mp-heat-cell"
                                        style={{
                                          background: v > 0 ? `rgba(37, 99, 235, ${alpha})` : "transparent",
                                          fontWeight: v > 0 ? 800 : 400,
                                          fontVariantNumeric: "tabular-nums",
                                          animationDelay: `${cIdx * 75 + rIdx * 60}ms`,
                                        }}
                                      >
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
                      )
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
