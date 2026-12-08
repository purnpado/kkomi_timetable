import React, { useEffect, useMemo, useState } from "react";
import { CalendarCheck2, Sparkles } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

const EXAM_KEYWORDS = ["정기시험", "정기고사", "중간고사", "기말고사", "지필고사", "지필평가", "1회고사", "2회고사"];

function isRegularExamEvent(ev) {
  const title = String(ev?.title || "").trim();
  if (!title) return false;
  return EXAM_KEYWORDS.some((kw) => title.includes(kw));
}

function expandWeekdays(startISO, endISO) {
  if (!startISO) return [];
  const s = new Date(`${startISO}T00:00:00`);
  const e = new Date(`${endISO && endISO >= startISO ? endISO : startISO}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return [];
  const out = [];
  const cur = new Date(s);
  let guard = 0;
  while (cur <= e && guard < 21) {
    const wd = cur.getDay();
    if (wd !== 0 && wd !== 6) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, "0");
      const d = String(cur.getDate()).padStart(2, "0");
      out.push(`${y}-${m}-${d}`);
    }
    cur.setDate(cur.getDate() + 1);
    guard += 1;
  }
  return out;
}

function daysGap(isoA, isoB) {
  const a = new Date(`${isoA}T00:00:00`);
  const b = new Date(`${isoB}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 999;
  return Math.round((b - a) / 86400000);
}

// 학사일정(주중·월중 행사)에서 정기시험·중간고사·기말고사 등의 날짜를 추출해
// 다일 행사 및 연속 일자 개별 등록 행사를 하나의 시험 기간 묶음으로 정리합니다.
function buildDetectedExamPeriods(events) {
  const raw = (events || [])
    .filter((ev) => ev?.status !== "REJECTED" && isRegularExamEvent(ev))
    .map((ev) => ({
      id: ev.id,
      title: String(ev.title || "").trim(),
      dates: expandWeekdays(String(ev.eventDate || "").trim(), String(ev.endDate || "").trim()),
    }))
    .filter((item) => item.dates.length > 0)
    .sort((a, b) => a.dates[0].localeCompare(b.dates[0]));

  const merged = [];
  raw.forEach((item) => {
    const prev = merged[merged.length - 1];
    // 직전 시험 기간의 마지막 날과 3일 이내(주말 포함 연속 시험)면 한 기간으로 병합
    if (prev && daysGap(prev.dates[prev.dates.length - 1], item.dates[0]) <= 3) {
      prev.dates = Array.from(new Set([...prev.dates, ...item.dates])).sort();
      return;
    }
    merged.push({
      id: item.id,
      title: item.title.replace(/\s*\(?\d+일차\)?$/, "").trim() || item.title,
      dates: [...item.dates],
    });
  });

  const today = new Date().toISOString().slice(0, 10);
  return merged.sort((a, b) => {
    const aPast = a.dates[a.dates.length - 1] < today;
    const bPast = b.dates[b.dates.length - 1] < today;
    if (aPast !== bPast) return aPast ? 1 : -1;
    return a.dates[0].localeCompare(b.dates[0]);
  });
}

// CalendarExamPeriodBanner는 주중·월중 행사에 등록된 정기시험/중간·기말고사 일정을 자동 감지해
// 원클릭으로 교내시험감독 시험 기간 및 일자별 시간표 틀을 자동 설정합니다.
export default function CalendarExamPeriodBanner({
  serverUrl,
  user,
  currentDates = [],
  isSealed = false,
  onApplyPeriod,
  onNotify,
}) {
  const [events, setEvents] = useState([]);

  useEffect(() => {
    if (!serverUrl || !user?.id) return;
    let alive = true;
    apiFetch(serverUrl, "/api/calendar/events", user.id)
      .then((res) => {
        if (alive && Array.isArray(res)) setEvents(res);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [serverUrl, user?.id]);

  const detected = useMemo(() => buildDetectedExamPeriods(events), [events]);
  if (detected.length === 0) return null;

  const currentKey = [...(currentDates || [])].sort().join(",");
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div style={{ padding: "10px 12px", borderRadius: 10, background: "#eef2ff", border: "1px solid #c7d2fe", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <CalendarCheck2 size={15} color="#3b5bdb" />
          <b style={{ fontSize: 12.5, color: "#1e3a8a" }}>주중·월중 행사에서 감지된 정기고사 일정 ({detected.length}건)</b>
          <span style={{ fontSize: 11.5, color: "#475569" }}>클릭 한 번으로 시험명·시험 기간(주말 제외)을 자동 설정합니다.</span>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {detected.slice(0, 6).map((item) => {
          const itemKey = item.dates.join(",");
          const isApplied = currentKey === itemKey;
          const isPast = item.dates[item.dates.length - 1] < today;
          const rangeLabel = item.dates.length > 1
            ? `${item.dates[0]} ~ ${item.dates[item.dates.length - 1]} (${item.dates.length}일)`
            : `${item.dates[0]} (1일)`;

          return (
            <div
              key={item.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 10px",
                borderRadius: 9,
                background: "#fff",
                border: isApplied ? "1.5px solid #16a34a" : "1px solid #cbd5e1",
                opacity: isPast ? 0.72 : 1,
                fontSize: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 700, color: "#0f172a", display: "flex", alignItems: "center", gap: 5 }}>
                  <span>{item.title}</span>
                  {isApplied && <span className="badge badge-green" style={{ fontSize: 10 }}>적용됨</span>}
                  {!isApplied && isPast && <span className="badge badge-gray" style={{ fontSize: 10 }}>종료</span>}
                </div>
                <div style={{ fontSize: 11, color: "#475569", fontVariantNumeric: "tabular-nums" }}>{rangeLabel}</div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${isApplied ? "" : "btn-primary"}`}
                style={{ fontSize: 11.5 }}
                disabled={isSealed}
                title={isSealed ? "봉인 해제 후 시험 기간을 변경할 수 있습니다" : "이 학사일정의 시험명과 기간으로 자동 설정"}
                onClick={() => {
                  if (currentDates.length > 0 && !isApplied) {
                    if (!window.confirm(`'${item.title}' (${rangeLabel}) 일정으로 시험 기간과 과목 시간표 틀을 자동 설정하시겠습니까?`)) return;
                  }
                  onApplyPeriod?.(item.dates, item.title);
                  onNotify?.("학사일정 시험기간 자동 설정", `'${item.title}' (${rangeLabel}) 일정이 반영되었습니다. 과목 확인 후 [저장]을 눌러주세요.`);
                }}
              >
                <Sparkles size={11} /> {isApplied ? "다시 적용" : "이 기간 적용"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
