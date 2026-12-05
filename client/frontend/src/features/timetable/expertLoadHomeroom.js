// 교과 시수 배정 시뮬레이터 상수 및 담임 학급·학년 우선 배정 유틸리티
import { deriveShortSubject } from "../../constants/curriculum2022";
import { effectiveItinerantType } from "../admin-remote/TeacherItinerantField";

export const PLAN_MODES = [
  { key: "COMMON_EVAL", label: "평가 같이 보기", desc: "쪼갠 반(분반)이 있어도 한 학년 전 학급에 출제 담당 교사가 들어가도록 배정합니다." },
  { key: "EVEN_HOURS", label: "시수 고르게", desc: "담임·보직·순회 시수를 반영한 환산 시수 편차를 최소화합니다." },
  { key: "MIN_GRADES", label: "준비 학년 줄이기", desc: "두 학년 이상 걸치는(걸치기) 교사 수를 최소화해 수업 준비 부담을 줄입니다." },
  { key: "NO_SPLIT", label: "반 안 나누기", desc: "한 반을 두 선생님이 나눠 맡는 분반(3+1, 2+2)을 최소화합니다." },
  { key: "ALTERNATIVE", label: "다른 대안", desc: "가능한 범위에서 다른 교사 배정 조합을 탐색합니다." },
];

export const GRADE_PREF_OPTIONS = [
  { value: "DEDICATED", label: "전담", score: 120 },
  { value: "REQUIRED", label: "필수", score: 100 },
  { value: "FIRST", label: "1순위", score: 75 },
  { value: "SECOND", label: "2순위", score: 45 },
  { value: "OK", label: "가능", score: 20 },
  { value: "AVOID", label: "기피", score: -45 },
  { value: "FORBIDDEN", label: "불가", score: -9999 },
];

export const TEACHER_PALETTE = [
  { bg: "#edf2ff", border: "#4c6ef5", text: "#1e3a8a", strip: "#3b5bdb" },
  { bg: "#e6fcf5", border: "#12b886", text: "#087f5b", strip: "#099268" },
  { bg: "#fff9db", border: "#fab005", text: "#9c4221", strip: "#e67700" },
  { bg: "#fff5f5", border: "#fa5252", text: "#9b1c1c", strip: "#e03131" },
  { bg: "#f3f0ff", border: "#7950f2", text: "#4c1d95", strip: "#6741d9" },
  { bg: "#e7f5ff", border: "#228be6", text: "#0c4a6e", strip: "#1c7ed6" },
  { bg: "#f1f5f9", border: "#64748b", text: "#1e293b", strip: "#475569" },
];

export function parseHomeroomGrade(homeroomClass) {
  const m = String(homeroomClass || "").trim().match(/^(\d+)/);
  return m ? Number(m[1]) : 0;
}

export function buildDefaultGradePrefs(teacher) {
  const hrGrade = parseHomeroomGrade(teacher?.homeroomClass);
  if (hrGrade >= 1 && hrGrade <= 3) {
    return {
      1: hrGrade === 1 ? "FIRST" : "OK",
      2: hrGrade === 2 ? "FIRST" : "OK",
      3: hrGrade === 3 ? "FIRST" : "OK",
    };
  }
  return { 1: "OK", 2: "OK", 3: "OK" };
}

// 슬롯(학년·학급)과 교사의 담임 일치도에 따른 우선 배정 가중치를 반환합니다.
export function homeroomMatchBonus(teacher, slot) {
  const hrClass = String(teacher?.homeroomClass || "").trim();
  if (!hrClass) return 0;
  if (hrClass === String(slot?.className || "").trim()) {
    return 520; // 본인 담임 학급 최우선
  }
  const hrGrade = parseHomeroomGrade(hrClass);
  if (hrGrade > 0 && hrGrade === Number(slot?.grade || 0)) {
    return 180; // 본인 담임 학년 우선
  }
  return 0;
}

export function isTeacherHomeroomSlot(teacher, slot) {
  const hrClass = String(teacher?.homeroomClass || "").trim();
  return Boolean(hrClass) && hrClass === String(slot?.className || "").trim();
}

