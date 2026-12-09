import React, { useEffect, useState } from "react";
import { ExternalLink, Megaphone, Plus, Trash2 } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { HelpTip } from "../../components/ui/SmartVisualKit";

const HOMEROOM_PRESETS = [
  { label: "가정통신문", text: "가정통신문 서명 받아 내일 아침까지 제출하세요." },
  { label: "종례 안내", text: "종례 시간에 학급 전달 사항이 있으니 자리에 대기해 주세요." },
  { label: "청소·정리", text: "하교 전 자기 자리 주변과 사물함을 깨끗이 정리합시다." },
  { label: "준비물", text: "내일 필요한 준비물을 미리 챙겨오세요." },
];

// ClassroomNoticeInline은 담임 교사가 만료 날짜·시각을 지정해 우리 반 교실보드 전달 항목을 관리하는 위젯입니다.
export default function ClassroomNoticeInline({ serverUrl, user, className, onNotify }) {
  const [info, setInfo] = useState(null);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [important, setImportant] = useState(false);
  const [expireMode, setExpireMode] = useState("today_1630"); // today_1630 | today_end | tomorrow_1630 | custom | pin
  const [customDate, setCustomDate] = useState("");
  const [customTime, setCustomTime] = useState("16:30");
  const [saving, setSaving] = useState(false);

  const loadItems = async () => {
    if (!className || !serverUrl || !user?.id) return;
    try {
      const res = await apiFetch(serverUrl, `/api/classroom/notice-items?class=${encodeURIComponent(className)}`, user.id);
      if (res) {
        setInfo(res);
        setCustomDate((prev) => prev || res.tomorrowDate || res.todayDate || "");
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadItems();
  }, [serverUrl, user?.id, className]);

  if (!className) return null;

  const items = info?.items || [];

  const resolveExpiry = () => {
    const today = info?.todayDate || "";
    const tomorrow = info?.tomorrowDate || today;
    switch (expireMode) {
      case "today_1630":
        return { expireDate: today, expireTime: "16:30" };
      case "today_end":
        return { expireDate: today, expireTime: "23:59" };
      case "tomorrow_1630":
        return { expireDate: tomorrow, expireTime: "16:30" };
      case "custom":
        return { expireDate: customDate || today, expireTime: customTime || "23:59" };
      case "pin":
      default:
        return { expireDate: "", expireTime: "" };
    }
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    const trimmed = msg.trim();
    if (!trimmed) {
      onNotify?.("전달 내용 입력 필요", "교실보드에 표시할 담임 전달 내용을 입력해 주세요.", true);
      return;
    }
    const { expireDate, expireTime } = resolveExpiry();
    setSaving(true);
    try {
      await apiFetch(serverUrl, "/api/classroom/notice-items", user.id, {
        method: "POST",
        body: JSON.stringify({ className, message: trimmed, important, expireDate, expireTime }),
      });
      setMsg("");
      setImportant(false);
      await loadItems();
      onNotify?.("담임 전달 등록 완료", `${className}반 교실보드에 즉시 반영되었습니다.`);
    } catch (err) {
      onNotify?.("담임 전달 등록 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    setSaving(true);
    try {
      await apiFetch(serverUrl, `/api/classroom/notice-items?id=${encodeURIComponent(id)}`, user.id, { method: "DELETE" });
      await loadItems();
      onNotify?.("담임 전달 삭제 완료", "교실보드에서 해당 전달 사항이 내려갔습니다.");
    } catch (err) {
      onNotify?.("담임 전달 삭제 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const formatExpiryBadge = (item) => {
    if (!item.expireDate) return "계속 고정";
    const isToday = item.expireDate === info?.todayDate;
    const dayTxt = isToday ? "오늘" : item.expireDate.slice(5);
    return `${dayTxt} ${item.expireTime || "23:59"}까지`;
  };

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #cbd5e1" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: open || items.length > 0 ? 8 : 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Megaphone size={14} color="#f97316" />
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b" }}>{className}반 담임 전달 사항</span>
          <span className={`badge ${items.length > 0 ? "badge-amber" : "badge-gray"}`} style={{ fontSize: 11 }}>
            {items.length > 0 ? `${items.length}건 게시 중` : "전달 없음"}
          </span>
          <HelpTip
            label="담임 전달 자동 만료 안내"
            text="만료 날짜·시각을 지정하면 그 시각이 지나자마자 교실보드에서 자동으로 사라집니다. 상시 공지는 [계속 고정]을 선택하세요."
          />
        </div>
        <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
          <button type="button" className={`btn btn-sm ${open ? "btn-primary" : ""}`} onClick={() => setOpen((v) => !v)} style={{ fontSize: 11.5 }}>
            <Plus size={12} /> {open ? "입력 닫기" : "전달 추가"}
          </button>
          <a href={`/?board=${encodeURIComponent(className)}`} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ textDecoration: "none", fontSize: 11.5 }}>
            <ExternalLink size={12} /> 교실보드
          </a>
        </div>
      </div>

      {open && (
        <form onSubmit={handleAdd} style={{ display: "flex", flexDirection: "column", gap: 7, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 10, padding: "9px 10px", marginBottom: items.length > 0 ? 8 : 0 }}>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#92400e" }}>자동 숨김:</span>
            {[
              { key: "today_1630", label: "오늘 하교(16:30)" },
              { key: "today_end", label: "오늘 끝(23:59)" },
              { key: "tomorrow_1630", label: "내일 하교" },
              { key: "custom", label: "날짜·시각 지정" },
              { key: "pin", label: "계속 고정" },
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setExpireMode(opt.key)}
                style={{
                  padding: "3px 8px",
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: `1px solid ${expireMode === opt.key ? "#d97706" : "#fcd34d"}`,
                  background: expireMode === opt.key ? "#d97706" : "#fff",
                  color: expireMode === opt.key ? "#fff" : "#78350f",
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {expireMode === "custom" && (
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 11.5 }}>
              <input type="date" className="input" style={{ width: 140, padding: "3px 6px", fontSize: 11.5, background: "#fff" }} min={info?.todayDate} value={customDate} onChange={(e) => setCustomDate(e.target.value)} />
              <input type="time" className="input" style={{ width: 105, padding: "3px 6px", fontSize: 11.5, background: "#fff" }} value={customTime} onChange={(e) => setCustomTime(e.target.value)} />
              <span style={{ color: "#92400e" }}>이후 자동 숨김</span>
            </div>
          )}

          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
            {HOMEROOM_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setMsg(p.text)}
                style={{ padding: "2px 7px", borderRadius: 999, fontSize: 10.5, fontWeight: 600, border: "1px dashed #f59e0b", background: "#fff", color: "#b45309", cursor: "pointer" }}
              >
                + {p.label}
              </button>
            ))}
            <label style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5, fontWeight: 700, color: "#b91c1c", cursor: "pointer" }}>
              <input type="checkbox" checked={important} onChange={(e) => setImportant(e.target.checked)} />
              중요 강조
            </label>
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input"
              style={{ flex: 1, fontSize: 12, padding: "5px 9px", background: "#fff" }}
              maxLength={150}
              value={msg}
              onChange={(e) => setMsg(e.target.value)}
              placeholder={`${className}반 담임 전달 사항 입력`}
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={saving} style={{ fontSize: 11.5 }}>등록</button>
          </div>
        </form>
      )}

      {items.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          {items.map((item) => (
            <div key={item.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 9px", borderRadius: 8, background: item.important ? "#fef2f2" : "#fffdf2", border: `1px solid ${item.important ? "#fecaca" : "#fde68a"}`, fontSize: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", minWidth: 0 }}>
                {item.important && <span className="badge badge-red" style={{ fontSize: 10.5 }}>중요</span>}
                <span className={`badge ${item.expireDate ? "badge-amber" : "badge-blue"}`} style={{ fontSize: 10.5 }}>
                  {formatExpiryBadge(item)}
                </span>
                <span style={{ color: "#1e293b", fontWeight: 600 }}>{item.message}</span>
              </div>
              <button type="button" className="btn btn-sm" disabled={saving} onClick={() => handleDelete(item.id)} title="전달 삭제" style={{ padding: "3px 6px", color: "#e11d48" }}>
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
