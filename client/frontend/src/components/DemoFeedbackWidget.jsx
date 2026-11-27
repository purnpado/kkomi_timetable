import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { MessageSquarePlus, Send, X } from "lucide-react";
import { apiFetch } from "../events/eventStore";

const TAB_LABELS = {
  dashboard: "대시보드",
  "school-setup": "학교 초기 설정",
  "timetable-planning": "시간표 편성",
  timetable: "결보강 · 시간표 운영",
  "internal-exam": "교내 시험감독",
  "external-exam": "외부 시험감독",
  calendar: "주중·월중 행사",
  reports: "월별·학기별 정산",
  "admin-remote": "시스템 관리",
};

const CATEGORIES = [
  { id: "BUG", label: "오류 제보" },
  { id: "FEATURE", label: "기능 제안" },
  { id: "PRAISE", label: "사용 소감" },
  { id: "ETC", label: "기타 의견" },
];

// DemoFeedbackWidget은 공개 체험 서버(--demo-public)에서 상단 바에 표시되는 원클릭 의견·오류 제보 위젯입니다.
export default function DemoFeedbackWidget({ serverUrl, user, activeTab, serverVersion = "", onNotify, inline = false }) {
  const [isPublicDemo, setIsPublicDemo] = useState(false);
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("FEATURE");
  const [schoolLevel, setSchoolLevel] = useState("MIDDLE");
  const [nickname, setNickname] = useState("");
  const [contact, setContact] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let alive = true;
    apiFetch(serverUrl, "/api/health", user?.id || "")
      .then((h) => {
        if (alive) setIsPublicDemo(Boolean(h?.publicDemo));
      })
      .catch(() => {
        if (alive) setIsPublicDemo(false);
      });
    return () => { alive = false; };
  }, [serverUrl, user?.id]);

  if (!isPublicDemo) return null;

  const pageLabel = TAB_LABELS[activeTab] || activeTab || "체험 화면";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (message.trim().length < 5) {
      onNotify?.("입력 확인", "의견 내용을 5자 이상 입력해 주세요.", true);
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch(serverUrl, "/api/demo-feedback", user?.id || "", {
        method: "POST",
        body: JSON.stringify({
          category,
          schoolLevel,
          nickname: nickname.trim(),
          contact: contact.trim(),
          message: message.trim(),
          pageTab: activeTab || "",
          pageLabel,
        }),
      });
      setMessage("");
      setOpen(false);
      onNotify?.("소중한 의견 감사합니다", "제출하신 피드백이 개발팀 피드백함에 안전하게 접수되었습니다.");
    } catch (err) {
      onNotify?.("피드백 제출 실패", err.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        {inline ? (
          <button
            type="button"
            className="btn btn-sm"
            aria-label="체험 의견 및 오류 제보"
            style={{ color: "var(--primary)", borderColor: "#c5d2ff", background: "var(--primary-soft)" }}
          >
            <MessageSquarePlus size={14} /> 의견·제보
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            aria-label="체험 의견 및 오류 제보"
            style={{
              position: "fixed",
              right: 20,
              bottom: 20,
              zIndex: 60,
              borderRadius: 999,
              padding: "10px 16px",
              boxShadow: "0 10px 25px rgba(59, 91, 219, 0.28)",
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              fontWeight: 700,
            }}
          >
            <MessageSquarePlus size={16} /> 의견·오류 제보
          </button>
        )}
      </Dialog.Trigger>

      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 480, width: "92vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, display: "flex", alignItems: "center", gap: 6 }}>
              <MessageSquarePlus size={18} color="#3b5bdb" /> 꼬미시간 체험 의견·오류 제보
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기"><X size={14} /></button>
            </Dialog.Close>
          </div>
          <Dialog.Description style={{ margin: "0 0 12px", fontSize: 12.5, color: "#64748b", lineHeight: 1.5 }}>
            불편한 점이나 학교 현장에 필요한 기능을 편하게 남겨 주세요. 현재 보고 계신 화면과 버전 정보가 함께 전달됩니다.
          </Dialog.Description>

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>제보 유형</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`btn btn-sm ${category === c.id ? "btn-primary" : ""}`}
                    onClick={() => setCategory(c.id)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "110px 1fr 1fr", gap: 8 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700 }}>
                학교급
                <select className="select" value={schoolLevel} onChange={(e) => setSchoolLevel(e.target.value)}>
                  <option value="MIDDLE">중학교</option>
                  <option value="HIGH">고등학교</option>
                  <option value="OTHER">기타</option>
                </select>
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700 }}>
                작성자(선택)
                <input className="input" placeholder="예: 교무부장" value={nickname} onChange={(e) => setNickname(e.target.value)} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700 }}>
                회신 연락처(선택)
                <input className="input" placeholder="이메일 등" value={contact} onChange={(e) => setContact(e.target.value)} />
              </label>
            </div>

            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700 }}>
              내용 (5자 이상)
              <textarea
                className="input"
                rows={4}
                placeholder="예: 교내 시험감독에서 1학년 자유학기 자습감독 인쇄 시 이런 항목이 있으면 좋겠습니다."
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                style={{ resize: "vertical", minHeight: 96, fontFamily: "inherit", lineHeight: 1.5 }}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
              <span className="badge badge-gray">
                자동 첨부: {pageLabel}{serverVersion ? ` · v${serverVersion}` : ""}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <Dialog.Close asChild>
                  <button type="button" className="btn btn-sm">취소</button>
                </Dialog.Close>
                <button type="submit" className="btn btn-sm btn-primary" disabled={submitting}>
                  <Send size={13} /> {submitting ? "전송 중..." : "의견 보내기"}
                </button>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
