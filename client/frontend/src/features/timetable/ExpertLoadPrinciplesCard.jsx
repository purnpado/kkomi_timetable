import React, { useEffect, useState } from "react";
import { Users } from "lucide-react";

// ExpertLoadPrinciplesCard는 시수 자동 배분의 배정 원칙과
// 기술·가정처럼 한 과목을 두 교사가 나눠 맡는 [2인 분담(1+1·2+1·2+2)] 일괄 적용 도구를 제공합니다.
export default function ExpertLoadPrinciplesCard({
  principles,
  setPrinciples,
  teachersConfig = [],
  gradeConfigs = [],
  onApplyDualSplit,
}) {
  const [splitGrade, setSplitGrade] = useState(0); // 0=전학년, 1~3=특정 학년
  const [teacherA, setTeacherA] = useState("");
  const [teacherB, setTeacherB] = useState("");
  const [hoursA, setHoursA] = useState(1);
  const [hoursB, setHoursB] = useState(1);

  useEffect(() => {
    if (teachersConfig.length >= 1 && !teachersConfig.some((t) => t.id === teacherA)) {
      setTeacherA(teachersConfig[0].id);
    }
    if (teachersConfig.length >= 2 && (!teacherB || teacherB === teacherA || !teachersConfig.some((t) => t.id === teacherB))) {
      const other = teachersConfig.find((t) => t.id !== (teacherA || teachersConfig[0]?.id));
      if (other) setTeacherB(other.id);
    }
  }, [teachersConfig, teacherA, teacherB]);

  const activeGrades = gradeConfigs.filter((g) => g.classCount > 0 && g.hoursPerClass > 0);
  const targetSample = splitGrade === 0 ? activeGrades[0] : activeGrades.find((g) => Number(g.grade) === Number(splitGrade));

  useEffect(() => {
    const h = Number(targetSample?.hoursPerClass || 0);
    if (h === 2) {
      setHoursA(1);
      setHoursB(1);
    } else if (h === 3) {
      setHoursA(2);
      setHoursB(1);
    } else if (h >= 4) {
      setHoursA(Math.ceil(h / 2));
      setHoursB(Math.floor(h / 2));
    }
  }, [targetSample?.hoursPerClass, splitGrade]);

  const canApply = teachersConfig.length >= 2 && teacherA && teacherB && teacherA !== teacherB && hoursA > 0 && hoursB > 0;

  return (
    <div className="card" style={{ padding: 12, fontSize: 12, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontWeight: 800, fontSize: 13.5 }}>03 배정 원칙 · 2인 분담(기술·가정)</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <label><input type="checkbox" checked={principles.allowSplit31} onChange={(e) => setPrinciples({ ...principles, allowSplit31: e.target.checked })} /> 3+1·2+1 분반 허용</label>
        <label><input type="checkbox" checked={principles.allowSplit22} onChange={(e) => setPrinciples({ ...principles, allowSplit22: e.target.checked })} /> 2+2·1+1 분반 허용</label>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          최대 학년수:
          <select className="select" style={{ width: 88, padding: "2px 5px", fontSize: 11.5 }} value={principles.maxGradesPerTeacher} onChange={(e) => setPrinciples({ ...principles, maxGradesPerTeacher: Number(e.target.value) })}>
            <option value={1}>1개 학년</option>
            <option value={2}>2개 학년</option>
            <option value={3}>3개 학년</option>
          </select>
        </label>
      </div>

      <div style={{ padding: "8px 10px", borderRadius: 8, background: "#f8faff", border: "1px solid #dbe4ff", display: "flex", flexDirection: "column", gap: 7 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
          <b style={{ fontSize: 12, color: "#1e3a8a", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Users size={13} /> 한 과목 2인 분담 일괄 배정 (기술+가정 등)
          </b>
          <select className="select" style={{ width: 86, padding: "2px 5px", fontSize: 11 }} value={splitGrade} onChange={(e) => setSplitGrade(Number(e.target.value))}>
            <option value={0}>전 학년</option>
            {activeGrades.map((g) => <option key={g.grade} value={g.grade}>{g.grade}학년만</option>)}
          </select>
        </div>
        {teachersConfig.length < 2 ? (
          <div style={{ fontSize: 11, color: "#64748b" }}>
            참여 교사가 2명 이상이면 한 반을 두 교사(예: 기술 1시간 + 가정 2시간)로 일괄 분담할 수 있습니다.
          </div>
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 56px 1fr 56px", gap: 5, alignItems: "center" }}>
              <select className="select" style={{ padding: "3px 5px", fontSize: 11 }} value={teacherA} onChange={(e) => setTeacherA(e.target.value)}>
                {teachersConfig.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <input type="number" className="input" min={1} max={6} style={{ padding: "3px 5px", fontSize: 11 }} value={hoursA} onChange={(e) => setHoursA(Math.max(1, Number(e.target.value) || 1))} title="교사 1 시수" />
              <select className="select" style={{ padding: "3px 5px", fontSize: 11 }} value={teacherB} onChange={(e) => setTeacherB(e.target.value)}>
                {teachersConfig.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <input type="number" className="input" min={1} max={6} style={{ padding: "3px 5px", fontSize: 11 }} value={hoursB} onChange={(e) => setHoursB(Math.max(1, Number(e.target.value) || 1))} title="교사 2 시수" />
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!canApply}
              onClick={() => onApplyDualSplit?.({ splitGrade, teacherA, teacherB, hoursA, hoursB })}
            >
              선택 학년 전 반에 {hoursA}+{hoursB}시간 2인 분담 적용
            </button>
          </>
        )}
      </div>
    </div>
  );
}
