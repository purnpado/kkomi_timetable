import React from "react";
import { AlertTriangle } from "lucide-react";
import { AlertBox, FoldCard } from "../../components/ui/SmartVisualKit";
import { formatReportChangeDetail } from "./reportHoldUtils";

// ReportHoldNoticesSection은 통합 통계 보고서(PeriodStatsReport)의
// 보류 계산 오류(holdIndexError), 실적 제외 보류 목록(heldChanges),
// 확인 필요 목록(지난 날짜 실시 확인 필요 + 보류 대강 연결 보강 결손 보충 미확정)을 구분 표시합니다.
export default function ReportHoldNoticesSection({ holdSummary, teachersMap = {} }) {
  if (!holdSummary || !holdSummary.hasAnyNotice) {
    return null;
  }

  const {
    holdIndexError,
    totalHeldChanges,
    reviewCount,
    pastReviewCount = 0,
    linkedMakeupReviewCount = 0,
    heldItems,
    reviewItems,
    hasHoldIndexError,
    hasHeldChanges,
    hasReviewChanges,
  } = holdSummary;

  const summaryAlerts = [];
  if (hasHeldChanges) {
    summaryAlerts.push({
      badge: `반영 보류 제외 ${totalHeldChanges}건 (집계 제외)`,
      tone: "red",
      message:
        "실제 주차 시간표에 반영되지 못한 대강·주차 교환·보강(판정 기록 유지 보류·한쪽 경과 교환 포함)은 확정 수업변경, 결보강 대타, 교원별 실적, 월별 추이에서 제외되었습니다.",
    });
  }
  if (pastReviewCount > 0) {
    summaryAlerts.push({
      badge: `지난 건 실시 확인 필요 ${pastReviewCount}건 (집계 유지)`,
      tone: "amber",
      message:
        "날짜가 지난 건은 당시 반영 기록 또는 판정 기록 부재로 미반영으로 단정하지 않고 실적 집계를 유지했습니다. 실제 실시 여부를 확인하세요.",
    });
  }
  if (linkedMakeupReviewCount > 0) {
    summaryAlerts.push({
      badge: `보류 대강 연결 보강 ${linkedMakeupReviewCount}건 (결손 보충 미확정)`,
      tone: "amber",
      message:
        "연결된 대강이 반영 보류(집계 제외)되어 이 보강이 회복할 결손이 확정되지 않았습니다. 확정된 결손 보충으로 보지 말고 시수 확정 전 확인하세요.",
    });
  }

  const summaryAlertTitle =
    hasHeldChanges && hasReviewChanges
      ? "통계 집계 제외(반영 보류) 및 확인 필요 항목 안내"
      : hasHeldChanges
        ? "반영 보류 건은 통계 실적 집계에서 제외되었습니다"
        : linkedMakeupReviewCount > 0 && pastReviewCount === 0
          ? "보류 대강 연결 보강 확인 필요 안내 (결손 보충 미확정)"
          : "확인 필요 수업 변경 안내 (실적 집계 유지)";

  const reviewTitle =
    linkedMakeupReviewCount > 0 && pastReviewCount > 0
      ? "실시 확인 필요 및 보류 대강 연결 보강 목록 (집계 유지)"
      : linkedMakeupReviewCount > 0
        ? "보류 대강 연결 보강 확인 필요 목록 (결손 보충 미확정)"
        : "지난 날짜 실시 확인 필요 목록 (통계 집계 유지)";

  const reviewSubtitle =
    linkedMakeupReviewCount > 0 && pastReviewCount > 0
      ? "지난 날짜 실시 확인 필요 건(당시 반영 기록 또는 기록 없음)과 반영 보류 대강에 연결된 보강(결손 보충 미확정)은 별도 확인이 필요합니다."
      : linkedMakeupReviewCount > 0
        ? "보강 자체는 시간표에 반영되었지만 연결된 대강이 반영 보류(집계 제외)되어 회복할 결손이 확정되지 않았습니다. 확정된 결손 보충으로 보지 말고 시수를 확인하세요."
        : "날짜가 지난 건은 당시 반영 기록 또는 판정 기록 부재로 미반영으로 단정하지 않고 통계 집계에 포함했습니다. 실제 실시 여부를 확인하세요.";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {hasHoldIndexError && (
        <AlertBox
          tone="red"
          title="시간표 반영 보류 확인 오류"
          items={[
            {
              badge: "보류 판정 실패",
              tone: "red",
              message: holdIndexError,
            },
          ]}
        />
      )}

      {summaryAlerts.length > 0 && (
        <AlertBox tone="amber" title={summaryAlertTitle} items={summaryAlerts} />
      )}

      {heldItems.length > 0 && (
        <FoldCard
          defaultOpen
          title="통계 집계 제외 · 반영 보류 목록 (시간표 미반영)"
          subtitle="승인 기록은 보존되지만 현재·판정 기록 유지·한쪽 경과·행사 등으로 실제 주차 시간표에 반영되지 못해 이번 기간 실적·교원별 정산·월별 추이에서 제외된 건입니다."
          badge={`보류 제외 ${totalHeldChanges}건`}
        >
          <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #fecaca", borderRadius: 8 }}>
            <table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>유형 · 일자 · 학급</th>
                  <th>신청 내용 (집계 제외)</th>
                  <th>보류 사유</th>
                  <th>집계 상태</th>
                </tr>
              </thead>
              <tbody>
                {heldItems.map((item) => (
                  <tr key={item.id} style={{ background: "#fff5f5", color: "#475569" }}>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <div style={{ marginBottom: 2 }}>
                        <span className="badge badge-gray">{item.typeLabel}</span>
                      </div>
                      <b>{item.dateLabel}</b> · {item.slotLabel}
                    </td>
                    <td>
                      <div style={{ textDecoration: "line-through", color: "#64748b" }}>
                        {formatReportChangeDetail(item.request, teachersMap)}
                      </div>
                      <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                        <AlertTriangle size={11} />
                        확정 수업변경 · 결보강 · 교원별 실적 · 월별 추이 제외
                      </div>
                    </td>
                    <td style={{ fontSize: 12, color: "#991b1b", maxWidth: 300 }}>
                      {item.reason || "실제 주차 시간표에 반영되지 못해 통계 실적에서 제외되었습니다."}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <span className="badge badge-red">반영 보류 (집계 제외)</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FoldCard>
      )}

      {reviewItems.length > 0 && (
        <FoldCard
          defaultOpen
          title={reviewTitle}
          subtitle={reviewSubtitle}
          badge={`확인 필요 ${reviewCount}건`}
        >
          <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #fde68a", borderRadius: 8 }}>
            <table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>유형 · 일자 · 학급</th>
                  <th>신청 내용 (집계 유지)</th>
                  <th>확인 안내</th>
                  <th>집계 상태</th>
                </tr>
              </thead>
              <tbody>
                {reviewItems.map((item) => (
                  <tr key={item.id} style={{ background: "#fffbeb", color: "#334155" }}>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <div style={{ marginBottom: 2 }}>
                        <span className="badge badge-blue">{item.typeLabel}</span>
                      </div>
                      <b>{item.dateLabel}</b> · {item.slotLabel}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, color: "#0f172a" }}>
                        {item.request ? formatReportChangeDetail(item.request, teachersMap) : `요청 ID: ${item.id}`}
                      </div>
                      <div style={{ fontSize: 11, color: "#92400e", marginTop: 2 }}>
                        {item.isLinkedMakeupReview
                          ? "연결 대강 반영 보류 · 확정된 결손 보충 아님 · 시수 확정 전 확인 필요"
                          : "당시 반영 기록 또는 판정 기록 부재 · 미반영 단정 안 함 · 실적 집계 유지"}
                      </div>
                    </td>
                    <td style={{ fontSize: 12, color: "#92400e", maxWidth: 300 }}>
                      {item.reason || "날짜가 지난 건이라 현재 시간표 기준 판정입니다. 당시 실제 실시 여부를 확인하세요."}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <span className="badge badge-amber">
                        {item.isLinkedMakeupReview
                          ? "결손 보충 미확정 (확인 필요)"
                          : "실시 확인 필요 (집계 유지)"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FoldCard>
      )}
    </div>
  );
}
