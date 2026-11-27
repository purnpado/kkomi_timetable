// 결보강 및 교내 시험감독 결과를 쿨메신저·카카오톡 등에 바로 붙여넣을 수 있는 공지문으로 포맷합니다.

const DAY_LABELS = { 1: "월", 2: "화", 3: "수", 4: "목", 5: "금", 6: "토", 7: "일" };

export async function copyTextToClipboard(text) {
  if (!text) return false;
  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  return ok;
}

// 확정된 결보강·수업교환 내역을 교무실 메신저 공지문으로 변환합니다.
export function buildTimetableNoticeText(approvedRequests = [], limit = 15) {
  const list = (approvedRequests || []).slice(0, limit);
  if (list.length === 0) return "";
  const lines = ["[꼬미시간] 결보강·수업교환 확정 안내"];
  list.forEach((req, idx) => {
    const dateTag = req.targetDate ? `${req.targetDate} ` : "";
    const srcDay = DAY_LABELS[req.sourceDay] || `${req.sourceDay}요일`;
    const tgtDay = DAY_LABELS[req.targetDay] || `${req.targetDay}요일`;
    const kind = req.requestType === "SUBSTITUTE" ? "보강" : req.requestType === "SWAP" ? "수업교환" : "이동";
    const partner = req.partnerName ? ` ↔ ${req.partnerName}` : "";
    const reason = req.reason ? ` (${req.reason})` : "";
    lines.push(
      `${idx + 1}. ${dateTag}${req.sourceClass || ""} ${req.sourceSubject || ""} [${kind}] ${req.requesterName || ""}${partner} · ${srcDay}${req.sourcePeriod}교시 → ${tgtDay}${req.targetPeriod}교시${reason}`
    );
  });
  return lines.join("\n");
}

// 교내 시험감독 배정표를 일자별·교시별 메신저 공지문으로 변환합니다.
export function buildInternalExamNoticeText(config, slots = [], filterDate = "") {
  const targetSlots = (slots || []).filter((sl) => !filterDate || sl.examDate === filterDate);
  if (targetSlots.length === 0) return "";
  const title = config?.title || "교내 지필고사";
  const headerDate = filterDate || config?.examDate || "";
  const lines = [`[꼬미시간] ${title} 시험감독 배정 안내${headerDate ? ` (${headerDate})` : ""}`];

  const byGroup = new Map();
  targetSlots.forEach((sl) => {
    const key = `${sl.examDate || ""}|${sl.period}|${sl.grade}|${sl.subject || ""}`;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(sl);
  });

  Array.from(byGroup.entries()).forEach(([key, items]) => {
    const [d, p, g, subj] = key.split("|");
    const summary = items
      .map((sl) => {
        const role = sl.slotRole === "MAIN" ? "정" : sl.slotRole === "SUB" ? "부" : sl.slotRole === "CORRIDOR" ? "복도" : "명예";
        const room = sl.actualRoomHidden ? "비공개" : sl.roomName;
        return `${room}(${role}:${sl.teacherName})`;
      })
      .join(", ");
    lines.push(`• ${d ? `${d} ` : ""}${p}교시 ${g}학년 ${subj}: ${summary}`);
  });
  return lines.join("\n");
}
