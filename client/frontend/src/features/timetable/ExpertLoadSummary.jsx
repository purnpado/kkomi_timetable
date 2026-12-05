import React, { useState } from "react";
import { CheckCircle2, Printer, Send } from "lucide-react";
import { printDesktopWindow } from "../../events/eventStore";
import { renderItinerantBadge } from "../admin-remote/TeacherItinerantField";
import { TeacherNameTrigger } from "../../components/ui/TeacherProfileModal";
import DeptLoadExcelToolbar from "./DeptLoadExcelToolbar";

// ExpertLoadSummary는 전문가 모드 배정안의 교사별 요약표, 시수 스택 막대그래프,
// 공정성 진단, 서명란 포함 협의안 인쇄 및 일과계 시수표 제출을 담당합니다.
export default function ExpertLoadSummary({
  serverUrl,
  user,
  plan,
  gradeConfigs,
  teacherPaletteMap,
  subjectLabel,
  submissionNote,
  setSubmissionNote,
  isAdmin,
  submitting,
  onLoadsApplied,
  onNotify,
  onSubmitToAdmin,
  onApplyDirectly,
}) {
  const [includeConfirmSign, setIncludeConfirmSign] = useState(true);
  if (!plan) return null;

  const stats = plan.perTeacherStats || [];
  const maxBarHours = Math.max(20, ...stats.map((s) => s.totalSum + s.care));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 6 }}>
      <div className="card" style={{ padding: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <div>
            <h4 style={{ margin: 0, fontSize: 14.5 }}>교사별 배정 결과 · 시수 막대그래프 ({plan.meta?.label})</h4>
            <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
              순회 나감(타교 시수)·담임·보직 배려를 합산한 환산 시수 기준 편차는 <b>{plan.metrics.maxDiff}시간</b>, 준비 부담 지수 차이는 <b>{plan.metrics.prepDiff}</b>입니다.
            </div>
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
            <input type="checkbox" checked={includeConfirmSign} onChange={(e) => setIncludeConfirmSign(e.target.checked)} />
            인쇄 시 선생님 확인 서명란 포함
          </label>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>선생님</th>
                <th>순회·보직</th>
                {(gradeConfigs || []).map((g) => <th key={g.grade}>{g.gradeName || `${g.grade}학년`}</th>)}
                <th>배려·순회</th>
                <th>본교 합계</th>
                <th>목표 대비</th>
                <th>학년수</th>
                <th>반수</th>
                <th>분반</th>
                <th>준비부담</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((st) => {
                const pal = teacherPaletteMap[st.teacher.id] || { bg: "#edf2ff", border: "#4c6ef5", text: "#1e3a8a" };
                const delta = st.totalSum - st.target;
                return (
                  <tr key={st.teacher.id} style={{ fontVariantNumeric: "tabular-nums" }}>
                    <td>
                      <span className="badge" style={{ background: pal.bg, color: pal.text, border: `1px solid ${pal.border}` }}>
                        <TeacherNameTrigger teacher={st.teacher} />
                      </span>
                    </td>
                    <td>{renderItinerantBadge(st.teacher)}</td>
                    {(gradeConfigs || []).map((g) => (
                      <td key={g.grade}>{st.byGrade[g.grade] > 0 ? `${st.byGrade[g.grade]}h` : "-"}</td>
                    ))}
                    <td>{st.care > 0 ? `+${st.care}h` : "-"}</td>
                    <td><b>{st.totalSum}h</b></td>
                    <td>
                      <span className={`badge ${delta === 0 ? "badge-green" : Math.abs(delta) <= 1 ? "badge-blue" : "badge-amber"}`}>
                        {delta > 0 ? `+${delta}` : delta}
                      </span>
                    </td>
                    <td>{st.gradeCount}</td>
                    <td>{st.classCount}</td>
                    <td>{st.splitCount > 0 ? <span className="badge badge-amber">{st.splitCount}</span> : "-"}</td>
                    <td>{st.prepLoad}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 12 }}>
          {stats.map((st) => {
            const pal = teacherPaletteMap[st.teacher.id] || { strip: "#3b5bdb" };
            const subjPct = Math.round((st.totalSum / maxBarHours) * 100);
            const carePct = Math.round((st.care / maxBarHours) * 100);
            return (
              <div key={st.teacher.id} style={{ display: "grid", gridTemplateColumns: "92px 1fr 90px", alignItems: "center", gap: 8, fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
                <TeacherNameTrigger teacher={st.teacher} />
                <div style={{ height: 14, background: "#f1f5f9", borderRadius: 999, overflow: "hidden", display: "flex" }}>
                  <div style={{ width: `${subjPct}%`, background: pal.strip, height: "100%" }} title={`본교 수업 ${st.totalSum}시간`} />
                  {carePct > 0 && (
                    <div
                      style={{
                        width: `${carePct}%`,
                        background: "repeating-linear-gradient(45deg, #cbd5e1, #cbd5e1 4px, #e2e8f0 4px, #e2e8f0 8px)",
                        height: "100%",
                      }}
                      title={`업무·순회 배려 ${st.care}시간`}
                    />
                  )}
                </div>
                <span style={{ textAlign: "right", color: "#334155" }}>
                  {st.totalSum}h{st.care > 0 ? ` (+${st.care})` : ""}
                </span>
              </div>
            );
          })}
        </div>

        {includeConfirmSign && (
          <div style={{ marginTop: 12, padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px dashed #cbd5e1", display: "flex", gap: 14, flexWrap: "wrap", fontSize: 11.5, color: "#475569" }}>
            <span><b>교과협의회 확인 서명:</b></span>
            {stats.map((st) => (
              <span key={st.teacher.id}>{st.teacher.name}: ______________ (인)</span>
            ))}
          </div>
        )}
      </div>

      <div className="card no-print" style={{ padding: 14, background: "#f8faff", borderColor: "#c5d2ff", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ flex: "1 1 260px", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontSize: 13 }}>[{subjectLabel}] 시수표 확정 제출:</b>
          <input
            className="input"
            style={{ flex: 1, minWidth: 200, fontSize: 12.5 }}
            placeholder="협의 메모 (예: 1-6반 3+1 분반, 과학실1 우선 배정)"
            value={submissionNote}
            onChange={(e) => setSubmissionNote(e.target.value)}
          />
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm" onClick={() => printDesktopWindow()}>
            <Printer size={13} /> 협의안 인쇄 / PDF 저장
          </button>
          <button type="button" className="btn btn-sm btn-primary" disabled={submitting} onClick={onSubmitToAdmin}>
            <Send size={13} /> {submitting ? "제출 중..." : "일과계로 시수표 제출"}
          </button>
          {isAdmin && (
            <button type="button" className="btn btn-sm btn-green" disabled={submitting} onClick={onApplyDirectly}>
              <CheckCircle2 size={13} /> 마스터 시수표에 즉시 반영
            </button>
          )}
        </div>
        {serverUrl && user && (
          <div style={{ width: "100%", paddingTop: 8, borderTop: "1px dashed #cbd5e1" }}>
            <DeptLoadExcelToolbar
              serverUrl={serverUrl}
              user={user}
              subjectFilter={subjectLabel}
              isAdmin={isAdmin}
              onUploaded={onLoadsApplied}
              onNotify={onNotify}
            />
          </div>
        )}
      </div>
    </div>
  );
}
