import React, { useMemo, useState } from "react";
import { Building2, Layers, Plus } from "lucide-react";
import { DAILY_LIMIT_PRESETS, getDailyLimitTotals } from "../../constants/curriculumPresets2022";
import { isFacultyTeacher } from "../../events/eventStore";
import { HelpTip, SwitchToggle } from "../../components/ui/SmartVisualKit";

const DAY_LABELS = [
  { key: 1, label: "월" },
  { key: 2, label: "화" },
  { key: 3, label: "수" },
  { key: 4, label: "목" },
  { key: 5, label: "금" },
];

// Step2ClassesRoomsPanel은 2단계(학년별 학급수 · 가상 선택반 · 요일별 기준시수 · 특별실) 설정 패널입니다.
export default function Step2ClassesRoomsPanel({ config, teachers = [], onChangeConfig }) {
  const [newRoomName, setNewRoomName] = useState("");
  const [newRoomSubj, setNewRoomSubj] = useState("과학");
  const [newRoomMax, setNewRoomMax] = useState(1);

  const facultyList = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);

  const updateSpecialRoom = (rmId, patch) => {
    onChangeConfig({
      ...config,
      specialRooms: (config.specialRooms || []).map((r) => (r.id === rmId ? { ...r, ...patch } : r)),
    });
  };

  const dailyTotals = getDailyLimitTotals(config?.dailyPeriodLimits || {});
  const totalClasses = [1, 2, 3].reduce((acc, g) => acc + Number(config?.gradeClassCounts?.[g] || 0), 0);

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

  return (
    <div className="grid-2">
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Layers size={16} color="#3b5bdb" />
            <h3 style={{ margin: 0, fontSize: 15 }}>2-1. 학년별 학급수 & 요일별 기준 시수</h3>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>총 {totalClasses}학급</span>
          </div>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {Object.entries(DAILY_LIMIT_PRESETS).map(([k, p]) => (
              <button key={k} type="button" className="btn btn-sm" style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => applyDailyPreset(k)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <table className="table">
          <thead>
            <tr>
              <th>학년</th>
              <th>실제 학급수</th>
              <th>가상(선택)반</th>
              {DAY_LABELS.map((d) => <th key={d.key}>{d.label}</th>)}
              <th>주 계</th>
            </tr>
          </thead>
          <tbody>
            {[1, 2, 3].map((g) => {
              const limits = config.dailyPeriodLimits?.[g] || { 1: 6, 2: 6, 3: 6, 4: 6, 5: 6 };
              return (
                <tr key={g}>
                  <td><b>{g}학년</b></td>
                  <td>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={20}
                      style={{ width: 56, padding: "4px 6px", fontVariantNumeric: "tabular-nums" }}
                      value={config.gradeClassCounts?.[g] ?? 0}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          gradeClassCounts: { ...(config.gradeClassCounts || {}), [g]: Math.max(0, Number(e.target.value) || 0) },
                        })
                      }
                    />
                  </td>
                  <td>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={15}
                      style={{ width: 56, padding: "4px 6px", fontVariantNumeric: "tabular-nums" }}
                      value={config.virtualClassCounts?.[g] ?? 0}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          virtualClassCounts: { ...(config.virtualClassCounts || {}), [g]: Math.max(0, Number(e.target.value) || 0) },
                        })
                      }
                    />
                  </td>
                  {DAY_LABELS.map((d) => (
                    <td key={d.key}>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        max={8}
                        style={{ width: 46, padding: "4px 5px", fontVariantNumeric: "tabular-nums" }}
                        value={limits[d.key] ?? 6}
                        onChange={(e) =>
                          onChangeConfig({
                            ...config,
                            dailyPeriodLimits: {
                              ...(config.dailyPeriodLimits || {}),
                              [g]: { ...limits, [d.key]: Math.max(0, Number(e.target.value) || 0) },
                            },
                          })
                        }
                      />
                    </td>
                  ))}
                  <td>
                    <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {dailyTotals[g]}시간
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div style={{ fontSize: 12, color: "#64748b", marginTop: 10 }}>
          요일별 기준 시수 합계는 3단계 교육과정 편제표 총 시수와 자동 대조됩니다.
        </div>
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <Building2 size={15} /> 2-2. 교과교실제 · 특별실(동시수용)
            <HelpTip
              label="교과교실제 안내"
              text="교과교실제를 켜면 체육관·과학실 등 특별실의 동시 수용 한도까지 시간표 중복을 차단하고, 끄면 일반 학급교실 기준으로 편성합니다."
            />
          </h3>
          <SwitchToggle
            checked={config.subjectClassroomMode !== false}
            onCheckedChange={(checked) => onChangeConfig({ ...config, subjectClassroomMode: checked })}
            label="교과교실제 활성화"
          />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 74px auto", gap: 6, marginBottom: 12 }}>
          <input className="input" placeholder="강의실명 (예: 과학실1)" value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} />
          <input className="input" placeholder="담당과목" value={newRoomSubj} onChange={(e) => setNewRoomSubj(e.target.value)} />
          <input
            className="input"
            type="number"
            min={1}
            max={10}
            title="동시 수용 학급수"
            value={newRoomMax}
            onChange={(e) => setNewRoomMax(e.target.value)}
            placeholder="동시"
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => {
              if (!newRoomName.trim()) return;
              const next = [
                ...(config.specialRooms || []),
                { id: `rm-${Date.now()}`, name: newRoomName.trim(), subject: newRoomSubj.trim(), capacity: 35, maxConcurrent: Number(newRoomMax) || 1 },
              ];
              onChangeConfig({ ...config, specialRooms: next });
              setNewRoomName("");
              setNewRoomMax(1);
            }}
          >
            <Plus size={13} /> 추가
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
          {(config.specialRooms || []).length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>등록된 특별실이 없습니다. 위 입력 칸에서 추가하세요.</div>
          ) : (
            (config.specialRooms || []).map((rm) => (
              <div
                key={rm.id}
                style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap",
                  padding: "6px 8px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12,
                }}
              >
                <div>
                  <b>{rm.name}</b>{" "}
                  <span style={{ color: "#64748b", fontSize: 11 }}>({rm.subject || "공용"} · 동시 {rm.maxConcurrent || 1}팀)</span>
                </div>
                <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                  <select
                    className="select"
                    style={{ width: 112, padding: "3px 5px", fontSize: 11 }}
                    title="특별실 담당교사"
                    value={rm.managerTeacherId || ""}
                    onChange={(e) => {
                      const tid = e.target.value;
                      const found = facultyList.find((t) => t.id === tid);
                      updateSpecialRoom(rm.id, {
                        managerTeacherId: tid,
                        managerTeacherName: found?.name || "",
                      });
                    }}
                  >
                    <option value="">담당교사 없음</option>
                    {facultyList.map((t) => (
                      <option key={t.id} value={t.id}>{t.name} ({t.subject || "교원"})</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`badge ${rm.requireApproval ? "badge-amber" : "badge-green"}`}
                    style={{ cursor: "pointer", border: 0, fontSize: 10.5 }}
                    title="클릭하여 즉시 예약 / 담당교사 승인 필요 전환"
                    onClick={() => updateSpecialRoom(rm.id, { requireApproval: !rm.requireApproval })}
                  >
                    {rm.requireApproval ? "승인 필요" : "즉시 예약"}
                  </button>
                  <button
                    type="button"
                    style={{ border: "none", background: "none", cursor: "pointer", color: "#e03131", fontWeight: 700 }}
                    onClick={() => onChangeConfig({ ...config, specialRooms: (config.specialRooms || []).filter((r) => r.id !== rm.id) })}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
