import React, { useMemo } from "react";
import { CheckCircle2, Sparkles, Wand2 } from "lucide-react";
import { ProgressBar } from "../../components/ui/SmartVisualKit";

const CREATIVE_KEYWORDS = ["창체", "창의적", "동아리", "스포츠", "자율", "자치", "진로", "범교과", "봉사"];
const SEMESTER_WEEKS = 17;
const TARGET_SEMESTER_HOURS = 51;

function isCreativeText(text) {
  const s = String(text || "").trim();
  return CREATIVE_KEYWORDS.some((kw) => s.includes(kw));
}

// 2022 개정 교육과정 창체(자율·자치 + 동아리/스포츠클럽 + 진로 = 학기 51시간) 원클릭 스마트 프리셋
const SMART_PRESETS = [
  {
    id: "std-2-1",
    label: "① 표준 3시간형 (2+1)",
    desc: "자율·진로 1h + 동아리·스포츠 2연강 = 51h",
    eventHours: 0,
    buildSlots: () => [
      { id: `ca-preset-1-${Date.now()}`, title: "창체(자율·진로)", grade: 0, dayOfWeek: 1, period: 6, locked: true, simultaneous: true, assignMode: "HOMEROOM_BALANCED", syncToLoads: true },
      { id: `ca-preset-2-${Date.now() + 1}`, title: "동아리·스포츠클럽", grade: 0, dayOfWeek: 5, period: 5, locked: true, simultaneous: true, assignMode: "LOW_LOAD", syncToLoads: true },
      { id: `ca-preset-3-${Date.now() + 2}`, title: "동아리·스포츠클럽", grade: 0, dayOfWeek: 5, period: 6, locked: true, simultaneous: true, assignMode: "LOW_LOAD", syncToLoads: true },
    ],
  },
  {
    id: "split-1-1-1",
    label: "② 영역 분리형 (1+1+1)",
    desc: "자율·진로 1h + 동아리 1h + 스포츠클럽 1h = 51h",
    eventHours: 0,
    buildSlots: () => [
      { id: `ca-preset-1-${Date.now()}`, title: "창체(자율·진로)", grade: 0, dayOfWeek: 1, period: 6, locked: true, simultaneous: true, assignMode: "HOMEROOM_BALANCED", syncToLoads: true },
      { id: `ca-preset-2-${Date.now() + 1}`, title: "동아리활동", grade: 0, dayOfWeek: 3, period: 6, locked: true, simultaneous: true, assignMode: "LOW_LOAD", syncToLoads: true },
      { id: `ca-preset-3-${Date.now() + 2}`, title: "학교스포츠클럽", grade: 0, dayOfWeek: 5, period: 6, locked: true, simultaneous: true, assignMode: "LOW_LOAD", syncToLoads: true },
    ],
  },
  {
    id: "two-plus-event",
    label: "③ 주 2시간 + 행사 17h형",
    desc: "자율·진로 1h + 동아리 1h (34h) + 행사 17h = 51h",
    eventHours: 17,
    buildSlots: () => [
      { id: `ca-preset-1-${Date.now()}`, title: "창체(자율·진로)", grade: 0, dayOfWeek: 3, period: 6, locked: true, simultaneous: true, assignMode: "HOMEROOM_BALANCED", syncToLoads: true },
      { id: `ca-preset-2-${Date.now() + 1}`, title: "동아리·스포츠클럽", grade: 0, dayOfWeek: 5, period: 6, locked: true, simultaneous: true, assignMode: "LOW_LOAD", syncToLoads: true },
    ],
  },
  {
    id: "biweekly-block",
    label: "④ 격주 블록형 (2+1)",
    desc: "동아리/자율·진로 격주 2연강 + 스포츠 1h = 51h",
    eventHours: 0,
    buildSlots: () => [
      { id: `ca-preset-1-${Date.now()}`, title: "동아리/자율·진로(격주)", grade: 0, dayOfWeek: 5, period: 5, locked: true, simultaneous: true, assignMode: "HOMEROOM_BALANCED", syncToLoads: true },
      { id: `ca-preset-2-${Date.now() + 1}`, title: "동아리/자율·진로(격주)", grade: 0, dayOfWeek: 5, period: 6, locked: true, simultaneous: true, assignMode: "HOMEROOM_BALANCED", syncToLoads: true },
      { id: `ca-preset-3-${Date.now() + 2}`, title: "학교스포츠클럽", grade: 0, dayOfWeek: 3, period: 6, locked: true, simultaneous: true, assignMode: "LOW_LOAD", syncToLoads: true },
    ],
  },
];

