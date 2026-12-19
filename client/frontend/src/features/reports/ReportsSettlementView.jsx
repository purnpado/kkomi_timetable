import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, FileSpreadsheet, FileText, Printer, RefreshCw } from "lucide-react";
import { apiFetch, isFacultyTeacher } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import { toFriendlyApiError } from "../../utils/friendlyError";
import ActionMenu from "../../components/ui/ActionMenu";
import { AlertBox, FoldCard, HelpTip } from "../../components/ui/SmartVisualKit";
import { InlineActivityBar, MonthlyTrendBarChart } from "./ReportsCharts";
import ReportHoldNoticesSection from "./ReportHoldNoticesSection";
import { summarizeReportHolds } from "./reportHoldUtils";

// ReportsSettlementView는 월별·학기별·학년도별 결보강, 수업교환, 내외부 시험감독 및 행사 실적을
// 교원별로 통합 집계하고 공문 결재용 한글(.hwpx)·엑셀(.xlsx)·고대비 인쇄물을 생성합니다.
export default function ReportsSettlementView({ serverUrl, user, teachers, schoolConfig = null, onNotify }) {
  const now = new Date();
  const [mode, setMode] = useState("ALL"); // MONTH | SEMESTER_1 | SEMESTER_2 | YEAR | ALL | CUSTOM
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [startDate, setStartDate] = useState(new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(now.toISOString().slice(0, 10));
  const [certTeacherId, setCertTeacherId] = useState("");
  const [report, setReport] = useState(null);
  const [loadError, setLoadError] = useState("");

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const queryParams = useMemo(() => {
    const p = new URLSearchParams({ mode, year: String(year), month: String(month) });
    if (mode === "CUSTOM") {
      if (startDate) p.set("startDate", startDate);
      if (endDate) p.set("endDate", endDate);
    }
    return p.toString();
  }, [mode, year, month, startDate, endDate]);

  const loadReport = useCallback(async () => {
    try {
      setLoadError("");
      const data = await apiFetch(serverUrl, `/api/stats/summary?${queryParams}`, user.id);
      setReport(data);
    } catch (err) {
      const msg = toFriendlyApiError(
        err,
        "통합 통계를 불러오지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요."
      );
      setLoadError(msg);
      onNotifyRef.current?.("통합 통계 조회 실패", msg, true);
    }
  }, [serverUrl, user?.id, queryParams]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const regularTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const teachersMap = useMemo(() => {
    const map = {};
    for (const t of teachers || []) {
      if (t?.id) map[t.id] = t;
    }
    return map;
  }, [teachers]);
  const holdSummary = useMemo(() => summarizeReportHolds(report), [report]);

  const handleDownload = (path, fileName, options) => {
    downloadAuthenticatedFile(serverUrl, path, fileName, options).catch((err) =>
      onNotifyRef.current?.(
        "보고서 출력 실패",
        toFriendlyApiError(err, "보고서를 출력하지 못했습니다. 잠시 후 다시 시도하거나 관리자에게 문의해 주세요."),
        true
      )
    );
  };

  const exportItems = [
    {
      label: "교무업무 통합 정산표 (.xlsx)",
      icon: FileSpreadsheet,
      onSelect: () => handleDownload(`/api/export/xlsx?kind=settlement&${queryParams}`, "교무업무_통합정산표.xlsx"),
    },
    {
      label: "결보강·수업교환 확인서 (.hwpx)",
      icon: FileText,
      onSelect: () => handleDownload(`/api/export/hwpx?kind=substitution-cert&teacherId=${encodeURIComponent(certTeacherId)}&${queryParams}`, "결보강_수업교환_확인서.hwpx"),
    },
    { separator: true },
    {
      label: "고대비 인쇄 / PDF 저장",
      icon: Printer,
      onSelect: () => handleDownload(`/api/export/print?kind=settlement&${queryParams}`, "통합정산_인쇄판.html", { openInTab: true }),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="card" style={{ padding: "14px 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16.5, display: "flex", alignItems: "center", gap: 6 }}>
              <BarChart3 size={17} color="#3b5bdb" /> 교무업무 통합 정산 · 공문 출력
              <HelpTip
                label="시수 기준 통합 정산"
                text="선택한 기간의 결보강·수업교환·내외부 시험감독·행사 실적을 교원별로 자동 집계합니다. 한글(.hwpx)·엑셀(.xlsx)·고대비 인쇄판으로 바로 출력할 수 있습니다."
              />
            </h2>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              {report ? `${report.periodLabel} (${report.generatedAt} 집계 · 시수 기준)` : "집계 중..."}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <ActionMenu triggerLabel="엑셀·확인서·인쇄" triggerIcon={FileSpreadsheet} items={exportItems} />
            <button type="button" className="btn btn-sm btn-primary" onClick={() => handleDownload(`/api/export/hwpx?kind=settlement&${queryParams}`, "교무업무_통합정산_보고서.hwpx")}>
              <FileText size={13} /> 정산 보고서 (.hwpx)
            </button>
          </div>
        </div>

        <div className="surface-flat" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10, padding: "7px 10px" }}>
          <select className="select" style={{ width: 175, padding: "4px 7px" }} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="ALL">전체 누적 기간</option>
            <option value="MONTH">월별 정산</option>
            <option value="SEMESTER_1">
              {schoolConfig?.semester1Start && schoolConfig?.semester1End
                ? `1학기 (${schoolConfig.semester1Start.slice(5)}~${schoolConfig.semester1End.slice(5)})`
                : "1학기 (3~8월)"}
            </option>
            <option value="SEMESTER_2">
              {schoolConfig?.semester2Start && schoolConfig?.semester2End
                ? `2학기 (${schoolConfig.semester2Start.slice(5)}~${schoolConfig.semester2End.slice(5)})`
                : "2학기 (9~익년 2월)"}
            </option>
            <option value="YEAR">학년도 전체</option>
            <option value="CUSTOM">기간 직접 지정</option>
          </select>
          {mode !== "ALL" && mode !== "CUSTOM" && (
            <input className="input" type="number" min={2020} max={2035} style={{ width: 82, padding: "4px 7px" }} value={year} onChange={(e) => setYear(Number(e.target.value))} />
          )}
          {mode === "MONTH" && (
            <select className="select" style={{ width: 82, padding: "4px 7px" }} value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => <option key={m} value={m}>{m}월</option>)}
            </select>
          )}
          {mode === "CUSTOM" && (
            <>
              <input className="input" type="date" style={{ width: 136, padding: "4px 7px" }} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              <span>~</span>
              <input className="input" type="date" style={{ width: 136, padding: "4px 7px" }} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </>
          )}
          <button type="button" className="btn btn-sm" onClick={loadReport}>
            <RefreshCw size={12} /> 새로고침
          </button>

          <div style={{ marginLeft: "auto", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: 11.5, color: "#64748b" }}>확인서 대상:</span>
            <select className="select" style={{ width: 150, padding: "4px 7px" }} value={certTeacherId} onChange={(e) => setCertTeacherId(e.target.value)}>
              <option value="">전 교원 결보강</option>
              {regularTeachers.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.subject})</option>)}
            </select>
          </div>
        </div>
      </div>

      {loadError && (
        <AlertBox
          tone="red"
          title="통합 통계 조회 오류"
          items={[{ badge: "조회 실패", tone: "red", message: loadError }]}
        />
      )}

      {report && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: 10 }}>
            <div className="card" style={{ padding: "12px 14px" }}><div style={{ fontSize: 12, color: "#64748b" }}>확정 수업변경</div><div style={{ fontSize: 20, fontWeight: 800, color: "#1d4ed8", fontVariantNumeric: "tabular-nums" }}>{report.totalChanges}건</div></div>
            <div className="card" style={{ padding: "12px 14px" }}><div style={{ fontSize: 12, color: "#64748b" }}>결보강 대타</div><div style={{ fontSize: 20, fontWeight: 800, color: "#0369a1", fontVariantNumeric: "tabular-nums" }}>{report.totalSubstitutes}건</div></div>
            <div className="card" style={{ padding: "12px 14px" }}><div style={{ fontSize: 12, color: "#64748b" }}>교내 시험감독</div><div style={{ fontSize: 20, fontWeight: 800, color: "#b45309", fontVariantNumeric: "tabular-nums" }}>{report.totalInternal}회</div></div>
            <div className="card" style={{ padding: "12px 14px" }}><div style={{ fontSize: 12, color: "#64748b" }}>외부 시험파견</div><div style={{ fontSize: 20, fontWeight: 800, color: "#047857", fontVariantNumeric: "tabular-nums" }}>{report.totalExternal}명</div></div>
            <div className="card" style={{ padding: "12px 14px" }}><div style={{ fontSize: 12, color: "#64748b" }}>확정 학사행사</div><div style={{ fontSize: 20, fontWeight: 800, color: "#6d28d9", fontVariantNumeric: "tabular-nums" }}>{report.totalEvents}건</div></div>
            {holdSummary.hasHeldChanges && (
              <div className="card" style={{ padding: "12px 14px", background: "#fff5f5", borderColor: "#fecaca" }}>
                <div style={{ fontSize: 12, color: "#b91c1c" }}>반영 보류 (집계 제외)</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: "#c92a2a", fontVariantNumeric: "tabular-nums" }}>
                  {holdSummary.totalHeldChanges}건
                </div>
              </div>
            )}
            {holdSummary.hasReviewChanges && (
              <div className="card" style={{ padding: "12px 14px", background: "#fffbeb", borderColor: "#fde68a" }}>
                <div style={{ fontSize: 12, color: "#92400e" }}>
                  {holdSummary.hasLinkedMakeupReviewChanges && !holdSummary.hasPastReviewChanges
                    ? "연결 보강 확인 필요"
                    : "확인 필요 (집계 유지)"}
                </div>
                <div style={{ fontSize: 20, fontWeight: 800, color: "#b45309", fontVariantNumeric: "tabular-nums" }}>
                  {holdSummary.reviewCount}건
                </div>
              </div>
            )}
          </div>

          <ReportHoldNoticesSection holdSummary={holdSummary} teachersMap={teachersMap} />

          <div className="card">
            <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>월별 교무 실적 추이 ({report.monthlyTrend?.length || 0}개월)</h3>
            <MonthlyTrendBarChart monthlyTrend={report.monthlyTrend || []} />
            {(report.monthlyTrend || []).length > 0 && (
              <div style={{ marginTop: 12 }}>
                <FoldCard title="월별 상세 수치 표" badge={`${report.monthlyTrend.length}개월`} defaultOpen={false}>
                  <table className="table">
                    <thead>
                      <tr><th>월(YYYY-MM)</th><th>수업변경(확정)</th><th>결보강</th><th>교내감독</th><th>외부파견</th><th>확정행사</th></tr>
                    </thead>
                    <tbody>
                      {report.monthlyTrend.map((tr) => (
                        <tr key={tr.month}>
                          <td><b>{tr.month}</b></td>
                          <td>{tr.timetableChanges}건</td>
                          <td>{tr.substituteSessions}건</td>
                          <td>{tr.internalExamSlots}회</td>
                          <td>{tr.externalDispatches}명</td>
                          <td>{tr.approvedEvents}건</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </FoldCard>
              </div>
            )}
          </div>

          <div className="card">
            <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>교원별 기간 누적 실적 정산표 ({report.teacherStats?.length || 0}명)</h3>
            <div style={{ maxHeight: 360, overflowY: "auto" }}>
              {(() => {
                const statsList = report.teacherStats || [];
                const maxActivity = Math.max(1, ...statsList.map((s) => s.totalActivity || 0));
                return (
                  <table className="table">
                    <thead>
                      <tr><th>교사 (교과)</th><th>수업교환</th><th>보강수행</th><th>결보강요청</th><th>교내감독 (정/부/복도)</th><th>외부파견</th><th>행사참여</th><th>총실적</th></tr>
                    </thead>
                    <tbody>
                      {statsList.map((st) => (
                        <tr key={st.teacherId}>
                          <td><b>{st.teacherName}</b> <span style={{ color: "#64748b", fontSize: 12 }}>({st.subject}{st.homeroomClass ? `·${st.homeroomClass}` : ""})</span></td>
                          <td style={{ fontVariantNumeric: "tabular-nums" }}>{st.swapCount}</td>
                          <td style={{ fontVariantNumeric: "tabular-nums" }}>{st.substituteGivenCount}</td>
                          <td style={{ fontVariantNumeric: "tabular-nums" }}>{st.substituteTakenCount}</td>
                          <td style={{ fontVariantNumeric: "tabular-nums" }}>{st.internalTotal} ({st.internalMainCount}/{st.internalSubCount}/{st.internalCorrCount})</td>
                          <td style={{ fontVariantNumeric: "tabular-nums" }}>{st.externalExamCount}</td>
                          <td style={{ fontVariantNumeric: "tabular-nums" }}>{st.eventLeadCount}</td>
                          <td><InlineActivityBar value={st.totalActivity} max={maxActivity} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
