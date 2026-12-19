import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Rocket, Save } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { computeSetupProgress } from "../../constants/curriculumPresets2022";
import { AlertBox, ProgressBar, StatusDot } from "../../components/ui/SmartVisualKit";
import CreditPolicyImpactModal from "./CreditPolicyImpactModal";
import { hasOtherSchoolConfigChanges, isCreditPolicyConflictError } from "./creditPolicyUtils";
import { formatLinkedSameDayConflictMessage, formatMakeupLinkResultSummary } from "../timetable/makeupLinkUtils";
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
  const [savedConfig, setSavedConfig] = useState(schoolConfig || null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // 타교과 대강 인정 기준 변경 영향 미리보기 모달 상태
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [policyImpact, setPolicyImpact] = useState(null);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [policyError, setPolicyError] = useState("");
  const [pendingSave, setPendingSave] = useState(null);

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
          setSavedConfig(loaded);
          setDirty(false);
        }
      })
      .catch(() => {
        if (alive && schoolConfig) {
          setConfig(schoolConfig);
          setSavedConfig(schoolConfig);
        }
      });
    return () => { alive = false; };
  }, [serverUrl, user?.id, user?.mustChangePassword]);

  useEffect(() => {
    if (!config && schoolConfig) {
      setConfig(schoolConfig);
      setSavedConfig(schoolConfig);
    }
  }, [config, schoolConfig]);

  const teachersMap = useMemo(() => {
    const map = {};
    (teachers || []).forEach((t) => {
      if (t?.id) map[t.id] = t;
    });
    return map;
  }, [teachers]);

  const savedCrossSubjectSubCredit = savedConfig ? Boolean(savedConfig.crossSubjectSubCredit) : null;
  const hasOtherChanges = useMemo(
    () => hasOtherSchoolConfigChanges(savedConfig, config),
    [savedConfig, config]
  );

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

  const buildSavePayload = (draft) => {
    const stepKeyMap = { 1: "school", 2: "classes", 3: "curriculum", 4: "teachers", 5: "assignments" };
    const curKey = stepKeyMap[step];
    const mergedDone = Array.from(new Set([...(draft.setupCompletedSteps || []), ...(curKey ? [curKey] : [])]));
    return { ...draft, setupCompletedSteps: mergedDone };
  };

  const fetchCreditPolicyImpact = async (targetCross) => {
    return apiFetch(
      serverUrl,
      `/api/timetable/requests/credit/policy?crossSubjectSubCredit=${targetCross ? "true" : "false"}`,
      user.id
    );
  };

  const persistSchoolConfigDirectly = async (payload, nextStep = null, onAfterSave = null) => {
    const saved = await apiFetch(serverUrl, "/api/timetable/config", user.id, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setConfig(saved);
    setSavedConfig(saved);
    setDirty(false);
    onNotify("학교 초기 설정 저장 완료", `${saved.schoolName} 설정이 안전하게 반영되었습니다.`);
    await onRefresh?.();
    if (nextStep) setStep(nextStep);
    if (onAfterSave) onAfterSave();
    return true;
  };

  const openPolicyModalWithLoad = async (payload, nextStep = null, onAfterSave = null) => {
    setPendingSave({ payload, nextStep, onAfterSave });
    setPolicyError("");
    setPolicyImpact(null);
    setPolicyModalOpen(true);
    setPolicyLoading(true);
    try {
      const imp = await fetchCreditPolicyImpact(Boolean(payload.crossSubjectSubCredit));
      setPolicyImpact(imp);
    } catch (err) {
      setPolicyError(err?.message || "타교과 대강 인정 기준 변경 영향을 불러오지 못했습니다.");
    } finally {
      setPolicyLoading(false);
    }
  };

  const handleReloadPolicyImpact = async () => {
    const targetCross = Boolean(pendingSave?.payload?.crossSubjectSubCredit ?? config?.crossSubjectSubCredit);
    setPolicyLoading(true);
    setPolicyError("");
    try {
      const imp = await fetchCreditPolicyImpact(targetCross);
      setPolicyImpact(imp);
    } catch (err) {
      setPolicyError(err?.message || "영향 미리보기를 다시 불러오지 못했습니다.");
    } finally {
      setPolicyLoading(false);
    }
  };

  const handleSaveConfig = async (nextStep = null, onAfterSave = null) => {
    if (!config) return true;
    const payload = buildSavePayload(config);
    const policyChanged =
      typeof savedCrossSubjectSubCredit === "boolean" &&
      Boolean(payload.crossSubjectSubCredit) !== savedCrossSubjectSubCredit;

    setSaving(true);
    try {
      if (policyChanged) {
        const imp = await fetchCreditPolicyImpact(Boolean(payload.crossSubjectSubCredit));
        if ((imp?.affectedCount || 0) > 0) {
          setPendingSave({ payload, nextStep, onAfterSave });
          setPolicyImpact(imp);
          setPolicyError("");
          setPolicyModalOpen(true);
          return false;
        }
        return await persistSchoolConfigDirectly(payload, nextStep, onAfterSave);
      }
      return await persistSchoolConfigDirectly(payload, nextStep, onAfterSave);
    } catch (err) {
      if (isCreditPolicyConflictError(err)) {
        await openPolicyModalWithLoad(payload, nextStep, onAfterSave);
        return false;
      }
      onNotify("설정 저장 실패", err.message, true);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmPolicy = async (policyBody) => {
    if (!config || policySaving) return;
    setPolicySaving(true);
    setPolicyError("");
    let policyRes = null;
    try {
      policyRes = await apiFetch(serverUrl, "/api/timetable/requests/credit/policy", user.id, {
        method: "POST",
        body: JSON.stringify(policyBody),
      });
    } catch (err) {
      setPolicyError(
        formatLinkedSameDayConflictMessage(err, "타교과 대강 인정 기준 변경 저장에 실패했습니다.")
      );
      if (Number(err?.status) === 409) {
        const targetCross = Boolean(pendingSave?.payload?.crossSubjectSubCredit ?? config?.crossSubjectSubCredit);
        setPolicyLoading(true);
        try {
          const refreshed = await fetchCreditPolicyImpact(targetCross);
          setPolicyImpact(refreshed);
        } catch {
          // 기존 409 오류 안내를 유지합니다.
        } finally {
          setPolicyLoading(false);
        }
      }
      setPolicySaving(false);
      return;
    }

    // 1단계: 서버에 타교과 대강 인정 기준이 반영되었으므로 기준 상태를 즉시 동기화합니다.
    const committedCross = Boolean(policyRes?.crossSubjectSubCredit);
    setSavedConfig((prev) => (prev ? { ...prev, crossSubjectSubCredit: committedCross } : prev));
    setConfig((prev) => (prev ? { ...prev, crossSubjectSubCredit: committedCross } : prev));

    // 2단계: 동일 저장에 함께 변경된 다른 학교 설정이 누락되거나 덮어쓰이지 않도록 전체 설정을 이어서 저장합니다.
    const basePayload = pendingSave?.payload || buildSavePayload(config);
    const fullPayload = { ...basePayload, crossSubjectSubCredit: committedCross };
    try {
      const saved = await apiFetch(serverUrl, "/api/timetable/config", user.id, {
        method: "POST",
        body: JSON.stringify(fullPayload),
      });
      setConfig(saved);
      setSavedConfig(saved);
      setDirty(false);
      setPolicyModalOpen(false);
      const nextStep = pendingSave?.nextStep || null;
      const onAfterSave = pendingSave?.onAfterSave || null;
      setPendingSave(null);
      setPolicyImpact(null);
      const makeupSummary = formatMakeupLinkResultSummary(policyRes);
      onNotify(
        "대강 시수 인정 기준 및 학교 설정 저장 완료",
        `타교과 대강 ${committedCross ? "인정" : "미인정"}으로 변경(보존 ${policyRes?.preservedIds?.length || 0}건 · 소급 ${policyRes?.appliedIds?.length || 0}건${makeupSummary ? ` · ${makeupSummary}` : ""}) 및 학교 설정이 반영되었습니다.`
      );
      await onRefresh?.();
      if (nextStep) setStep(nextStep);
      if (onAfterSave) onAfterSave();
    } catch (err) {
      setPolicyModalOpen(false);
      setPendingSave(null);
      setPolicyImpact(null);
      await onRefresh?.();
      onNotify(
        "다른 학교 설정 저장 실패",
        `타교과 대강 인정 기준은 변경되었으나, 함께 수정한 다른 학교 설정 저장에 실패했습니다(${err.message}). [현재 설정 저장]을 다시 눌러 주세요.`,
        true
      );
    } finally {
      setPolicySaving(false);
    }
  };

  const handleConfirmNoImpact = async () => {
    if (!config || policySaving) return;
    setPolicySaving(true);
    setPolicyError("");
    try {
      const basePayload = pendingSave?.payload || buildSavePayload(config);
      const nextStep = pendingSave?.nextStep || null;
      const onAfterSave = pendingSave?.onAfterSave || null;
      await persistSchoolConfigDirectly(basePayload, nextStep, onAfterSave);
      setPolicyModalOpen(false);
      setPendingSave(null);
      setPolicyImpact(null);
    } catch (err) {
      if (isCreditPolicyConflictError(err)) {
        await handleReloadPolicyImpact();
      } else {
        setPolicyError(err?.message || "학교 설정 저장에 실패했습니다.");
      }
    } finally {
      setPolicySaving(false);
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
          savedCrossSubjectSubCredit={savedCrossSubjectSubCredit}
          onChangeConfig={handleConfigChange}
          onOpenCreditPolicyPreview={() => openPolicyModalWithLoad(buildSavePayload(config))}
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
          savedCrossSubjectSubCredit={savedCrossSubjectSubCredit}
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
              disabled={saving}
              onClick={() => handleSaveConfig(null, () => onNavigate?.("timetable-planning", { subTab: "curriculum" }))}
            >
              초기 설정 완료 · 시수 배정·시간표 편성으로 이동 <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      <CreditPolicyImpactModal
        open={policyModalOpen}
        onOpenChange={(next) => {
          setPolicyModalOpen(next);
          if (!next) {
            setPendingSave(null);
            setPolicyError("");
          }
        }}
        impact={policyImpact}
        loading={policyLoading}
        saving={policySaving}
        errorMsg={policyError}
        hasOtherChanges={hasOtherChanges}
        teachersMap={teachersMap}
        onReloadImpact={handleReloadPolicyImpact}
        onConfirmPolicy={handleConfirmPolicy}
        onConfirmNoImpact={handleConfirmNoImpact}
      />
    </div>
  );
}