// CreativeSmartBanner는 2022 개정 교육과정 창체(자율·동아리·진로 합산 학기 51시간) 달성 게이지,
// 원클릭 스마트 프리셋, 행사 시수 입력, 수동 배치 창체 자동 합산 및 교사별 창체 시수 요약을 제공합니다.
export default function CreativeSmartBanner({
  caSlots = [],
  cells = [],
  teachers = [],
  schoolConfig = null,
  eventHours = 0,
  onChangeEventHours,
  onApplyPreset,
}) {
  const stats = useMemo(() => {
    const counts = schoolConfig?.gradeClassCounts || { 1: 2, 2: 2, 3: 2 };
    const slotKeySet = new Set();
    const slotPerGrade = { 1: 0, 2: 0, 3: 0 };

    (caSlots || []).forEach((sl) => {
      const gVal = Number(sl.grade || 0);
      const grades = gVal <= 0 ? [1, 2, 3] : [gVal];
      grades.forEach((g) => {
        if (Number(counts[g] || 0) > 0) {
          slotPerGrade[g] += 1;
          slotKeySet.add(`${g}-${sl.dayOfWeek}-${sl.period}`);
        }
      });
    });

    // 4단계 수동 편성에서 직접 배치된 창체 셀 중 2단계 슬롯과 겹치지 않는 교시 자동 감지
    const manualByClass = {};
    const teacherCreativeCount = {};
    (cells || []).forEach((c) => {
      const isCA = String(c.electiveGroup || "").startsWith("창체-") || c.subjectCode === "창체" || isCreativeText(c.subject);
      if (!isCA) return;
      if (c.teacherId) {
        teacherCreativeCount[c.teacherId] = (teacherCreativeCount[c.teacherId] || 0) + 1;
      }
      const g = Number(c.grade || String(c.className || "").split("-")[0] || 0);
      if (!slotKeySet.has(`${g}-${c.dayOfWeek}-${c.period}`)) {
        const cls = String(c.className || "");
        if (cls) manualByClass[cls] = (manualByClass[cls] || 0) + 1;
      }
    });

    const manualValues = Object.values(manualByClass);
    const manualAvgWeekly = manualValues.length > 0
      ? Math.round((manualValues.reduce((a, b) => a + b, 0) / manualValues.length) * 10) / 10
      : 0;

    const activeGrades = [1, 2, 3].filter((g) => Number(counts[g] || 0) > 0);
    const slotWeekly = activeGrades.length > 0
      ? Math.min(...activeGrades.map((g) => slotPerGrade[g]))
      : 0;

    const weeklyTotal = Math.round((slotWeekly + manualAvgWeekly) * 10) / 10;
    const semesterHours = Math.round(weeklyTotal * SEMESTER_WEEKS) + Math.max(0, Number(eventHours || 0));
    const teacherMap = {};
    (teachers || []).forEach((t) => { teacherMap[t.id] = t.name; });
    const teacherBadges = Object.entries(teacherCreativeCount)
      .map(([tid, hrs]) => ({ tid, name: teacherMap[tid] || tid, hrs }))
      .sort((a, b) => b.hrs - a.hrs || a.name.localeCompare(b.name, "ko"));

    return {
      slotWeekly,
      manualAvgWeekly,
      weeklyTotal,
      semesterHours,
      shortage: Math.max(0, TARGET_SEMESTER_HOURS - semesterHours),
      teacherBadges,
    };
  }, [caSlots, cells, teachers, schoolConfig, eventHours]);

  const met = stats.semesterHours >= TARGET_SEMESTER_HOURS;

  return (
    <div style={{ marginBottom: 12, padding: "11px 13px", borderRadius: 12, background: met ? "#f0fdf4" : "#fffbeb", border: `1px solid ${met ? "#bbf7d0" : "#fde68a"}`, display: "flex", flexDirection: "column", gap: 9 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Wand2 size={15} color={met ? "#15803d" : "#b45309"} />
          <b style={{ fontSize: 13, color: "#1e293b" }}>2022 개정 교육과정 창체 51시간 스마트 편성</b>
          <span className={`badge ${met ? "badge-green" : "badge-amber"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
            {met
              ? `✅ 학기 기준 충족 (${stats.semesterHours}/${TARGET_SEMESTER_HOURS}시간)`
              : `⚠️ ${stats.shortage}시간 부족 (${stats.semesterHours}/${TARGET_SEMESTER_HOURS}시간)`}
          </span>
          {stats.manualAvgWeekly > 0 && (
            <span className="badge badge-blue" style={{ fontSize: 11 }}>
              수동 배치 창체 주 {stats.manualAvgWeekly}h 자동 포함
            </span>
          )}
        </div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, color: "#334155", fontWeight: 600 }}>
          행사·체험 시수(학기):
          <input
            type="number"
            min={0}
            max={60}
            className="input"
            style={{ width: 64, padding: "2px 6px", fontSize: 12, textAlign: "right", background: "#fff" }}
            value={eventHours}
            onChange={(e) => onChangeEventHours?.(Math.max(0, Number(e.target.value || 0)))}
          />
          <span style={{ fontSize: 11.5, color: "#64748b" }}>시간</span>
        </label>
      </div>

      <ProgressBar value={stats.semesterHours} max={TARGET_SEMESTER_HOURS} tone={met ? "green" : "amber"} showPct={false} height={7} />

      <div style={{ fontSize: 11.5, color: "#475569", display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <span>계산: (일괄 창체 주 <b>{stats.slotWeekly}h</b>{stats.manualAvgWeekly > 0 ? ` + 수동 창체 주 ${stats.manualAvgWeekly}h` : ""}) × 17주 + 행사 <b>{Number(eventHours || 0)}h</b> = <b>{stats.semesterHours}시간</b> (연간 약 {stats.semesterHours * 2}h)</span>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 11.5, fontWeight: 700, color: "#334155", display: "inline-flex", alignItems: "center", gap: 4 }}>
          <Sparkles size={12} color="#3b5bdb" /> 원클릭 프리셋:
        </span>
        {SMART_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="btn btn-sm"
            style={{ fontSize: 11.5, background: "#fff" }}
            title={p.desc}
            onClick={() => onApplyPreset?.(p.buildSlots(), p.eventHours, p.label)}
          >
            {p.label}
          </button>
        ))}
      </div>

      {stats.teacherBadges.length > 0 && (
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center", paddingTop: 6, borderTop: "1px dashed #cbd5e1" }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: "#0f172a", display: "inline-flex", alignItems: "center", gap: 4 }}>
            <CheckCircle2 size={12} color="#16a34a" /> 현재 창체 배정 교사 시수 ({stats.teacherBadges.length}명):
          </span>
          {stats.teacherBadges.map((tb) => (
            <span key={tb.tid} className="badge badge-gray" style={{ fontSize: 11, fontVariantNumeric: "tabular-nums" }}>
              {tb.name} +{tb.hrs}h
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
