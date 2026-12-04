// 2022 개정 교육과정(중학교·고등학교) 교과군별 표준 교과목 카탈로그 및 스마트 교사 명렬 유틸리티

export const CURRICULUM_2022 = {
  MIDDLE: [
    { group: "국어", items: [{ name: "국어", shortName: "국어", defaultRoom: "" }] },
    {
      group: "사회/역사/도덕",
      items: [
        { name: "사회", shortName: "사회", defaultRoom: "" },
        { name: "역사", shortName: "역사", defaultRoom: "" },
        { name: "도덕", shortName: "도덕", defaultRoom: "" },
      ],
    },
    { group: "수학", items: [{ name: "수학", shortName: "수학", defaultRoom: "" }] },
    {
      group: "과학/기술·가정/정보",
      items: [
        { name: "과학", shortName: "과학", defaultRoom: "과학실" },
        { name: "기술·가정", shortName: "기가", defaultRoom: "" },
        { name: "정보", shortName: "정보", defaultRoom: "컴퓨터실" },
      ],
    },
    { group: "체육", items: [{ name: "체육", shortName: "체육", defaultRoom: "체육관" }] },
    {
      group: "예술",
      items: [
        { name: "음악", shortName: "음악", defaultRoom: "음악실" },
        { name: "미술", shortName: "미술", defaultRoom: "미술실" },
      ],
    },
    { group: "영어", items: [{ name: "영어", shortName: "영어", defaultRoom: "" }] },
    {
      group: "선택",
      items: [
        { name: "한문", shortName: "한문", defaultRoom: "" },
        { name: "중국어", shortName: "중국", defaultRoom: "" },
        { name: "일본어", shortName: "일본", defaultRoom: "" },
        { name: "환경", shortName: "환경", defaultRoom: "" },
        { name: "진로와 직업", shortName: "진로", defaultRoom: "" },
        { name: "보건", shortName: "보건", defaultRoom: "보건실" },
      ],
    },
  ],
  HIGH: [
    {
      group: "국어",
      items: [
        { name: "국어", shortName: "국어", defaultRoom: "" },
        { name: "공통국어", shortName: "공국", defaultRoom: "" },
        { name: "화법과 언어", shortName: "화언", defaultRoom: "" },
        { name: "독서와 작문", shortName: "독작", defaultRoom: "" },
        { name: "문학", shortName: "문학", defaultRoom: "" },
        { name: "주제 탐구 독서", shortName: "주독", defaultRoom: "" },
        { name: "문학과 영상", shortName: "문영", defaultRoom: "" },
      ],
    },
    {
      group: "수학",
      items: [
        { name: "수학", shortName: "수학", defaultRoom: "" },
        { name: "공통수학", shortName: "공수", defaultRoom: "" },
        { name: "대수", shortName: "대수", defaultRoom: "" },
        { name: "미적분Ⅰ", shortName: "미1", defaultRoom: "" },
        { name: "확률과 통계", shortName: "확통", defaultRoom: "" },
        { name: "미적분Ⅱ", shortName: "미2", defaultRoom: "" },
        { name: "기하", shortName: "기하", defaultRoom: "" },
        { name: "인공지능 수학", shortName: "인수", defaultRoom: "" },
      ],
    },
    {
      group: "영어",
      items: [
        { name: "영어", shortName: "영어", defaultRoom: "" },
        { name: "공통영어", shortName: "공영", defaultRoom: "" },
        { name: "영어Ⅰ", shortName: "영1", defaultRoom: "" },
        { name: "영어Ⅱ", shortName: "영2", defaultRoom: "" },
        { name: "영어 독해와 작문", shortName: "영독", defaultRoom: "" },
        { name: "심화 영어", shortName: "심영", defaultRoom: "" },
      ],
    },
    {
      group: "사회",
      items: [
        { name: "사회", shortName: "사회", defaultRoom: "" },
        { name: "통합사회", shortName: "통사", defaultRoom: "" },
        { name: "한국사", shortName: "한국", defaultRoom: "" },
        { name: "세계시민과 지리", shortName: "세지", defaultRoom: "" },
        { name: "세계사", shortName: "세사", defaultRoom: "" },
        { name: "사회와 문화", shortName: "사문", defaultRoom: "" },
        { name: "현대사회와 윤리", shortName: "현윤", defaultRoom: "" },
        { name: "정치", shortName: "정치", defaultRoom: "" },
        { name: "법과 사회", shortName: "법사", defaultRoom: "" },
        { name: "경제", shortName: "경제", defaultRoom: "" },
        { name: "윤리와 사상", shortName: "윤사", defaultRoom: "" },
      ],
    },
    {
      group: "과학",
      items: [
        { name: "과학", shortName: "과학", defaultRoom: "과학실" },
        { name: "통합과학", shortName: "통과", defaultRoom: "과학실" },
        { name: "과학탐구실험", shortName: "과탐", defaultRoom: "과학실" },
        { name: "물리학", shortName: "물리", defaultRoom: "물리실" },
        { name: "화학", shortName: "화학", defaultRoom: "화학실" },
        { name: "생명과학", shortName: "생명", defaultRoom: "생명실" },
        { name: "지구과학", shortName: "지구", defaultRoom: "지구실" },
        { name: "역학과 에너지", shortName: "역학", defaultRoom: "물리실" },
        { name: "물질과 에너지", shortName: "물질", defaultRoom: "화학실" },
        { name: "세포와 물질대사", shortName: "세포", defaultRoom: "생명실" },
        { name: "지구시스템과학", shortName: "지시", defaultRoom: "지구실" },
      ],
    },
    {
      group: "체육",
      items: [
        { name: "체육", shortName: "체육", defaultRoom: "체육관" },
        { name: "운동과 건강", shortName: "운건", defaultRoom: "체육관" },
        { name: "스포츠 문화", shortName: "스문", defaultRoom: "체육관" },
        { name: "스포츠 과학", shortName: "스과", defaultRoom: "체육관" },
      ],
    },
    {
      group: "예술",
      items: [
        { name: "음악", shortName: "음악", defaultRoom: "음악실" },
        { name: "미술", shortName: "미술", defaultRoom: "미술실" },
        { name: "연극", shortName: "연극", defaultRoom: "" },
        { name: "음악 연주와 창작", shortName: "음연", defaultRoom: "음악실" },
        { name: "미술 창작", shortName: "미창", defaultRoom: "미술실" },
      ],
    },
    {
      group: "기술·가정/정보",
      items: [
        { name: "기술·가정", shortName: "기가", defaultRoom: "" },
        { name: "정보", shortName: "정보", defaultRoom: "컴퓨터실" },
        { name: "인공지능 기초", shortName: "인기", defaultRoom: "컴퓨터실" },
        { name: "데이터 과학", shortName: "데과", defaultRoom: "컴퓨터실" },
        { name: "소프트웨어와 생활", shortName: "소생", defaultRoom: "컴퓨터실" },
      ],
    },
    {
      group: "제2외국어·한문",
      items: [
        { name: "중국어", shortName: "중국", defaultRoom: "" },
        { name: "일본어", shortName: "일본", defaultRoom: "" },
        { name: "독일어", shortName: "독일", defaultRoom: "" },
        { name: "프랑스어", shortName: "프랑", defaultRoom: "" },
        { name: "스페인어", shortName: "스페", defaultRoom: "" },
        { name: "베트남어", shortName: "베트", defaultRoom: "" },
        { name: "한문", shortName: "한문", defaultRoom: "" },
      ],
    },
    {
      group: "교양",
      items: [
        { name: "진로와 직업", shortName: "진로", defaultRoom: "" },
        { name: "철학", shortName: "철학", defaultRoom: "" },
        { name: "심리학", shortName: "심리", defaultRoom: "" },
        { name: "교육학", shortName: "교육", defaultRoom: "" },
        { name: "생태와 환경", shortName: "생환", defaultRoom: "" },
        { name: "보건", shortName: "보건", defaultRoom: "보건실" },
      ],
    },
  ],
  NON_SUBJECT: [
    {
      group: "비교과·특수",
      items: [
        { name: "특수학급", shortName: "특수", defaultRoom: "특수학급실", teacherType: "SPECIAL", hasClasses: false, substituteExempt: true, defaultPosition: "특수교사" },
        { name: "보건", shortName: "보건", defaultRoom: "보건실", teacherType: "HEALTH", hasClasses: false, substituteExempt: true, defaultPosition: "보건교사" },
        { name: "전문상담", shortName: "상담", defaultRoom: "Wee클래스", teacherType: "COUNSELOR", hasClasses: false, substituteExempt: true, defaultPosition: "전문상담교사" },
        { name: "사서", shortName: "사서", defaultRoom: "도서관", teacherType: "LIBRARIAN", hasClasses: false, substituteExempt: true, defaultPosition: "사서교사" },
        { name: "영양", shortName: "영양", defaultRoom: "급식실", teacherType: "NUTRITION", hasClasses: false, substituteExempt: true, defaultPosition: "영양교사" },
      ],
    },
  ],
};

