// apricot-paddle 전문가 모드의 교과 시수 배정 시뮬레이션 알고리즘 및 꼬미시간 TeachingLoad 변환기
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

function prefScore(pref) {
  return GRADE_PREF_OPTIONS.find((o) => o.value === pref)?.score ?? 20;
}

// 교사별 보직·담임·순회(나감/오심)를 반영한 목표 본교 수업 시수를 산정합니다.
export function computeTeacherTargets(gradeConfigs, teachersConfig, extraDuties, principles) {
  const totalClassHours = (gradeConfigs || []).reduce(
    (acc, g) => acc + Math.max(0, Number(g.classCount || 0)) * Math.max(0, Number(g.hoursPerClass || 0)),
    0
  );
  const freeDelta = (gradeConfigs || []).reduce((acc, g) => acc + (g.freeSemester ? Number(g.freeReduceHours || 0) : 0), 0);
  const totalSubjectDemand = Math.max(0, totalClassHours - freeDelta);
  const totalExtra = (extraDuties || []).reduce((acc, d) => acc + Math.max(0, Number(d.hours || 0)), 0);
  const totalPool = totalSubjectDemand + totalExtra;

  const incomingSet = new Set();
  const targets = {};
  const credits = {};

  (teachersConfig || []).forEach((t) => {
    const itType = effectiveItinerantType(t);
    const extHrs = Math.max(0, Number(t.itinerantExternalHours || 0));
    const care =
      Number(t.homeroomCare || 0) +
      Number(t.positionCare || 0) +
      Number(t.headCare || 0) +
      Number(t.otherCare || 0) +
      (itType === "OUTGOING" ? extHrs : 0);
    credits[t.id] = care;
    if (itType === "INCOMING") {
      incomingSet.add(t.id);
      const rawIn = Number(t.incomingTargetHours ?? (extHrs || 6));
      const mn = t.minHours !== "" && t.minHours != null ? Number(t.minHours) : 0;
      const mx = t.maxHours !== "" && t.maxHours != null ? Number(t.maxHours) : 30;
      targets[t.id] = Math.max(mn, Math.min(mx, rawIn));
    }
  });

  const incomingSum = Array.from(incomingSet).reduce((s, id) => s + (targets[id] || 0), 0);
  const regulars = (teachersConfig || []).filter((t) => !incomingSet.has(t.id));
  if (regulars.length > 0) {
    const remPool = Math.max(0, totalPool - incomingSum);
    const creditSum = regulars.reduce((s, t) => s + (credits[t.id] || 0), 0);
    const effAvg = (remPool + creditSum) / regulars.length;
    const ideals = {};
    regulars.forEach((t) => {
      const mn = t.minHours !== "" && t.minHours != null ? Number(t.minHours) : 0;
      const mx = t.maxHours !== "" && t.maxHours != null ? Number(t.maxHours) : 35;
      const ideal = Math.max(mn, Math.min(mx, effAvg - (credits[t.id] || 0)));
      ideals[t.id] = ideal;
      targets[t.id] = Math.round(ideal);
    });
    let diff = remPool - regulars.reduce((s, t) => s + targets[t.id], 0);
    let guard = 0;
    while (diff !== 0 && guard < 200) {
      guard += 1;
      const sorted = [...regulars].sort((a, b) =>
        diff > 0 ? ideals[b.id] - targets[b.id] - (ideals[a.id] - targets[a.id]) : targets[b.id] - ideals[b.id] - (targets[a.id] - ideals[a.id])
      );
      let moved = false;
      for (const tc of sorted) {
        const mn = tc.minHours !== "" && tc.minHours != null ? Number(tc.minHours) : 0;
        const mx = tc.maxHours !== "" && tc.maxHours != null ? Number(tc.maxHours) : 35;
        if (diff > 0 && targets[tc.id] < mx) {
          targets[tc.id] += 1;
          diff -= 1;
          moved = true;
          break;
        }
        if (diff < 0 && targets[tc.id] > mn) {
          targets[tc.id] -= 1;
          diff += 1;
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
  }
  return { targets, credits, totalSubjectDemand, totalExtra, totalPool };
}

function buildClassSlots(gradeConfigs) {
  const slots = [];
  (gradeConfigs || []).forEach((g) => {
    const cnt = Math.max(0, Number(g.classCount || 0));
    const hrs = Math.max(0, Number(g.hoursPerClass || 0));
    if (cnt <= 0 || hrs <= 0) return;
    for (let c = 1; c <= cnt; c += 1) {
      slots.push({
        key: `${g.grade}-${c}`,
        grade: Number(g.grade),
        gradeLabel: g.gradeName || `${g.grade}학년`,
        subject: g.subject || "",
        classNo: c,
        className: `${g.grade}-${c}`,
        hours: hrs,
      });
    }
  });
  return slots;
}

function solveSingleMode({ mode, gradeConfigs, teachersConfig, extraDuties, principles, lockedClasses, improvements }) {
  const slots = buildClassSlots(gradeConfigs);
  const { targets, credits, totalPool } = computeTeacherTargets(gradeConfigs, teachersConfig, extraDuties, principles);
  const tMap = Object.fromEntries((teachersConfig || []).map((t) => [t.id, t]));
  const teacherHours = Object.fromEntries((teachersConfig || []).map((t) => [t.id, 0]));
  const teacherGrades = Object.fromEntries((teachersConfig || []).map((t) => [t.id, new Set()]));
  const assignments = {}; // key -> [{ teacherId, hours }]

  // 1. 고정된 반 우선 배치
  slots.forEach((sl) => {
    const locked = lockedClasses?.[sl.key];
    if (Array.isArray(locked) && locked.length > 0 && locked.every((p) => tMap[p.teacherId])) {
      assignments[sl.key] = locked.map((p) => ({ ...p }));
      locked.forEach((p) => {
        teacherHours[p.teacherId] = (teacherHours[p.teacherId] || 0) + Number(p.hours || 0);
        teacherGrades[p.teacherId]?.add(sl.grade);
      });
    }
  });

  const maxGradesGlobal = Number(principles?.maxGradesPerTeacher || 1);
  const allowSplit31 = principles?.allowSplit31 !== false;
  const allowSplit22 = principles?.allowSplit22 !== false;
  const multiPenaltyWeight =
    mode === "MIN_GRADES"
      ? 420 + (improvements?.multiGrade || 0) * 100
      : 260 + (improvements?.multiGrade || 0) * 60;
  const evenWeight = mode === "EVEN_HOURS" ? 22 + (improvements?.evenDiff || 0) * 14 : 12 + (improvements?.evenDiff || 0) * 8;
  const altOffset = mode === "ALTERNATIVE" ? 1 : 0;

  // 2. 미고정 반 배정 (1교사 1학년 집중 전담 최우선 → 잔여 목표 시수 → 선호도)
  const unlocked = slots.filter((sl) => !assignments[sl.key]);
  // COMMON_EVAL 시 시험 출제 최소 시수 학년이 있으면 전담 교사 우선 지정
  const gradeEvalLead = {};
  (gradeConfigs || []).forEach((g) => {
    const minExam = mode === "COMMON_EVAL" ? Math.max(Number(g.examMinHours || 0), 1) : Number(g.examMinHours || 0);
    if (minExam > 0) {
      const candidates = (teachersConfig || []).filter((t) => (t.gradePrefs?.[g.grade] || "OK") !== "FORBIDDEN");
      candidates.sort((a, b) => {
        const diffA = prefScore(a.gradePrefs?.[g.grade]) + (targets[a.id] || 0) - teacherHours[a.id];
        const diffB = prefScore(b.gradePrefs?.[g.grade]) + (targets[b.id] || 0) - teacherHours[b.id];
        return diffB - diffA;
      });
      if (candidates[altOffset]) gradeEvalLead[g.grade] = { teacherId: candidates[altOffset].id, minHours: Math.min(minExam, g.hoursPerClass) };
    }
  });

  // 학년별 전담 교사 수 카운트 helper
  const gradeTeachersSet = (grade) => {
    const s = new Set();
    slots.forEach((sl) => {
      if (sl.grade === grade && assignments[sl.key]) {
        assignments[sl.key].forEach((p) => s.add(p.teacherId));
      }
    });
    return s;
  };

  unlocked.forEach((sl, idx) => {
    const gCfg = (gradeConfigs || []).find((g) => Number(g.grade) === sl.grade);
    const maxGradeTeachers = Number(principles?.gradeMaxTeachers?.[sl.grade] || 4);
    const curGradeSet = gradeTeachersSet(sl.grade);

    const eligible = (teachersConfig || []).filter((t) => (t.gradePrefs?.[sl.grade] || "OK") !== "FORBIDDEN");
    const pool = eligible.length > 0 ? eligible : teachersConfig || [];

    const scored = pool.map((t, tIdx) => {
      const pref = t.gradePrefs?.[sl.grade] || "OK";
      const remain = (targets[t.id] || 0) - (teacherHours[t.id] || 0);
      const hasThisGrade = teacherGrades[t.id].has(sl.grade);
      const curGradeCount = teacherGrades[t.id].size;
      const nextGradeCount = hasThisGrade ? curGradeCount : curGradeCount + 1;

      let score = prefScore(pref) * 2 + remain * evenWeight;
      // 1교사 1학년 집중 전담 원칙:
      // 1) 이미 이 학년을 맡고 있고 목표 시수에 여유가 있으면 최우선 집중 배정
      if (hasThisGrade) {
        score += remain >= sl.hours ? 340 : remain > 0 ? 220 : 80;
      } else if (curGradeCount === 0) {
        // 2) 아직 어떤 학년에도 배정되지 않은 교사를 새 학년 전담으로 우선 투입
        score += 180;
      } else {
        // 3) 이미 타 학년에 배정된 교사가 또 다른 학년에 걸치는 것은 강력 감점
        score -= multiPenaltyWeight;
        if (nextGradeCount > maxGradesGlobal) {
          score -= 320 * (nextGradeCount - maxGradesGlobal);
        }
        if (t.multiGradePref === "AVOID") {
          score -= 180;
        }
      }
      // 목표 시수 초과 시 급격히 감점하여 한 교사에게 과도하게 쏠리는 것 방지
      if (remain <= 0) {
        score -= (Math.abs(remain) + sl.hours) * 38;
      } else if (remain < sl.hours) {
        score -= (sl.hours - remain) * 22;
      }
      if (!curGradeSet.has(t.id) && curGradeSet.size >= maxGradeTeachers) score -= 400;
      if (gradeEvalLead[sl.grade]?.teacherId === t.id) score += 95;
      if (t.primaryAllowed === false) score -= 35;
      if (mode === "ALTERNATIVE") score += ((idx + tIdx) % 3) * 24;
      if (gCfg && t.minHours && teacherHours[t.id] < Number(t.minHours)) score += 30;
      return { t, score };
    });
    scored.sort((a, b) => b.score - a.score);
    const chosen = scored[0]?.t;
    if (chosen) {
      assignments[sl.key] = [{ teacherId: chosen.id, hours: sl.hours }];
      teacherHours[chosen.id] += sl.hours;
      teacherGrades[chosen.id].add(sl.grade);
    }
  });

  // 3. 평가 같이 보기 / 시수 편차 보정(통째 이동 우선 -> 불가 시 분반)
  const canSplit = mode !== "NO_SPLIT" && (allowSplit31 || allowSplit22 || mode === "COMMON_EVAL");
  // 3-a) 평가 같이 보기 공통 출제 최소 시수 적용
  if (mode === "COMMON_EVAL" || Object.keys(gradeEvalLead).length > 0) {
    Object.entries(gradeEvalLead).forEach(([gStr, lead]) => {
      const grade = Number(gStr);
      unlocked
        .filter((sl) => sl.grade === grade)
        .forEach((sl) => {
          const cur = assignments[sl.key] || [];
          if (cur.some((p) => p.teacherId === lead.teacherId && p.hours >= lead.minHours)) return;
          if (cur.length === 1 && sl.hours > lead.minHours) {
            const otherId = cur[0].teacherId;
            if (otherId === lead.teacherId) return;
            const takeHrs = allowSplit22 && sl.hours === 4 && lead.minHours === 2 ? 2 : allowSplit31 && sl.hours === 4 ? 1 : lead.minHours;
            const remHrs = sl.hours - takeHrs;
            assignments[sl.key] = [
              { teacherId: otherId, hours: remHrs },
              { teacherId: lead.teacherId, hours: takeHrs },
            ];
            teacherHours[otherId] -= takeHrs;
            teacherHours[lead.teacherId] += takeHrs;
            teacherGrades[lead.teacherId].add(grade);
          }
        });
    });
  }

  // 3-b) 시수 편차 줄이기 (전반 통째 이동 먼저 시도, 남는 편차는 분반으로 조정)
  for (let step = 0; step < 32; step += 1) {
    const diffs = (teachersConfig || []).map((t) => ({ id: t.id, delta: (teacherHours[t.id] || 0) - (targets[t.id] || 0) }));
    diffs.sort((a, b) => b.delta - a.delta);
    const over = diffs[0];
    const under = diffs[diffs.length - 1];
    if (!over || !under || over.delta <= 0 || under.delta >= 0) break;

    let improved = false;
    // 전체 반 통째 이동 (같은 학년 소속/무배정 교사 우선 → 불가 시 걸치기 이동)
    const moveCandidates = unlocked.filter((sl) => {
      const cur = assignments[sl.key];
      if (!cur || cur.length !== 1 || cur[0].teacherId !== over.id) return false;
      if ((tMap[under.id]?.gradePrefs?.[sl.grade] || "OK") === "FORBIDDEN") return false;
      return (
        sl.hours <= over.delta - under.delta &&
        Math.abs(over.delta - sl.hours) + Math.abs(under.delta + sl.hours) < Math.abs(over.delta) + Math.abs(under.delta)
      );
    });
    moveCandidates.sort((a, b) => {
      const aSame = teacherGrades[under.id].has(a.grade) || teacherGrades[under.id].size === 0 ? 1 : 0;
      const bSame = teacherGrades[under.id].has(b.grade) || teacherGrades[under.id].size === 0 ? 1 : 0;
      return bSame - aSame;
    });
    if (moveCandidates.length > 0) {
      const sl = moveCandidates[0];
      assignments[sl.key] = [{ teacherId: under.id, hours: sl.hours }];
      teacherHours[over.id] -= sl.hours;
      teacherHours[under.id] += sl.hours;
      teacherGrades[under.id].add(sl.grade);
      improved = true;
    }
    if (improved) continue;

    if (!canSplit) break;
    // 분반(3+1, 2+2 또는 일반 분할)으로 잔여 시수 맞추기
    const splitAllowance = mode === "NO_SPLIT" ? 0 : 999;
    const currentSplits = unlocked.filter((sl) => (assignments[sl.key]?.length || 0) > 1).length;
    if (currentSplits >= splitAllowance) break;

    let didSplit = false;
    for (const sl of unlocked) {
      const cur = assignments[sl.key];
      if (!cur || cur.length !== 1 || cur[0].teacherId !== over.id || sl.hours < 2) continue;
      if ((tMap[under.id]?.gradePrefs?.[sl.grade] || "OK") === "FORBIDDEN") continue;
      const need = Math.min(over.delta, -under.delta, sl.hours - 1);
      let give = need;
      if (sl.hours === 4) {
        if (allowSplit31 && need === 1) give = 1;
        else if (allowSplit22 && need >= 2) give = 2;
        else if (allowSplit31) give = 1;
      } else if (sl.hours === 3 && allowSplit31) {
        give = 1;
      } else if (sl.hours === 2 && allowSplit22) {
        give = 1;
      }
      if (give <= 0 || give >= sl.hours) continue;
      assignments[sl.key] = [
        { teacherId: over.id, hours: sl.hours - give },
        { teacherId: under.id, hours: give },
      ];
      teacherHours[over.id] -= give;
      teacherHours[under.id] += give;
      teacherGrades[under.id].add(sl.grade);
      didSplit = true;
      break;
    }
    if (!didSplit) break;
  }

  // 4. 함께 배정할 수업(창체·동아리·스포츠클럽 등)을 시수 여유가 있는 교사에게 균등 배분
  const extraAssignments = [];
  (extraDuties || []).forEach((duty) => {
    const hrs = Math.max(0, Number(duty.hours || 0));
    if (hrs <= 0 || !(teachersConfig || []).length) return;
    const sorted = [...teachersConfig].sort((a, b) => (teacherHours[a.id] + (credits[a.id] || 0)) - (teacherHours[b.id] + (credits[b.id] || 0)));
    const picked = sorted[0];
    if (picked) {
      teacherHours[picked.id] += hrs;
      extraAssignments.push({ title: duty.title, grade: Number(duty.grade || 1), hours: hrs, teacherId: picked.id, teacherName: picked.name });
    }
  });

  // 5. 교사별 요약·지표·공정성 진단 계산
  const gradeKeys = (gradeConfigs || []).map((g) => Number(g.grade));
  const perTeacherStats = (teachersConfig || []).map((t) => {
    const byGrade = {};
    let classCount = 0;
    let splitCount = 0;
    const gradesUsed = new Set();
    gradeKeys.forEach((gk) => { byGrade[gk] = 0; });

    slots.forEach((sl) => {
      const parts = assignments[sl.key] || [];
      const mine = parts.find((p) => p.teacherId === t.id);
      if (mine && mine.hours > 0) {
        byGrade[sl.grade] = (byGrade[sl.grade] || 0) + mine.hours;
        classCount += 1;
        gradesUsed.add(sl.grade);
        if (parts.length > 1) splitCount += 1;
      }
    });
    const extraHrs = extraAssignments.filter((e) => e.teacherId === t.id).reduce((s, e) => s + e.hours, 0);
    const subjSum = Object.values(byGrade).reduce((s, h) => s + h, 0);
    const totalSum = subjSum + extraHrs;
    const care = credits[t.id] || 0;
    const prepLoad = totalSum + Math.max(0, gradesUsed.size - 1) * 3;
    return {
      teacher: t,
      byGrade,
      extraHrs,
      care,
      totalSum,
      target: targets[t.id] || 0,
      diffFromAvg: totalSum - Math.round(totalPool / Math.max(1, (teachersConfig || []).length)),
      gradeCount: gradesUsed.size,
      classCount,
      splitCount,
      prepLoad,
    };
  });

  const nonIncoming = perTeacherStats.filter((st) => effectiveItinerantType(st.teacher) !== "INCOMING");
  const effLoads = nonIncoming.map((st) => st.totalSum + st.care);
  const maxDiff = effLoads.length > 1 ? Math.max(...effLoads) - Math.min(...effLoads) : 0;
  const multiGradeCount = perTeacherStats.filter((st) => st.gradeCount >= 2).length;
  const splitCount = slots.filter((sl) => (assignments[sl.key]?.length || 0) > 1).length;

  let wishTotal = 0;
  let wishMatched = 0;
  let feasible = true;
  slots.forEach((sl) => {
    const parts = assignments[sl.key] || [];
    parts.forEach((p) => {
      const pref = tMap[p.teacherId]?.gradePrefs?.[sl.grade] || "OK";
      if (pref === "FORBIDDEN") feasible = false;
      if (pref !== "OK") {
        wishTotal += 1;
        if (["DEDICATED", "REQUIRED", "FIRST", "SECOND"].includes(pref)) wishMatched += 1;
      }
    });
  });
  const wishScore = wishTotal > 0 ? Math.round((wishMatched / wishTotal) * 100) : null;

  const prepDiff =
    perTeacherStats.length > 1
      ? Math.max(...perTeacherStats.map((s) => s.prepLoad)) - Math.min(...perTeacherStats.map((s) => s.prepLoad))
      : 0;

  return {
    mode,
    meta: PLAN_MODES.find((m) => m.key === mode) || PLAN_MODES[0],
    slots,
    assignments,
    extraAssignments,
    perTeacherStats,
    metrics: {
      feasible,
      maxDiff,
      wishScore,
      multiGradeCount,
      splitCount,
      prepDiff,
    },
  };
}

export function solveAllPlans(params) {
  const plans = {};
  PLAN_MODES.forEach((m) => {
    plans[m.key] = solveSingleMode({ ...params, mode: m.key });
  });
  return plans;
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
  // 시수 여분이 있는 교사에게 배분된 창체·스포츠·자유학기 수업도 마스터 시수표에 함께 반영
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
