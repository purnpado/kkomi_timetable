import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Rocket, Save } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { computeSetupProgress } from "../../constants/curriculumPresets2022";
import { AlertBox, ProgressBar, StatusDot } from "../../components/ui/SmartVisualKit";
import Step1SchoolBellPanel from "./Step1SchoolBellPanel";
import Step2ClassesRoomsPanel from "./Step2ClassesRoomsPanel";
import Step3CurriculumMatrixPanel from "./Step3CurriculumMatrixPanel";
import Step4TeachersRolesPanel from "./Step4TeachersRolesPanel";
import Step5PlacementPanel from "./Step5PlacementPanel";

// SchoolSetupView는 학교명·학교급·일과시간 → 학급수·특별실 → 2022 편제표 → 교사·권한 등록까지
// 학교 기초 데이터를 실무 순서대로 설정하고 5단계(시수 배정·시간표 편성)로 연결하는 통합 마법사 허브입니다.
export default function SchoolSetupView({
  serverUrl,
  user,
  schoolConfig,
  bellSchedule = [],
  teachers = [],
  teachingLoadsCount = 0,
  cellsCount = 0,
  initialStep = 1,
  onRefresh,
  onNavigate,
  onNotify,
}) {
  const [step, setStep] = useState(initialStep || 1);
  const [config, setConfig] = useState(schoolConfig || null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialStep >= 1 && initialStep <= 5) {
      setStep(initialStep);
    }
  }, [initialStep]);

  useEffect(() => {
    if (user?.mustChangePassword) return undefined;
    let alive = true;
    apiFetch(serverUrl, "/api/timetable/config", user.id)
      .then((loaded) => {
        if (alive && loaded) {
          setConfig(loaded);
          setDirty(false);
        }
      })
      .catch(() => {
        if (alive && schoolConfig) setConfig(schoolConfig);
      });
    return () => { alive = false; };
  }, [serverUrl, user?.id, user?.mustChangePassword]);

  useEffect(() => {
    if (!config && schoolConfig) setConfig(schoolConfig);
  }, [config, schoolConfig]);

  const progress = useMemo(
    () =>
      computeSetupProgress({
        schoolConfig: config || schoolConfig,
        bellSchedule,
        teachers,
        teachingLoadsCount,
        cellsCount,
      }),
    [config, schoolConfig, bellSchedule, teachers, teachingLoadsCount, cellsCount]
  );

  const handleConfigChange = (updater, opts = {}) => {
    if (!opts.alreadySaved) setDirty(true);
    setConfig((prev) => (typeof updater === "function" ? updater(prev) : updater));
  };

  const handleSaveConfig = async (nextStep = null) => {
    if (!config) return true;
    setSaving(true);
    try {
      const stepKeyMap = { 1: "school", 2: "classes", 3: "curriculum", 4: "teachers", 5: "assignments" };
      const curKey = stepKeyMap[step];
      const mergedDone = Array.from(new Set([...(config.setupCompletedSteps || []), ...(curKey ? [curKey] : [])]));
      const payload = { ...config, setupCompletedSteps: mergedDone };
      const saved = await apiFetch(serverUrl, "/api/timetable/config", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setConfig(saved);
      setDirty(false);
      onNotify("학교 초기 설정 저장 완료", `${saved.schoolName} 설정이 안전하게 반영되었습니다.`);
      await onRefresh?.();
      if (nextStep) setStep(nextStep);
      return true;
    } catch (err) {
      onNotify("설정 저장 실패", err.message, true);
      return false;
    } finally {
      setSaving(false);
    }
  };

  if (!config) {
    return <div className="card">학교 초기 설정 정보를 불러오는 중입니다...</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Rocket size={18} color="#3b5bdb" />
              <h2 style={{ margin: 0, fontSize: 17.5 }}>학교 초기 설정 허브</h2>
              <span className="badge badge-blue">{config.schoolName || "학교명 미설정"}</span>
              <span className="badge badge-gray">{config.schoolLevel === "MIDDLE" ? "중학교 (45분)" : "고등학교 (50분)"}</span>
              {dirty && <span className="badge badge-amber">저장되지 않은 변경사항 있음</span>}
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              학교 기본정보·그릇(학급·특별실·부서)·편제표·교사 생성·드래그 앤 드롭 배치까지 5단계로 완료하면 시간표·특별실 예약·주중/월중행사까지 자동 연동됩니다.
            </div>
          </div>

          <div style={{ minWidth: 210 }}>
            <ProgressBar
              value={progress.completedCount}
              max={progress.totalCount}
              tone={progress.isAllDone ? "green" : "blue"}
              label={`전체 진행률 (${progress.completedCount}/${progress.totalCount}단계)`}
              height={8}
            />
          </div>
        </div>

        <div className="setup-stepper">
          {progress.steps.map((st) => {
            const active = st.stepNo === step;
            const done = st.status === "done";
            const tone = done ? "green" : active ? "blue" : st.status === "in_progress" ? "amber" : "gray";
            return (
              <button
                key={st.id}
                type="button"
                className={`setup-step-btn ${active ? "active" : ""} ${done ? "done" : ""}`}
                aria-current={active ? "step" : undefined}
                onClick={() => {
                  setStep(st.stepNo);
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, width: "100%" }}>
                  <span style={{ fontWeight: 800, fontSize: 12.5, whiteSpace: "nowrap" }}>
                    {st.stepNo}. {st.shortTitle}
                  </span>
                  {done ? <CheckCircle2 size={14} color="#099268" aria-label="완료" /> : <StatusDot tone={tone} />}
                </div>
                <div style={{ fontSize: 11.5, color: "#475569", marginTop: 4, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {st.badgeText}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <AlertBox tone="amber" title="확인·보완이 필요한 초기 설정 항목" items={progress.warnings} />

      {step === 1 && (
        <Step1SchoolBellPanel
          serverUrl={serverUrl}
          user={user}
          config={config}
          onChangeConfig={handleConfigChange}
          bellSchedule={bellSchedule}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}
      {step === 2 && <Step2ClassesRoomsPanel config={config} teachers={teachers} onChangeConfig={handleConfigChange} />}
      {step === 3 && (
        <Step3CurriculumMatrixPanel
          serverUrl={serverUrl}
          user={user}
          config={config}
          onChangeConfig={handleConfigChange}
          onNotify={onNotify}
        />
      )}
      {step === 4 && (
        <Step4TeachersRolesPanel
          serverUrl={serverUrl}
          user={user}
          config={config}
          teachers={teachers}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}
      {step === 5 && (
        <Step5PlacementPanel
          serverUrl={serverUrl}
          user={user}
          config={config}
          teachers={teachers}
          onChangeConfig={handleConfigChange}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}

      <div className="setup-sticky-bar no-print">
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" className="btn btn-sm" disabled={step <= 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>
            <ArrowLeft size={13} /> 이전 단계
          </button>
          {step <= 3 && (
            <button type="button" className="btn btn-sm" disabled={saving} onClick={() => handleSaveConfig(null)}>
              <Save size={13} /> {saving ? "저장 중..." : "현재 설정 저장"}
            </button>
          )}
          {dirty && <span className="badge badge-amber">저장되지 않은 변경 있음</span>}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {step < 5 ? (
            <button type="button" className="btn btn-sm btn-primary" disabled={saving} onClick={() => handleSaveConfig(step + 1)}>
              <CheckCircle2 size={13} /> {step <= 3 ? `저장 후 ${step + 1}단계로 이동` : `${step + 1}단계: 배치·권한으로 이동`} <ArrowRight size={13} />
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-green"
              onClick={async () => {
                await handleSaveConfig(null);
                onNavigate?.("timetable-planning", { subTab: "curriculum" });
              }}
            >
              초기 설정 완료 · 시수 배정·시간표 편성으로 이동 <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
