import React from "react";
import { Building2, CalendarRange, CheckCircle2, Clock, Scale, Sparkles } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import { cloneCurriculumPreset, DAILY_LIMIT_PRESETS, getDailyLimitTotals } from "../../constants/curriculumPresets2022";
import { apiFetch } from "../../events/eventStore";
import BellScheduleEditor from "../timetable/BellScheduleEditor";
import NeisSchoolMealConfigBox from "./NeisSchoolMealConfigBox";

function calcSemesterWeeks(startISO, endISO, breakStartISO = "", breakEndISO = "") {
  if (!startISO || !endISO) return { weeks: 0, breakDays: 0 };
  const s = new Date(`${startISO}T00:00:00`).getTime();
  const e = new Date(`${endISO}T00:00:00`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return { weeks: 0, breakDays: 0 };
  let totalDays = Math.round((e - s) / 86400000) + 1;
  let breakDays = 0;
  if (breakStartISO && breakEndISO) {
    const bs = new Date(`${breakStartISO}T00:00:00`).getTime();
    const be = new Date(`${breakEndISO}T00:00:00`).getTime();
    if (!Number.isNaN(bs) && !Number.isNaN(be) && be >= bs) {
      const ovStart = Math.max(s, bs);
      const ovEnd = Math.min(e, be);
      if (ovEnd >= ovStart) {
        breakDays = Math.round((ovEnd - ovStart) / 86400000) + 1;
        totalDays = Math.max(7, totalDays - breakDays);
      }
    }
  }
  return { weeks: Math.max(1, Math.round(totalDays / 7)), breakDays };
}

const MIDDLE_BELLS = [
  { period: 1, label: "1교시", startTime: "08:50", endTime: "09:35" },
  { period: 2, label: "2교시", startTime: "09:45", endTime: "10:30" },
  { period: 3, label: "3교시", startTime: "10:40", endTime: "11:25" },
  { period: 4, label: "4교시", startTime: "11:35", endTime: "12:20" },
  { period: 0, label: "점심시간", startTime: "12:20", endTime: "13:20", isBreak: true },
  { period: 5, label: "5교시", startTime: "13:20", endTime: "14:05" },
  { period: 6, label: "6교시", startTime: "14:15", endTime: "15:00" },
  { period: 7, label: "7교시", startTime: "15:10", endTime: "15:55" },
];

const HIGH_BELLS = [
  { period: 1, label: "1교시", startTime: "08:40", endTime: "09:30" },
  { period: 2, label: "2교시", startTime: "09:40", endTime: "10:30" },
  { period: 3, label: "3교시", startTime: "10:40", endTime: "11:30" },
  { period: 4, label: "4교시", startTime: "11:40", endTime: "12:30" },
  { period: 0, label: "점심시간", startTime: "12:30", endTime: "13:30", isBreak: true },
  { period: 5, label: "5교시", startTime: "13:30", endTime: "14:20" },
  { period: 6, label: "6교시", startTime: "14:30", endTime: "15:20" },
  { period: 7, label: "7교시", startTime: "15:30", endTime: "16:20" },
];

// Step1SchoolBellPanel은 1단계(학교명·학교급·학년도/학기·교시별 일과시간) 설정 패널입니다.
export default function Step1SchoolBellPanel({
  serverUrl,
  user,
  config,
  savedCrossSubjectSubCredit = null,
  onChangeConfig,
  onOpenCreditPolicyPreview,
  bellSchedule,
  onRefresh,
  onNotify,
}) {
  const schoolLevel = config?.schoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH";
  const creditPolicyChanged =
    typeof savedCrossSubjectSubCredit === "boolean" &&
    Boolean(config?.crossSubjectSubCredit) !== savedCrossSubjectSubCredit;

  const handleApplyLevelBell = async (targetLevel) => {
    const preset = targetLevel === "MIDDLE" ? MIDDLE_BELLS : HIGH_BELLS;
    try {
      await apiFetch(serverUrl, "/api/calendar/bells", user.id, {
        method: "POST",
        body: JSON.stringify(preset),
      });
      // 요일별 기준 시수가 모두 기본 30시간(6교시) 상태이면 선택한 학교급 표준 시수(7교시 포함)로 자동 맞춤
      const totals = getDailyLimitTotals(config?.dailyPeriodLimits || {});
      const isDefault30 = [1, 2, 3].every((g) => totals[g] === 30 || totals[g] === 0);
      if (isDefault30) {
        const std = targetLevel === "MIDDLE" ? DAILY_LIMIT_PRESETS.MIDDLE_STANDARD.limits : DAILY_LIMIT_PRESETS.HIGH_STANDARD.limits;
        onChangeConfig((prev) => ({
          ...prev,
          schoolLevel: targetLevel,
          dailyPeriodLimits: { 1: { ...std[1] }, 2: { ...std[2] }, 3: { ...std[3] } },
        }));
      }
      onNotify("일과시간 프리셋 적용", `${targetLevel === "MIDDLE" ? "중학교 45분" : "고등학교 50분"} 일과시간이 저장되었습니다.`);
      onRefresh();
    } catch (err) {
      onNotify("일과시간 적용 실패", err.message, true);
    }
  };

  const handleApplyLevelCurriculum = () => {
    const preset = cloneCurriculumPreset(schoolLevel);
    const curSem = Number(config?.semester) === 2 ? 2 : 1;
    onChangeConfig((prev) => ({
      ...prev,
      schoolLevel,
      curriculumSubjects: preset,
      semesterCurriculums: { ...(prev.semesterCurriculums || {}), [curSem]: preset },
    }));
    onNotify("2022 표준 편제표 반영", `${curSem}학기에 ${schoolLevel === "MIDDLE" ? "중학교" : "고등학교"} 표준 편제표가 3단계에 채워졌습니다. 상단/하단 저장을 눌러 확정하세요.`);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <div className="setup-section-head">
          <div>
            <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
              <Building2 size={16} color="#3b5bdb" /> 1-1. 학교 기본 정보 · 학교급 선택
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              입력한 학교명과 학기 정보는 공문·한글(.hwpx)·엑셀·인쇄물 상단에 자동 반영됩니다.
            </div>
          </div>
          <div className="segmented-control" role="group" aria-label="학기 선택">
            {[1, 2].map((sem) => (
              <button
                key={sem}
                type="button"
                className={`segmented-btn ${(Number(config.semester) || 1) === sem ? "active" : ""}`}
                onClick={() => {
                  const semMap = config.semesterCurriculums || {};
                  const curSem = Number(config.semester) === 2 ? 2 : 1;
                  if (sem === curSem) return;
                  const semList = semMap[sem] ?? semMap[String(sem)];
                  const curList = semMap[curSem] ?? semMap[String(curSem)] ?? (config.curriculumSubjects || []);
                  const nextSemMap = {
                    ...semMap,
                    [curSem]: curList,
                    [sem]: Array.isArray(semList) ? semList : [],
                  };
                  onChangeConfig({
                    ...config,
                    semester: sem,
                    semesterCurriculums: nextSemMap,
                    curriculumSubjects: nextSemMap[sem],
                  });
                }}
              >
                {sem}학기
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 1.8fr) 130px", gap: 12, marginBottom: 12 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontWeight: 700, color: "#334155" }}>
            학교명
            <input
              className="input"
              placeholder="예: 한빛중학교"
              value={config.schoolName || ""}
              onChange={(e) => onChangeConfig({ ...config, schoolName: e.target.value })}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontWeight: 700, color: "#334155" }}>
            학년도
            <input
              className="input"
              type="number"
              min={2020}
              max={2040}
              style={{ fontVariantNumeric: "tabular-nums" }}
              value={config.academicYear || 2026}
              onChange={(e) => onChangeConfig({ ...config, academicYear: Number(e.target.value) || 2026 })}
            />
          </label>
        </div>

        <div className="surface-flat" style={{ marginBottom: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b", display: "inline-flex", alignItems: "center", gap: 5 }}>
              <CalendarRange size={14} color="#3b5bdb" /> 1·2학기 학사 기간 (대시보드·시수원장·통계정산 자동 연동)
            </span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ padding: "3px 9px", fontSize: 11.5 }}
              onClick={() => {
                const yr = Number(config.academicYear) || 2026;
                onChangeConfig({
                  ...config,
                  semester1Start: `${yr}-03-02`,
                  semester1End: `${yr}-07-17`,
                  semester2Start: `${yr}-08-24`,
                  semester2End: `${yr + 1}-02-05`,
                  winterBreakStart: `${yr + 1}-01-01`,
                  winterBreakEnd: `${yr + 1}-01-31`,
                });
              }}
            >
              표준 학사 기간 자동 채우기
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="badge badge-blue">1학기</span>
              <input className="input" type="date" style={{ width: 138, padding: "5px 7px", fontSize: 12 }} value={config.semester1Start || ""} onChange={(e) => onChangeConfig({ ...config, semester1Start: e.target.value })} />
              <span style={{ color: "#64748b" }}>~</span>
              <input className="input" type="date" style={{ width: 138, padding: "5px 7px", fontSize: 12 }} value={config.semester1End || ""} onChange={(e) => onChangeConfig({ ...config, semester1End: e.target.value })} />
              {calcSemesterWeeks(config.semester1Start, config.semester1End).weeks > 0 && (
                <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>약 {calcSemesterWeeks(config.semester1Start, config.semester1End).weeks}주</span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="badge badge-green">2학기</span>
              <input className="input" type="date" style={{ width: 138, padding: "5px 7px", fontSize: 12 }} value={config.semester2Start || ""} onChange={(e) => onChangeConfig({ ...config, semester2Start: e.target.value })} />
              <span style={{ color: "#64748b" }}>~</span>
              <input className="input" type="date" style={{ width: 138, padding: "5px 7px", fontSize: 12 }} value={config.semester2End || ""} onChange={(e) => onChangeConfig({ ...config, semester2End: e.target.value })} />
              {(() => {
                const s2 = calcSemesterWeeks(config.semester2Start, config.semester2End, config.winterBreakStart, config.winterBreakEnd);
                return s2.weeks > 0 ? (
                  <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                    약 {s2.weeks}주{s2.breakDays > 0 ? " (방학 제외)" : ""}
                  </span>
                ) : null;
              })()}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", paddingTop: 4, borderTop: "1px dashed #cbd5e1" }}>
            <span className="badge badge-amber">겨울방학 (선택·자동 차감)</span>
            <input className="input" type="date" style={{ width: 138, padding: "5px 7px", fontSize: 12 }} value={config.winterBreakStart || ""} onChange={(e) => onChangeConfig({ ...config, winterBreakStart: e.target.value })} />
            <span style={{ color: "#64748b" }}>~</span>
            <input className="input" type="date" style={{ width: 138, padding: "5px 7px", fontSize: 12 }} value={config.winterBreakEnd || ""} onChange={(e) => onChangeConfig({ ...config, winterBreakEnd: e.target.value })} />
            <span style={{ fontSize: 11.5, color: "#64748b" }}>2월 개학·종업식 학교만 입력 시 2학기 수업 주수·진행률에서 자동 차감됩니다.</span>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10, marginBottom: 12 }}>
          {[
            {
              key: "MIDDLE",
              title: "중학교 과정",
              badge: "45분 수업 · 자유학기제",
              desc: "45분 일과, 2022 중학교 편제 및 자유학기제(무시험 학년)를 기본 제공합니다.",
            },
            {
              key: "HIGH",
              title: "고등학교 과정",
              badge: "50분 수업 · 선택과목",
              desc: "50분 일과, 2022 고등학교 공통/선택 편제 및 가상 선택반 연동을 기본 제공합니다.",
            },
          ].map((lvl) => {
            const active = schoolLevel === lvl.key;
            return (
              <button
                key={lvl.key}
                type="button"
                onClick={() => onChangeConfig({ ...config, schoolLevel: lvl.key })}
                style={{
                  textAlign: "left",
                  padding: "13px 15px",
                  borderRadius: 12,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  border: active ? "2px solid var(--primary)" : "1px solid var(--border)",
                  background: active ? "var(--primary-soft)" : "#f8fafc",
                  transition: "border-color 0.14s var(--ease-out), background-color 0.14s var(--ease-out)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <b style={{ fontSize: 14, color: active ? "#1e3a8a" : "#0f172a", display: "inline-flex", alignItems: "center", gap: 5 }}>
                    {active && <CheckCircle2 size={15} color="#3b5bdb" />}
                    {lvl.title}
                  </b>
                  <span className={`badge ${active ? "badge-blue" : "badge-gray"}`}>{lvl.badge}</span>
                </div>
                <div style={{ fontSize: 12, color: "#475569", lineHeight: 1.45 }}>{lvl.desc}</div>
              </button>
            );
          })}
        </div>

        <div className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>결보강 대강 시수 인정 기준 (선택)</span>
              <HelpTip
                label="타교과 대강 시수 인정 기준 변경"
                text="기준을 바꾸면 저장 시 기존 일반 기준 대강의 영향 건을 먼저 확인합니다. 각 건마다 기존 결과 보존 또는 새 기준 소급 적용을 선택할 수 있으며, 이미 보충완료·관련 보충이 있는 건은 소급 인정이 차단됩니다."
              />
              {creditPolicyChanged && (
                <span className="badge badge-amber">
                  변경 예정: {savedCrossSubjectSubCredit ? "인정 → 미인정" : "미인정 → 인정"}
                </span>
              )}
            </div>
            <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
              학교 내규에 따라 타교과 교사의 대강 수업을 원 교과 시수로 인정할지 선택합니다.
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="segmented-control" role="group" aria-label="대강 시수 인정 정책">
              <button
                type="button"
                className={`segmented-btn ${!config.crossSubjectSubCredit ? "active" : ""}`}
                onClick={() => onChangeConfig({ ...config, crossSubjectSubCredit: false })}
              >
                같은 교과만 인정 (타교과 미인정)
              </button>
              <button
                type="button"
                className={`segmented-btn ${config.crossSubjectSubCredit ? "active" : ""}`}
                onClick={() => onChangeConfig({ ...config, crossSubjectSubCredit: true })}
              >
                타교과 대강도 시수 인정
              </button>
            </div>
            {creditPolicyChanged && onOpenCreditPolicyPreview && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onOpenCreditPolicyPreview()}
              >
                <Scale size={13} /> 영향 미리보기 · 저장
              </button>
            )}
          </div>
        </div>

        <div className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b" }}>생활·안전지도 모듈 (급식지도 · 등하교 정문지도 · 야자감독)</div>
            <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
              사용을 켜면 좌측 메뉴에 [생활·안전지도]가 나타나고, 권한 매트릭스에서 담당교사를 지정해 당번표·하루 전(D-1) 알림을 운영할 수 있습니다.
            </div>
          </div>
          <div className="segmented-control" role="group" aria-label="생활·안전지도 모듈 사용 여부">
            <button
              type="button"
              className={`segmented-btn ${!config.enableDutyModule ? "active" : ""}`}
              onClick={() => onChangeConfig({ ...config, enableDutyModule: false })}
            >
              사용 안 함 (메뉴 숨김)
            </button>
            <button
              type="button"
              className={`segmented-btn ${config.enableDutyModule ? "active" : ""}`}
              onClick={() => onChangeConfig({ ...config, enableDutyModule: true })}
            >
              사용 (메뉴·담당교사 활성화)
            </button>
          </div>
        </div>

        <NeisSchoolMealConfigBox
          serverUrl={serverUrl}
          user={user}
          config={config}
          onChangeConfig={onChangeConfig}
          onNotify={onNotify}
        />

        <div className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span style={{ fontSize: 12, color: "#475569", fontWeight: 600 }}>
            처음 시작하신다면 학교급에 맞는 표준 일과·편제표를 한 번에 채울 수 있습니다.
          </span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" onClick={() => handleApplyLevelBell(schoolLevel)}>
              <Clock size={13} /> {schoolLevel === "MIDDLE" ? "중학교 45분" : "고등학교 50분"} 일과 적용
            </button>
            <button type="button" className="btn btn-sm" onClick={handleApplyLevelCurriculum}>
              <Sparkles size={13} /> 2022 표준 편제표 채우기
            </button>
          </div>
        </div>
      </div>

      <BellScheduleEditor serverUrl={serverUrl} user={user} bellSchedule={bellSchedule} schoolLevel={schoolLevel} onRefresh={onRefresh} onNotify={onNotify} />
    </div>
  );
}
