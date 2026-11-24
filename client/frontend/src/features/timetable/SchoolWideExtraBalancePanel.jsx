import React, { useMemo } from "react";
import { ArrowRight, Scale } from "lucide-react";
import { FoldCard } from "../../components/ui/SmartVisualKit";
import { computeSchoolWideBalance } from "./schoolWideLoadBalancer";

// SchoolWideExtraBalancePanel은 편제표·교사 수를 바탕으로 전교 평균 시수와 과목별 평균 시수를 비교하고,
// 학교 평균보다 시수가 남는 교과에 교과 외 시수(창체·자유학기·스포츠클럽·동아리)를 자동 배분해
// 각 교과의 [교과별 시수 자동 배분] 화면으로 원클릭 전달합니다.
export default function SchoolWideExtraBalancePanel({ config, teachers = [], onHandOffDept }) {
  const balance = useMemo(() => computeSchoolWideBalance(config, teachers), [config, teachers]);

  if (!config || balance.deptRows.length === 0) return null;

  const deficitCount = balance.deptRows.filter((r) => r.teacherCount > 0 && r.gapFromSchoolAvg < -0.5).length;

  return (
    <FoldCard
      title="전교 과목별 평균 시수 비교 · 교과 외 시수(창체·자유학기·스동) 자동 배분"
      badge={`학교 평균 ${balance.schoolAvgHours.toFixed(1)}시간 · 부족 교과 ${deficitCount}개 · 교과외 ${balance.totalExtraHours}시간`}
      defaultOpen={balance.totalExtraHours > 0}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            <Scale size={12} /> 전교 총 시수 {balance.totalSchoolHours}시간 (교과 {balance.totalRegularHours} + 교과외 {balance.totalExtraHours})
          </span>
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
            수업 교사 {balance.totalTeachers}명
          </span>
          <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
            전교 1인당 평균 {balance.schoolAvgHours.toFixed(1)}시간
          </span>
          <span style={{ color: "#64748b", fontSize: 11.5 }}>
            학교 평균보다 시수가 낮은 교과에 창체·자유학기·스포츠클럽 시수를 우선 배분했습니다. 우측 버튼으로 해당 교과 배정에 바로 넘겨 교사별로 나누세요.
          </span>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ fontSize: 12 }}>
            <thead>
              <tr>
                <th>교과</th>
                <th>교사 수</th>
                <th>교과 총시수</th>
                <th>교과 평균</th>
                <th>학교 평균 대비</th>
                <th>배분된 교과 외 시수 (창체·자유학기·스동)</th>
                <th>최종 평균</th>
                <th>교과 배정 전달</th>
              </tr>
            </thead>
            <tbody>
              {balance.deptRows.map((row) => {
                const isDeficit = row.teacherCount > 0 && row.gapFromSchoolAvg < -0.5;
                const isSurplus = row.teacherCount > 0 && row.gapFromSchoolAvg > 0.8;
                return (
                  <tr key={row.subject}>
                    <td><b>{row.subject}</b></td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{row.teacherCount}명</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{row.deptHours}시간</td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{row.teacherCount > 0 ? `${row.deptAvg.toFixed(1)}시간` : "-"}</td>
                    <td>
                      {row.teacherCount === 0 ? (
                        <span className="badge badge-gray">교사 미등록</span>
                      ) : (
                        <span
                          className={`badge ${isDeficit ? "badge-amber" : isSurplus ? "badge-blue" : "badge-green"}`}
                          style={{ fontVariantNumeric: "tabular-nums" }}
                        >
                          {row.gapFromSchoolAvg >= 0 ? "+" : ""}{row.gapFromSchoolAvg.toFixed(1)}시간 {isDeficit ? "(부족)" : isSurplus ? "(충분)" : "(적정)"}
                        </span>
                      )}
                    </td>
                    <td>
                      {row.allocatedExtras.length === 0 ? (
                        <span style={{ color: "#94a3b8" }}>-</span>
                      ) : (
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                          {row.allocatedExtras.map((ex, i) => (
                            <span key={`${ex.title}-${ex.grade}-${i}`} className="badge badge-green" style={{ fontSize: 11 }}>
                              {ex.title} ({ex.grade}학년 {ex.hours}시간)
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ fontWeight: 800, fontVariantNumeric: "tabular-nums", color: "#0f172a" }}>
                      {row.teacherCount > 0 ? `${row.finalAvg.toFixed(1)}시간` : "-"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`btn btn-sm ${row.allocatedExtras.length > 0 ? "btn-primary" : ""}`}
                        style={{ fontSize: 11, padding: "3px 8px" }}
                        disabled={row.teacherCount === 0}
                        onClick={() => onHandOffDept?.(row.subject, row.allocatedExtras)}
                      >
                        교과 배정에 적용 <ArrowRight size={11} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </FoldCard>
  );
}
