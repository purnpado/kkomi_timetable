import React, { useMemo } from "react";
import { Copy } from "lucide-react";
import { AlertBox } from "../../components/ui/SmartVisualKit";
import {
  buildHeldMakeupIdSet,
  isHeldMakeupRequest,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";

// NeisHelperCard는 확정된 수업 변경 내역의 나이스(NEIS) 입력을 돕고,
// 실제 시간표에 반영되지 못한 적용 보류 보강은 입력 제외 대상으로 명확히 구분합니다.
export default function NeisHelperCard({
  approvedList = [],
  heldMakeupIds = [],
  onNotify,
}) {
  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);
  const heldNeisCount = useMemo(
    () => (approvedList || []).filter((r) => isHeldMakeupRequest(r, heldIdSet)).length,
    [approvedList, heldIdSet]
  );

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>나이스(NEIS) 입력 도우미 (확정 순 정렬)</h3>
      {heldNeisCount > 0 && (
        <AlertBox
          tone="amber"
          title="적용 보류 보강은 나이스 입력 대상이 아닙니다"
          items={[
            {
              badge: `적용 보류 ${heldNeisCount}건 · 미반영`,
              tone: "red",
              message: "실제 주차 시간표에 반영되지 못한 보류 항목은 실시·확정 수업이 아니므로 나이스에 입력하지 마세요.",
            },
          ]}
        />
      )}
      {approvedList.length === 0 ? (
        <div style={{ fontSize: 13, color: "#64748b" }}>확정된 수업 변경 내역이 없습니다.</div>
      ) : (
        <div style={{ maxHeight: 260, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr><th>구분/일자</th><th>교시</th><th>과목코드</th><th>변경 내역</th></tr>
            </thead>
            <tbody>
              {approvedList.map((r) => {
                const held = isHeldMakeupRequest(r, heldIdSet);
                const cell = r.targetCell?.className ? r.targetCell : r.sourceCell;
                return (
                  <tr key={r.id} style={held ? { background: "#fff5f5", color: "#64748b" } : undefined}>
                    <td>
                      <span
                        className={`badge ${held ? "badge-red" : r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? "badge-blue" : "badge-amber"}`}
                        style={{ marginRight: 4 }}
                      >
                        {held ? "보류(미반영)" : r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? "일회성" : "정규"}
                      </span>
                      {r.targetDate || "정규"} · {cell?.className}
                    </td>
                    <td>{cell?.period}교시</td>
                    <td>
                      {held ? (
                        <span className="badge badge-red">입력 제외</span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            navigator.clipboard?.writeText(r.sourceCell?.subjectCode || "");
                            onNotify?.("나이스 코드 복사", `과목코드 '${r.sourceCell?.subjectCode}'가 복사되었습니다.`);
                          }}
                        >
                          <Copy size={11} /> {r.sourceCell?.subjectCode || "코드"}
                        </button>
                      )}
                    </td>
                    <td>
                      {held && <span className="badge badge-red" style={{ marginRight: 4 }}>적용 보류</span>}
                      <span style={held ? { textDecoration: "line-through" } : undefined}>
                        {isMakeupReplaceRequest(r) ? (
                          <>
                            <span className={`badge ${held ? "badge-gray" : "badge-blue"}`} style={{ marginRight: 4 }}>
                              수업대체 보강
                            </span>
                            {r.sourceCell?.subject} → {r.targetCell?.subject}
                          </>
                        ) : (
                          `${r.requesterName} → ${r.partnerName}`
                        )}
                      </span>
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
