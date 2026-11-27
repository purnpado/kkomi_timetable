// 2022 개정 교육과정 중·고등학교 표준 편제표 프리셋, 요일 시수 프리셋 및 학교 초기 설정 5단계 진행률 계산기

export const MIDDLE_CURRICULUM_PRESET = [
  { id: "mid-kor", group: "국어", subject: "국어", shortSubject: "국어", gradeHours: { 1: 4, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-soc", group: "사회/역사/도덕", subject: "사회", shortSubject: "사회", gradeHours: { 1: 2, 2: 2, 3: 2 }, gradeHasExam: { 1: false, 2: true, 3: true }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-his", group: "사회/역사/도덕", subject: "역사", shortSubject: "역사", gradeHours: { 1: 0, 2: 2, 3: 2 }, gradeHasExam: { 1: false, 2: true, 3: true }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-mor", group: "사회/역사/도덕", subject: "도덕", shortSubject: "도덕", gradeHours: { 1: 2, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-mat", group: "수학", subject: "수학", shortSubject: "수학", gradeHours: { 1: 4, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-sci", group: "과학/기술·가정/정보", subject: "과학", shortSubject: "과학", gradeHours: { 1: 3, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, isFreeSemester: { 1: true }, dedicatedRoom: "과학실1", blockHours: 1 },
  { id: "mid-tech", group: "과학/기술·가정/정보", subject: "기술·가정", shortSubject: "기가", gradeHours: { 1: 2, 2: 2, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-inf", group: "과학/기술·가정/정보", subject: "정보", shortSubject: "정보", gradeHours: { 1: 2, 2: 0, 3: 0 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "컴퓨터실", blockHours: 2 },
  { id: "mid-pe", group: "체육", subject: "체육", shortSubject: "체육", gradeHours: { 1: 3, 2: 3, 3: 2 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "체육관", blockHours: 1 },
  { id: "mid-mus", group: "예술", subject: "음악", shortSubject: "음악", gradeHours: { 1: 2, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "음악실", blockHours: 1 },
  { id: "mid-art", group: "예술", subject: "미술", shortSubject: "미술", gradeHours: { 1: 2, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "미술실", blockHours: 1 },
  { id: "mid-eng", group: "영어", subject: "영어", shortSubject: "영어", gradeHours: { 1: 3, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-sel", group: "선택", subject: "진로와 직업", shortSubject: "진로", gradeHours: { 1: 1, 2: 1, 3: 2 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-cre-auto", group: "창체", subject: "자율·자치활동", shortSubject: "자율", gradeHours: { 1: 1, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, isNonGraded: true, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-cre-club", group: "창체", subject: "동아리활동", shortSubject: "동아리", gradeHours: { 1: 1, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, isNonGraded: true, dedicatedRoom: "", blockHours: 1 },
  { id: "mid-cre-sport", group: "창체", subject: "학교스포츠클럽", shortSubject: "스포츠", gradeHours: { 1: 1, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isFreeSemester: { 1: true }, isNonGraded: true, dedicatedRoom: "", blockHours: 1 },
];

export const HIGH_CURRICULUM_PRESET = [
  { id: "high-kor1", group: "국어", subject: "공통국어", shortSubject: "공국", gradeHours: { 1: 4, 2: 0, 3: 0 }, gradeHasExam: { 1: true, 2: false, 3: false }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-kor2", group: "국어", subject: "문학", shortSubject: "문학", gradeHours: { 1: 0, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-mat1", group: "수학", subject: "공통수학", shortSubject: "공수", gradeHours: { 1: 4, 2: 0, 3: 0 }, gradeHasExam: { 1: true, 2: false, 3: false }, dedicatedRoom: "수학전용1실", blockHours: 1 },
  { id: "high-mat2", group: "수학", subject: "대수", shortSubject: "대수", gradeHours: { 1: 0, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, dedicatedRoom: "수학전용1실", blockHours: 1 },
  { id: "high-eng1", group: "영어", subject: "공통영어", shortSubject: "공영", gradeHours: { 1: 4, 2: 0, 3: 0 }, gradeHasExam: { 1: true, 2: false, 3: false }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-eng2", group: "영어", subject: "영어Ⅰ", shortSubject: "영1", gradeHours: { 1: 0, 2: 4, 3: 4 }, gradeHasExam: { 1: false, 2: true, 3: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-soc1", group: "사회", subject: "통합사회", shortSubject: "통사", gradeHours: { 1: 4, 2: 0, 3: 0 }, gradeHasExam: { 1: true, 2: false, 3: false }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-his", group: "사회", subject: "한국사", shortSubject: "한국", gradeHours: { 1: 3, 2: 0, 3: 0 }, gradeHasExam: { 1: true, 2: false, 3: false }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-soc2", group: "사회", subject: "사회와 문화", shortSubject: "사문", gradeHours: { 1: 0, 2: 6, 3: 6 }, gradeHasExam: { 1: false, 2: true, 3: true }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-sci1", group: "과학", subject: "통합과학", shortSubject: "통과", gradeHours: { 1: 4, 2: 0, 3: 0 }, gradeHasExam: { 1: true, 2: false, 3: false }, dedicatedRoom: "과학실1", blockHours: 1 },
  { id: "high-sciexp", group: "과학", subject: "과학탐구실험", shortSubject: "과탐", gradeHours: { 1: 2, 2: 0, 3: 0 }, gradeHasExam: { 1: false, 2: false, 3: false }, dedicatedRoom: "과학실1", blockHours: 2 },
  { id: "high-sci2", group: "과학", subject: "물리학", shortSubject: "물리", gradeHours: { 1: 0, 2: 6, 3: 6 }, gradeHasExam: { 1: false, 2: true, 3: true }, dedicatedRoom: "과학실1", blockHours: 1 },
  { id: "high-pe", group: "체육", subject: "체육", shortSubject: "체육", gradeHours: { 1: 2, 2: 2, 3: 2 }, gradeHasExam: { 1: false, 2: false, 3: false }, dedicatedRoom: "체육관", blockHours: 1 },
  { id: "high-art", group: "예술", subject: "음악", shortSubject: "음악", gradeHours: { 1: 2, 2: 2, 3: 2 }, gradeHasExam: { 1: false, 2: false, 3: false }, dedicatedRoom: "음악실", blockHours: 1 },
  { id: "high-inf", group: "기술·가정/정보", subject: "정보", shortSubject: "정보", gradeHours: { 1: 2, 2: 2, 3: 2 }, gradeHasExam: { 1: false, 2: false, 3: false }, dedicatedRoom: "컴퓨터실", blockHours: 2 },
  { id: "high-sel", group: "교양", subject: "진로와 직업", shortSubject: "진로", gradeHours: { 1: 0, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, dedicatedRoom: "", blockHours: 1 },
  { id: "high-cre-auto", group: "창체", subject: "자율·자치활동", shortSubject: "자율", gradeHours: { 1: 1, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isNonGraded: true, dedicatedRoom: "", blockHours: 1 },
  { id: "high-cre-club", group: "창체", subject: "동아리활동", shortSubject: "동아리", gradeHours: { 1: 1, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isNonGraded: true, dedicatedRoom: "", blockHours: 1 },
  { id: "high-cre-career", group: "창체", subject: "진로활동", shortSubject: "진로", gradeHours: { 1: 1, 2: 1, 3: 1 }, gradeHasExam: { 1: false, 2: false, 3: false }, isNonGraded: true, dedicatedRoom: "", blockHours: 1 },
];

export const DAILY_LIMIT_PRESETS = {
  MIDDLE_STANDARD: {
    label: "중학교 표준 (33시간)",
    limits: {
      1: { 1: 7, 2: 7, 3: 6, 4: 7, 5: 6 },
      2: { 1: 7, 2: 7, 3: 6, 4: 7, 5: 6 },
      3: { 1: 7, 2: 7, 3: 6, 4: 7, 5: 6 },
    },
  },
  HIGH_STANDARD: {
    label: "고등학교 표준 (34시간)",
    limits: {
      1: { 1: 7, 2: 7, 3: 6, 4: 7, 5: 7 },
      2: { 1: 7, 2: 7, 3: 6, 4: 7, 5: 7 },
      3: { 1: 7, 2: 7, 3: 6, 4: 7, 5: 7 },
    },
  },
  UNIFORM_6: {
    label: "전학년 6교시 (30시간)",
    limits: {
      1: { 1: 6, 2: 6, 3: 6, 4: 6, 5: 6 },
      2: { 1: 6, 2: 6, 3: 6, 4: 6, 5: 6 },
      3: { 1: 6, 2: 6, 3: 6, 4: 6, 5: 6 },
    },
  },
  UNIFORM_7: {
    label: "전학년 7교시 (35시간)",
    limits: {
      1: { 1: 7, 2: 7, 3: 7, 4: 7, 5: 7 },
      2: { 1: 7, 2: 7, 3: 7, 4: 7, 5: 7 },
      3: { 1: 7, 2: 7, 3: 7, 4: 7, 5: 7 },
    },
  },
};

export const FREE_SEMESTER_ACTIVITIES_PRESET = [
  { id: "free-topic", group: "자유학기", subject: "자유학기(주제선택)", shortSubject: "주제", blockHours: 2, defaultHours: 2, isNonGraded: true },
  { id: "free-career", group: "자유학기", subject: "자유학기(진로탐색)", shortSubject: "진탐", blockHours: 1, defaultHours: 1, isNonGraded: true },
  { id: "free-artpe", group: "자유학기", subject: "자유학기(예술·체육)", shortSubject: "예체", blockHours: 2, defaultHours: 2, isNonGraded: true },
  { id: "free-club", group: "자유학기", subject: "자유학기(동아리)", shortSubject: "동아리", blockHours: 2, defaultHours: 2, isNonGraded: true },
];

// 2022 개정 교육과정 창체 4영역 원클릭 추가 프리셋 (단축명: 자율 · 동아리 · 진로 · 스포츠)
export const CREATIVE_ACTIVITY_PRESETS = [
  { id: "cre-auto", group: "창체", subject: "자율·자치활동", shortSubject: "자율", gradeHours: { 1: 1, 2: 1, 3: 1 }, isNonGraded: true, blockHours: 1 },
  { id: "cre-club", group: "창체", subject: "동아리활동", shortSubject: "동아리", gradeHours: { 1: 1, 2: 1, 3: 1 }, isNonGraded: true, blockHours: 1 },
  { id: "cre-career", group: "창체", subject: "진로활동", shortSubject: "진로", gradeHours: { 1: 1, 2: 1, 3: 1 }, isNonGraded: true, blockHours: 1 },
  { id: "cre-sport", group: "창체", subject: "학교스포츠클럽", shortSubject: "스포츠", gradeHours: { 1: 1, 2: 1, 3: 1 }, isNonGraded: true, blockHours: 1 },
];

// 2022 개정 교육과정 중학교 학교자율시간 기본 프리셋 (학교별 과목·활동명으로 수정 가능)
export const SCHOOL_AUTONOMOUS_PRESET = {
  id: "mid-auto-time",
  group: "학교자율시간",
  subject: "학교자율시간(선택과목·활동)",
  shortSubject: "자율",
  gradeHours: { 1: 0, 2: 2, 3: 0 },
  gradeHasExam: { 1: false, 2: false, 3: false },
  isFreeSemester: {},
  isNonGraded: true,
  dedicatedRoom: "",
  blockHours: 1,
};

export function cloneCurriculumPreset(level = "HIGH") {
  const src = level === "MIDDLE" ? MIDDLE_CURRICULUM_PRESET : HIGH_CURRICULUM_PRESET;
  return src.map((row) => ({
    ...row,
    gradeHours: { ...(row.gradeHours || {}) },
    gradeHasExam: { ...(row.gradeHasExam || {}) },
    isFreeSemester: { ...(row.isFreeSemester || {}) },
  }));
}

export function getDailyLimitTotals(dailyPeriodLimits = {}) {
  const totals = { 1: 0, 2: 0, 3: 0 };
  [1, 2, 3].forEach((g) => {
    const row = dailyPeriodLimits?.[g] || {};
    totals[g] = [1, 2, 3, 4, 5].reduce((acc, d) => acc + Number(row[d] || 0), 0);
  });
  return totals;
}

export function getCurriculumGradeTotals(curriculumSubjects = []) {
  const totals = { 1: 0, 2: 0, 3: 0 };
  (curriculumSubjects || []).forEach((item) => {
    [1, 2, 3].forEach((g) => {
      totals[g] += Number(item?.gradeHours?.[g] || 0);
    });
  });
  return totals;
}

export function isCreativeSubject(item) {
  const grp = String(item?.group || "").trim();
  const subj = String(item?.subject || "").trim();
  return grp.includes("창체") || subj.startsWith("창체");
}

// 성적 미산출 과목(창체·자유학기·학교자율시간·스포츠클럽 등) 여부를 판별합니다.
export function isNonGradedSubjectRow(item) {
  if (item?.isNonGraded) return true;
  const txt = `${item?.group || ""} ${item?.subject || ""}`;
  return [
    "창체", "창의적", "자유학기", "동아리", "스포츠클럽",
    "학교자율", "자율시간", "자율활동", "진로활동", "봉사활동", "주제선택", "진로탐색",
  ].some((kw) => txt.includes(kw));
}

// 5단계 학교 초기 설정 진행률과 미입력·불일치 경고를 계산합니다.
export function computeSetupProgress({
  schoolConfig,
  bellSchedule = [],
  teachers = [],
  teachingLoadsCount = 0,
  cellsCount = 0,
}) {
  const cfg = schoolConfig || {};
  const completedKeys = new Set(cfg.setupCompletedSteps || []);
  const faculty = (teachers || []).filter((t) => String(t.username || "").toLowerCase() !== "admin" && !t.isParentHonorary);
  const subjects = cfg.curriculumSubjects || [];
  const dailyTotals = getDailyLimitTotals(cfg.dailyPeriodLimits || {});
  const currTotals = getCurriculumGradeTotals(subjects);
  const hasSchoolName = Boolean(String(cfg.schoolName || "").trim()) && cfg.schoolName !== "꼬미중·고등학교";
  const periodBells = (bellSchedule || []).filter((b) => b.period > 0 && !b.isBreak);
  const classTotal = [1, 2, 3].reduce((acc, g) => acc + Number(cfg.gradeClassCounts?.[g] || 0), 0);
  const activeSubjects = subjects.filter((s) => !isCreativeSubject(s) && [1, 2, 3].some((g) => Number(s.gradeHours?.[g] || 0) > 0));

  const missingTeacherSubjects = activeSubjects
    .filter(
      (s) =>
        !faculty.some((t) =>
          [t.subject, ...(t.subSubjects || [])].some(
            (nm) => nm && (String(nm).includes(s.subject) || s.subject.includes(String(nm)))
          )
        )
    )
    .map((s) => s.subject);

  const mismatchedGrades = subjects.length > 0
    ? [1, 2, 3].filter((g) => Number(cfg.gradeClassCounts?.[g] || 0) > 0 && currTotals[g] !== dailyTotals[g])
    : [];

  const step1Done = completedKeys.has("school") || (hasSchoolName && periodBells.length >= 6);
  const step2Done = completedKeys.has("classes") || (classTotal > 0 && dailyTotals[1] > 0 && dailyTotals[2] > 0 && dailyTotals[3] > 0);
  const step3Done = completedKeys.has("curriculum") || (subjects.length > 0 && mismatchedGrades.length === 0);
  const step4Done = completedKeys.has("teachers") || (faculty.length >= 3 && (subjects.length === 0 || missingTeacherSubjects.length === 0));
  const step5Done = completedKeys.has("timetable") || (cellsCount > 0 && teachingLoadsCount > 0);

  const steps = [
    {
      id: "school",
      stepNo: 1,
      title: "학교명·학교급·일과시간",
      shortTitle: "학교·일과",
      status: step1Done ? "done" : periodBells.length > 0 ? "in_progress" : "pending",
      badgeText: `${cfg.schoolLevel === "MIDDLE" ? "중학교" : "고등학교"} · ${periodBells.length}교시`,
      summary: cfg.schoolName || "학교명 미설정",
    },
    {
      id: "classes",
      stepNo: 2,
      title: "학급수·요일시수·특별실",
      shortTitle: "학급·특별실",
      status: step2Done ? "done" : classTotal > 0 ? "in_progress" : "pending",
      badgeText: `총 ${classTotal}학급 · 특별실 ${(cfg.specialRooms || []).length}실`,
      summary: `기준시수 1학년 ${dailyTotals[1]}h · 2학년 ${dailyTotals[2]}h · 3학년 ${dailyTotals[3]}h`,
    },
    {
      id: "curriculum",
      stepNo: 3,
      title: "2022 교육과정 편제표",
      shortTitle: "편제표",
      status: step3Done ? "done" : subjects.length > 0 ? "in_progress" : "pending",
      badgeText: subjects.length > 0 ? `${subjects.length}과목` : "미입력",
      summary: subjects.length > 0 ? `편제합계 ${currTotals[1]}/${currTotals[2]}/${currTotals[3]}h` : "표준 편제표 불러오기 필요",
    },
    {
      id: "teachers",
      stepNo: 4,
      title: "과목별 교사·순회·권한",
      shortTitle: "교사·권한",
      status: step4Done ? "done" : faculty.length > 0 ? "in_progress" : "pending",
      badgeText: `교원 ${faculty.length}명`,
      summary: missingTeacherSubjects.length > 0 ? `미배정 ${missingTeacherSubjects.length}과목` : "교과별 교원 등록됨",
    },
    {
      id: "timetable",
      stepNo: 5,
      title: "시수 배정 · 시간표 편성",
      shortTitle: "시수·편성",
      status: step5Done ? "done" : teachingLoadsCount > 0 || cellsCount > 0 ? "in_progress" : "pending",
      badgeText: `시수 ${teachingLoadsCount}건 · ${cellsCount}셀`,
      summary: cellsCount > 0 ? "정규 시간표 생성됨" : "시수 배정 후 자동 편성 실행",
    },
  ];

  const completedCount = steps.filter((s) => s.status === "done").length;
  const warnings = [];
  if (!hasSchoolName) {
    warnings.push({ badge: "1단계", tone: "amber", message: "학교명이 기본값('꼬미중·고등학교')입니다. 실제 학교명을 입력해 주세요." });
  }
  if (subjects.length === 0) {
    warnings.push({ badge: "3단계", tone: "amber", message: "2022 개정 교육과정 편제표가 비어 있습니다. 표준 편제표를 불러와 조정하세요." });
  } else if (mismatchedGrades.length > 0) {
    const desc = mismatchedGrades.map((g) => `${g}학년(편제 ${currTotals[g]}h ≠ 기준 ${dailyTotals[g]}h)`).join(", ");
    warnings.push({ badge: "시수 불일치", tone: "red", message: `편제 합계와 요일 기준 시수가 다릅니다: ${desc}` });
  }
  if (missingTeacherSubjects.length > 0) {
    warnings.push({
      badge: "4단계",
      tone: "amber",
      message: `편제 과목 중 등록 교사가 없는 과목: ${missingTeacherSubjects.slice(0, 6).join(", ")}${missingTeacherSubjects.length > 6 ? ` 외 ${missingTeacherSubjects.length - 6}건` : ""}`,
    });
  }

  return {
    steps,
    completedCount,
    totalCount: steps.length,
    pct: Math.round((completedCount / steps.length) * 100),
    isAllDone: completedCount === steps.length,
    warnings,
    missingTeacherSubjects,
    mismatchedGrades,
    dailyTotals,
    currTotals,
  };
}
