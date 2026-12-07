// 전교 과목별 평균 시수 산출 및 학교 평균보다 부족한 교과에 교과 외 시수(창체·자유학기·스동 등)를
// 우선 배분하여 교과협의회 시수 배정으로 넘겨주는 전교 균형 계산 엔진입니다.
import { subjectNameMatches } from "../../constants/curriculum2022";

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

  // 교과별 교사 수 매칭 (주담당 교과 기준 집계 + 겸임과목 교사 별도 매칭)
  const assignedTeachers = new Set();
  const deptRows = Array.from(regularMap.values()).map((entry) => {
    const matched = (teachers || []).filter((t) => !assignedTeachers.has(t.id) && matchTeacherToSubject(t, entry.subject));
    matched.forEach((t) => assignedTeachers.add(t.id));
    const matchedIds = new Set(matched.map((t) => t.id));
    const subMatched = (teachers || []).filter((t) => !matchedIds.has(t.id) && matchTeacherSubSubject(t, entry.subject));
    return {
      ...entry,
      teacherCount: matched.length,
      teacherNames: matched.map((t) => t.name),
      subTeacherCount: subMatched.length,
      subTeacherNames: subMatched.map((t) => t.name),
      allocatedExtras: [],
      extraHours: 0,
    };
  });

  const totalRegularHours = deptRows.reduce((s, r) => s + r.deptHours, 0);
  const totalExtraHours = extraPool.reduce((s, e) => s + e.totalHours, 0);
  const totalSchoolHours = totalRegularHours + totalExtraHours;
  const totalTeachers = Math.max(1, (teachers || []).length);
  const schoolAvgHours = totalSchoolHours / totalTeachers;

  // 교과 외 시수 풀을 2시간(또는 잔여 1시간) 단위로 쪼개어
  // 현재 1인당 평균 시수가 학교 전체 평균보다 가장 낮은 교과에 우선 배분
  const eligibleDepts = deptRows.filter((d) => d.teacherCount > 0);
  const unallocatedExtras = [];

  extraPool.forEach((poolItem) => {
    let rem = poolItem.totalHours;
    while (rem > 0) {
      if (eligibleDepts.length === 0) {
        unallocatedExtras.push({ title: poolItem.title, grade: poolItem.grade, hours: rem });
        break;
      }
      // 현재 (교과시수 + 보충시수) / 교사수 가 가장 낮은 교과 선택
      eligibleDepts.sort((a, b) => {
        const avgA = (a.deptHours + a.extraHours) / a.teacherCount;
        const avgB = (b.deptHours + b.extraHours) / b.teacherCount;
        return avgA - avgB;
      });
      const target = eligibleDepts[0];
      const curAvg = (target.deptHours + target.extraHours) / target.teacherCount;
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
      const deptAvg = r.teacherCount > 0 ? r.deptHours / r.teacherCount : 0;
      const finalHours = r.deptHours + r.extraHours;
      const finalAvg = r.teacherCount > 0 ? finalHours / r.teacherCount : 0;
      return {
        ...r,
        deptAvg,
        gapFromSchoolAvg: deptAvg - schoolAvgHours,
        finalHours,
        finalAvg,
      };
    })
    .sort((a, b) => a.gapFromSchoolAvg - b.gapFromSchoolAvg);

  return {
    totalSchoolHours,
    totalRegularHours,
    totalExtraHours,
    totalTeachers: (teachers || []).length,
    schoolAvgHours,
    extraPool,
    deptRows: finalizedRows,
    unallocatedExtras,
  };
}
