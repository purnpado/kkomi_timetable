// 현재 정규 시간표(cells)와 교사·제약 목록을 바탕으로
// 점검 항목(충돌 · 금지위반 · 기피 · 3/4연강 · 전일공강)별 상세 내역을 산출합니다.
import { isFacultyTeacher } from "../../events/eventStore";

const DAYS = ["", "월", "화", "수", "목", "금"];

export function inspectTimetableDetails(cells = [], teachers = [], constraints = []) {
  const tMap = {};
  (teachers || []).forEach((t) => { tMap[t.id] = t; });

  const conflicts = [];
  const hardViolations = [];
  const softViolations = [];
  const streaks = [];
  const freeDayList = [];

  const hardSet = new Set();
  const softMap = {};
  (constraints || []).forEach((ct) => {
    const k = `${ct.teacherId}|${ct.dayOfWeek}|${ct.period}`;
    if (ct.constraintType === "HARD_AVOID") hardSet.add(k);
    else if (ct.constraintType === "SOFT_AVOID") softMap[k] = ct.reason || "기피 교시";
  });

  // 1. 충돌 및 제약 위반 탐색
  const bySlotClass = {};
  const bySlotTeacher = {};
  (cells || []).forEach((c) => {
    const ck = `${c.className}|${c.dayOfWeek}|${c.period}`;
    if (bySlotClass[ck]) {
      conflicts.push({
        type: "학급 중복",
        label: `${c.className}반 ${DAYS[c.dayOfWeek]} ${c.period}교시 (${bySlotClass[ck].subject} / ${c.subject})`,
        cell: c,
      });
    } else {
      bySlotClass[ck] = c;
    }

    const tids = [c.teacherId, ...(c.coTeacherIds || [])].filter(Boolean);
    tids.forEach((tid) => {
      const t = tMap[tid];
      const tk = `${tid}|${c.dayOfWeek}|${c.period}`;
      if (bySlotTeacher[tk]) {
        conflicts.push({
          type: "교사 중복",
          label: `${t?.name || tid} · ${DAYS[c.dayOfWeek]} ${c.period}교시 (${bySlotTeacher[tk].className}반 / ${c.className}반)`,
          cell: c,
        });
      } else {
        bySlotTeacher[tk] = c;
      }
      if (t?.itinerantDays?.length > 0 && !t.itinerantDays.includes(c.dayOfWeek)) {
        conflicts.push({
          type: "순회 비출강",
          label: `${t.name} · ${DAYS[c.dayOfWeek]} ${c.period}교시 (${c.className}반 ${c.subject})`,
          cell: c,
        });
      }
      if (hardSet.has(tk)) {
        hardViolations.push({
          label: `${t?.name || tid} · ${DAYS[c.dayOfWeek]} ${c.period}교시 (${c.className}반 ${c.subject})`,
          cell: c,
        });
      } else if (softMap[tk]) {
        softViolations.push({
          label: `${t?.name || tid} · ${DAYS[c.dayOfWeek]} ${c.period}교시 (${c.className}반 ${c.subject} · ${softMap[tk]})`,
          cell: c,
        });
      }
    });
  });

  // 2. 교사별 3연강·4연강+ 및 전일 공강 집계
  const teacherDayCells = {};
  (cells || []).forEach((c) => {
    const tids = [c.teacherId, ...(c.coTeacherIds || [])].filter(Boolean);
    tids.forEach((tid) => {
      if (!teacherDayCells[tid]) teacherDayCells[tid] = { 1: {}, 2: {}, 3: {}, 4: {}, 5: {} };
      teacherDayCells[tid][c.dayOfWeek][c.period] = c;
    });
  });

  (teachers || []).filter(isFacultyTeacher).forEach((t) => {
    const daysObj = teacherDayCells[t.id];
    if (!daysObj) return;
    let total = 0;
    const freeDays = [];
    for (let d = 1; d <= 5; d += 1) {
      const pMap = daysObj[d] || {};
      const pCount = Object.keys(pMap).length;
      total += pCount;
      if (pCount === 0) freeDays.push(DAYS[d]);
      let run = [];
      for (let p = 1; p <= 8; p += 1) {
        if (pMap[p]) {
          run.push(pMap[p]);
        } else {
          if (run.length >= 3) {
            streaks.push({
              len: run.length,
              teacherId: t.id,
              teacherName: t.name,
              subject: t.subject,
              day: d,
              startP: run[0].period,
              endP: run[run.length - 1].period,
              classes: run.map((x) => `${x.className}(${x.period}교시)`).join(" · "),
              cell: run[run.length - 1],
            });
          }
          run = [];
        }
      }
      if (run.length >= 3) {
        streaks.push({
          len: run.length,
          teacherId: t.id,
          teacherName: t.name,
          subject: t.subject,
          day: d,
          startP: run[0].period,
          endP: run[run.length - 1].period,
          classes: run.map((x) => `${x.className}(${x.period}교시)`).join(" · "),
          cell: run[run.length - 1],
        });
      }
    }
    if (total > 0 && freeDays.length > 0) {
      freeDayList.push({ teacherId: t.id, teacherName: t.name, subject: t.subject, freeDays, total });
    }
  });

  streaks.sort((a, b) => b.len - a.len || a.teacherName.localeCompare(b.teacherName) || a.day - b.day);
  return { conflicts, hardViolations, softViolations, streaks, freeDayList };
}
