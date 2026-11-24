import React, { useState } from "react";
import { UserPlus } from "lucide-react";

// ExpertTeacherInviteBar는 소규모학교 다교과 겸임·스포츠클럽·자유학기 수업을 위해
// 다른 교과 선생님을 현재 과목 배정 후보로 초빙하고, 동시수업 그룹(타임명)을 지정하는 도구 막대입니다.
export default function ExpertTeacherInviteBar({
  allTeachers,
  matchedIds,
  invitedIds,
  onToggleInvite,
  simultaneousGroup,
  onChangeSimGroup,
}) {
  const [open, setOpen] = useState(false);
  const candidates = (allTeachers || []).filter((t) => !matchedIds.has(t.id) || invitedIds.includes(t.id));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 10px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className={`btn btn-sm ${open || invitedIds.length > 0 ? "btn-primary" : ""}`} onClick={() => setOpen((v) => !v)}>
            <UserPlus size={13} /> 타교과·겸임 교사 초빙 ({invitedIds.length}명)
          </button>
          <span style={{ fontSize: 11.5, color: "#64748b" }}>
            스포츠클럽·자유학기·소규모 겸임 시 다른 교과 교사를 선택해 함께 시수를 배정할 수 있습니다.
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569" }}>동시수업 묶음(타임명):</span>
          <input
            className="input"
            style={{ width: 155, padding: "4px 8px", fontSize: 12 }}
            placeholder="선택 (예: 스포츠A, 주제1)"
            value={simultaneousGroup}
            onChange={(e) => onChangeSimGroup(e.target.value)}
          />
        </div>
      </div>

      {open && (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", paddingTop: 4, borderTop: "1px dashed #cbd5e1" }}>
          {candidates.length === 0 ? (
            <span style={{ fontSize: 11.5, color: "#64748b" }}>추가 초빙 가능한 타교과 교원이 없습니다.</span>
          ) : (
            candidates.map((t) => {
              const invited = invitedIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`btn btn-sm ${invited ? "btn-green" : ""}`}
                  style={{ fontSize: 11, padding: "3px 8px" }}
                  onClick={() => onToggleInvite(t.id)}
                >
                  {invited ? "초빙됨 · " : "+ "}
                  {t.name} ({t.subject})
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
