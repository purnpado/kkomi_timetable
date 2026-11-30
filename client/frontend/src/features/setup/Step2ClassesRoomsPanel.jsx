import React, { useMemo, useState } from "react";
import { Briefcase, Building2, Layers, Plus, Sparkles, Trash2, X } from "lucide-react";
import { DAILY_LIMIT_PRESETS, DEFAULT_SCHOOL_DEPARTMENTS, getCurriculumGradeTotals, getDailyLimitTotals } from "../../constants/curriculumPresets2022";
import { HelpTip, NumberStepper, SwitchToggle } from "../../components/ui/SmartVisualKit";

const DAY_LABELS = [
  { key: 1, label: "월" },
  { key: 2, label: "화" },
  { key: 3, label: "수" },
  { key: 4, label: "목" },
  { key: 5, label: "금" },
];

// Step2ClassesRoomsPanel은 2단계(학년별 학급수 · 요일별 기준시수 · 특별실 · 업무부서)를 1단 여유 배치와 스테퍼 입력기로 제공합니다.
export default function Step2ClassesRoomsPanel({ config, onChangeConfig }) {
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomSubj, setNewRoomSubj] = useState("과학");
  const [newRoomMax, setNewRoomMax] = useState(1);
  const [newDeptName, setNewDeptName] = useState("");

  const hasVirtualAny = [1, 2, 3].some((g) => Number(config?.virtualClassCounts?.[g] || 0) > 0);
  const [showVirtualCol, setShowVirtualCol] = useState(config?.schoolLevel === "HIGH" || hasVirtualAny);

  const departments = useMemo(
    () => (Array.isArray(config?.departments) ? config.departments.map((d) => String(d || "").trim()).filter(Boolean) : []),
    [config?.departments]
  );
  const dailyTotals = getDailyLimitTotals(config?.dailyPeriodLimits || {});
  const currTotals = useMemo(() => getCurriculumGradeTotals(config?.curriculumSubjects || []), [config?.curriculumSubjects]);
  const totalClasses = [1, 2, 3].reduce((acc, g) => acc + Number(config?.gradeClassCounts?.[g] || 0), 0);

  const handleAddDepartment = (e) => {
    e.preventDefault();
    const clean = newDeptName.trim();
    if (!clean) return;
    if (departments.includes(clean)) {
      setNewDeptName("");
      return;
    }
    onChangeConfig({ ...config, departments: [...departments, clean] });
    setNewDeptName("");
  };

  const handleRemoveDepartment = (dept) => {
    onChangeConfig({ ...config, departments: departments.filter((d) => d !== dept) });
  };

  const handleLoadDefaultDepartments = () => {
    const merged = Array.from(new Set([...departments, ...DEFAULT_SCHOOL_DEPARTMENTS]));
    onChangeConfig({ ...config, departments: merged });
  };

  const updateSpecialRoom = (rmId, patch) => {
    onChangeConfig({
      ...config,
      specialRooms: (config.specialRooms || []).map((r) => (r.id === rmId ? { ...r, ...patch } : r)),
    });
  };

  const applyDailyPreset = (presetKey) => {
    const preset = DAILY_LIMIT_PRESETS[presetKey];
    if (!preset) return;
    onChangeConfig({
      ...config,
      dailyPeriodLimits: {
        1: { ...preset.limits[1] },
        2: { ...preset.limits[2] },
        3: { ...preset.limits[3] },
      },
    });
  };

  const handleAddRoom = (e) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    const next = [
      ...(config.specialRooms || []),
      {
        id: `rm-${Date.now()}`,
        name: newRoomName.trim(),
        subject: newRoomSubj.trim(),
        capacity: 35,
        maxConcurrent: Math.max(1, Number(newRoomMax) || 1),
      },
    ];
    onChangeConfig({ ...config, specialRooms: next });
    setNewRoomName("");
    setNewRoomMax(1);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div className="setup-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Layers size={16} color="#3b5bdb" />
              <h3 style={{ margin: 0, fontSize: 15.5 }}>2-1. 학년별 학급수 & 요일별 기준 시수</h3>
              <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>총 {totalClasses}학급</span>
              <HelpTip
                label="요일별 기준 시수"
                text="각 학년이 월~금요일에 몇 교시까지 수업하는지 입력합니다. 주당 합계는 3단계 교육과정 편제표 총 시수와 자동으로 대조됩니다."
              />
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              자주 쓰는 표준 시수 버튼을 누른 뒤 우리 학교 요일별 교시 수만 살짝 조정하면 간편합니다.
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <SwitchToggle
              checked={showVirtualCol}
              onCheckedChange={setShowVirtualCol}
              label="가상(선택)반 열 표시"
            />
          </div>
        </div>

        <div className="surface-flat" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#475569", marginRight: 4 }}>빠른 시수 프리셋:</span>
          {Object.entries(DAILY_LIMIT_PRESETS).map(([k, p]) => (
            <button key={k} type="button" className="btn btn-sm" onClick={() => applyDailyPreset(k)}>
              {p.label}
            </button>
          ))}
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 78 }}>학년</th>
                <th>실제 학급수</th>
                {showVirtualCol && <th>가상(선택)반</th>}
                {DAY_LABELS.map((d) => (
                  <th key={d.key} style={{ textAlign: "center" }}>{d.label}요일</th>
                ))}
                <th style={{ textAlign: "right" }}>주당 합계</th>
              </tr>
            </thead>
            <tbody>
              {[1, 2, 3].map((g) => {
                const limits = config.dailyPeriodLimits?.[g] || { 1: 6, 2: 6, 3: 6, 4: 6, 5: 6 };
                const totalH = dailyTotals[g];
                const currH = currTotals[g];
                const hasCurr = (config?.curriculumSubjects || []).length > 0 && currH > 0;
                const matched = hasCurr && currH === totalH;
                const badgeTone = !hasCurr ? "blue" : matched ? "green" : "amber";
                return (
                  <tr key={g}>
                    <td style={{ fontWeight: 800, whiteSpace: "nowrap" }}>{g}학년</td>
                    <td>
                      <NumberStepper
                        value={config.gradeClassCounts?.[g] ?? 0}
                        min={0}
                        max={20}
                        ariaLabel={`${g}학년 실제 학급수`}
                        onChange={(val) =>
                          onChangeConfig({
                            ...config,
                            gradeClassCounts: { ...(config.gradeClassCounts || {}), [g]: val },
                          })
                        }
                      />
                    </td>
                    {showVirtualCol && (
                      <td>
                        <NumberStepper
                          value={config.virtualClassCounts?.[g] ?? 0}
                          min={0}
                          max={15}
                          ariaLabel={`${g}학년 가상 선택반`}
                          onChange={(val) =>
                            onChangeConfig({
                              ...config,
                              virtualClassCounts: { ...(config.virtualClassCounts || {}), [g]: val },
                            })
                          }
                        />
                      </td>
                    )}
                    {DAY_LABELS.map((d) => (
                      <td key={d.key} style={{ textAlign: "center" }}>
                        <NumberStepper
                          value={limits[d.key] ?? 6}
                          min={0}
                          max={8}
                          ariaLabel={`${g}학년 ${d.label}요일 교시`}
                          onChange={(val) =>
                            onChangeConfig({
                              ...config,
                              dailyPeriodLimits: {
                                ...(config.dailyPeriodLimits || {}),
                                [g]: { ...limits, [d.key]: val },
                              },
                            })
                          }
                        />
                      </td>
                    ))}
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span className={`badge badge-${badgeTone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                          {totalH}시간
                        </span>
                        {hasCurr && !matched && (
                          <span style={{ fontSize: 11, color: "#b85c00", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                            (편제 {currH}h)
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="setup-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Building2 size={16} color="#3b5bdb" />
              <h3 style={{ margin: 0, fontSize: 15.5 }}>2-2. 특별실 · 교과교실제 관리</h3>
              <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                {(config.specialRooms || []).length}실 등록됨
              </span>
              <HelpTip
                label="교과교실제 · 특별실 예약 연동"
                text="교과교실제를 켜면 체육관·과학실 등 특별실의 동시 수용 한도까지 시간표 중복을 차단하며, 담당교사·승인 방식을 지정하면 특별실 예약 메뉴와 자동 연동됩니다."
              />
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              과학실·음악실·체육관 등 공용 특별실을 등록하고, 필요 시 예약 승인 담당교사를 지정하세요.
            </div>
          </div>
          <SwitchToggle
            checked={config.subjectClassroomMode !== false}
            onCheckedChange={(checked) => onChangeConfig({ ...config, subjectClassroomMode: checked })}
            label="교과교실제 활성화"
          />
        </div>

        <form
          onSubmit={handleAddRoom}
          className="surface-flat"
          style={{ display: "grid", gridTemplateColumns: "minmax(160px, 1.4fr) minmax(120px, 1fr) auto auto", gap: 8, alignItems: "center", marginBottom: 14 }}
        >
          <input
            className="input"
            placeholder="특별실명 (예: 과학실1, 컴퓨터실)"
            value={newRoomName}
            onChange={(e) => setNewRoomName(e.target.value)}
            required
          />
          <input
            className="input"
            placeholder="관련 교과 (예: 과학, 정보)"
            value={newRoomSubj}
            onChange={(e) => setNewRoomSubj(e.target.value)}
          />
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#475569", whiteSpace: "nowrap" }}>동시 수용</span>
            <NumberStepper value={newRoomMax} min={1} max={10} ariaLabel="동시 수용 학급수" onChange={setNewRoomMax} />
          </div>
          <button type="submit" className="btn btn-sm btn-primary">
            <Plus size={13} /> 특별실 추가
          </button>
        </form>

        {(config.specialRooms || []).length === 0 ? (
          <div style={{ textAlign: "center", padding: "22px 12px", color: "#64748b", fontSize: 13 }}>
            등록된 특별실이 없습니다. 위 입력 칸에서 과학실·컴퓨터실·체육관 등을 추가해 주세요.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>특별실명</th>
                  <th>관련 교과</th>
                  <th>동시 수용</th>
                  <th>예약 담당교사</th>
                  <th>예약 승인 방식</th>
                  <th style={{ width: 56, textAlign: "center" }}>삭제</th>
                </tr>
              </thead>
              <tbody>
                {(config.specialRooms || []).map((rm) => (
                  <tr key={rm.id}>
                    <td style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{rm.name}</td>
                    <td style={{ color: "#475569", whiteSpace: "nowrap" }}>{rm.subject || "공용"}</td>
                    <td>
                      <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                        동시 {rm.maxConcurrent || 1}팀
                      </span>
                    </td>
                    <td>
                      {rm.managerTeacherName ? (
                        <span className="badge badge-blue">{rm.managerTeacherName}</span>
                      ) : (
                        <span style={{ fontSize: 12, color: "#94a3b8" }}>5단계에서 배치</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`badge ${rm.requireApproval ? "badge-amber" : "badge-green"}`}
                        style={{ cursor: "pointer", border: 0 }}
                        title="클릭하여 즉시 예약 / 담당교사 승인 필요 전환"
                        onClick={() => updateSpecialRoom(rm.id, { requireApproval: !rm.requireApproval })}
                      >
                        {rm.requireApproval ? "담당교사 승인 필요" : "즉시 예약"}
                      </button>
                    </td>
                    <td style={{ textAlign: "center" }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        style={{ padding: "4px 7px" }}
                        aria-label={`${rm.name} 삭제`}
                        onClick={() => onChangeConfig({ ...config, specialRooms: (config.specialRooms || []).filter((r) => r.id !== rm.id) })}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="setup-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Briefcase size={16} color="#3b5bdb" />
              <h3 style={{ margin: 0, fontSize: 15.5 }}>2-3. 우리 학교 업무부서 목록</h3>
              <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                {departments.length}개 부서
              </span>
              <HelpTip
                label="업무부서 · 주중·월중행사 연동"
                text="여기서 등록한 업무부서에 5단계에서 교직원을 끌어다 놓으면, 주중·월중행사 입력 시 본인 부서와 부서별 담당자가 자동으로 표시됩니다."
              />
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              학교마다 다른 업무부서 이름을 먼저 만들어 두면, 5단계에서 교직원을 끌어다 배치할 수 있습니다.
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={handleLoadDefaultDepartments}>
            <Sparkles size={13} /> 표준 부서 불러오기
          </button>
        </div>

        <form onSubmit={handleAddDepartment} className="surface-flat" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
          <input
            className="input"
            placeholder="업무부서명 입력 (예: 교무기획부, 학생생활안전부, 교육정보부, 행정실)"
            value={newDeptName}
            onChange={(e) => setNewDeptName(e.target.value)}
          />
          <button type="submit" className="btn btn-sm btn-primary" style={{ whiteSpace: "nowrap" }}>
            <Plus size={13} /> 부서 추가
          </button>
        </form>

        {departments.length === 0 ? (
          <div style={{ textAlign: "center", padding: "18px 12px", color: "#64748b", fontSize: 13 }}>
            등록된 업무부서가 없습니다. 위 입력 칸이나 [표준 부서 불러오기] 버튼으로 우리 학교 부서를 추가하세요.
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {departments.map((dept) => (
              <span
                key={dept}
                className="badge badge-blue"
                style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 10px", fontSize: 12.5 }}
              >
                {dept}
                <button
                  type="button"
                  aria-label={`${dept} 삭제`}
                  onClick={() => handleRemoveDepartment(dept)}
                  style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", padding: 0, display: "inline-flex" }}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