// 학교급("HIGH" | "MIDDLE" | "ALL")에 맞는 2022 개정 교과군 목록을 반환합니다.
export function getCurriculumGroups(level = "HIGH") {
  const base =
    level === "ALL"
      ? [...CURRICULUM_2022.HIGH, ...CURRICULUM_2022.MIDDLE]
      : level === "MIDDLE"
      ? [...CURRICULUM_2022.MIDDLE]
      : [...CURRICULUM_2022.HIGH];
  return [...base, ...CURRICULUM_2022.NON_SUBJECT];
}

// 선택된 학교급의 모든 교과목 항목을 중복 없이 반환합니다.
export function getAllSubjects(level = "ALL") {
  const seen = new Set();
  const result = [];
  for (const grp of getCurriculumGroups(level)) {
    for (const item of grp.items) {
      if (seen.has(item.name)) continue;
      seen.add(item.name);
      result.push({ ...item, group: grp.group });
    }
  }
  return result;
}

const ALL_SUBJECTS_INDEX = getAllSubjects("ALL");

// subjectNameMatches는 두 과목명이 같은 과목인지 봅니다. 같거나, 짧은 쪽이 긴 쪽의 앞이나 끝에 붙어 있을 때만 같다고 봅니다
// (수학Ⅰ↔수학, 공통국어↔국어). 가운데에 끼어 있는 것은 다른 과목입니다: "특수학급" 안의 "수학"을 수학으로 잡던 문제(2026-12-04).
export function subjectNameMatches(a, b) {
  const x = String(a || "").replace(/\s+/g, "");
  const y = String(b || "").replace(/\s+/g, "");
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return long.startsWith(short) || long.endsWith(short);
}

