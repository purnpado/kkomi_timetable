import React, { useEffect, useState } from "react";
import { MessageSquareText, Send, Trash2 } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { HelpTip } from "../../components/ui/SmartVisualKit";

const QUICK_PRESETS = [
  { label: "특별실 이동", text: "오늘 수업은 특별실에서 합니다. 이동해 주세요." },
  { label: "운동장 집합", text: "체육복을 입고 운동장으로 바로 나오세요." },
  { label: "준비물 안내", text: "교과서와 학습지를 꼭 챙겨오세요." },
  { label: "수행평가", text: "오늘 수업 시간에 수행평가를 진행합니다." },
];

// LessonNoticeQuickCard는 교과 교사가 오늘·내일(다음 등교일) 수업에 대한 교실보드 한줄 전달을 등록·삭제하는 대시보드 위젯입니다.
export default function LessonNoticeQuickCard({ serverUrl, user, onNotify }) {
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(null);
  const [dayTab, setDayTab] = useState("today"); // "today" | "tomorrow" | "range"
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [expireTime, setExpireTime] = useState("");
  const [selectedSlotKey, setSelectedSlotKey] = useState("ALL"); // "ALL" | "className|period"
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    if (!serverUrl || !user?.id) return;
    try {
      const res = await apiFetch(serverUrl, "/api/teachers/lesson-notices", user.id);
      if (res) {
        setInfo(res);
        setRangeStart((prev) => prev || res.todayDate || "");
        setRangeEnd((prev) => prev || res.tomorrowDate || res.todayDate || "");
      }
    } catch {
      // 로드 실패 시 조용히 대기
    } finally {
      setLoaded(true);
    }
  };

  useEffect(() => {
    loadData();
  }, [serverUrl, user?.id]);

  if (!user?.id || !loaded || !info) return null;

  const activeDate = dayTab === "tomorrow" ? info.tomorrowDate : dayTab === "range" ? (rangeStart || info.todayDate) : info.todayDate;
  const activeSlots = dayTab === "tomorrow" ? (info.tomorrowSlots || []) : (info.todaySlots || []);
  const notices = info.notices || [];

  const handleSave = async (e) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) {
      onNotify?.("전달 내용 입력 필요", "교실보드에 표시할 안내 문구를 입력해 주세요.", true);
      return;
    }
    let className = "";
    let period = 0;
    if (dayTab !== "range" && selectedSlotKey !== "ALL") {
      const [cn, p] = selectedSlotKey.split("|");
      className = cn || "";
      period = Number(p) || 0;
    }
    setSaving(true);
    try {
      await apiFetch(serverUrl, "/api/teachers/lesson-notices", user.id, {
        method: "POST",
        body: JSON.stringify({
          date: activeDate,
          endDate: dayTab === "range" ? (rangeEnd || activeDate) : "",
          expireTime: dayTab === "range" ? expireTime : "",
          className,
          period,
          message: trimmed,
        }),
      });
      setMessage("");
      await loadData();
      const targetDesc = className ? `${className}반 ${period}교시` : "내 수업 전체";
      const whenDesc = dayTab === "range" ? `${activeDate}~${rangeEnd || activeDate}` : (dayTab === "tomorrow" ? info.tomorrowLabel : info.todayLabel);
      onNotify?.("교실보드 수업 전달 등록", `${whenDesc} · ${targetDesc}에 반영되었습니다.`);
    } catch (err) {
      onNotify?.("수업 전달 등록 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    setSaving(true);
    try {
      await apiFetch(serverUrl, `/api/teachers/lesson-notices?id=${encodeURIComponent(id)}`, user.id, {
        method: "DELETE",
      });
      await loadData();
      onNotify?.("수업 전달 삭제 완료", "교실보드에서 해당 안내가 내려갔습니다.");
    } catch (err) {
      onNotify?.("수업 전달 삭제 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #cbd5e1" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: open || notices.length > 0 ? 8 : 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <MessageSquareText size={14} color={notices.length > 0 ? "#0284c7" : "#64748b"} />
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b" }}>교실보드 수업 한줄 전달</span>
          {notices.length > 0 ? (
            <span className="badge badge-blue" style={{ fontSize: 11 }}>
              💬 {notices.length}건 예약·게시 중
            </span>
          ) : (
            <span className="badge badge-gray" style={{ fontSize: 11 }}>
              오늘·내일 전달 없음
            </span>
          )}
          <HelpTip
            label="교실보드 수업 한줄 전달 안내"
            text="교과 선생님이 오늘 또는 내일(다음 등교일) 수업에 대해 이동 장소·준비물·수행평가 등을 교실보드 시간표와 꼬미 말풍선에 직접 안내할 수 있습니다. 날짜가 지나면 자동으로 사라집니다."
          />
        </div>
        <button
          type="button"
          className={`btn btn-sm ${open ? "btn-primary" : ""}`}
          onClick={() => setOpen((v) => !v)}
          style={{ fontSize: 11.5 }}
        >
          {open ? "입력 닫기" : "한줄 전달 작성"}
        </button>
      </div>

      {open && (
        <form
          onSubmit={handleSave}
          style={{ display: "flex", flexDirection: "column", gap: 7, background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 10, padding: "9px 10px", marginBottom: notices.length > 0 ? 8 : 0 }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
            <div style={{ display: "inline-flex", border: "1px solid #cbd5e1", borderRadius: 8, overflow: "hidden", background: "#fff" }}>
              <button
                type="button"
                onClick={() => { setDayTab("today"); setSelectedSlotKey("ALL"); }}
                style={{ padding: "4px 9px", fontSize: 11.5, fontWeight: 700, border: 0, cursor: "pointer", background: dayTab === "today" ? "#0284c7" : "#fff", color: dayTab === "today" ? "#fff" : "#475569" }}
              >
                {info.todayLabel}
              </button>
              <button
                type="button"
                onClick={() => { setDayTab("tomorrow"); setSelectedSlotKey("ALL"); }}
                style={{ padding: "4px 9px", fontSize: 11.5, fontWeight: 700, border: 0, cursor: "pointer", background: dayTab === "tomorrow" ? "#0284c7" : "#fff", color: dayTab === "tomorrow" ? "#fff" : "#475569" }}
              >
                {info.tomorrowLabel} (예약)
              </button>
              <button
                type="button"
                onClick={() => { setDayTab("range"); setSelectedSlotKey("ALL"); }}
                style={{ padding: "4px 9px", fontSize: 11.5, fontWeight: 700, border: 0, cursor: "pointer", background: dayTab === "range" ? "#0284c7" : "#fff", color: dayTab === "range" ? "#fff" : "#475569" }}
              >
                기간 지정 (장기)
              </button>
            </div>
            <span style={{ fontSize: 11, color: "#64748b" }}>
              {dayTab === "range" ? "종료일·시각까지 유지 후 자동 숨김" : "해당 교시 종료 시각에 자동 숨김"}
            </span>
          </div>

          {dayTab === "range" && (
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 11.5 }}>
              <input type="date" className="input" style={{ width: 136, padding: "3px 6px", fontSize: 11.5, background: "#fff" }} min={info.todayDate} value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
              <span>~</span>
              <input type="date" className="input" style={{ width: 136, padding: "3px 6px", fontSize: 11.5, background: "#fff" }} min={rangeStart || info.todayDate} value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
              <input type="time" className="input" style={{ width: 102, padding: "3px 6px", fontSize: 11.5, background: "#fff" }} value={expireTime} onChange={(e) => setExpireTime(e.target.value)} title="종료일 만료 시각(선택)" />
              <span style={{ color: "#64748b" }}>종료 시각(선택)</span>
            </div>
          )}

          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setSelectedSlotKey("ALL")}
              style={{
                padding: "3px 8px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                border: `1px solid ${selectedSlotKey === "ALL" ? "#0284c7" : "#cbd5e1"}`,
                background: selectedSlotKey === "ALL" ? "#0284c7" : "#fff",
                color: selectedSlotKey === "ALL" ? "#fff" : "#334155",
              }}
            >
              내 수업 전체
            </button>
            {activeSlots.map((sl) => {
              const k = `${sl.className}|${sl.period}`;
              const active = selectedSlotKey === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSelectedSlotKey(k)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    border: `1px solid ${active ? "#0284c7" : "#cbd5e1"}`,
                    background: active ? "#0284c7" : "#fff",
                    color: active ? "#fff" : "#334155",
                  }}
                >
                  {sl.className}반 {sl.period}교시 ({sl.subject})
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {QUICK_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setMessage(p.text)}
                style={{ padding: "2px 7px", borderRadius: 999, fontSize: 10.5, fontWeight: 600, border: "1px dashed #93c5fd", background: "#fff", color: "#0369a1", cursor: "pointer" }}
              >
                + {p.label}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input"
              style={{ flex: 1, fontSize: 12, padding: "5px 9px", background: "#fff" }}
              maxLength={120}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="예: 오늘 수업은 과학실1에서 합니다. 실험복 챙겨오세요!"
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={saving} style={{ fontSize: 11.5 }}>
              <Send size={12} /> 등록
            </button>
          </div>
        </form>
      )}

      {notices.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {notices.map((n) => {
            const isToday = n.date === info.todayDate && (!n.endDate || n.endDate === n.date);
            const hasRange = Boolean(n.endDate && n.endDate > n.date);
            const targetTxt = n.className ? `${n.className}반 ${n.period}교시` : "내 수업 전체";
            const dateBadge = hasRange
              ? `${n.date.slice(5)}~${n.endDate.slice(5)}${n.expireTime ? ` ${n.expireTime}` : ""}`
              : (isToday ? "오늘 (수업종료 시 숨김)" : `${n.date.slice(5)} 예약`);
            return (
              <div
                key={n.id}
                style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 9px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12 }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                  <span className={`badge ${isToday ? "badge-green" : "badge-amber"}`} style={{ fontSize: 10.5 }}>
                    {dateBadge}
                  </span>
                  <span className="badge badge-blue" style={{ fontSize: 10.5 }}>{targetTxt}</span>
                  <span style={{ color: "#1e293b", fontWeight: 600 }}>{n.message}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={saving}
                  onClick={() => handleDelete(n.id)}
                  title="전달 삭제"
                  style={{ padding: "3px 6px", color: "#e11d48" }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
