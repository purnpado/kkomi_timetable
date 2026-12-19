import React, { useMemo } from "react";
import { Copy } from "lucide-react";
import { AlertBox } from "../../components/ui/SmartVisualKit";
import {
  buildHeldMakeupIdSet,
  isHeldMakeupRequest,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";
import {
  collectNotHeldUncertainSourceRequests,
  filterNeisEligibleRequests,
  isNotHeldMakeupRequest,
} from "./makeupNotHeldUtils";

// NeisHelperCard는 확정된 수업 변경 내역의 나이스(NEIS) 입력을 돕고,
// 적용 보류 및 사후 미실시 정정(NOT_HELD) 보강은 입력 대상에서 제외합니다.
export default function NeisHelperCard({
  approvedList = [],
  requests = [],
  heldMakeupIds = [],
  onNotify,
}) {
  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);
  const eligibleList = useMemo(() => filterNeisEligibleRequests(approvedList), [approvedList]);
  const heldNeisCount = useMemo(
    () => eligibleList.filter((r) => isHeldMakeupRequest(r, heldIdSet)).length,
    [eligibleList, heldIdSet]
  );
  const notHeldCount = useMemo(
    () => (requests || []).filter((r) => isNotHeldMakeupRequest(r)).length,
    [requests]
  );
  const uncertainSourceList = useMemo(
    () => collectNotHeldUncertainSourceRequests(requests),
    [requests]
  );

  const alertItems = [];
  if (heldNeisCount > 0) {
    alertItems.push({
      badge: `적용 보류 ${heldNeisCount}건 · 미반영`,
      tone: "red",
      message: "실제 주차 시간표에 반영되지 못한 보류 항목은 실시·확정 수업이 아니므로 나이스에 입력하지 마세요.",
    });
  }
  if (notHeldCount > 0) {
    alertItems.push({
      badge: `미실시 정정 ${notHeldCount}건 · 입력 제외`,
      tone: "red",
      message: "사후 미실시로 정정(NOT_HELD)된 보강은 나이스 입력 목록에서 자동으로 제외되었습니다.",
    });
  }
  if (uncertainSourceList.length > 0) {
    alertItems.push({
      badge: `원수업 실시 확인 필요 ${uncertainSourceList.length}건`,
      tone: "amber",
      message:
        "미실시로 정정된 수업 대체 보강의 내어준 원수업은 실제 진행 여부가 확정되지 않아 나이스 일괄 자료·시수 합계에 실시 수업으로 집계되지 않습니다. 실제 진행 여부를 확인한 뒤 입력 여부를 판단하세요.",
    });
  }

  const alertTitle =
    uncertainSourceList.length > 0 && (heldNeisCount > 0 || notHeldCount > 0)
      ? "적용 보류·미실시 정정 제외 및 원수업 실시 확인 필요 안내"
      : uncertainSourceList.length > 0
        ? "원수업 실시 확인 필요 항목 안내 (실시 확정 아님)"
        : "적용 보류·미실시 정정 보강은 나이스 입력 대상이 아닙니다";

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>나이스(NEIS) 입력 도우미 (확정 순 정렬)</h3>
      {alertItems.length > 0 && (
        <AlertBox
          tone="amber"
          title={alertTitle}
          items={alertItems}
        />
      )}
      {eligibleList.length === 0 ? (
        <div style={{ fontSize: 13, color: "#64748b" }}>확정된 수업 변경 내역이 없습니다.</div>
      ) : (
        <div style={{ maxHeight: 260, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr><th>구분/일자</th><th>교시</th><th>과목코드</th><th>변경 내역</th></tr>
            </thead>
            <tbody>
              {eligibleList.map((r) => {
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

      {uncertainSourceList.length > 0 && (
        <div
          style={{
            border: "1px dashed #d97706",
            borderRadius: 10,
            background: "#fffbeb",
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, fontWeight: 800, color: "#92400e" }}>
              원수업 실시 확인 필요 목록 (실시 확정·나이스 복사 제외)
            </span>
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
              확인 필요 {uncertainSourceList.length}건
            </span>
          </div>
          <div style={{ maxHeight: 160, overflowY: "auto", background: "#ffffff", borderRadius: 8, border: "1px solid #fde68a" }}>
            <table className="table" style={{ margin: 0, fontSize: 12 }}>
              <thead>
                <tr>
                  <th>일자 · 학급</th>
                  <th>교시</th>
                  <th>원수업 (확인 필요)</th>
                  <th>미실시 보강</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {uncertainSourceList.map((r) => {
                  const src = r.sourceCell || {};
                  const tgt = r.targetCell || {};
                  return (
                    <tr key={`uncertain-${r.id}`} style={{ background: "#fffbeb" }}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        <b>{r.targetDate || r.sourceDate || "-"}</b> · {src.className || tgt.className || "-"}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>{src.period || tgt.period || "-"}교시</td>
                      <td>
                        <b>{src.subject || "-"}</b>
                      </td>
                      <td style={{ color: "#64748b", textDecoration: "line-through" }}>
                        {tgt.subject || "-"} (미실시)
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="badge badge-amber">원수업 실시 확인 필요</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
