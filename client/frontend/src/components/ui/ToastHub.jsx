import React, { useState } from "react";
import * as Toast from "@radix-ui/react-toast";
import { AlertTriangle, ArrowRight, Bell, ChevronDown, ChevronUp, Trash2, X } from "lucide-react";

const TAB_LABELS = {
  timetable: "결보강·시간표",
  "timetable-planning": "시간표 편성",
  "internal-exam": "교내 시험감독",
  "external-exam": "외부 시험감독",
  calendar: "주중·월중 행사",
  "room-booking": "특별실 예약",
  duty: "생활·안전지도",
  "school-setup": "학교 초기 설정",
  admin: "시스템 관리",
};

function inferTargetTab(toast) {
  if (toast?.targetTab) return toast.targetTab;
  const text = `${toast?.title || ""} ${toast?.message || ""}`;
  if (/교내|지필|고사장|시험감독/.test(text) && !/외부/.test(text)) return "internal-exam";
  if (/외부|파견|모집/.test(text)) return "external-exam";
  if (/특별실|예약/.test(text)) return "room-booking";
  if (/생활|안전지도|당번/.test(text)) return "duty";
  if (/행사|달력|주간업무|휴업일/.test(text)) return "calendar";
  if (/시수|창체|자동 편성|시나리오|공강/.test(text)) return "timetable-planning";
  if (/결보강|교체|맞교환|연쇄|동의|시간표/.test(text)) return "timetable";
  if (/업데이트|백업|복원|초기화|비밀번호/.test(text)) return "admin";
  return "";
}

// ToastHub는 우측 하단 클릭 이동 지원 알림 및 수업 중 방해 금지(쉬는 시간 일괄 브리핑) 큐를 표시합니다.
export default function ToastHub({ toasts, queuedAlerts, inClassStatus, onDismiss, onFlushQueue, onClearQueue, onNavigate }) {
  const [queueOpen, setQueueOpen] = useState(false);

  const handleToastClick = (t) => {
    const tab = inferTargetTab(t);
    if (tab && onNavigate) {
      onNavigate(tab);
      onDismiss(t.id);
    }
  };

  return (
    <Toast.Provider swipeDirection="right">
      {queuedAlerts.length > 0 && (
        <div className="no-print" style={{ position: "fixed", bottom: 18, left: 242, zIndex: 75, maxWidth: 420 }}>
          {queueOpen && (
            <div style={{ marginBottom: 8, background: "#0f172a", color: "#fff", borderRadius: 12, padding: 10, boxShadow: "0 14px 32px rgba(0,0,0,0.28)", border: "1px solid #334155", maxHeight: 280, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "#94a3b8", paddingBottom: 4, borderBottom: "1px solid #1e293b" }}>
                <span>대기 중인 알림 ({queuedAlerts.length}건) — 클릭 시 해당 화면 이동</span>
                {onClearQueue && (
                  <button type="button" onClick={() => { onClearQueue(); setQueueOpen(false); }} style={{ background: "none", border: 0, color: "#94a3b8", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11 }}>
                    <Trash2 size={11} /> 비우기
                  </button>
                )}
              </div>
              {queuedAlerts.map((qa) => {
                const tab = inferTargetTab(qa);
                return (
                  <button
                    key={qa.id}
                    type="button"
                    onClick={() => {
                      if (tab && onNavigate) onNavigate(tab);
                      setQueueOpen(false);
                    }}
                    style={{ textAlign: "left", background: "#1e293b", border: "1px solid #334155", borderRadius: 8, padding: "7px 9px", color: "#f8fafc", cursor: tab ? "pointer" : "default", fontFamily: "inherit" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700 }}>
                      <span>{qa.title}</span>
                      {tab && <span style={{ fontSize: 10.5, color: "#7dd3fc", whiteSpace: "nowrap" }}>{TAB_LABELS[tab] || "이동"} →</span>}
                    </div>
                    <div style={{ fontSize: 11.5, color: "#cbd5e1", marginTop: 2, lineHeight: 1.4 }}>{qa.message}</div>
                  </button>
                );
              })}
            </div>
          )}
          <div style={{ background: "#1e293b", color: "#fff", padding: "9px 14px", borderRadius: 10, display: "flex", alignItems: "center", gap: 10, boxShadow: "0 10px 26px rgba(0,0,0,0.2)", fontSize: 12.5 }}>
            <Bell size={15} color="#ffd43b" />
            <button type="button" onClick={() => setQueueOpen((v) => !v)} style={{ background: "none", border: 0, color: "#fff", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, fontFamily: "inherit", fontSize: 12.5, padding: 0 }}>
              <span>수업 중 방해 금지 ({inClassStatus.periodLabel}) · 대기 알림</span>
              <span key={queuedAlerts.length} className="mp-badge-pop" style={{ background: "#2563eb", color: "#fff", borderRadius: 999, padding: "1px 7px", fontSize: 11.5, fontWeight: 800 }}>
                {queuedAlerts.length}건
              </span>
              {queueOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { setQueueOpen(false); onFlushQueue(); }}>
              브리핑 보기
            </button>
          </div>
        </div>
      )}

      {toasts.map((t) => {
        const targetTab = inferTargetTab(t);
        const clickable = Boolean(targetTab && onNavigate);
        const dur = t.urgent ? 12000 : 6000;
        return (
          <Toast.Root
            key={t.id}
            open={true}
            duration={dur}
            onOpenChange={(open) => !open && onDismiss(t.id)}
            className={`toast-root ${t.urgent ? "urgent" : ""}`}
            onClick={clickable ? () => handleToastClick(t) : undefined}
            style={clickable ? { cursor: "pointer", paddingBottom: 14 } : { paddingBottom: 14 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
              <Toast.Title style={{ fontWeight: 700, fontSize: 13.5, display: "flex", alignItems: "center", gap: 6 }}>
                {t.urgent ? <AlertTriangle size={14} color="#fca5a5" /> : <Bell size={14} color="#ffd43b" />}
                <span>{t.title}</span>
              </Toast.Title>
              <Toast.Close asChild>
                <button
                  onClick={(e) => { e.stopPropagation(); onDismiss(t.id); }}
                  style={{ background: "transparent", border: 0, color: "#cbd5e1", cursor: "pointer", padding: 0 }}
                >
                  <X size={15} />
                </button>
              </Toast.Close>
            </div>
            <Toast.Description style={{ fontSize: 12.5, color: "#e2e8f0", marginTop: 4, lineHeight: 1.45, overflowWrap: "anywhere", wordBreak: "break-word" }}>
              {t.message}
            </Toast.Description>
            {clickable && (
              <div style={{ marginTop: 6, display: "flex", justifyContent: "flex-end" }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, fontWeight: 700, color: "#7dd3fc" }}>
                  {TAB_LABELS[targetTab] || "해당 화면"}으로 이동 <ArrowRight size={11} />
                </span>
              </div>
            )}
            <div className="mp-toast-bar" style={{ animationDuration: `${dur}ms` }} aria-hidden="true" />
          </Toast.Root>
        );
      })}
      <Toast.Viewport className="toast-viewport" />
    </Toast.Provider>
  );
}
