// 전교 과목별 평균 시수 산출 및 학교 평균보다 부족한 교과에 교과 외 시수(창체·자유학기·스동 등)를
// 우선 배분하여 교과협의회 시수 배정으로 넘겨주는 전교 균형 계산 엔진입니다.
// - 타교에서 본교로 순회 오는 교사(INCOMING)는 본교 1인당 평균 시수 분모에서 제외합니다.
// - 주담당 교사 없이 겸임교사(subSubjects)가 담당하는 교과 시수는 해당 겸임교사의 주담당 교과 총 시수에 자동 합산합니다.
import { subjectNameMatches } from "../../constants/curriculum2022";
import { effectiveItinerantType } from "../admin-remote/TeacherItinerantField";

const EXTRA_KEYWORDS = [
  "창체", "자율", "동아리", "진로", "봉사",
  "스포츠", "자유학기", "주제선택", "진로탐색", "예술·체육", "예술체육", "특색",
];

export function isExtraCurriculumSubject(subject = "", group = "") {
  const s = `${subject} ${group}`.trim();
  if (!s) return false;
  return EXTRA_KEYWORDS.some((kw) => s.includes(kw));
}

function matchTeacherToSubject(teacher, subject) {
  const subj = String(subject || "").trim();
  if (!subj) return false;
  const primary = String(teacher?.subject || "").trim();
  if (!primary) return false;
  return subjectNameMatches(primary, subj);
}

function matchTeacherSubSubject(teacher, subject) {
  const subj = String(subject || "").trim();
  if (!subj) return false;
  const subs = Array.isArray(teacher?.subSubjects) ? teacher.subSubjects : [];
  return subs.some((s) => subjectNameMatches(String(s || "").trim(), subj));
}

