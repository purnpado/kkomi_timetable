import test from "node:test";
import assert from "node:assert/strict";
import {
  formatSubstitutionCellOptionLabel,
  getDateEffectiveCells,
  getSubstitutionWeekGate,
  pickDateSourceIdForDateChange,
  resolveEffectiveSubstitutionSourceCell,
  sameEffectiveLessonId,
  validateSubstitutionRequestInput,
} from "./substitutionRequestUtils.js";

const READY_WEEK_GATE = { ready: true, reason: "", message: "" };

const movedTuesdayCell = {
  id: "pc-mon",
  className: "9-9",
  dayOfWeek: 2,
  period: 5,
  lessonDate: "2026-12-22",
  subject: "국어",
  teacherId: "t06",
};

const baseMondayCell = {
  id: "pc-mon",
  className: "9-9",
  dayOfWeek: 1,
  period: 1,
  subject: "국어",
  teacherId: "t06",
};

const daySwapTuesdayCell = {
  id: "dayswap-2026-12-22-pc-mon",
  className: "9-9",
  dayOfWeek: 2,
  period: 1,
  lessonDate: "2026-12-22",
  subject: "국어",
  teacherId: "t06",
};

const tuesdayScienceCell = {
  id: "pc-src",
  className: "9-9",
  dayOfWeek: 2,
  period: 1,
  lessonDate: "2026-12-22",
  subject: "과학",
  teacherId: "t09",
  coTeacherIds: ["t10"],
};

const splitMathCell = {
  id: "pc-el-a",
  className: "9-9",
  dayOfWeek: 2,
  period: 6,
  lessonDate: "2026-12-22",
  subject: "수학",
  teacherId: "t07",
  electiveGroup: "A",
};

const splitEnglishCell = {
  id: "pc-el-b",
  className: "9-9",
  dayOfWeek: 2,
  period: 6,
  lessonDate: "2026-12-22",
  subject: "영어",
  teacherId: "t08",
  electiveGroup: "A",
};

test("sameEffectiveLessonId는 실제 셀 ID와 요일 대체 복제 ID를 서버와 동일하게 판별한다", () => {
  assert.equal(sameEffectiveLessonId("pc-mon", "pc-mon", "2026-12-22"), true);
  assert.equal(sameEffectiveLessonId("dayswap-2026-12-22-pc-mon", "pc-mon", "2026-12-22"), true);
  assert.equal(sameEffectiveLessonId("dayswap-2026-12-23-pc-mon", "pc-mon", "2026-12-22"), false);
  assert.equal(sameEffectiveLessonId("pc-el-a", "pc-el-b", "2026-12-22"), false);
});

test("getSubstitutionWeekGate는 조회 중·실패·이전 주 불일치·주말을 안전하게 차단하고 정규 수정은 통과한다", () => {
  assert.equal(getSubstitutionWeekGate({ scope: "", targetDate: "" }).ready, true);

  const weekend = getSubstitutionWeekGate({
    scope: "DATE_ONLY",
    targetDate: "2026-12-20",
    targetMonday: "",
    weekLoadState: { status: "idle" },
  });
  assert.equal(weekend.ready, false);
  assert.equal(weekend.reason, "WEEKEND");

  const staleWeek = getSubstitutionWeekGate({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    targetMonday: "2026-12-21",
    weekLoadState: {
      status: "ready",
      requestedMonday: "2026-12-14",
      loadedMonday: "2026-12-14",
      cells: [tuesdayScienceCell],
    },
  });
  assert.equal(staleWeek.ready, false);
  assert.equal(staleWeek.reason, "LOADING");

  const failed = getSubstitutionWeekGate({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    targetMonday: "2026-12-21",
    weekLoadState: {
      status: "error",
      requestedMonday: "2026-12-21",
      loadedMonday: "",
      error: "네트워크 오류",
    },
  });
  assert.equal(failed.ready, false);
  assert.equal(failed.reason, "ERROR");

  const ready = getSubstitutionWeekGate({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    targetMonday: "2026-12-21",
    weekLoadState: {
      status: "ready",
      requestedMonday: "2026-12-21",
      loadedMonday: "2026-12-21",
      cells: [movedTuesdayCell],
    },
  });
  assert.equal(ready.ready, true);
});