// 과목명(정식명 또는 2자 단축명)으로 2022 개정 교과목 메타정보를 조회합니다.
export function findSubjectMeta(subjectName) {
  const q = String(subjectName || "").trim();
  if (!q) return null;
  const exact = ALL_SUBJECTS_INDEX.find((s) => s.name === q || s.shortName === q);
  if (exact) return exact;
  return ALL_SUBJECTS_INDEX.find((s) => subjectNameMatches(q, s.name)) || null;
}

// 과목명에서 2자 단축과목명을 계산합니다.
export function deriveShortSubject(subjectName) {
  const meta = findSubjectMeta(subjectName);
  if (meta?.shortName) return meta.shortName;
  return String(subjectName || "").replace(/\s+/g, "").slice(0, 2);
}

// 기존 교사 및 대기 목록과 겹치지 않는 아이디를 성명 기반으로 자동 생성합니다.
export function generateUniqueUsername(name, existingTeachers = [], pendingList = []) {
  const clean = String(name || "").replace(/\s+/g, "").trim();
  if (!clean) return "";
  const used = new Set([
    ...(existingTeachers || []).map((t) => String(t.username || "").trim().toLowerCase()).filter(Boolean),
    ...(pendingList || []).map((t) => String(t.username || "").trim().toLowerCase()).filter(Boolean),
    "admin",
  ]);
  if (!used.has(clean.toLowerCase())) return clean;
  for (let i = 2; i < 999; i += 1) {
    const cand = `${clean}${i}`;
    if (!used.has(cand.toLowerCase())) return cand;
  }
  return `${clean}_${Date.now()}`;
}

