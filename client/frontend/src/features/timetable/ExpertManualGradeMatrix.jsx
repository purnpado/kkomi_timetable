import React, { useEffect, useMemo, useState } from "react";
import { Check, RefreshCw, Sliders } from "lucide-react";

function extractMatrixFromPlan(assignments, teachersConfig) {
  const out = {};
  (teachersConfig || []).forEach((t) => {
    out[t.id] = { 1: 0, 2: 0, 3: 0 };
  });
  Object.entries(assignments || {}).forEach(([clsKey, parts]) => {
    const grade = Number(String(clsKey).split("-")[0] || 0);
    if (grade < 1 || grade > 3) return;
    (parts || []).forEach((p) => {
      if (!out[p.teacherId]) out[p.teacherId] = { 1: 0, 2: 0, 3: 0 };
      out[p.teacherId][grade] = (out[p.teacherId][grade] || 0) + Number(p.hours || 0);
    });
  });
  return out;
}

function buildAssignmentsFromMatrix(matrix, gradeConfigs, teachersConfig) {
  const result = {};
  const homeroomMap = {};
  (teachersConfig || []).forEach((t) => {
    if (t.homeroomClass) homeroomMap[t.id] = String(t.homeroomClass).trim();
  });

  (gradeConfigs || []).forEach((g) => {
    const clsCnt = Number(g.classCount || 0);
    const hpc = Number(g.hoursPerClass || 0);
    if (clsCnt <= 0 || hpc <= 0) return;

    const rem = {};
    (teachersConfig || []).forEach((t) => {
      const h = Math.max(0, Number(matrix?.[t.id]?.[g.grade] || 0));
      if (h > 0) rem[t.id] = h;
    });

    const classKeys = Array.from({ length: clsCnt }, (_, i) => `${g.grade}-${i + 1}`);
    const unassigned = new Set(classKeys);

    // 1. 담임 반 우선 단일 배정
    Object.keys(rem).forEach((tid) => {
      const hr = homeroomMap[tid];
      if (hr && unassigned.has(hr) && rem[tid] >= hpc) {
        result[hr] = [{ teacherId: tid, hours: hpc }];
        rem[tid] -= hpc;
        unassigned.delete(hr);
      }
    });

    // 2. 반당 시수 이상 남은 교사에게 단일 반 순차 배정
    for (const key of Array.from(unassigned)) {
      const cand = Object.entries(rem)
        .filter(([, h]) => h >= hpc)
        .sort((a, b) => b[1] - a[1])[0];
      if (!cand) break;
      result[key] = [{ teacherId: cand[0], hours: hpc }];
      rem[cand[0]] -= hpc;
      unassigned.delete(key);
    }

    // 3. 잔여 시수 조합으로 남은 반 분담 배정
    for (const key of Array.from(unassigned)) {
      let need = hpc;
      const parts = [];
      const pool = Object.entries(rem)
        .filter(([, h]) => h > 0)
        .sort((a, b) => b[1] - a[1]);
      for (const [tid] of pool) {
        if (need <= 0) break;
        const take = Math.min(need, rem[tid]);
        if (take > 0) {
          parts.push({ teacherId: tid, hours: take });
          rem[tid] -= take;
          need -= take;
        }
      }
      if (parts.length > 0) {
        result[key] = parts;
        unassigned.delete(key);
      }
    }
  });
  return result;
}