export function computeSchoolWideBalance(config, teachers = []) {
  const gradeCounts = config?.gradeClassCounts || { 1: 0, 2: 0, 3: 0 };
  const currList = (config?.curriculumSubjects || []).filter((item) =>
    [1, 2, 3].some((g) => Number(item?.gradeHours?.[g] || 0) > 0 && Number(gradeCounts[g] || 0) > 0)
  );

  const regularMap = new Map(); // subject -> { subject, deptHours, byGrade }
  const extraPool = []; // { id, title, grade, totalHours }

  currList.forEach((item, idx) => {
    const subj = String(item.subject || "").trim();
    if (!subj) return;
    const isExtra = isExtraCurriculumSubject(subj, item.group);
    [1, 2, 3].forEach((g) => {
      const clsCnt = Number(gradeCounts[g] || 0);
      const hrsPerCls = Number(item.gradeHours?.[g] || 0);
      const total = clsCnt * hrsPerCls;
      if (total <= 0) return;
      if (isExtra) {
        extraPool.push({ id: `pool-${idx}-${g}`, title: subj, grade: g, totalHours: total });
      } else {
        if (!regularMap.has(subj)) {
          regularMap.set(subj, { subject: subj, deptHours: 0, byGrade: { 1: 0, 2: 0, 3: 0 } });
        }
        const entry = regularMap.get(subj);
        entry.deptHours += total;
        entry.byGrade[g] += total;
      }
    });
  });

  // 1) 본교 소속 교사 vs 타교에서 순회 오는 교사(INCOMING) 분리
  const allTeachers = teachers || [];
  const incomingTeachers = allTeachers.filter((t) => effectiveItinerantType(t) === "INCOMING");
  const homeTeachers = allTeachers.filter((t) => effectiveItinerantType(t) !== "INCOMING");

  // 2) 교과별 본교 주담당 교사, 순회 오는 교사, 겸임교사 매칭
  const assignedHomeIds = new Set();
  const teacherPrimaryDept = new Map(); // teacherId -> subject

  const deptRows = Array.from(regularMap.values()).map((entry) => {
    const matchedHome = homeTeachers.filter((t) => !assignedHomeIds.has(t.id) && matchTeacherToSubject(t, entry.subject));
    matchedHome.forEach((t) => {
      assignedHomeIds.add(t.id);
      teacherPrimaryDept.set(t.id, entry.subject);
    });
    const matchedHomeIds = new Set(matchedHome.map((t) => t.id));

    const matchedIncoming = incomingTeachers.filter(
      (t) => matchTeacherToSubject(t, entry.subject) || matchTeacherSubSubject(t, entry.subject)
    );
    const subMatchedHome = homeTeachers.filter((t) => !matchedHomeIds.has(t.id) && matchTeacherSubSubject(t, entry.subject));

    // 순회 오는 교사가 본교에서 담당하는 시수 계산 (명시된 본교 목표시수 합산, 미입력 + 본교교사 0명이면 전체)
    let incomingHours = 0;
    if (matchedIncoming.length > 0) {
      const declared = matchedIncoming.reduce((s, t) => s + Math.max(0, Number(t.itinerantExternalHours || 0)), 0);
      if (declared > 0) {
        incomingHours = Math.min(entry.deptHours, declared);
      } else if (matchedHome.length === 0 && subMatchedHome.length === 0) {
        incomingHours = entry.deptHours;
      }
    }

    return {
      ...entry,
      teacherCount: matchedHome.length,
      teacherNames: matchedHome.map((t) => t.name),
      incomingTeacherCount: matchedIncoming.length,
      incomingTeacherNames: matchedIncoming.map((t) => t.name),
      incomingHours,
      homeDeptHours: Math.max(0, entry.deptHours - incomingHours),
      subTeacherCount: subMatchedHome.length,
      subTeacherNames: subMatchedHome.map((t) => t.name),
      subTeachers: subMatchedHome,
      concurrentAddedHours: 0,
      concurrentDetails: [], // { fromSubject, hours, teacherNames }
      mergedIntoDepts: [], // ["수학(김교사)"]
      allocatedExtras: [],
      extraHours: 0,
    };
  });

  // 3) 겸임교사 총 시수 합산:
  // 본교 주담당 교사가 0명이고 겸임교사가 담당하는 교과 시수를 겸임교사의 주담당 교과에 합산합니다.
  const deptBySubject = new Map(deptRows.map((r) => [r.subject, r]));
  deptRows.forEach((row) => {
    if (row.teacherCount > 0 || row.homeDeptHours <= 0 || row.subTeachers.length === 0) return;
    const validTargets = row.subTeachers
      .map((t) => ({ teacher: t, targetDept: deptBySubject.get(teacherPrimaryDept.get(t.id)) }))
      .filter((x) => Boolean(x.targetDept));
    if (validTargets.length === 0) return;

    const perTeacherShare = row.homeDeptHours / validTargets.length;
    const groupedByDept = new Map();
    validTargets.forEach(({ teacher, targetDept }) => {
      if (!groupedByDept.has(targetDept.subject)) {
        groupedByDept.set(targetDept.subject, { targetDept, hours: 0, names: [] });
      }
      const g = groupedByDept.get(targetDept.subject);
      g.hours += perTeacherShare;
      g.names.push(teacher.name);
    });

    groupedByDept.forEach(({ targetDept, hours, names }) => {
      const rounded = Math.round(hours * 10) / 10;
      targetDept.concurrentAddedHours += rounded;
      targetDept.concurrentDetails.push({
        fromSubject: row.subject,
        hours: rounded,
        teacherNames: names,
      });
      row.mergedIntoDepts.push(`${targetDept.subject}(${names.join("·")})`);
    });
  });

  const totalRegularHours = deptRows.reduce((s, r) => s + r.deptHours, 0);
  const totalIncomingHours = deptRows.reduce((s, r) => s + r.incomingHours, 0);
  const totalExtraHours = extraPool.reduce((s, e) => s + e.totalHours, 0);
  const totalSchoolHours = totalRegularHours + totalExtraHours;
  const totalHomeHours = Math.max(0, totalSchoolHours - totalIncomingHours);
  const totalHomeTeachers = Math.max(1, homeTeachers.length);
  const schoolAvgHours = totalHomeHours / totalHomeTeachers;

  // 4) 교과 외 시수 풀을 현재 1인당 평균(교과+겸임+보충)이 가장 낮은 본교 교과에 우선 배분
  const eligibleDepts = deptRows.filter((d) => d.teacherCount > 0);
  const unallocatedExtras = [];

  extraPool.forEach((poolItem) => {
    let rem = poolItem.totalHours;
    while (rem > 0) {
      if (eligibleDepts.length === 0) {
        unallocatedExtras.push({ title: poolItem.title, grade: poolItem.grade, hours: rem });
        break;
      }
      eligibleDepts.sort((a, b) => {
        const avgA = (a.homeDeptHours + a.concurrentAddedHours + a.extraHours) / a.teacherCount;
        const avgB = (b.homeDeptHours + b.concurrentAddedHours + b.extraHours) / b.teacherCount;
        return avgA - avgB;
      });
      const target = eligibleDepts[0];
      const curAvg = (target.homeDeptHours + target.concurrentAddedHours + target.extraHours) / target.teacherCount;
      const deficit = Math.max(1, Math.round((schoolAvgHours - curAvg) * target.teacherCount));
      const chunk = Math.min(rem, Math.max(1, Math.min(deficit, target.teacherCount * 2)));

      const existing = target.allocatedExtras.find((x) => x.title === poolItem.title && x.grade === poolItem.grade);
      if (existing) {
        existing.hours += chunk;
      } else {
        target.allocatedExtras.push({ title: poolItem.title, grade: poolItem.grade, hours: chunk });
      }
      target.extraHours += chunk;
      rem -= chunk;
    }
  });

  const finalizedRows = deptRows
    .map((r) => {
      const effectiveDeptHours = r.homeDeptHours + r.concurrentAddedHours;
      const deptAvg = r.teacherCount > 0 ? effectiveDeptHours / r.teacherCount : 0;
      const finalHours = effectiveDeptHours + r.extraHours;
      const finalAvg = r.teacherCount > 0 ? finalHours / r.teacherCount : 0;
      return {
        ...r,
        effectiveDeptHours,
        deptAvg,
        gapFromSchoolAvg: r.teacherCount > 0 ? deptAvg - schoolAvgHours : 999,
        finalHours,
        finalAvg,
      };
    })
    .sort((a, b) => a.gapFromSchoolAvg - b.gapFromSchoolAvg);

  return {
    totalSchoolHours,
    totalRegularHours,
    totalExtraHours,
    totalHomeHours,
    totalIncomingHours,
    totalTeachers: homeTeachers.length,
    allTeacherCount: allTeachers.length,
    excludedIncomingCount: incomingTeachers.length,
    excludedIncomingNames: incomingTeachers.map((t) => t.name),
    schoolAvgHours,
    extraPool,
    deptRows: finalizedRows,
    unallocatedExtras,
  };
}