test("getDateEffectiveCells·resolveEffectiveSubstitutionSourceCell은 해당일 실제 셀만 추출하고 분반을 오인하지 않는다", () => {
  const mondayOther = {
    id: "pc-mon-other",
    className: "9-9",
    dayOfWeek: 1,
    period: 2,
    lessonDate: "2026-12-21",
    subject: "사회",
    teacherId: "t05",
  };
  const dateCells = getDateEffectiveCells(
    [mondayOther, splitEnglishCell, splitMathCell, movedTuesdayCell],
    "2026-12-22"
  );
  assert.deepEqual(
    dateCells.map((c) => c.id),
    ["pc-mon", "pc-el-a", "pc-el-b"]
  );

  // 같은 학급·교시 분반 둘 중 정확히 선택한 ID만 반환
  assert.equal(
    resolveEffectiveSubstitutionSourceCell({
      dateCells,
      selectedId: "pc-el-b",
      targetDate: "2026-12-22",
    })?.id,
    "pc-el-b"
  );
  assert.equal(
    resolveEffectiveSubstitutionSourceCell({
      dateCells,
      selectedId: "pc-el-unknown",
      targetDate: "2026-12-22",
    }),
    null
  );

  // 요일 대체일에 정규 ID를 전달하면 dayswap 실제 셀과 매칭
  assert.equal(
    resolveEffectiveSubstitutionSourceCell({
      dateCells: [daySwapTuesdayCell],
      selectedId: "pc-mon",
      targetDate: "2026-12-22",
    })?.id,
    "dayswap-2026-12-22-pc-mon"
  );
});

test("pickDateSourceIdForDateChange는 날짜 변경 시 일치 실제 셀 유지, 없으면 해당일 첫 실제 수업을 선택한다", () => {
  // 월요일 수업 ID가 화요일로 옮겨진 경우 유지
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: [tuesdayScienceCell, movedTuesdayCell],
      currentId: "pc-mon",
      targetDate: "2026-12-22",
    }),
    "pc-mon"
  );

  // 화요일에 없는 월요일 수업 ID를 들고 있었다면 화요일 첫 실제 수업으로 자동 전환
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: [tuesdayScienceCell, splitMathCell],
      currentId: "pc-mon",
      targetDate: "2026-12-22",
    }),
    "pc-src"
  );

  // 요일 대체일에 정규 ID가 preferredId면 dayswap 실제 ID 선택
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: [daySwapTuesdayCell],
      currentId: "",
      preferredId: "pc-mon",
      targetDate: "2026-12-22",
    }),
    "dayswap-2026-12-22-pc-mon"
  );

  // 해당일 수업이 없으면 빈 문자열
  assert.equal(
    pickDateSourceIdForDateChange({
      dateCells: [],
      currentId: "pc-mon",
      targetDate: "2026-12-22",
    }),
    ""
  );
});

