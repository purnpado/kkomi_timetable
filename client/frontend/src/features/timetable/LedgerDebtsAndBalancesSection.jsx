import React from "react";
import { CheckCircle2, RotateCcw } from "lucide-react";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// LedgerDebtsAndBalancesSection은 학기 원장의 미보충 결손 부채 목록과 교사별 결강·대강 보충 잔고를 표시합니다.
export default function LedgerDebtsAndBalancesSection({
  debts = [],
  balances = [],
  isAdmin = false,
  onToggleDebt,
}) {
  return (
    <div className="grid-2">
      <div className="card">
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>행사 · 미보강 결손 부채 목록 ({debts.length}건)</h3>
        {debts.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "#64748b" }}>현재 추적된 미보충 수업 부채가 없습니다.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
            {debts.map((d) => {
              const isResolved = d.status === "RESOLVED";
              const isSourceNotHeldDebt = String(d.id || "").startsWith("debt-srcnh-");
              return (
                <div
                  key={d.id}
                  style={{
                    padding: "8px 10px",
                    background: "#f8fafc",
                    borderRadius: 8,
                    fontSize: 12,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <div>
                    <span className={`badge ${isResolved ? "badge-green" : "badge-red"}`} style={{ marginRight: 6 }}>
                      {isResolved ? "보충완료" : "미보충"}
                    </span>
                    {isSourceNotHeldDebt && (
                      <span className="badge badge-amber" style={{ marginRight: 6 }}>원수업 미실시</span>
                    )}
                    <b style={{ fontVariantNumeric: "tabular-nums" }}>
                      {d.date} ({DAYS[d.dayOfWeek] || "-"} {d.period}교시)
                    </b>{" "}
                    · {d.className} {d.subject} ({d.teacherName})
                    <div style={{ color: "#64748b", marginTop: 2 }}>{d.reason}</div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      className={`btn btn-sm ${isResolved ? "" : "btn-green"}`}
                      onClick={() => onToggleDebt?.(d.id, !isResolved)}
                    >
                      {isResolved ? (
                        <><RotateCcw size={12} aria-hidden="true" /> 복원</>
                      ) : (
                        <><CheckCircle2 size={12} aria-hidden="true" /> 보충완료</>
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card">
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>교사별 결강 · 대강 보충 잔고</h3>
        {balances.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "#64748b" }}>결강 및 대강 누적 이력이 아직 없습니다.</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">교사</th>
                <th scope="col">결강(차감)</th>
                <th scope="col">대강/보강(가산)</th>
                <th scope="col">순잔고</th>
                <th scope="col">미해결부채</th>
              </tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.teacherId}>
                  <td><b>{b.teacherName}</b></td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{b.missedHours}</td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{b.coveredHours}</td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>
                    <span className={`badge ${b.netBalance >= 0 ? "badge-green" : "badge-amber"}`}>
                      {b.netBalance >= 0 ? `+${b.netBalance}` : b.netBalance}
                    </span>
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{b.pendingDebts}건</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
