import React, { useMemo, useRef, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { BookOpenCheck, ChevronDown, Download, Plus, Sparkles, Upload } from "lucide-react";
import { getAllSubjects, getCurriculumGroups } from "../../constants/curriculum2022";
import {
  cloneCurriculumPreset,
  CREATIVE_ACTIVITY_PRESETS,
  FREE_SEMESTER_ACTIVITIES_PRESET,
  getCurriculumGradeTotals,
  getDailyLimitTotals,
  mergeImportedCurriculumSubjects,
  SCHOOL_AUTONOMOUS_PRESET,
} from "../../constants/curriculumPresets2022";
import { apiFetch } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import { HelpTip, ProgressBar, SwitchToggle } from "../../components/ui/SmartVisualKit";
import CurriculumImportModal from "./CurriculumImportModal";
import Step3AddSubjectFold from "./Step3AddSubjectFold";
import Step3SubjectTable from "./Step3SubjectTable";

function readSemSubjects(config, sem) {
  const semMap = config?.semesterCurriculums || {};
  const explicit = semMap[sem] ?? semMap[String(sem)];
  if (Array.isArray(explicit)) return explicit;
  const activeCfgSem = Number(config?.semester) === 2 ? 2 : 1;
  if (sem === activeCfgSem) return config?.curriculumSubjects || [];
  return [];
}

function cloneSubjectList(list) {
  return (list || []).map((row) => ({
    ...row,
    gradeHours: { ...(row.gradeHours || {}) },
    gradeHasExam: { ...(row.gradeHasExam || {}) },
    isFreeSemester: { ...(row.isFreeSemester || {}) },
  }));
}

// Step3CurriculumMatrixPanel은 3단계(1·2학기 분리 교육과정 편제표 매트릭스·학년별 기준 시수 대조·지필평가 여부) 설정 패널입니다.
export default function Step3CurriculumMatrixPanel({ serverUrl, user, config, onChangeConfig, onNotify }) {
  const schoolLevel = config?.schoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH";
  const configSem = Number(config?.semester) === 2 ? 2 : 1;
  const [activeSem, setActiveSem] = useState(configSem);

  const sem1Subjects = useMemo(() => readSemSubjects(config, 1), [config]);
  const sem2Subjects = useMemo(() => readSemSubjects(config, 2), [config]);
  const subjects = activeSem === 2 ? sem2Subjects : sem1Subjects;

  const allLevelSubjects = useMemo(() => getAllSubjects(schoolLevel), [schoolLevel]);
  const groupNames = useMemo(
    () => [...getCurriculumGroups(schoolLevel).map((g) => g.group), "학교자율시간", "자유학기", "창체", "기타"],
    [schoolLevel]
  );

  const fileInputRef = useRef(null);
  const [importFile, setImportFile] = useState(null);
  const [importSemester, setImportSemester] = useState(activeSem);
  const [importResult, setImportResult] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const currTotals = useMemo(() => getCurriculumGradeTotals(subjects), [subjects]);
  const dailyTotals = useMemo(() => getDailyLimitTotals(config?.dailyPeriodLimits || {}), [config?.dailyPeriodLimits]);

  const isGradeFree = (g) => subjects.some((s) => Boolean(s?.isFreeSemester?.[g]));

  const commitSemSubjects = (nextList, targetSem = activeSem, extraCfg = {}) => {
    const nextSemMap = {
      1: targetSem === 1 ? nextList : sem1Subjects,
      2: targetSem === 2 ? nextList : sem2Subjects,
    };
    const nextCfg = {
      ...config,
      ...extraCfg,
      semesterCurriculums: nextSemMap,
    };
    const effSem = Number(nextCfg.semester) === 2 ? 2 : 1;
    if (targetSem === effSem) {
      nextCfg.curriculumSubjects = nextList;
    }
    onChangeConfig(nextCfg);
  };

  const handleLoadPreset = (targetLevel) => {
    commitSemSubjects(cloneCurriculumPreset(targetLevel), activeSem, { schoolLevel: targetLevel });
    onNotify?.("2022 표준 편제표 적용", `${activeSem}학기에 ${targetLevel === "MIDDLE" ? "중학교" : "고등학교"} 표준 편제표를 불러왔습니다. 학교 실정에 맞게 시수를 조정한 뒤 저장하세요.`);
  };

  const handleCopyFromOtherSem = () => {
    const otherSem = activeSem === 1 ? 2 : 1;
    const src = otherSem === 1 ? sem1Subjects : sem2Subjects;
    if (src.length === 0) {
      onNotify?.("복사할 편제 없음", `${otherSem}학기에 등록된 과목이 없습니다.`, true);
      return;
    }
    commitSemSubjects(cloneSubjectList(src), activeSem);
    onNotify?.(`${otherSem}학기 편제 복사 완료`, `${otherSem}학기 ${src.length}개 과목을 ${activeSem}학기로 복사했습니다. 자유학기·집중이수 과목만 조정해 주세요.`);
  };

  const toggleFreeSemester = (g, enabled) => {
    const next = subjects
      .map((item) => {
        const isFreeRow = String(item.group || "").includes("자유학기") || String(item.subject || "").includes("자유학기");
        const nextHours = !enabled && isFreeRow ? { ...(item.gradeHours || {}), [g]: 0 } : item.gradeHours;
        return {
          ...item,
          gradeHours: nextHours,
          isFreeSemester: { ...(item.isFreeSemester || {}), [g]: enabled },
          gradeHasExam: { ...(item.gradeHasExam || {}), [g]: enabled ? false : item.gradeHasExam?.[g] ?? false },
        };
      })
      .filter((item) => {
        if (enabled) return true;
        const isFreeRow = String(item.group || "").includes("자유학기") || String(item.subject || "").includes("자유학기");
        if (!isFreeRow) return true;
        return [1, 2, 3].some((gr) => Number(item.gradeHours?.[gr] || 0) > 0);
      });
    commitSemSubjects(next);
  };

  const handleAddFreeSemesterActivities = (targetGrade = 1) => {
    const existingNames = new Set(subjects.map((s) => s.subject));
    const additions = [];
    FREE_SEMESTER_ACTIVITIES_PRESET.forEach((act) => {
      if (!existingNames.has(act.subject)) {
        additions.push({
          id: `${act.id}-${activeSem}-${Date.now()}`,
          group: act.group,
          subject: act.subject,
          shortSubject: act.shortSubject,
          gradeHours: { 1: targetGrade === 1 ? act.defaultHours : 0, 2: targetGrade === 2 ? act.defaultHours : 0, 3: targetGrade === 3 ? act.defaultHours : 0 },
          gradeHasExam: { 1: false, 2: false, 3: false },
          isFreeSemester: { [targetGrade]: true },
          isNonGraded: true,
          dedicatedRoom: "",
          blockHours: act.blockHours || 1,
        });
      }
    });
    const updated = subjects.map((item) =>
      FREE_SEMESTER_ACTIVITIES_PRESET.some((a) => a.subject === item.subject) && !(item.gradeHours?.[targetGrade] > 0)
        ? {
            ...item,
            gradeHours: { ...(item.gradeHours || {}), [targetGrade]: 2 },
            isFreeSemester: { ...(item.isFreeSemester || {}), [targetGrade]: true },
          }
        : item
    );
    commitSemSubjects([...updated, ...additions]);
    onNotify?.("자유학기 4대 활동 추가", `${activeSem}학기 ${targetGrade}학년에 자유학기(주제선택·진로탐색·예술·체육·동아리) 과목이 추가되었습니다.`);
  };

  const handleAddCreativeActivity = (preset) => {
    if (subjects.some((s) => s.subject === preset.subject)) {
      onNotify?.("이미 등록된 항목", `${activeSem}학기 편제표에 '${preset.subject}' 항목이 이미 있습니다.`);
      return;
    }
    const entry = {
      ...preset,
      id: `${preset.id}-${activeSem}-${Date.now()}`,
      gradeHours: { ...preset.gradeHours },
      gradeHasExam: { 1: false, 2: false, 3: false },
      isFreeSemester: {},
      dedicatedRoom: "",
    };
    commitSemSubjects([...subjects, entry]);
    onNotify?.("창체 영역 추가", `${activeSem}학기에 '${preset.subject}(${preset.shortSubject})' 항목이 추가되었습니다.`);
  };

  const handleAddSchoolAutonomousTime = () => {
    const entry = {
      ...SCHOOL_AUTONOMOUS_PRESET,
      id: `mid-auto-${activeSem}-${Date.now()}`,
      gradeHours: { ...SCHOOL_AUTONOMOUS_PRESET.gradeHours },
      gradeHasExam: { ...SCHOOL_AUTONOMOUS_PRESET.gradeHasExam },
      isFreeSemester: {},
    };
    commitSemSubjects([...subjects, entry]);
    onNotify?.("학교자율시간 추가", `${activeSem}학기에 학교자율시간 과목이 추가되었습니다. 개설 과목명과 시수를 조정해 주세요.`);
  };

  const uploadCurriculumFiles = async (fileList, sem) => {
    const files = Array.isArray(fileList) ? fileList.filter(Boolean) : fileList ? [fileList] : [];
    if (files.length === 0) return;
    setUploading(true);
    setUploadError("");
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f));
      const res = await apiFetch(serverUrl, `/api/timetable/import-curriculum?semester=${sem}`, user?.id || "", {
        method: "POST",
        body: form,
      });
      if (!res || !Array.isArray(res.subjects) || res.subjects.length === 0) {
        throw new Error("파일에서 교과목·시수 표를 찾지 못했습니다. 나이스 편제 보고서 또는 교육청 편제표(.xlsx·.hwpx·.pdf·.csv)인지 확인해 주세요.");
      }
      setImportFile(files);
      setImportSemester(res.semester === 2 ? 2 : 1);
      setImportResult(res);
      setImportOpen(true);
    } catch (err) {
      const msg = err?.message || "편제표 파일 분석에 실패했습니다.";
      setUploadError(msg);
      onNotify?.("편제표 업로드 실패", msg, true);
    } finally {
      setUploading(false);
    }
  };

  const handleApplyImported = (importedRows, replaceAll, detectedSchoolName) => {
    const targetSem = importSemester === 2 ? 2 : 1;
    const bothMap = importResult?.semesterSubjects;
    const hasBoth = bothMap && Array.isArray(bothMap[1] || bothMap["1"]) && Array.isArray(bothMap[2] || bothMap["2"]);
    if (hasBoth) {
      const s1Raw = targetSem === 1 ? importedRows : (bothMap[1] || bothMap["1"]);
      const s2Raw = targetSem === 2 ? importedRows : (bothMap[2] || bothMap["2"]);
      const nextS1 = mergeImportedCurriculumSubjects(sem1Subjects, s1Raw, replaceAll);
      const nextS2 = mergeImportedCurriculumSubjects(sem2Subjects, s2Raw, replaceAll);
      const nextCfg = {
        ...config,
        ...(detectedSchoolName ? { schoolName: detectedSchoolName } : {}),
        semesterCurriculums: { 1: nextS1, 2: nextS2 },
        curriculumSubjects: configSem === 2 ? nextS2 : nextS1,
      };
      onChangeConfig(nextCfg);
      setActiveSem(targetSem);
      setImportOpen(false);
      onNotify?.("1·2학기 편제표 동시 분리 반영 완료", `1학기 ${nextS1.length}과목 · 2학기 ${nextS2.length}과목이 학기별로 정확히 분리 저장되었습니다. 저장을 눌러 확정하세요.`);
      return;
    }
    const baseList = targetSem === 2 ? sem2Subjects : sem1Subjects;
    const nextSubjects = mergeImportedCurriculumSubjects(baseList, importedRows, replaceAll);
    const extraCfg = detectedSchoolName ? { schoolName: detectedSchoolName } : {};
    commitSemSubjects(nextSubjects, targetSem, extraCfg);
    setActiveSem(targetSem);
    setImportOpen(false);
    onNotify?.(`${targetSem}학기 편제표 반영 완료`, `${importedRows.length}개 과목이 ${targetSem}학기 편제표에 ${replaceAll ? "교체" : "병합"} 반영되었습니다. 저장을 눌러 확정하세요.`);
  };

  const updateRow = (idx, updater) => {
    commitSemSubjects(subjects.map((row, i) => (i === idx ? updater(row) : row)));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <div className="setup-section-head">
          <div>
            <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
              <BookOpenCheck size={16} color="#3b5bdb" /> 3-1. {activeSem}학기 2022 개정 교육과정 편제표 · 주당 시수 대조
              <HelpTip
                label="학기별 편제표 분리 관리"
                text="1학기와 2학기 편제표(자유학기제·집중이수 과목 등)를 학기별로 따로 편집·저장합니다. 1단계에서 선택한 현재 학기 편제표가 시간표 편성 및 시험감독 과목에 자동 연동됩니다."
              />
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              1학기·2학기 탭을 전환하여 학기별 편제와 자유학기제 여부를 구분해 관리하세요. (현재 운영 학기: <b>{configSem}학기</b>)
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <div className="segmented-control" role="group" aria-label="편제표 학기 전환">
              {[1, 2].map((sem) => (
                <button
                  key={sem}
                  type="button"
                  className={`segmented-btn ${activeSem === sem ? "active" : ""}`}
                  onClick={() => setActiveSem(sem)}
                >
                  {sem}학기 편제
                </button>
              ))}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".xlsx,.xlsm,.hwpx,.pdf,.csv,.hwp"
              style={{ display: "none" }}
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) uploadCurriculumFiles(picked, activeSem);
                e.target.value = "";
              }}
            />
            <button type="button" className="btn btn-sm btn-primary" disabled={uploading} aria-busy={uploading} onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} /> {uploading ? "편제표 분석 중..." : `${activeSem}학기 편제표·나이스 보고서 업로드`}
            </button>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button type="button" className="btn btn-sm">
                  <Sparkles size={13} /> 양식 · 표준 편제 <ChevronDown size={13} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="radix-menu-content" align="end" sideOffset={6}>
                  <DropdownMenu.Label className="radix-menu-label">{activeSem}학기 표준 편제표 채우기</DropdownMenu.Label>
                  <DropdownMenu.Item className="radix-menu-item" onSelect={() => handleLoadPreset("MIDDLE")}>
                    <Sparkles size={13} color="#3b5bdb" /> 2022 중학교 표준 편제 불러오기
                  </DropdownMenu.Item>
                  <DropdownMenu.Item className="radix-menu-item" onSelect={() => handleLoadPreset("HIGH")}>
                    <Sparkles size={13} color="#3b5bdb" /> 2022 고등학교 표준 편제 불러오기
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator style={{ height: 1, background: "var(--border)", margin: "4px 0" }} />
                  <DropdownMenu.Item
                    className="radix-menu-item"
                    onSelect={() =>
                      downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=curriculum-template", "교육과정_편제표_업로드양식.xlsx")
                        .catch((err) => onNotify?.("양식 받기 실패", err.message, true))
                    }
                  >
                    <Download size={13} /> 표준 업로드 양식 받기 (.xlsx)
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        </div>

        {uploadError && (
          <div role="alert" style={{ marginBottom: 10, padding: "8px 12px", borderRadius: 9, background: "#fff5f5", border: "1px solid #ffc9c9", color: "#c92a2a", fontSize: 12.5, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span><b>편제표 업로드 안내:</b> {uploadError}</span>
            <button type="button" className="btn btn-sm" style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => setUploadError("")}>닫기</button>
          </div>
        )}

        <div className="surface-flat" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <b style={{ fontSize: 12, color: "#334155", marginRight: 2 }}>창체·스포츠 빠른 추가:</b>
            {CREATIVE_ACTIVITY_PRESETS.map((preset) => {
              const exists = subjects.some((s) => s.subject === preset.subject);
              return (
                <button
                  key={preset.id}
                  type="button"
                  className="btn btn-sm"
                  disabled={exists}
                  onClick={() => handleAddCreativeActivity(preset)}
                >
                  <Plus size={12} /> {preset.shortSubject}
                </button>
              );
            })}
          </div>
          {schoolLevel === "MIDDLE" && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button type="button" className="btn btn-sm" onClick={handleAddSchoolAutonomousTime}>
                <Plus size={12} /> 학교자율시간
              </button>
              <button
                type="button"
                className="btn btn-sm btn-green"
                onClick={() => handleAddFreeSemesterActivities([1, 2, 3].find((g) => isGradeFree(g)) || 1)}
              >
                <Plus size={12} /> 자유학기 4대 활동
              </button>
            </div>
          )}
        </div>

        {schoolLevel === "MIDDLE" && (
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", padding: "8px 12px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: 12 }}>
            <b style={{ fontSize: 12.5, color: "#0f172a" }}>{activeSem}학기 자유학기제(지필 미실시) 지정:</b>
            {[1, 2, 3].map((g) => (
              <SwitchToggle
                key={g}
                checked={isGradeFree(g)}
                onCheckedChange={(checked) => toggleFreeSemester(g, checked)}
                label={`${g}학년 자유학기제`}
              />
            ))}
          </div>
        )}

        <div className="grid-3">
          {[1, 2, 3].map((g) => {
            const cSum = currTotals[g];
            const dSum = dailyTotals[g];
            const diff = cSum - dSum;
            const clsCnt = Number(config?.gradeClassCounts?.[g] || 0);
            const tone = clsCnt === 0 ? "gray" : diff === 0 ? "green" : diff < 0 ? "amber" : "red";
            const label = clsCnt === 0 ? "학급 없음" : diff === 0 ? "기준시수 일치" : diff < 0 ? `${Math.abs(diff)}시간 부족` : `${diff}시간 초과`;
            return (
              <div key={g} style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-alt)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <b style={{ fontSize: 13 }}>{activeSem}학기 {g}학년 ({clsCnt}학급)</b>
                  <span className={`badge badge-${tone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    {cSum}/{dSum}h · {label}
                  </span>
                </div>
                <ProgressBar value={cSum} max={Math.max(1, dSum)} tone={tone} showPct={false} height={6} />
                <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                  학년 총 주당 시수: <b>{cSum * clsCnt}시간</b> (자유학기: {isGradeFree(g) ? "예" : "아니오"})
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <Step3SubjectTable
        activeSem={activeSem}
        onChangeSem={setActiveSem}
        sem1Count={sem1Subjects.length}
        sem2Count={sem2Subjects.length}
        subjects={subjects}
        config={config}
        onUpdateRow={updateRow}
        onDeleteRow={(idx) => commitSemSubjects(subjects.filter((_, i) => i !== idx))}
        onCopyFromOtherSem={handleCopyFromOtherSem}
        onClearSemester={() => {
          if (!window.confirm(`${activeSem}학기 편제표(${subjects.length}과목)를 모두 비우시겠습니까?\n(다른 학기 편제표는 유지됩니다)`)) return;
          commitSemSubjects([]);
          onNotify?.(`${activeSem}학기 편제 초기화`, `${activeSem}학기 편제표가 비워졌습니다. 저장을 눌러 확정하세요.`);
        }}
      />

      <Step3AddSubjectFold
        groupNames={groupNames}
        allLevelSubjects={allLevelSubjects}
        specialRooms={config?.specialRooms || []}
        isGradeFree={isGradeFree}
        defaultOpen={subjects.length === 0}
        onAddSubject={(entry) => commitSemSubjects([...subjects, entry])}
      />

      <CurriculumImportModal
        open={importOpen}
        onOpenChange={setImportOpen}
        importResult={importResult}
        semester={importSemester}
        onReparseSemester={(nextSem) => importFile && uploadCurriculumFiles(importFile, nextSem)}
        onApply={handleApplyImported}
      />
    </div>
  );
}
