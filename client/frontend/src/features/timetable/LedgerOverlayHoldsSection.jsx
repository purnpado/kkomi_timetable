import React from "react";
import { AlertTriangle } from "lucide-react";
import { FoldCard } from "../../components/ui/SmartVisualKit";
import { formatMakeupReplaceSummary, isMakeupReplaceRequest } from "./makeupReplaceUtils";
import {
  formatActualTeachersLabel,
  formatOverlayHoldRequestSummary,
  getOverlayHoldStatusMeta,
} from "./overlayHoldUtils";

// LedgerOverlayHoldsSection은 반영 보류(집계 제외: 현재·기록 유지·한쪽 경과 교환)와
// 지난 날짜 실시 확인 필요(집계 유지: 반영 기록·판정 기록 없음), 보류 대강 연결 보강(결손 보충 미확정)을 구분 표시합니다.
export default function LedgerOverlayHoldsSection({
  items = [],
  heldLinkedMakeupItems = [],
  teachersMap = {},
  linkedMakeupCount = 0,
  title = "",
  subtitle = "",
  defaultOpen = true,
}) {
  const safeItems = Array.isArray(items) ? items : [];
  const safeLinked = Array.isArray(heldLinkedMakeupItems) ? heldLinkedMakeupItems : [];
  const effectiveLinkedCount = Math.max(Number(linkedMakeupCount || 0), safeLinked.length);
  if (safeItems.length === 0 && effectiveLinkedCount === 0) {
    return null;
  }

  const heldItems = safeItems.filter((it) => !it.isPastReview);
  const reviewItems = safeItems.filter((it) => it.isPastReview);
  const subHeldCount = heldItems.filter((it) => it.isSubstitution).length;
  const swapHeldCount = heldItems.filter((it) => it.isCrossWeekSwap).length;

  const badgeParts = [];
  if (subHeldCount > 0) badgeParts.push(`보류 대강 ${subHeldCount}건`);
  if (swapHeldCount > 0) badgeParts.push(`보류 교환 ${swapHeldCount}건`);
  if (reviewItems.length > 0) badgeParts.push(`확인 필요 ${reviewItems.length}건`);
  if (effectiveLinkedCount > 0) badgeParts.push(`연결 보강 미확정 ${effectiveLinkedCount}건`);
  const badgeText = badgeParts.join(" · ") || `${safeItems.length}건`;

  const resolvedTitle =
    title ||
    (heldItems.length > 0 && reviewItems.length > 0
      ? "대강 · 주차 교환 반영 보류 및 실시 확인 필요 목록"
      : heldItems.length > 0
        ? "대강 · 주차 교환 반영 보류 목록 (집계 제외 · 재확인 필요)"
        : reviewItems.length > 0
          ? "지난 대강 · 주차 교환 실시 확인 필요 목록 (집계 유지)"
          : "보류 대강 연결 보강 확인 필요 목록 (결손 보충 미확정)");
  const resolvedSubtitle =
    subtitle ||
    (heldItems.length > 0 && reviewItems.length > 0
      ? "현재·기록 유지·한쪽 경과 보류 건은 실제 시간표에 미반영되어 집계에서 제외됩니다. 지난 날짜 실시 확인 필요 건은 당시 반영 기록 또는 판정 기록 부재로 집계를 유지한 채 실제 실시 확인만 안내합니다."
      : heldItems.length > 0
        ? "승인 기록은 보존되지만 정규 시간표 변경·행사·교사/과목 변경·판정 기록 유지·한쪽 경과 등으로 시간표에 반영되지 않아 집계에서 제외되었습니다."
        : reviewItems.length > 0
          ? "날짜가 지난 건은 당시 반영 기록이 있거나 판정 기록이 없어 미반영으로 단정하지 않고 원장·통계 집계를 유지했습니다. 실제 실시 여부를 확인하세요."
          : "반영 보류(집계 제외)된 대강에 연결된 승인 보강입니다. 회복할 결손이 확정되지 않아 확정된 결손 보충으로 볼 수 없습니다.");

  return (
    <FoldCard
      defaultOpen={defaultOpen}
      title={resolvedTitle}
      subtitle={resolvedSubtitle}
      badge={badgeText}
    >
      {effectiveLinkedCount > 0 && (
        <div
          style={{
            marginBottom: safeItems.length > 0 ? 10 : 0,
            padding: "8px 10px",
            borderRadius: 8,
            background: "#fffbeb",
            border: "1px solid #fde68a",
            fontSize: 12,
            color: "#92400e",
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
              보류 대강 연결 보강 {effectiveLinkedCount}건 · 결손 보충 미확정
            </span>
            <span>
              연결된 대강이 반영 보류(집계 제외)되어 회복할 결손이 확정되지 않았습니다. 확정된 결손 보충으로 처리하지 말고 대강 반영 여부와 보강 시수를 확인하세요.
            </span>
          </div>
          {safeLinked.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {safeLinked.map(({ id, request, linkedHold }) => {
                const isReplace = request && isMakeupReplaceRequest(request);
                const mr = isReplace ? formatMakeupReplaceSummary(request, teachersMap) : null;
                const tgt = request?.targetCell || request?.sourceCell || {};
                const dateLabel = request?.targetDate || request?.sourceDate || "-";
                const slotLabel = tgt.className ? `${tgt.className}반 ${tgt.period || "-"}교시` : "-";
                const detail = isReplace
                  ? `${mr.donorSubject} → ${mr.makeupSubject} (${mr.makeupTeacherNames})`
                  : request
                    ? `${tgt.subject || "-"} (${teachersMap[tgt.teacherId]?.name || request.partnerName || request.requesterName || "-"})`
                    : `보강 요청 ${id}`;
                return (
                  <div
                    key={`linked-mk-${id}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      flexWrap: "wrap",
                      background: "#ffffff",
                      border: "1px solid #fde68a",
                      borderRadius: 6,
                      padding: "5px 8px",
                      color: "#334155",
                    }}
                  >
                    <span style={{ fontVariantNumeric: "tabular-nums" }}>
                      <b>{dateLabel}</b> · {slotLabel} · {detail}
                    </span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                      <span className="badge badge-amber">결손 보충 미확정</span>
                      {linkedHold?.date && (
                        <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                          연결 대강 {linkedHold.date} 보류
                        </span>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {safeItems.length > 0 && (
        <div
          style={{
            maxHeight: 250,
            overflowY: "auto",
            border: `1px solid ${heldItems.length > 0 ? "#fecaca" : "#fde68a"}`,
            borderRadius: 8,
          }}
        >
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>유형 · 일자 · 학급</th>
                <th>신청 내용</th>
                <th>사유 · 실제 칸 교사</th>
                <th>집계 상태 · 이력</th>
              </tr>
            </thead>
            <tbody>
              {safeItems.map((item) => {
                const { id, hold, request, kindLabel, codeMeta, isCrossWeekSwap, isPastReview } = item;
                const statusMeta = item.statusMeta || getOverlayHoldStatusMeta(hold);
                const dateLabel = hold.date || request?.targetDate || request?.sourceDate || "-";
                const classLabel = hold.className || request?.sourceCell?.className || "-";
                const periodLabel = hold.period || request?.sourceCell?.period ? `${hold.period || request?.sourceCell?.period}교시` : "-";
                const actualTeachers = formatActualTeachersLabel(hold, teachersMap);
                const reqSummary = formatOverlayHoldRequestSummary(item, teachersMap);

                return (
                  <tr
                    key={id}
                    style={
                      isPastReview
                        ? { background: "#fffbeb", color: "#334155" }
                        : { background: "#fff5f5", color: "#475569" }
                    }
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 2 }}>
                        <span className={`badge ${isCrossWeekSwap ? "badge-blue" : "badge-gray"}`}>{kindLabel}</span>
                      </div>
                      <b>{dateLabel}</b> · {classLabel}반 {periodLabel}
                    </td>
                    <td>
                      <div style={isPastReview ? { fontWeight: 600, color: "#0f172a" } : { textDecoration: "line-through", color: "#64748b" }}>
                        {reqSummary}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: isPastReview ? "#92400e" : "#c92a2a",
                          marginTop: 2,
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                      >
                        <AlertTriangle size={11} />
                        {statusMeta?.summaryLine}
                      </div>
                    </td>
                    <td style={{ maxWidth: 280 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginBottom: 3 }}>
                        <span className={`badge badge-${isPastReview ? "amber" : codeMeta.tone}`}>{codeMeta.label}</span>
                        {actualTeachers && (
                          <span className="badge badge-gray">실제 칸: {actualTeachers}</span>
                        )}
                      </div>
                      <div style={{ fontSize: 11.5, color: "#334155", lineHeight: 1.4 }}>
                        {hold.reason ||
                          (isPastReview
                            ? "날짜가 지난 건이라 현재 시간표 기준 판정입니다. 실제 실시 여부를 확인하세요."
                            : "실제 주차 시간표 조건이 맞지 않아 반영이 보류되었습니다.")}
                      </div>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                        <span className={`badge badge-${statusMeta?.tone || (isPastReview ? "amber" : "red")}`}>
                          {statusMeta?.badge || (isPastReview ? "실시 확인 필요 (집계 유지)" : "반영 보류 (미반영)")}
                        </span>
                        {(statusMeta?.subBadges || []).map((sb, idx) => (
                          <span key={`${id}-sb-${idx}`} className={`badge badge-${sb.tone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                            {sb.label}
                          </span>
                        ))}
                        {!isPastReview && (
                          <span className="badge badge-amber">{codeMeta.recheckHint}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </FoldCard>
  );
}