// 학교 설정의 담임·부장·교과부장 정보를 기반으로 초기 담임 학급 고정(lockedClasses) 맵을 생성합니다.
export function buildDefaultHomeroomLocks(gradeConfigs, teachersConfig) {
  const locks = {};
  (gradeConfigs || []).forEach((g) => {
    const cnt = Math.max(0, Number(g.classCount || 0));
    const hrs = Math.max(0, Number(g.hoursPerClass || 0));
    if (cnt <= 0 || hrs <= 0) return;
    for (let c = 1; c <= cnt; c += 1) {
      const cls = `${g.grade}-${c}`;
      const hr = (teachersConfig || []).find(
        (t) => String(t.homeroomClass || "").trim() === cls && (t.gradePrefs?.[g.grade] || "OK") !== "FORBIDDEN"
      );
      if (hr) {
        locks[cls] = [{ teacherId: hr.id, hours: hrs }];
      }
    }
  });
  return locks;
}

// 선택된 전문가 모드 배정안을 꼬미시간 TeachingLoad 배열로 무손실 변환합니다.
export function convertPlanToTeachingLoads({ plan, gradeConfigs, subjectFallback = "교과", blockHours = 1 }) {
  if (!plan) return [];
  const grouped = new Map();
  (plan.slots || []).forEach((sl) => {
    const parts = plan.assignments?.[sl.key] || [];
    const subj = (sl.subject || subjectFallback).trim();
    parts.forEach((part) => {
      if (!part.teacherId || Number(part.hours || 0) <= 0) return;
      const gKey = `${part.teacherId}__${sl.grade}__${subj}`;
      if (!grouped.has(gKey)) {
        grouped.set(gKey, {
          teacherId: part.teacherId,
          grade: Number(sl.grade),
          subject: subj,
          shortSubject: deriveShortSubject(subj),
          blockHours: Math.max(1, Number(blockHours) || 1),
          classHours: {},
        });
      }
      const row = grouped.get(gKey);
      row.classHours[sl.className] = (row.classHours[sl.className] || 0) + Number(part.hours);
    });
  });
  (plan.extraAssignments || []).forEach((ex) => {
    const hrs = Math.max(0, Number(ex.hours || 0));
    if (!ex.teacherId || hrs <= 0) return;
    const g = Number(ex.grade || 1);
    const subj = String(ex.title || "창체").trim();
    const gKey = `${ex.teacherId}__${g}__${subj}`;
    if (!grouped.has(gKey)) {
      grouped.set(gKey, { teacherId: ex.teacherId, grade: g, subject: subj, shortSubject: deriveShortSubject(subj), blockHours: 1, classHours: {} });
    }
    const row = grouped.get(gKey);
    const gCfg = (gradeConfigs || []).find((x) => Number(x.grade) === g);
    const clsCnt = Math.max(1, Number(gCfg?.classCount || 1));
    for (let i = 0; i < hrs; i += 1) {
      const cls = `${g}-${(i % clsCnt) + 1}`;
      row.classHours[cls] = (row.classHours[cls] || 0) + 1;
    }
  });
  return Array.from(grouped.values()).map((row) => ({
    ...row,
    totalHours: Object.values(row.classHours).reduce((s, h) => s + Number(h || 0), 0),
  }));
}

const EXTRA_LOAD_KEYWORDS = ["창체", "창의적", "동아리", "스포츠", "자율", "자치", "진로", "범교과", "봉사", "자유학기", "주제선택"];

// 마스터 시수표에서 현재 선택 교과 외 이미 배정된 비교과(창체·자유학기·동아리 등) 시수를 교사별로 합산합니다.
export function computeAssignedExtraHoursMap(existingLoads, selectedSubject) {
  const map = {};
  const sel = String(selectedSubject || "").trim();
  (existingLoads || []).forEach((ld) => {
    const subj = String(ld?.subject || "").trim();
    if (!subj || subj === sel) return;
    const isCA = String(ld?.id || "").startsWith("ld-ca-") || EXTRA_LOAD_KEYWORDS.some((kw) => subj.includes(kw));
    if (!isCA) return;
    const hrs = Number(ld?.totalHours || 0);
    if (hrs <= 0) return;
    if (ld.teacherId) map[ld.teacherId] = (map[ld.teacherId] || 0) + hrs;
  });
  return map;
}

export function buildTeacherConfigRows(matchedTeachers, teacherRules, assignedExtraMap, includeAssignedExtra) {
  return (matchedTeachers || []).map((t) => {
    const rule = teacherRules?.[t.id] || {};
    const itType = effectiveItinerantType(t);
    const autoExtra = includeAssignedExtra ? Number(assignedExtraMap?.[t.id] || 0) : 0;
    return {
      ...t,
      itinerantType: itType,
      itinerantExternalHours: rule.itinerantExternalHours ?? Number(t.itinerantExternalHours || 0),
      incomingTargetHours: rule.incomingTargetHours ?? (itType === "INCOMING" ? Number(t.itinerantExternalHours || 6) : undefined),
      homeroomCare: rule.homeroomCare ?? (String(t.homeroomClass || "").trim() ? 1 : 0),
      positionCare: rule.positionCare ?? (t.isDepartmentHead ? 2 : 0),
      headCare: rule.headCare ?? (t.isSubjectHead ? 1 : 0),
      otherCare: rule.otherCare ?? autoExtra,
      minHours: rule.minHours ?? "",
      maxHours: rule.maxHours ?? "",
      multiGradePref: rule.multiGradePref ?? "OK",
      primaryAllowed: rule.primaryAllowed !== false,
      gradePrefs: rule.gradePrefs || buildDefaultGradePrefs(t),
    };
  });
}

