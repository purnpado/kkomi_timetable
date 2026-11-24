import React, { useMemo } from "react";
import { Shield, Users } from "lucide-react";
import { hasRole, isFacultyTeacher, isSystemAdminAccount } from "../../events/eventStore";
import { isCreativeSubject } from "../../constants/curriculumPresets2022";
import { FoldCard } from "../../components/ui/SmartVisualKit";
import TeacherManagerCard from "../admin-remote/TeacherManagerCard";
import RoleMatrixPanel from "../admin-remote/RoleMatrixPanel";

// Step4TeachersRolesPanel은 4단계(편제 과목별 교사 매칭 현황·스마트 교사 명렬 등록·업무분장 권한 설정) 패널입니다.
export default function Step4TeachersRolesPanel({ serverUrl, user, config, teachers, onRefresh, onNotify }) {
  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const systemAdmin = useMemo(() => (teachers || []).find(isSystemAdminAccount), [teachers]);
  const roleTargets = useMemo(() => (systemAdmin ? [...facultyTeachers, systemAdmin] : facultyTeachers), [facultyTeachers, systemAdmin]);

  const subjectCoverage = useMemo(() => {
    const subjects = (config?.curriculumSubjects || []).filter(
      (s) => !isCreativeSubject(s) && [1, 2, 3].some((g) => Number(s?.gradeHours?.[g] || 0) > 0)
    );
    return subjects.map((s) => {
      const totalHours = [1, 2, 3].reduce(
        (acc, g) => acc + Number(s.gradeHours?.[g] || 0) * Number(config?.gradeClassCounts?.[g] || 0),
        0
      );
      const matched = facultyTeachers.filter((t) =>
        [t.subject, ...(t.subSubjects || [])].some(
          (subjName) => subjName && (String(subjName).includes(s.subject) || s.subject.includes(String(subjName)))
        )
      );
      const avgHours = matched.length > 0 ? (totalHours / matched.length).toFixed(1) : "-";
      return { subject: s.subject, totalHours, teacherCount: matched.length, avgHours, names: matched.map((t) => t.name) };
    });
  }, [config, facultyTeachers]);

  const missingCount = subjectCoverage.filter((c) => c.teacherCount === 0).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {subjectCoverage.length > 0 && (
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Users size={16} color="#3b5bdb" />
              <h3 style={{ margin: 0, fontSize: 15 }}>4-1. 교육과정 편제 과목별 교사 확보 현황</h3>
            </div>
            <span className={`badge ${missingCount > 0 ? "badge-amber" : "badge-green"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
              {missingCount > 0 ? `교사 미등록 ${missingCount}과목` : "편제 전 과목 교사 확보 완료"}
            </span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(185px, 1fr))", gap: 8 }}>
            {subjectCoverage.map((row) => (
              <div
                key={row.subject}
                style={{
                  padding: "8px 10px",
                  borderRadius: 10,
                  border: row.teacherCount === 0 ? "1px solid #ffc9c9" : "1px solid var(--border)",
                  background: row.teacherCount === 0 ? "#fff5f5" : "var(--surface-alt)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                  <b style={{ fontSize: 13 }}>{row.subject}</b>
                  <span className={`badge ${row.teacherCount === 0 ? "badge-red" : "badge-green"}`}>
                    {row.teacherCount === 0 ? "미등록" : `${row.teacherCount}명`}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: "#475569" }}>
                  총 {row.totalHours}시간 · 1인 평균 {row.avgHours}{row.avgHours !== "-" ? "h" : ""}
                </div>
                {row.names.length > 0 && (
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {row.names.join(", ")}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <TeacherManagerCard
        serverUrl={serverUrl}
        user={user}
        teachers={teachers}
        onRefresh={onRefresh}
        onNotify={onNotify}
        defaultSchoolLevel={config?.schoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH"}
      />

      {hasRole(user, "MASTER") && (
        <FoldCard
          title="4-2. 업무분장 권한 매트릭스 (시간표·시험감독·행사 담당자 지정)"
          badge={`교원 ${facultyTeachers.length}명`}
          defaultOpen={false}
          actions={<span className="badge badge-blue"><Shield size={11} /> 최고관리자 전용</span>}
        >
          <RoleMatrixPanel
            serverUrl={serverUrl}
            user={user}
            facultyTeachers={facultyTeachers}
            systemAdmin={systemAdmin}
            roleTargets={roleTargets}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />
        </FoldCard>
      )}
    </div>
  );
}
