// 4-1 편제표 과목별 교사 빠른 생성의 과목 줄 만들기(Step4CurriculumTeacherBoard.jsx 에서 분리, 2026-12-04).
// 1학기·2학기 편제가 다르므로 학기마다 그 학기 편제의 과목만 보인다. 창체·자유학기·학교자율시간은 빼고(교과 교사 생성 대상이 아님),
// 시수는 그 학기 편제의 학년별 주당 시수 × 학급 수.
import { deriveShortSubject, subjectNameMatches } from "../../constants/curriculum2022";

/** 학기 편제 과목 목록: 학기별 편제가 있으면 그것, 없으면 지금 학기에만 기본 편제 */
export function readSemSubjects(config, sem) {
  const semMap = config?.semesterCurriculums || {};
  const explicit = semMap[sem] ?? semMap[String(sem)];
  if (Array.isArray(explicit)) return explicit;
  const activeCfgSem = Number(config?.semester) === 2 ? 2 : 1;
  if (sem === activeCfgSem) return config?.curriculumSubjects || [];
  return [];
}

/** 빠른 생성에서 빼는 과목: 창체·자유학기·학교자율시간 */
export function isQuickBoardExcluded(item) {
  const txt = `${item?.group || ""} ${item?.subject || ""}`;
  return ["창체", "창의적", "자유학기", "학교자율", "자율시간"].some((kw) => txt.includes(kw));
}

export function teacherMatchesSubject(teacher, subjectName) {
  const s = String(subjectName || "").trim();
  if (!s) return false;
  const list = [teacher.subject, ...(teacher.subSubjects || [])].map((v) => String(v || "").trim()).filter(Boolean);
  return list.some((nm) => subjectNameMatches(nm, s));
}

/** 학기의 교과 과목 이름(중복 없이, 시수 있는 것만) */
function semesterSubjects(config, sem) {
  const byName = new Map();
  readSemSubjects(config, sem).forEach((s) => {
    if (!s || isQuickBoardExcluded(s)) return;
    if (![1, 2, 3].some((g) => Number(s?.gradeHours?.[g] || 0) > 0)) return;
    const key = String(s.subject || "").trim();
    if (key && !byName.has(key)) byName.set(key, s);
  });
  return byName;
}

/** 1·2학기 과목 수와 편제가 같은지(과목 이름·학년별 시수) */
export function semesterSummary(config) {
  const a = semesterSubjects(config, 1);
  const b = semesterSubjects(config, 2);
  const sig = (m) => [...m.values()].map((s) => `${s.subject}:${[1, 2, 3].map((g) => Number(s.gradeHours?.[g] || 0)).join("/")}`).sort().join("|");
  return { counts: { 1: a.size, 2: b.size }, same: a.size > 0 && sig(a) === sig(b) };
}

/** 학기 과목 줄: 과목·시수·등록된 교사 */
export function buildSubjectRows(config, sem, facultyTeachers) {
  return [...semesterSubjects(config, sem).values()].map((s) => {
    const totalHours = [1, 2, 3].reduce((acc, g) => acc + Number(s.gradeHours?.[g] || 0) * Number(config?.gradeClassCounts?.[g] || 0), 0);
    const matched = facultyTeachers
      .filter((t) => teacherMatchesSubject(t, s.subject))
      .sort((x, y) => Number(Boolean(y.isSubjectHead)) - Number(Boolean(x.isSubjectHead)));
    return {
      id: s.id || s.subject,
      group: s.group || "교과",
      subject: s.subject,
      shortSubject: s.shortSubject || deriveShortSubject(s.subject),
      dedicatedRoom: s.dedicatedRoom || "",
      totalHours,
      matched,
      avgHours: matched.length > 0 ? (totalHours / matched.length).toFixed(1) : "-",
    };
  });
}
