import React, { useEffect, useState } from "react";
import { ExternalLink, Megaphone, Save } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { HelpTip } from "../../components/ui/SmartVisualKit";

// ClassroomNoticeInline은 담임 교사가 대시보드에서 우리 반 교실보드 한 줄 알림장을 바로 남기고 교실보드를 여는 위젯입니다.
export default function ClassroomNoticeInline({ serverUrl, user, className, onNotify }) {
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!className || !serverUrl || !user?.id) return;
    apiFetch(serverUrl, `/api/classroom/notice?class=${encodeURIComponent(className)}`, user.id)
      .then((res) => setMsg(res?.message || ""))
      .catch(() => {});
  }, [serverUrl, user?.id, className]);

  if (!className) return null;

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch(serverUrl, "/api/classroom/notice", user.id, {
        method: "POST",
        body: JSON.stringify({ className, message: msg.trim() }),
      });
      onNotify?.("교실보드 알림장 저장", `${className}반 교실보드에 즉시 반영되었습니다.`);
    } catch (err) {
      onNotify?.("알림장 저장 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #cbd5e1", display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <Megaphone size={14} color="#f97316" />
      <input
        className="input"
        style={{ flex: 1, minWidth: 180, fontSize: 12, padding: "4px 8px" }}
        value={msg}
        onChange={(e) => setMsg(e.target.value)}
        placeholder={`${className}반 교실보드 한 줄 알림장 입력 (비우면 꼬미 자동 멘트)`}
      />
      <button type="submit" className="btn btn-sm btn-primary" disabled={saving}><Save size={12} /> 게시</button>
      <a href={`/?board=${encodeURIComponent(className)}`} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ textDecoration: "none" }}>
        <ExternalLink size={12} /> 교실보드
      </a>
      <HelpTip
        label="교실 전자칠판 사용 팁"
        text={`교실 전자칠판 크롬/엣지에서 /?board=${className} 주소를 열고 주소창 우측 '앱 설치(⊕)' 또는 '바로가기 만들기(창으로 열기)'를 누르면 전자칠판 전용 앱처럼 띄워둘 수 있습니다.`}
      />
    </form>
  );
}