function buildTeacherDraft({ name, subject, homeroomClass = "", position = "", defaultRoom = "", transferDate = "2026-03-01", existingTeachers = [], pendingSoFar = [] }) {
  const cleanSubj = String(subject || "").trim() || "국어";
  const meta = findSubjectMeta(cleanSubj);
  const teacherType = meta?.teacherType || "SUBJECT";
  const hasClasses = typeof meta?.hasClasses === "boolean" ? meta.hasClasses : teacherType === "SUBJECT";
  const substituteExempt = typeof meta?.substituteExempt === "boolean" ? meta.substituteExempt : teacherType !== "SUBJECT";
  const existingByName = (existingTeachers || []).find((t) => t.name === name && !t.isParentHonorary);
  const username = existingByName?.username || generateUniqueUsername(name, existingTeachers, pendingSoFar);

  return {
    id: existingByName?.id || `t-${username}`,
    name,
    username,
    teacherType,
    hasClasses,
    substituteExempt,
    subject: cleanSubj,
    shortSubject: meta?.shortName || deriveShortSubject(cleanSubj),
    position: String(position || "").trim() || meta?.defaultPosition || "평교사",
    homeroomClass: String(homeroomClass || "").trim(),
    defaultRoom: defaultRoom !== "" ? String(defaultRoom).trim() : meta?.defaultRoom || "",
    transferDate: transferDate || "2026-03-01",
    isExistingUpdate: Boolean(existingByName),
  };
}

// 쉼표/줄바꿈 성명 나열 또는 엑셀·한글 탭/쉼표 표 붙여넣기를 교사 대기 항목 배열로 변환합니다.
export function parseBulkTeacherText(rawText, defaultSubject = "국어", defaultTransferDate = "2026-03-01", existingTeachers = [], existingPending = []) {
  const lines = String(rawText || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const result = [];
  const runningPending = [...(existingPending || [])];

  for (const line of lines) {
    if (line.includes("\t")) {
      const cols = line.split("\t").map((c) => c.trim());
      if (["성명", "이름", "교사명"].includes(cols[0])) continue;
      if (!cols[0]) continue;
      const draft = buildTeacherDraft({
        name: cols[0],
        subject: cols[1] || defaultSubject,
        homeroomClass: cols[2] || "",
        position: cols[3] || "",
        defaultRoom: cols[4] || "",
        transferDate: defaultTransferDate,
        existingTeachers,
        pendingSoFar: runningPending,
      });
      result.push(draft);
      runningPending.push(draft);
      continue;
    }

    const tokens = line.split(",").map((t) => t.trim()).filter(Boolean);
    if (tokens.length >= 2 && (findSubjectMeta(tokens[1]) || /^\d-\d$/.test(tokens[2] || ""))) {
      if (["성명", "이름", "교사명"].includes(tokens[0])) continue;
      const draft = buildTeacherDraft({
        name: tokens[0],
        subject: tokens[1] || defaultSubject,
        homeroomClass: tokens[2] || "",
        position: tokens[3] || "",
        defaultRoom: tokens[4] || "",
        transferDate: defaultTransferDate,
        existingTeachers,
        pendingSoFar: runningPending,
      });
      result.push(draft);
      runningPending.push(draft);
    } else {
      for (const token of tokens) {
        if (!token || ["성명", "이름", "교사명"].includes(token)) continue;
        const draft = buildTeacherDraft({
          name: token,
          subject: defaultSubject,
          transferDate: defaultTransferDate,
          existingTeachers,
          pendingSoFar: runningPending,
        });
        result.push(draft);
        runningPending.push(draft);
      }
    }
  }
  return result;
}
