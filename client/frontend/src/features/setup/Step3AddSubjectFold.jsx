import React, { useState } from "react";
import { Plus } from "lucide-react";
import { deriveShortSubject, findSubjectMeta } from "../../constants/curriculum2022";
import { isNonGradedSubjectRow } from "../../constants/curriculumPresets2022";
import { FoldCard } from "../../components/ui/SmartVisualKit";

// Step3AddSubjectFold는 편제표에 개별 과목을 직접 추가하는 접이식 입력 카드입니다.
export default function Step3AddSubjectFold({
  groupNames,
  allLevelSubjects,
  specialRooms = [],
  isGradeFree,
  defaultOpen = false,
  onAddSubject,
}) {
  const [newGroup, setNewGroup] = useState("국어");
  const [newSubject, setNewSubject] = useState("");
  const [newHours, setNewHours] = useState({ 1: 3, 2: 3, 3: 3 });
  const [newRoom, setNewRoom] = useState("");
  const [newBlock, setNewBlock] = useState(1);

  const handleSubmit = (e) => {
    e.preventDefault();
    const subj = newSubject.trim();
    if (!subj) return;
    const meta = findSubjectMeta(subj);
    const grp = newGroup.trim() || meta?.group || "기타";
    const nonGraded = isNonGradedSubjectRow({ group: grp, subject: subj });
    onAddSubject({
      id: `curr-${Date.now()}`,
      group: grp,
      subject: subj,
      shortSubject: meta?.shortName || deriveShortSubject(subj),
      gradeHours: {
        1: Math.max(0, Number(newHours[1] || 0)),
        2: Math.max(0, Number(newHours[2] || 0)),
        3: Math.max(0, Number(newHours[3] || 0)),
      },
      gradeHasExam: {
        1: !nonGraded && !isGradeFree(1),
        2: !nonGraded && !isGradeFree(2),
        3: !nonGraded && !isGradeFree(3),
      },
      isFreeSemester: { 1: isGradeFree(1), 2: isGradeFree(2), 3: isGradeFree(3) },
      isNonGraded: nonGraded,
      dedicatedRoom: newRoom.trim() || meta?.defaultRoom || "",
      blockHours: Math.max(1, Number(newBlock) || 1),
    });
    setNewSubject("");
    setNewRoom("");
  };

  return (
    <FoldCard
      title="새 과목 직접 추가하기"
      subtitle="표준 편제표나 파일 업로드에 없는 학교 특색 과목·선택 과목을 직접 추가할 때 펼쳐서 사용하세요."
      defaultOpen={defaultOpen}
    >
      <form
        onSubmit={handleSubmit}
        className="surface-flat"
        style={{ display: "grid", gridTemplateColumns: "130px minmax(150px, 1.3fr) 58px 58px 58px 115px 58px auto", gap: 6, alignItems: "center" }}
      >
        <select className="select" value={newGroup} onChange={(e) => setNewGroup(e.target.value)}>
          {groupNames.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <input
          className="input"
          list="setup-curr-subjects-2022"
          placeholder="과목명 (예: 확률과 통계)"
          value={newSubject}
          onChange={(e) => {
            const v = e.target.value;
            setNewSubject(v);
            const meta = findSubjectMeta(v);
            if (meta?.defaultRoom) setNewRoom(meta.defaultRoom);
            if (meta?.group) setNewGroup(meta.group);
          }}
          required
        />
        {[1, 2, 3].map((g) => (
          <input
            key={g}
            className="input"
            type="number"
            min={0}
            max={12}
            placeholder={`${g}학`}
            title={`${g}학년 주당 시수`}
            value={newHours[g]}
            onChange={(e) => setNewHours({ ...newHours, [g]: Number(e.target.value) || 0 })}
          />
        ))}
        <select className="select" value={newRoom} onChange={(e) => setNewRoom(e.target.value)}>
          <option value="">일반교실</option>
          {specialRooms.map((rm) => <option key={rm.id} value={rm.name}>{rm.name}</option>)}
        </select>
        <input className="input" type="number" min={1} max={4} title="연속시수" value={newBlock} onChange={(e) => setNewBlock(e.target.value)} />
        <button type="submit" className="btn btn-sm btn-primary">
          <Plus size={13} /> 추가
        </button>
        <datalist id="setup-curr-subjects-2022">
          {allLevelSubjects.map((item) => <option key={item.name} value={item.name}>{item.group}</option>)}
        </datalist>
      </form>
    </FoldCard>
  );
}
