import React, { useMemo, useRef, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { BookOpenCheck, ChevronDown, Download, Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { getAllSubjects, getCurriculumGroups } from "../../constants/curriculum2022";
import {
  cloneCurriculumPreset,
  CREATIVE_ACTIVITY_PRESETS,
  FREE_SEMESTER_ACTIVITIES_PRESET,
  getCurriculumGradeTotals,
  getDailyLimitTotals,
  isNonGradedSubjectRow,
  mergeImportedCurriculumSubjects,
  SCHOOL_AUTONOMOUS_PRESET,
} from "../../constants/curriculumPresets2022";
import { apiFetch } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import { HelpTip, ProgressBar, SwitchToggle } from "../../components/ui/SmartVisualKit";
import CurriculumImportModal from "./CurriculumImportModal";
import Step3AddSubjectFold from "./Step3AddSubjectFold";

// Step3CurriculumMatrixPanel은 3단계(2022 개정 교육과정 편제표 매트릭스·학년별 기준 시수 대조·지필평가 여부) 설정 패널입니다.
export default function Step3CurriculumMatrixPanel({ serverUrl, user, config, onChangeConfig, onNotify }) {
  const schoolLevel = config?.schoolLevel === "MIDDLE" ? "MIDDLE" : "HIGH";
  const subjects = config?.curriculumSubjects || [];
  const allLevelSubjects = useMemo(() => getAllSubjects(schoolLevel), [schoolLevel]);
  const groupNames = useMemo(
    () => [...getCurriculumGroups(schoolLevel).map((g) => g.group), "학교자율시간", "자유학기", "창체", "기타"],
    [schoolLevel]
  );

  const fileInputRef = useRef(null);
  const [importFile, setImportFile] = useState(null);
  const [importSemester, setImportSemester] = useState(Number(config?.semester) === 2 ? 2 : 1);
  const [importResult, setImportResult] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const currTotals = useMemo(() => getCurriculumGradeTotals(subjects), [subjects]);
  const dailyTotals = useMemo(() => getDailyLimitTotals(config?.dailyPeriodLimits || {}), [config?.dailyPeriodLimits]);

  const isGradeFree = (g) => subjects.some((s) => Boolean(s?.isFreeSemester?.[g]));

  const handleLoadPreset = (targetLevel) => {
    onChangeConfig({
      ...config,
      schoolLevel: targetLevel,
      curriculumSubjects: cloneCurriculumPreset(targetLevel),
    });
    onNotify?.("2022 표준 편제표 적용", `${targetLevel === "MIDDLE" ? "중학교" : "고등학교"} 표준 편제표를 불러왔습니다. 학교 실정에 맞게 시수를 조정한 뒤 저장하세요.`);
  };

  const toggleFreeSemester = (g, enabled) => {
    const next = subjects.map((item) => ({
      ...item,
      isFreeSemester: { ...(item.isFreeSemester || {}), [g]: enabled },
      gradeHasExam: { ...(item.gradeHasExam || {}), [g]: enabled ? false : item.gradeHasExam?.[g] ?? false },
    }));
    onChangeConfig({ ...config, curriculumSubjects: next });
  };

  const handleAddFreeSemesterActivities = (targetGrade = 1) => {
    const existingNames = new Set(subjects.map((s) => s.subject));
    const additions = [];
    FREE_SEMESTER_ACTIVITIES_PRESET.forEach((act) => {
      if (!existingNames.has(act.subject)) {
        additions.push({
          id: `${act.id}-${Date.now()}`,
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
    onChangeConfig({ ...config, curriculumSubjects: [...updated, ...additions] });
    onNotify?.("자유학기 4대 활동 추가", `${targetGrade}학년에 자유학기(주제선택·진로탐색·예술·체육·동아리) 과목이 추가되었습니다.`);
  };

  const handleAddCreativeActivity = (preset) => {
    if (subjects.some((s) => s.subject === preset.subject)) {
      onNotify?.("이미 등록된 항목", `'${preset.subject}' 항목이 이미 편제표에 있습니다.`);
      return;
    }
    const entry = {
      ...preset,
      id: `${preset.id}-${Date.now()}`,
      gradeHours: { ...preset.gradeHours },
      gradeHasExam: { 1: false, 2: false, 3: false },
      isFreeSemester: {},
      dedicatedRoom: "",
    };
    onChangeConfig({ ...config, curriculumSubjects: [...subjects, entry] });
    onNotify?.("창체 영역 추가", `'${preset.subject}(${preset.shortSubject})' 항목이 성적 미산출로 추가되었습니다.`);
  };

  const handleAddSchoolAutonomousTime = () => {
    const entry = {
      ...SCHOOL_AUTONOMOUS_PRESET,
      id: `mid-auto-${Date.now()}`,
      gradeHours: { ...SCHOOL_AUTONOMOUS_PRESET.gradeHours },
      gradeHasExam: { ...SCHOOL_AUTONOMOUS_PRESET.gradeHasExam },
      isFreeSemester: {},
    };
    onChangeConfig({ ...config, curriculumSubjects: [...subjects, entry] });
    onNotify?.("학교자율시간 추가", "2022 개정 중학교 학교자율시간 과목이 추가되었습니다. 학교 개설 과목명과 시수를 조정해 주세요.");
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
    const nextSubjects = mergeImportedCurriculumSubjects(subjects, importedRows, replaceAll);
    const nextCfg = { ...config, curriculumSubjects: nextSubjects };
    if (detectedSchoolName) nextCfg.schoolName = detectedSchoolName;
    onChangeConfig(nextCfg);
    setImportOpen(false);
    onNotify?.("교육과정 편제표 반영 완료", `${importedRows.length}개 과목이 편제표에 ${replaceAll ? "교체" : "병합"} 반영되었습니다. 저장을 눌러 확정하세요.`);
  };

  const updateRow = (idx, updater) => {
    const next = subjects.map((row, i) => (i === idx ? updater(row) : row));
    onChangeConfig({ ...config, curriculumSubjects: next });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <div className="setup-section-head">
          <div>
            <h3 style={{ margin: 0, fontSize: 15.5, display: "flex", alignItems: "center", gap: 6 }}>
              <BookOpenCheck size={16} color="#3b5bdb" /> 3-1. 2022 개정 교육과정 편제표 · 주당 시수 대조
              <HelpTip
                label="편제표 자동 연동"
                text="교육청 편제표(.xlsx·.hwpx·.pdf·.csv)를 올리거나 표준 편제를 불러오면 2단계 요일 기준 시수와 자동 대조되며 5단계 교과별 시수 배분의 기본값이 됩니다."
              />
            </h3>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 3 }}>
              학교 편제표 파일을 바로 올리거나, 오른쪽 메뉴에서 2022 표준 편제표를 불러와 시작하세요.
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".xlsx,.xlsm,.hwpx,.pdf,.csv,.hwp"
              style={{ display: "none" }}
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) uploadCurriculumFiles(picked, Number(config?.semester) === 2 ? 2 : 1);
                e.target.value = "";
              }}
            />
            <button type="button" className="btn btn-sm btn-primary" disabled={uploading} aria-busy={uploading} onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} /> {uploading ? "편제표 분석 중..." : "편제표·나이스 보고서 업로드 (다중 선택)"}
            </button>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button type="button" className="btn btn-sm">
                  <Sparkles size={13} /> 양식 · 표준 편제 <ChevronDown size={13} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="radix-menu-content" align="end" sideOffset={6}>
                  <DropdownMenu.Label className="radix-menu-label">표준 편제표 바로 채우기</DropdownMenu.Label>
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
            <b style={{ fontSize: 12.5, color: "#0f172a" }}>자유학기제(지필 미실시) 지정:</b>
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
                  <b style={{ fontSize: 13 }}>{g}학년 ({clsCnt}학급)</b>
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

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>3-2. 교과목 편제표 상세 편집 ({subjects.length}과목)</h3>
          <span className="badge badge-gray">성적산출 · 지필/수행100% 설정이 교내 시험감독 과목 목록과 자동 연동됩니다</span>
        </div>

        <div style={{ maxHeight: 360, overflowY: "auto", marginBottom: 12 }}>
          <table className="table">
            <thead>
              <tr>
                <th>교과군</th>
                <th>과목명 (단축)</th>
                <th style={{ width: 64 }}>1학년</th>
                <th style={{ width: 64 }}>2학년</th>
                <th style={{ width: 64 }}>3학년</th>
                <th>총 시수</th>
                <th>성적</th>
                <th>평가 방식 (클릭 전환)</th>
                <th>특별실 / 연강</th>
                <th>삭제</th>
              </tr>
            </thead>
            <tbody>
              {subjects.length === 0 ? (
                <tr>
                  <td colSpan={10} style={{ textAlign: "center", color: "#64748b", padding: 20 }}>
                    등록된 편제 과목이 없습니다. 상단의 [2022 표준 편제 불러오기]를 누르거나 아래에서 직접 추가하세요.
                  </td>
                </tr>
              ) : (
                subjects.map((row, idx) => {
                  const totalSchoolHrs = [1, 2, 3].reduce(
                    (acc, g) => acc + Number(row.gradeHours?.[g] || 0) * Number(config?.gradeClassCounts?.[g] || 0),
                    0
                  );
                  const nonGraded = isNonGradedSubjectRow(row);
                  return (
                    <tr key={row.id || `${row.subject}-${idx}`}>
                      <td style={{ fontSize: 12, color: "#475569" }}>{row.group || "-"}</td>
                      <td>
                        <b>{row.subject}</b>{" "}
                        <span style={{ fontSize: 11, color: "#64748b" }}>({row.shortSubject || row.subject.slice(0, 2)})</span>
                      </td>
                      {[1, 2, 3].map((g) => (
                        <td key={g}>
                          <input
                            className="input"
                            type="number"
                            min={0}
                            max={12}
                            style={{ width: 52, padding: "3px 5px", fontSize: 12, fontVariantNumeric: "tabular-nums" }}
                            value={row.gradeHours?.[g] ?? 0}
                            onChange={(e) =>
                              updateRow(idx, (r) => ({
                                ...r,
                                gradeHours: { ...(r.gradeHours || {}), [g]: Math.max(0, Number(e.target.value) || 0) },
                              }))
                            }
                          />
                        </td>
                      ))}
                      <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{totalSchoolHrs}h</td>
                      <td>
                        <button
                          type="button"
                          className={`badge ${nonGraded ? "badge-gray" : "badge-blue"}`}
                          style={{ cursor: "pointer", border: 0, fontSize: 11 }}
                          title="성적산출 / 미산출 전환 (창체·자유학기·학교자율시간 등)"
                          onClick={() =>
                            updateRow(idx, (r) => {
                              const nextNon = !isNonGradedSubjectRow(r);
                              return {
                                ...r,
                                isNonGraded: nextNon,
                                gradeHasExam: nextNon ? { 1: false, 2: false, 3: false } : (r.gradeHasExam || {}),
                              };
                            })
                          }
                        >
                          {nonGraded ? "미산출" : "산출"}
                        </button>
                      </td>
                      <td>
                        {nonGraded ? (
                          <span style={{ fontSize: 11, color: "#94a3b8" }}>지필 제외 (미산출)</span>
                        ) : (
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                            {[1, 2, 3].map((g) => {
                              if (!(row.gradeHours?.[g] > 0)) return null;
                              if (row.isFreeSemester?.[g]) {
                                return <span key={g} className="badge badge-gray" style={{ fontSize: 10.5 }}>{g}학 자유학기</span>;
                              }
                              const hasExam = Boolean(row.gradeHasExam?.[g]);
                              return (
                                <button
                                  key={g}
                                  type="button"
                                  className={`badge ${hasExam ? "badge-blue" : "badge-green"}`}
                                  style={{ cursor: "pointer", border: 0, fontSize: 10.5 }}
                                  title={hasExam ? "클릭하여 수행100%(지필 미실시)로 전환" : "클릭하여 지필+수행으로 전환"}
                                  onClick={() =>
                                    updateRow(idx, (r) => ({
                                      ...r,
                                      gradeHasExam: { ...(r.gradeHasExam || {}), [g]: !hasExam },
                                    }))
                                  }
                                >
                                  {g}학 {hasExam ? "지필" : "수행100%"}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          <select
                            className="select"
                            style={{ width: 96, padding: "3px 5px", fontSize: 11.5 }}
                            value={row.dedicatedRoom || ""}
                            onChange={(e) => updateRow(idx, (r) => ({ ...r, dedicatedRoom: e.target.value }))}
                          >
                            <option value="">일반교실</option>
                            {(config?.specialRooms || []).map((rm) => (
                              <option key={rm.id} value={rm.name}>{rm.name}</option>
                            ))}
                          </select>
                          <input
                            className="input"
                            type="number"
                            min={1}
                            max={4}
                            title="연속 시수"
                            style={{ width: 42, padding: "3px 4px", fontSize: 11.5 }}
                            value={row.blockHours || 1}
                            onChange={(e) => updateRow(idx, (r) => ({ ...r, blockHours: Math.max(1, Number(e.target.value) || 1) }))}
                          />
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          style={{ padding: "3px 7px" }}
                          onClick={() => onChangeConfig({ ...config, curriculumSubjects: subjects.filter((_, i) => i !== idx) })}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Step3AddSubjectFold
        groupNames={groupNames}
        allLevelSubjects={allLevelSubjects}
        specialRooms={config?.specialRooms || []}
        isGradeFree={isGradeFree}
        defaultOpen={subjects.length === 0}
        onAddSubject={(entry) => onChangeConfig({ ...config, curriculumSubjects: [...subjects, entry] })}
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