// ExpertManualGradeMatrix는 교사별·학년별 시수를 수동으로 직접 입력해 반 배정표에 즉시 반영하는 매트릭스 패널입니다.
export default function ExpertManualGradeMatrix({
  subjectKey = "",
  gradeConfigs = [],
  teachersConfig = [],
  currentPlan,
  teacherPaletteMap = {},
  onApplyManualMatrix,
}) {
  const activeGrades = useMemo(
    () => (gradeConfigs || []).filter((g) => Number(g.classCount || 0) > 0 && Number(g.hoursPerClass || 0) > 0),
    [gradeConfigs]
  );

  const [matrix, setMatrix] = useState(() => extractMatrixFromPlan(currentPlan?.assignments, teachersConfig));

  useEffect(() => {
    setMatrix(extractMatrixFromPlan(currentPlan?.assignments, teachersConfig));
  }, [subjectKey, currentPlan?.meta?.key, teachersConfig.length]);

  const gradeNeeds = useMemo(() => {
    const map = {};
    activeGrades.forEach((g) => {
      map[g.grade] = Number(g.classCount || 0) * Number(g.hoursPerClass || 0);
    });
    return map;
  }, [activeGrades]);

  const gradeEntered = useMemo(() => {
    const map = { 1: 0, 2: 0, 3: 0 };
    teachersConfig.forEach((t) => {
      activeGrades.forEach((g) => {
        map[g.grade] += Math.max(0, Number(matrix?.[t.id]?.[g.grade] || 0));
      });
    });
    return map;
  }, [matrix, teachersConfig, activeGrades]);

  const allMatched = activeGrades.every((g) => gradeEntered[g.grade] === gradeNeeds[g.grade]);

  const handleChangeCell = (tid, grade, val) => {
    const num = Math.max(0, Number(val) || 0);
    setMatrix((prev) => ({
      ...prev,
      [tid]: { ...(prev[tid] || { 1: 0, 2: 0, 3: 0 }), [grade]: num },
    }));
  };

  const handleApply = () => {
    const nextAssignments = buildAssignmentsFromMatrix(matrix, gradeConfigs, teachersConfig);
    onApplyManualMatrix(nextAssignments);
  };

  if (activeGrades.length === 0 || teachersConfig.length === 0) return null;

  return (
    <div className="card no-print" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Sliders size={15} color="#cc4a1b" />
          <b style={{ fontSize: 14 }}>학년별 교사 시수 수동 조정</b>
          <span className={`badge ${allMatched ? "badge-green" : "badge-amber"}`}>
            {allMatched ? "전 학년 시수 일치" : "학년별 합계를 맞춰 주세요"}
          </span>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setMatrix(extractMatrixFromPlan(currentPlan?.assignments, teachersConfig))}
          >
            <RefreshCw size={12} /> 현재 배정안 불러오기
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!allMatched}
            title={allMatched ? "입력한 학년별 시수대로 반 배정표를 생성·고정합니다" : "모든 학년의 입력 합계가 필요 시수와 일치해야 적용할 수 있습니다"}
            onClick={handleApply}
          >
            <Check size={13} /> 반 배정표에 적용
          </button>
        </div>
      </div>

      <div className="table-wrap">
        <table className="table table-compact" style={{ fontSize: 12.5 }}>
          <thead>
            <tr>
              <th>교사</th>
              {activeGrades.map((g) => (
                <th key={g.grade} style={{ textAlign: "center" }}>
                  {g.gradeName} <span style={{ fontWeight: 500, color: "var(--muted)" }}>(필요 {gradeNeeds[g.grade]}h)</span>
                </th>
              ))}
              <th style={{ textAlign: "right" }}>교사 합계</th>
            </tr>
          </thead>
          <tbody>
            {teachersConfig.map((t) => {
              const pal = teacherPaletteMap[t.id];
              const rowSum = activeGrades.reduce((s, g) => s + Math.max(0, Number(matrix?.[t.id]?.[g.grade] || 0)), 0);
              return (
                <tr key={t.id}>
                  <td>
                    <b style={{ color: pal?.text || "var(--text)" }}>{t.name}</b>
                    {t.homeroomClass && <span style={{ fontSize: 11, color: "var(--muted)", marginLeft: 4 }}>({t.homeroomClass})</span>}
                  </td>
                  {activeGrades.map((g) => (
                    <td key={g.grade} style={{ textAlign: "center" }}>
                      <input
                        type="number"
                        min={0}
                        max={gradeNeeds[g.grade]}
                        className="input"
                        style={{ width: 62, padding: "4px 6px", textAlign: "center", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
                        value={matrix?.[t.id]?.[g.grade] ?? 0}
                        onChange={(e) => handleChangeCell(t.id, g.grade, e.target.value)}
                      />
                    </td>
                  ))}
                  <td style={{ textAlign: "right", fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>{rowSum}시간</td>
                </tr>
              );
            })}
            <tr style={{ background: "var(--surface-alt)", fontWeight: 800 }}>
              <td>학년 합계</td>
              {activeGrades.map((g) => {
                const diff = gradeEntered[g.grade] - gradeNeeds[g.grade];
                const cls = diff === 0 ? "badge-green" : diff < 0 ? "badge-amber" : "badge-red";
                return (
                  <td key={g.grade} style={{ textAlign: "center" }}>
                    <span className={`badge ${cls}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                      {gradeEntered[g.grade]} / {gradeNeeds[g.grade]}h {diff === 0 ? "✓" : diff > 0 ? `(+${diff})` : `(${diff})`}
                    </span>
                  </td>
                );
              })}
              <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                {activeGrades.reduce((s, g) => s + gradeEntered[g.grade], 0)}시간
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
