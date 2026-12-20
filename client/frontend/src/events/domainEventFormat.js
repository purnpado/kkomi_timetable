// domainEventFormat.js는 서버 실시간 도메인 이벤트(WebSocket / Wails 브릿지) 알림 문구를
// 화면 토스트에 표시하기 전에 보강(MAKEUP_CLASS) payload 기준으로 보정하는 순수 유틸리티입니다.

import {
  formatEmptyMakeupSummary,
  isMakeupReplaceRequest,
  isMakeupRequest,
} from "../features/timetable/makeupReplaceUtils.js";

const BROKEN_EMPTY_SLOT_RE = /(^|\s)반\s*0교시(?:\s*\(\s*\))?/;
const TIMETABLE_REQUEST_EVENT_TYPES = new Set([
  "TimetableRequested",
  "TimetableRejected",
]);

// formatIncomingDomainEvent는 실시간 수신 이벤트의 title/message/urgent를 화면 표시용으로 정규화합니다.
// 서버가 빈 교시 보강(MAKEUP_CLASS, sourceCell 비어 있음) 이벤트에서 sourceCell을 포맷해
// '반 0교시'를 내려보내는 경우, payload.targetCell 기준 날짜·학급·교시·과목·보강 교사 정보로 치환합니다.
export function formatIncomingDomainEvent(evt, teachersMap = {}) {
  if (!evt || typeof evt !== "object") {
    return { title: "", message: "", urgent: false };
  }
  const title = String(evt.title || "");
  const rawMessage = String(evt.message || "");
  const urgent = Boolean(evt.urgent);

  if (!TIMETABLE_REQUEST_EVENT_TYPES.has(String(evt.type || ""))) {
    return { title, message: rawMessage, urgent };
  }

  const req = evt.payload && typeof evt.payload === "object" ? evt.payload : null;
  if (!req || !isMakeupRequest(req) || isMakeupReplaceRequest(req)) {
    return { title, message: rawMessage, urgent };
  }

  const hasBrokenSlot = BROKEN_EMPTY_SLOT_RE.test(rawMessage);
  if (!hasBrokenSlot && rawMessage.trim() !== "") {
    return { title, message: rawMessage, urgent };
  }

  const info = formatEmptyMakeupSummary(req, teachersMap);
  const slotParts = [
    info.className ? `${info.className}반` : "",
    info.period > 0 ? `${info.period}교시` : "",
    info.subject && info.subject !== "-" ? info.subject : "",
  ].filter(Boolean);
  if (slotParts.length === 0) {
    return { title, message: rawMessage, urgent };
  }

  const teacherSuffix =
    info.makeupTeacherNames && info.makeupTeacherNames !== "-"
      ? ` · 보강 교사 ${info.makeupTeacherNames}`
      : "";
  const includeDate = Boolean(info.date && !rawMessage.includes(info.date));
  const replacement = `${includeDate ? `${info.date} ` : ""}${slotParts.join(" ")}${teacherSuffix}`;

  const message = hasBrokenSlot
    ? rawMessage.replace(BROKEN_EMPTY_SLOT_RE, (_, lead) => `${lead}${replacement}`)
    : replacement;

  return { title, message, urgent };
}
