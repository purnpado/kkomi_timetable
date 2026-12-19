import React, { useMemo } from "react";
import { AlertTriangle, CalendarCheck2 } from "lucide-react";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import {
  buildHeldMakeupIdSet,
  formatMakeupReplaceSummary,
  getApprovedMakeupApplicationMeta,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// ApprovedMakeupReplaceListCard는 승인된 수업 대체형 보강의 실제 시간표 적용 상태와
// 원수업 변경·행사 등으로 반영되지 못한 적용 보류(미반영) 항목을 구분해 보여 줍니다.
export default function ApprovedMakeupReplaceListCard({
  requests = [],
  heldMakeupIds = [],
  teachersMap = {},
}) {
  const todayISO = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);

  const items = useMemo(() => {
    return (requests || [])
      .filter((r) => isMakeupReplaceRequest(r) && String(r.status || "").toUpperCase() === "APPROVED")
      .map((r) => ({
        req: r,
        info: formatMakeupReplaceSummary(r, teachersMap),
        meta: getApprovedMakeupApplicationMeta(r, heldIdSet, todayISO),
      }))
      .sort((a, b) => {
        if (a.meta.held !== b.meta.held) return a.meta.held ? -1 : 1;
        return String(b.info.date || "").localeCompare(String(a.info.date || ""));
      });
  }, [requests, teachersMap, heldIdSet, todayISO]);

  const heldCount = items.filter((item) => item.meta.held).length;
  const activeCount = items.length - heldCount;

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}>
            <CalendarCheck2 size={15} color="#3b5bdb" /> 승인된 수업 대체형 보강 적용 현황
          </h3>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            적용 중 {activeCount}건
          </span>
          {heldCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
              적용 보류 {heldCount}건 (미반영)
            </span>
          )}
          <HelpTip
            label="적용 보류 판정 기준"
            text="승인 뒤 정규 시간표 수정·확정 행사 등으로 실제 주차 시간표에 들어가지 못한 보강은 승인 기록은 유지하되 '적용 보류(미반영)'로 표시되며, 학기 원장의 보충·예정·실시·내어준 수업 집계에서 제외됩니다."
          />
        </div>
      </div>

      {heldCount > 0 && (
        <AlertBox
          tone="amber"
          title="실제 시간표에 적용되지 못한 보류 보강이 있습니다"
          items={[
            {
              badge: `적용 보류 ${heldCount}건 · 미반영`,
              tone: "red",
              message:
                "아래 보류 항목은 실제 실시·확정 반영된 수업이 아니며, 학기 원장의 추가 시수·예정·실시 및 내어준 수업 참고 집계에서 제외되었습니다.",
            },
          ]}
        />
      )}

      {items.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          아직 승인된 수업 대체형 보강 내역이 없습니다.
        </div>
      ) : (
        <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>일자 · 교시 · 학급</th>
                <th>원수업 → 보강</th>
                <th>실제 적용 상태</th>
                <th>여유 확인 메모</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ req, info, meta }) => {
                const surplusNote = req?.donorSurplus?.note || "";
                return (
                  <tr
                    key={req.id}
                    style={meta.held ? { background: "#fff5f5", color: "#64748b" } : undefined}
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <b>{info.date || "-"}</b> ({DAYS[info.dayOfWeek] || "-"}) {info.period}교시 · {info.className}반
                    </td>
                    <td>
                      <div
                        style={
                          meta.held
                            ? { textDecoration: "line-through", color: "#64748b" }
                            : undefined
                        }
                      >
                        {info.donorSubject}({info.donorTeacherNames}) → <b>{info.makeupSubject}</b>({info.makeupTeacherNames})
                      </div>
                      {meta.held && (
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                          <AlertTriangle size={11} /> 시간표 미반영 · 원장 집계 제외
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <span className={`badge badge-${meta.tone}`}>{meta.label}</span>
                    </td>
                    <td style={{ fontSize: 12, color: "#475569" }}>
                      {surplusNote || <span style={{ color: "#94a3b8" }}>-</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
