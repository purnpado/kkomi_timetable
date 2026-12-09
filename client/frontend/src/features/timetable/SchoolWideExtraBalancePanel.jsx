import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, Plus, Save, Scale, Sparkles, Trash2 } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { FoldCard, HelpTip } from "../../components/ui/SmartVisualKit";
import { computeSchoolWideBalance, isExtraCurriculumSubject } from "./schoolWideLoadBalancer";

const EXTRA_PRESETS = ["창체(자율)", "창체(진로)", "동아리", "학교스포츠클럽", "자유학기(주제선택)", "자유학기(예술체육)", "자유학기(진로탐색)"];
const CUSTOM_OPTION_VALUE = "__CUSTOM__";

// SchoolWideExtraBalancePanel은 전교 평균 시수 비교와 함께
// 비교과(창체·자유학기·스포츠클럽 등)의 [자동 균등 배분] 및 [일과계 수동 배정·저장]을 제공합니다.
export default function SchoolWideExtraBalancePanel({
  serverUrl,
  user,
  config,
  teachers = [],
  defaultOpen = false,
  onHandOffDept,
  onSaved,
  onNotify,
}) {
  const balance = useMemo(() => computeSchoolWideBalance(config, teachers), [config, teachers]);
  // 우리 학교 창체·협업 슬롯 과목 + 편제표 비교과 과목 + 기본 프리셋을 모두 모아 드롭다운에 표시합니다.
  const extraOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    const add = (raw) => {
      const s = String(raw || "").trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      list.push(s);
    };
    (config?.creativeActivities || []).forEach((ca) => {
      add(ca?.title);
      add(ca?.subject);
    });
    (config?.curriculumSubjects || []).forEach((item) => {
      if (isExtraCurriculumSubject(item?.subject, item?.group)) {
        add(item?.subject);
      }
    });
    EXTRA_PRESETS.forEach(add);
    return list;
  }, [config?.creativeActivities, config?.curriculumSubjects]);

  const [draftMap, setDraftMap] = useState(() => ({ ...(config?.deptDistributedExtras || {}) }));
  const [addingSubj, setAddingSubj] = useState("");
  const [addSelect, setAddSelect] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [addGrade, setAddGrade] = useState(1);
  const [addHours, setAddHours] = useState(2);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraftMap({ ...(config?.deptDistributedExtras || {}) });
  }, [config?.deptDistributedExtras]);

  if (!config || balance.deptRows.length === 0) return null;

  const deficitCount = balance.deptRows.filter((r) => r.teacherCount > 0 && r.gapFromSchoolAvg < -0.5).length;

  const handleAutoFill = () => {
    const next = {};
    balance.deptRows.forEach((row) => {
      if (row.allocatedExtras.length > 0) {
        next[row.subject] = row.allocatedExtras.map((ex) => ({
          title: ex.title,
          grade: Number(ex.grade || 1),
          hours: Number(ex.hours || 0),
        }));
      }
    });
    setDraftMap(next);
    onNotify?.("비교과 자동 배분 채우기 완료", "부족 교과에 비교과 시수가 자동 채워졌습니다. 필요 시 수동 수정 후 [저장]해 주세요.");
  };

  const openManualAdd = (subj) => {
    setAddingSubj(subj);
    setAddSelect(extraOptions[0] || CUSTOM_OPTION_VALUE);
    setCustomTitle("");
  };

  const handleAddManual = (subj) => {
    const rawTitle = addSelect === CUSTOM_OPTION_VALUE ? customTitle : addSelect;
    const cleanTitle = String(rawTitle || "").trim();
    const hrs = Math.max(1, Number(addHours) || 1);
    if (!cleanTitle) {
      onNotify?.("비교과명 입력 필요", "추가할 비교과 과목을 선택하거나 직접 입력해 주세요.", true);
      return;
    }
    setDraftMap((prev) => ({
      ...prev,
      [subj]: [...(prev[subj] || []), { title: cleanTitle, grade: Number(addGrade) || 1, hours: hrs }],
    }));
    setAddingSubj("");
    setCustomTitle("");
  };

  const handleRemoveExtra = (subj, idx) => {
    setDraftMap((prev) => {
      const list = (prev[subj] || []).filter((_, i) => i !== idx);
      const next = { ...prev };
      if (list.length > 0) next[subj] = list;
      else delete next[subj];
      return next;
    });
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      await apiFetch(serverUrl, "/api/timetable/config", user.id, {
        method: "POST",
        body: JSON.stringify({ ...config, deptDistributedExtras: draftMap }),
      });
      onNotify?.("교과별 비교과 배정 저장 완료", "저장된 비교과 시수가 각 교과 시수 배정 화면과 배포 양식에 자동 반영됩니다.");
      onSaved?.();
    } catch (err) {
      onNotify?.("비교과 배정 저장 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FoldCard
      title="전교 평균 시수 비교 · 비교과(창체·자유학기·스동) 자동/수동 교과 배정"
      badge={`학교 평균 ${balance.schoolAvgHours.toFixed(1)}h · 부족 교과 ${deficitCount}개 · 교과외 ${balance.totalExtraHours}h`}
      defaultOpen={defaultOpen}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
              <Scale size={12} /> 전교 총 {balance.totalSchoolHours}h (교과 {balance.totalRegularHours} + 비교과 {balance.totalExtraHours})
            </span>
            <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
              1인당 평균 {balance.schoolAvgHours.toFixed(1)}h (본교 {balance.totalTeachers}명)
            </span>
            {balance.excludedIncomingCount > 0 && (
              <span
                className="badge badge-gray"
                style={{ fontVariantNumeric: "tabular-nums" }}
                title={`평균 산출 제외(순회오심): ${(balance.excludedIncomingNames || []).join(", ")}`}
              >
                순회오심 {balance.excludedIncomingCount}명{balance.totalIncomingHours > 0 ? `(-${balance.totalIncomingHours}h)` : ""} 제외
              </span>
            )}
            <HelpTip
              label="평균 시수 산출 기준"
              text="타교에서 본교로 순회 오는 교사(순회오심)는 본교 1인당 평균 분모에서 제외합니다. 주담당 없이 겸임교사가 맡는 교과 시수는 해당 겸임교사의 주담당 교과 시수에 자동 합산됩니다."
            />
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={handleAutoFill}>
              <Sparkles size={12} /> 부족 교과 자동 배분 채우기
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setDraftMap({})}>
              <Trash2 size={12} /> 배정 비우기
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={saving} onClick={handleSaveAll}>
              <Save size={12} /> {saving ? "저장 중..." : "교과별 비교과 배정 저장"}
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table table-compact" style={{ fontSize: 12 }}>
            <thead>
              <tr>
                <th>교과</th>
                <th>교사</th>
                <th>교과 평균</th>
                <th>학교 평균 대비</th>
                <th>배정된 비교과 시수 (자동·수동 편집)</th>
                <th>최종 평균</th>
                <th>이동</th>
              </tr>
            </thead>
            <tbody>
              {balance.deptRows.map((row) => {
                const isDeficit = row.teacherCount > 0 && row.gapFromSchoolAvg < -0.5;
                const isSurplus = row.teacherCount > 0 && row.gapFromSchoolAvg > 0.8;
                const assignedList = draftMap[row.subject] || [];
                const extraSum = assignedList.reduce((s, ex) => s + Number(ex.hours || 0), 0);
                const baseEffectiveHours = row.effectiveDeptHours ?? row.deptHours;
                const finalAvg = row.teacherCount > 0 ? (baseEffectiveHours + extraSum) / row.teacherCount : 0;
                return (
                  <tr key={row.subject}>
                    <td>
                      <b>{row.subject}</b>
                      {row.concurrentAddedHours > 0 && (
                        <div style={{ marginTop: 2 }}>
                          <span
                            className="badge badge-blue"
                            style={{ fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}
                            title={(row.concurrentDetails || []).map((d) => `${d.fromSubject} ${d.hours}h (${d.teacherNames.join("·")})`).join(", ")}
                          >
                            겸임 +{row.concurrentAddedHours}h 합산
                          </span>
                        </div>
                      )}
                    </td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>
                      {row.teacherCount > 0 ? `${row.teacherCount}명` : "0명"}
                      {row.incomingTeacherCount > 0 && (
                        <span className="badge badge-gray" style={{ marginLeft: 4, fontSize: 10.5 }} title={`순회오심(평균 제외): ${(row.incomingTeacherNames || []).join(", ")}`}>
                          순회오심 {row.incomingTeacherCount}명
                        </span>
                      )}
                      {row.subTeacherCount > 0 && (
                        <span className="badge badge-blue" style={{ marginLeft: 4, fontSize: 10.5 }} title={`겸임: ${(row.subTeacherNames || []).join(", ")}`}>
                          겸임 {row.subTeacherCount}명
                        </span>
                      )}
                    </td>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>
                      {row.teacherCount > 0 ? `${row.deptAvg.toFixed(1)}h` : row.incomingHours > 0 ? `${row.incomingHours}h (순회)` : "-"}
                    </td>
                    <td>
                      {row.teacherCount === 0 ? (
                        row.mergedIntoDepts?.length > 0 ? (
                          <span className="badge badge-blue" title={`겸임 시수 합산됨: ${row.mergedIntoDepts.join(", ")}`}>
                            겸임 합산 → {row.mergedIntoDepts.join(", ")}
                          </span>
                        ) : row.incomingTeacherCount > 0 ? (
                          <span className="badge badge-gray" title={`순회오심: ${(row.incomingTeacherNames || []).join(", ")}`}>
                            순회오심 전담 (평균 제외)
                          </span>
                        ) : row.subTeacherCount > 0 ? (
                          <span className="badge badge-blue" title={`겸임 담당: ${(row.subTeacherNames || []).join(", ")}`}>
                            겸임 운영 ({(row.subTeacherNames || []).join(", ")})
                          </span>
                        ) : (
                          <span className="badge badge-gray">교사 미등록</span>
                        )
                      ) : (
                        <span className={`badge ${isDeficit ? "badge-amber" : isSurplus ? "badge-blue" : "badge-green"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                          {row.gapFromSchoolAvg >= 0 ? "+" : ""}{row.gapFromSchoolAvg.toFixed(1)}h {isDeficit ? "(부족)" : isSurplus ? "(충분)" : "(적정)"}
                        </span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                        {assignedList.map((ex, i) => (
                          <span key={`${ex.title}-${ex.grade}-${i}`} className="badge badge-amber" style={{ fontSize: 11, gap: 4 }}>
                            {ex.title} ({ex.grade}학 {ex.hours}h)
                            <button type="button" style={{ border: 0, background: "none", cursor: "pointer", color: "#c92a2a", fontWeight: 800, padding: 0 }} onClick={() => handleRemoveExtra(row.subject, i)}>×</button>
                          </span>
                        ))}
                        {addingSubj === row.subject ? (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
                            <select
                              className="select"
                              style={{ minWidth: 132, maxWidth: 180, padding: "2px 6px", fontSize: 11 }}
                              value={addSelect}
                              onChange={(e) => setAddSelect(e.target.value)}
                            >
                              {extraOptions.map((opt) => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                              <option value={CUSTOM_OPTION_VALUE}>✏️ 직접 입력...</option>
                            </select>
                            {addSelect === CUSTOM_OPTION_VALUE && (
                              <input
                                className="input"
                                style={{ width: 124, padding: "2px 6px", fontSize: 11 }}
                                value={customTitle}
                                onChange={(e) => setCustomTitle(e.target.value)}
                                placeholder="비교과명 직접 입력"
                                autoFocus
                              />
                            )}
                            <select className="select" style={{ width: 58, padding: "2px 4px", fontSize: 11 }} value={addGrade} onChange={(e) => setAddGrade(Number(e.target.value))}>
                              {[1, 2, 3].map((g) => <option key={g} value={g}>{g}학</option>)}
                            </select>
                            <input type="number" min={1} max={20} className="input" style={{ width: 44, padding: "2px 4px", fontSize: 11, textAlign: "center" }} value={addHours} onChange={(e) => setAddHours(e.target.value)} />
                            <button type="button" className="btn btn-sm btn-primary" style={{ padding: "2px 7px", fontSize: 11 }} onClick={() => handleAddManual(row.subject)}>추가</button>
                            <button type="button" className="btn btn-sm" style={{ padding: "2px 6px", fontSize: 11 }} onClick={() => setAddingSubj("")}>취소</button>
                          </div>
                        ) : (
                          <button type="button" className="btn btn-sm" style={{ padding: "2px 7px", fontSize: 11 }} onClick={() => openManualAdd(row.subject)}>
                            <Plus size={11} /> 수동 추가
                          </button>
                        )}
                      </div>
                    </td>
                    <td style={{ fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
                      {row.teacherCount > 0 ? `${finalAvg.toFixed(1)}h` : "-"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ fontSize: 11, padding: "3px 8px" }}
                        disabled={row.teacherCount === 0 && row.subTeacherCount === 0 && row.incomingTeacherCount === 0}
                        onClick={() => onHandOffDept?.(row.subject, assignedList)}
                      >
                        열기 <ArrowRight size={11} />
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
