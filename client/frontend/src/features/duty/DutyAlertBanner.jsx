import React, { useEffect, useRef, useState } from "react";
import { BellRing, ShieldAlert } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// DutyAlertBanner는 생활·안전지도 모듈 활성화 시 로그인 교사의 당일(D-Day) 및 하루 전(다음 등교일 D-1) 당번 알림을 표시합니다.
export default function DutyAlertBanner({ serverUrl, user, enabled = false, variant = "banner", onNavigate, onNotify }) {
  const [alerts, setAlerts] = useState(null);
  const toastedKeyRef = useRef("");

  useEffect(() => {
    if (!enabled || !user?.id || !serverUrl) {
      setAlerts(null);
      return;
    }
    let alive = true;
    apiFetch(serverUrl, "/api/duty/my-alerts", user.id)
      .then((res) => {
        if (!alive || !res?.enabled) return;
        setAlerts(res);
        const toastKey = `${user.id}|${res.todayDate}|${res.today?.length || 0}|${res.nextSchoolDay?.length || 0}`;
        if (onNotify && toastedKeyRef.current !== toastKey) {
          toastedKeyRef.current = toastKey;
          if (res.today?.length > 0) {
            const items = res.today.map((a) => `${a.typeName}(${a.zone}${a.timeRange ? ` ${a.timeRange}` : ""})`).join(", ");
            onNotify("오늘 생활·안전지도 당번 알림", items, true);
          }
          if (res.nextSchoolDay?.length > 0) {
            const items = res.nextSchoolDay.map((a) => `${a.typeName}(${a.zone}${a.timeRange ? ` ${a.timeRange}` : ""})`).join(", ");
            onNotify(`다음 등교일(${res.nextSchoolDayDate}) 당번 사전 예고 (D-1)`, items);
          }
        }
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [enabled, serverUrl, user?.id]);

  if (!enabled || !alerts) return null;
  const todayList = alerts.today || [];
  const nextList = alerts.nextSchoolDay || [];
  const pendingSwaps = alerts.pendingSwaps || [];
  if (todayList.length === 0 && nextList.length === 0 && pendingSwaps.length === 0) return null;

  if (variant === "dock") {
    return (
      <div className="card" style={{ padding: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6, display: "flex", alignItems: "center", gap: 4 }}>
          <BellRing size={13} color="#e8590c" /> 생활·안전지도 알림
        </div>
        {todayList.map((a) => (
          <div key={a.id} style={{ padding: "6px 8px", borderRadius: 7, background: "#fff4e6", borderLeft: "3px solid #e8590c", fontSize: 12, marginBottom: 4 }}>
            <b>[오늘] {a.typeName}</b> · {a.zone}
            <div style={{ fontSize: 11, color: "#475569" }}>{a.timeRange || ""}</div>
          </div>
        ))}
        {nextList.map((a) => (
          <div key={a.id} style={{ padding: "6px 8px", borderRadius: 7, background: "#eff6ff", borderLeft: "3px solid #2563eb", fontSize: 12, marginBottom: 4 }}>
            <b>[D-1 · {alerts.nextSchoolDayDate}] {a.typeName}</b> · {a.zone}
            <div style={{ fontSize: 11, color: "#475569" }}>{a.timeRange || ""}</div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="no-print"
      style={{
        margin: "8px 18px 0",
        padding: "9px 14px",
        borderRadius: 10,
        border: todayList.length > 0 ? "1px solid #fdba74" : "1px solid #93c5fd",
        background: todayList.length > 0 ? "#fff7ed" : "#eff6ff",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        fontSize: 12.5,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <ShieldAlert size={16} color={todayList.length > 0 ? "#c2410c" : "#1d4ed8"} />
        {todayList.length > 0 && (
          <span>
            <span className="badge badge-red" style={{ marginRight: 5 }}>오늘 당번</span>
            <b>{todayList.map((a) => `${a.typeName}(${a.zone}${a.timeRange ? ` · ${a.timeRange}` : ""})`).join(", ")}</b>
          </span>
        )}
        {nextList.length > 0 && (
          <span>
            <span className="badge badge-blue" style={{ marginRight: 5 }}>하루 전 예고 ({alerts.nextSchoolDayDate})</span>
            <b>{nextList.map((a) => `${a.typeName}(${a.zone}${a.timeRange ? ` · ${a.timeRange}` : ""})`).join(", ")}</b>
          </span>
        )}
        {pendingSwaps.length > 0 && (
          <span className="badge badge-amber">당번 교대 대기 {pendingSwaps.length}건</span>
        )}
      </div>
      {onNavigate && (
        <button type="button" className="btn btn-sm" onClick={() => onNavigate("duty")}>
          생활·안전지도 확인
        </button>
      )}
    </div>
  );
}
