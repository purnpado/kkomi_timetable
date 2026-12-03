import React, { useEffect, useState } from "react";
import { Utensils } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// MealWidgetCard는 나이스(NEIS) 오늘/내일 급식 식단을 대시보드(compact) 및 미니 위젯(dock)에 표시합니다.
export default function MealWidgetCard({ serverUrl, user, enabled = false, variant = "compact" }) {
  const [data, setData] = useState(null);
  const [dayTab, setDayTab] = useState("today"); // today | tomorrow
  const [mealIdx, setMealIdx] = useState(0);

  useEffect(() => {
    if (!enabled || !serverUrl || !user?.id) {
      setData(null);
      return;
    }
    let alive = true;
    apiFetch(serverUrl, "/api/neis/meals", user.id)
      .then((res) => {
        if (!alive || !res?.enabled) return;
        setData(res);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [enabled, serverUrl, user?.id]);

  if (!enabled || !data || !data.enabled) return null;

  const meals = dayTab === "today" ? (data.todayMeals || []) : (data.tomorrowMeals || []);
  // 기본으로 '중식'을 우선 표시
  const lunchIdx = meals.findIndex((m) => String(m.mealType).includes("중식"));
  const safeIdx = meals[mealIdx] ? mealIdx : (lunchIdx >= 0 ? lunchIdx : 0);
  const activeMeal = meals[safeIdx] || null;

  if (variant === "dock") {
    return (
      <div className="card" style={{ padding: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 4 }}>
            <Utensils size={13} color="#ea580c" /> {dayTab === "today" ? "오늘 급식" : "내일 급식"}
          </span>
          <div style={{ display: "flex", gap: 3 }}>
            <button type="button" className={`btn btn-sm ${dayTab === "today" ? "btn-primary" : ""}`} style={{ padding: "1px 6px", fontSize: 10.5 }} onClick={() => { setDayTab("today"); setMealIdx(0); }}>오늘</button>
            <button type="button" className={`btn btn-sm ${dayTab === "tomorrow" ? "btn-primary" : ""}`} style={{ padding: "1px 6px", fontSize: 10.5 }} onClick={() => { setDayTab("tomorrow"); setMealIdx(0); }}>내일</button>
          </div>
        </div>
        {!data.configured ? (
          <div style={{ fontSize: 11.5, color: "#64748b" }}>1단계 설정에서 나이스 학교를 검색·연동해 주세요.</div>
        ) : data.error ? (
          <div style={{ fontSize: 11.5, color: "#b91c1c" }}>{data.error}</div>
        ) : !activeMeal ? (
          <div style={{ fontSize: 11.5, color: "#64748b" }}>등록된 급식 식단이 없습니다.</div>
        ) : (
          <div style={{ fontSize: 11.5, lineHeight: 1.5, color: "#334155" }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
              <b style={{ color: "#ea580c" }}>{activeMeal.mealType}</b>
              <span style={{ fontSize: 10.5, color: "#64748b" }}>{activeMeal.calories}</span>
            </div>
            {(activeMeal.dishes || []).join(" · ")}
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #cbd5e1", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b", display: "inline-flex", alignItems: "center", gap: 5 }}>
          <Utensils size={14} color="#ea580c" />
          <span>{dayTab === "today" ? "오늘의 급식" : "내일 급식"}</span>
          {activeMeal?.calories && <span className="badge badge-amber" style={{ fontSize: 10.5 }}>{activeMeal.calories}</span>}
        </div>
        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
          {meals.length > 1 && meals.map((m, idx) => (
            <button
              key={m.mealType || idx}
              type="button"
              className={`btn btn-sm ${safeIdx === idx ? "btn-primary" : ""}`}
              style={{ padding: "1px 6px", fontSize: 11 }}
              onClick={() => setMealIdx(idx)}
            >
              {m.mealType}
            </button>
          ))}
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: "1px 7px", fontSize: 11 }}
            onClick={() => { setDayTab(dayTab === "today" ? "tomorrow" : "today"); setMealIdx(0); }}
          >
            {dayTab === "today" ? "내일 보기" : "오늘 보기"}
          </button>
        </div>
      </div>

      {!data.configured ? (
        <div style={{ fontSize: 11.5, color: "#64748b" }}>[학교 초기 설정 → 1단계]에서 나이스 학교 검색을 완료하면 급식 식단이 자동 표시됩니다.</div>
      ) : data.error ? (
        <div style={{ fontSize: 11.5, color: "#b91c1c" }}>{data.error}</div>
      ) : !activeMeal ? (
        <div style={{ fontSize: 12, color: "#64748b" }}>
          {dayTab === "today" ? data.todayDate : data.tomorrowDate}에 등록된 급식 식단이 없습니다. (휴일 또는 미등록)
        </div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {(activeMeal.dishes || []).map((dish, idx) => (
            <span
              key={idx}
              style={{
                fontSize: 11.5,
                padding: "2px 7px",
                borderRadius: 6,
                background: "#fff7ed",
                border: "1px solid #fed7aa",
                color: "#9a3412",
                fontWeight: 600,
              }}
            >
              {dish}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
