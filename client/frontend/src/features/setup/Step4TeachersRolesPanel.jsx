import React, { useMemo } from "react";
import { Users } from "lucide-react";
import { isFacultyTeacher } from "../../events/eventStore";
import { FoldCard } from "../../components/ui/SmartVisualKit";
import Step4CurriculumTeacherBoard from "./Step4CurriculumTeacherBoard";
import TeacherManagerCard from "../admin-remote/TeacherManagerCard";

// Step4TeachersRolesPanel은 4단계(편제표 과목별 교사 빠른 생성 · 비교과 등록 · 상세 명렬표/엑셀 입출력) 패널입니다.
export default function Step4TeachersRolesPanel({ serverUrl, user, config, teachers, onRefresh, onNotify }) {
  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Step4CurriculumTeacherBoard
        serverUrl={serverUrl}
        user={user}
        config={config}
        teachers={teachers}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      <FoldCard
        title="4-3. 전체 교사 명렬표 · 엑셀 업로드 · 순회/상세 수정"
        subtitle="엑셀 명부 일괄 업로드, 한글·인쇄 출력, 순회근무·전입일·겸임과목 등 상세 편집이 필요할 때 펼치세요."
        badge={`전체 ${facultyTeachers.length}명`}
        defaultOpen={false}
        actions={
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
            <Users size={11} /> 상세 관리
          </span>
        }
      >
        <TeacherManagerCard
          serverUrl={serverUrl}
          user={user}
          teachers={teachers}
          onRefresh={onRefresh}
          onNotify={onNotify}
          defaultSchoolLevel={config?.schoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH"}
        />
      </FoldCard>
    </div>
  );
}