test("validateSubstitutionRequestInput은 일회성 이동·요일 대체·분반 실제 셀을 허용하고 불일치·로딩·실패·지난 날짜 미확인을 차단한다", () => {
  // 1. 일회성 이동으로 화 5교시에 옮겨진 pc-mon 실제 셀 -> 허용
  const movedOk = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [tuesdayScienceCell, movedTuesdayCell],
    sourceCell: movedTuesdayCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(movedOk.valid, true);

  // 2. 옮기기 전 정규 셀(월 1교시)을 화요일에 그대로 제출 시도 -> 차단
  const staleSnapshot = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [tuesdayScienceCell, movedTuesdayCell],
    sourceCell: baseMondayCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(staleSnapshot.valid, false);
  assert.equal(staleSnapshot.code, "SOURCE_NOT_IN_DATE");

  // 3. 요일 대체(화요일에 월요일 시간표) 실제 dayswap 셀 -> 허용
  const daySwapOk = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [daySwapTuesdayCell],
    sourceCell: daySwapTuesdayCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(daySwapOk.valid, true);

  // 4. 요일 대체일에 열리지 않는 화요일 정규 수업 제출 시도 -> 차단
  const hiddenRegularBlocked = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [daySwapTuesdayCell],
    sourceCell: tuesdayScienceCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(hiddenRegularBlocked.valid, false);
  assert.equal(hiddenRegularBlocked.code, "SOURCE_NOT_IN_DATE");

  // 5. 분반 수업 중 선택한 실제 셀 제출 -> 허용
  const splitOk = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: READY_WEEK_GATE,
    dateCells: [splitMathCell, splitEnglishCell],
    sourceCell: splitEnglishCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(splitOk.valid, true);

  // 6. 조회 중 / 조회 실패 -> 차단
  const loadingBlocked = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: { ready: false, reason: "LOADING", message: "로딩 중" },
    dateCells: [movedTuesdayCell],
    sourceCell: movedTuesdayCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(loadingBlocked.valid, false);
  assert.equal(loadingBlocked.code, "WEEK_LOADING");

  const errorBlocked = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-22",
    weekGate: { ready: false, reason: "ERROR", message: "실패" },
    dateCells: [],
    sourceCell: null,
    partnerId: "t11",
    todayISO: "2026-12-20",
  });
  assert.equal(errorBlocked.valid, false);
  assert.equal(errorBlocked.code, "WEEK_LOAD_ERROR");

  // 7. 지난 날짜 미확인 -> 차단, 확인 체크 시 통과
  const pastCell = { ...movedTuesdayCell, lessonDate: "2026-12-15" };
  const pastUnconfirmed = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-15",
    weekGate: READY_WEEK_GATE,
    dateCells: [pastCell],
    sourceCell: pastCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
    pastDateConfirmed: false,
  });
  assert.equal(pastUnconfirmed.valid, false);
  assert.equal(pastUnconfirmed.code, "PAST_DATE_UNCONFIRMED");

  const pastConfirmed = validateSubstitutionRequestInput({
    scope: "DATE_ONLY",
    targetDate: "2026-12-15",
    weekGate: READY_WEEK_GATE,
    dateCells: [pastCell],
    sourceCell: pastCell,
    partnerId: "t11",
    todayISO: "2026-12-20",
    pastDateConfirmed: true,
  });
  assert.equal(pastConfirmed.valid, true);

  // 8. 정규 영구 수정 -> 주차 게이트 없이 통과
  const permanentOk = validateSubstitutionRequestInput({
    scope: "",
    targetDate: "",
    sourceCell: baseMondayCell,
    partnerId: "t11",
  });
  assert.equal(permanentOk.valid, true);
});

test("formatSubstitutionCellOptionLabel은 협력 교사·분반·요일 대체·행사 구분을 표시한다", () => {
  const teachersMap = {
    t06: { name: "강국어" },
    t08: { name: "박영어" },
    t09: { name: "한과학" },
    t10: { name: "오역사" },
  };
  assert.match(
    formatSubstitutionCellOptionLabel(splitEnglishCell, teachersMap),
    /9-9반 화요일 6교시 · 영어 \(박영어\) \[분반 A\]/
  );
  assert.match(
    formatSubstitutionCellOptionLabel(daySwapTuesdayCell, teachersMap),
    /9-9반 화요일 1교시 · 국어 \(강국어\) \[요일 대체\]/
  );
  assert.match(
    formatSubstitutionCellOptionLabel({ ...tuesdayScienceCell, blockedBy: "현장체험" }, teachersMap),
    /한과학·오역사.*\[행사 막힘: 현장체험 · 대강 불가\]/
  );
});