// extractSubjectAssignments는 마스터 시수표에서 특정 교과의 실제 배정된 학급별 담당 교사·시수를 추출합니다.
export function extractSubjectAssignments(existingLoads, subject) {
  const target = String(subject || "").trim();
  const assignments = {};
  (existingLoads || []).forEach((ld) => {
    if (String(ld.subject || "").trim() !== target) return;
    Object.entries(ld.classHours || {}).forEach(([cls, h]) => {
      const hrs = Number(h || 0);
      if (hrs <= 0 || !ld.teacherId) return;
      if (!assignments[cls]) assignments[cls] = [];
      assignments[cls].push({ teacherId: ld.teacherId, hours: hrs });
    });
  });
  return assignments;
}

// buildCustomPlanFromAssignments는 빈칸(미배정) 또는 수동 입력된 반 배정 맵으로 교사별 시수 통계를 재계산합니다.
export function buildCustomPlanFromAssignments(assignments, basePlan, teachersConfig, label, extraDuties = []) {
  const byTeacher = {};
  (teachersConfig || []).forEach((t) => {
    const care = Number(t.homeroomCare || 0) + Number(t.positionCare || 0) + Number(t.headCare || 0) + Number(t.otherCare || 0);
    byTeacher[t.id] = { teacher: t, byGrade: { 1: 0, 2: 0, 3: 0 }, extraHrs: 0, totalSum: 0, care, target: 16, gradeCount: 0, classCount: 0, splitCount: 0, prepLoad: 0 };
  });
  Object.entries(assignments || {}).forEach(([cls, parts]) => {
    const g = Number(String(cls).split("-")[0] || 0);
    const isSplit = (parts || []).length > 1;
    (parts || []).forEach((p) => {
      const st = byTeacher[p.teacherId];
      if (!st) return;
      const hrs = Number(p.hours || 0);
      if (g >= 1 && g <= 3) st.byGrade[g] = (st.byGrade[g] || 0) + hrs;
      st.totalSum += hrs;
      st.classCount += 1;
      if (isSplit) st.splitCount += 1;
    });
  });
  // 일과계 배정 비교과(창체 등) 담당 교사 반영 (수동 지정 우선, 미지정 시 basePlan 자동 배정 유지)
  const extraAssignments = [];
  (extraDuties || []).forEach((duty, idx) => {
    const hrs = Math.max(0, Number(duty.hours || 0));
    if (hrs <= 0) return;
    const baseMatch = (basePlan?.extraAssignments || []).find((e) => (duty.id && e.id === duty.id) || (e.title === duty.title && Number(e.grade) === Number(duty.grade || 1))) || (basePlan?.extraAssignments || [])[idx];
    const tid = duty.teacherId || baseMatch?.teacherId || "";
    const st = byTeacher[tid];
    if (st) {
      st.extraHrs += hrs;
      st.totalSum += hrs;
      extraAssignments.push({ id: duty.id, title: duty.title, grade: Number(duty.grade || 1), hours: hrs, teacherId: tid, teacherName: st.teacher.name });
    }
  });
  const stats = Object.values(byTeacher).map((st) => {
    const gCnt = [1, 2, 3].filter((g) => st.byGrade[g] > 0).length;
    return { ...st, gradeCount: gCnt, prepLoad: gCnt * 4 + st.classCount };
  });
  const totals = stats.map((s) => s.totalSum + s.care);
  const maxDiff = totals.length > 1 ? Math.max(...totals) - Math.min(...totals) : 0;
  return {
    ...(basePlan || {}),
    meta: { key: label, label },
    assignments: assignments || {},
    extraAssignments,
    perTeacherStats: stats,
    metrics: {
      ...(basePlan?.metrics || {}),
      feasible: true,
      maxDiff,
      multiGradeCount: stats.filter((s) => s.gradeCount > 1).length,
      splitCount: Object.values(assignments || {}).filter((p) => (p || []).length > 1).length,
    },
  };
}
