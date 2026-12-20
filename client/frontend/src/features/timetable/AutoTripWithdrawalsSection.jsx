import React, { useMemo, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import { AlertBox } from "../../components/ui/SmartVisualKit";
import AutoTripReissueModal from "./AutoTripReissueModal";
import { resolveActiveAutoTripTarget } from "./autoTripReviewUtils";
import {
  AUTO_TRIP_WITHDRAWAL_FILTER,
  filterAutoTripWithdrawals,
} from "./autoTripWithdrawalUtils";

const FILTER_STYLE = {
  [AUTO_TRIP_WITHDRAWAL_FILTER.ALL]: { border: "#94a3b8", bg: "#f1f5f9", color: "#0f172a" },
  [AUTO_TRIP_WITHDRAWAL_FILTER.PENDING]: { border: "#3b5bdb", bg: "#edf2ff", color: "#364fc7" },
  [AUTO_TRIP_WITHDRAWAL_FILTER.REISSUED]: { border: "#2f9e44", bg: "#ebfbee", color: "#2b8a3e" },
};

// AutoTripWithdrawalsSection은 철회된 자동 출장 대기 건 목록(GET /api/timetable/auto-trip-withdrawals)과
// 재발행 모달 연결을 제공합니다.
export default function AutoTripWithdrawalsSection({
  items = [],
  summary = { total: 0, pending: 0, reissued: 0 },
  loading = false,
  loadedOnce = false,
  error = "",
  serverUrl = "",
  user = null,
  isAdmin = false,
  onReload,
  onReissued,
  onConflictRefresh,
  onNotify,
}) {
  const [statusFilter, setStatusFilter] = useState(AUTO_TRIP_WITHDRAWAL_FILTER.ALL);
  const [selectedTargetState, setSelectedTargetState] = useState(null);

  const filteredItems = useMemo(
    () => filterAutoTripWithdrawals(items, statusFilter),
    [items, statusFilter]
  );
  const resolvedSelectedTarget = useMemo(
    () => resolveActiveAutoTripTarget(selectedTargetState, items, { loadedOnce, loading }),
    [selectedTargetState, items, loadedOnce, loading]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* 건수 요약은 필터 버튼 줄 한 곳에만 표시합니다. */}
      <div
        role="group"
        aria-label="철회 기록 상태 필터"
        style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
      >
        {[
          { key: AUTO_TRIP_WITHDRAWAL_FILTER.ALL, label: "전체", count: summary.total },
          { key: AUTO_TRIP_WITHDRAWAL_FILTER.PENDING, label: "재발행 가능", count: summary.pending },
          { key: AUTO_TRIP_WITHDRAWAL_FILTER.REISSUED, label: "✓ 재발행 완료", count: summary.reissued },
        ].map((tab) => {
          const active = statusFilter === tab.key;
          const styleTone = FILTER_STYLE[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              className="btn btn-sm"
              aria-pressed={active}
              onClick={() => setStatusFilter(tab.key)}
              style={{
                fontVariantNumeric: "tabular-nums",
                fontWeight: active ? 700 : 500,
                borderColor: active ? styleTone.border : "#cbd5e1",
                background: active ? styleTone.bg : "#ffffff",
                color: active ? styleTone.color : "#334155",
              }}
            >
              <span>{tab.label}</span>
              <span style={{ marginLeft: 4, fontWeight: 800 }}>{tab.count}건</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <AlertBox
            tone="red"
            title="철회 목록 조회 실패"
            items={[{ badge: "조회 오류", tone: "red", message: error }]}
          />
          <div>
            <button type="button" className="btn btn-sm" disabled={loading} onClick={() => onReload?.(true)}>
              <RefreshCw size={12} aria-hidden="true" /> 다시 시도
            </button>
          </div>
        </div>
      )}

      {!error && loading && !loadedOnce && (
        <div
          role="status"
          aria-live="polite"
          style={{
            fontSize: 12.5,
            color: "#475569",
            padding: "10px 12px",
            borderRadius: 8,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
          }}
        >
          철회된 자동 출장 대강 목록을 불러오는 중입니다...
        </div>
      )}

      {!error && loadedOnce && summary.total === 0 && (
        <div
          role="status"
          style={{
            fontSize: 12.5,
            color: "#475569",
            padding: "10px 12px",
            borderRadius: 8,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            lineHeight: 1.5,
          }}
        >
          <div style={{ fontWeight: 700, color: "#0f172a" }}>철회된 자동 출장 대강 기록이 없습니다.</div>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            출장 교사 또는 일과계가 자동 생성된 출장 대강 대기 건을 철회하면 이곳에 기록되며, 행사 제목 수정 등으로 다시 자동 생성되지 않습니다.
          </div>
        </div>
      )}

      {!error && summary.total > 0 && (
        <>
          {filteredItems.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b", padding: "6px 2px" }}>
              선택한 상태에 해당하는 철회 기록이 없습니다.
            </div>
          ) : (
            <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
              <table className="table" style={{ margin: 0 }} aria-label="철회된 자동 출장 대강 목록">
                <thead>
                  <tr>
                    <th scope="col">날짜 · 학급 · 교시</th>
                    <th scope="col">출장 교사 · 원본</th>
                    <th scope="col">철회 정보</th>
                    <th scope="col">재발행 상태</th>
                    <th scope="col" style={{ width: 108 }}>처리</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((item) => {
                    const slotParts = [];
                    if (item.className) slotParts.push(`${item.className}반`);
                    if (item.period > 0) slotParts.push(`${item.period}교시`);
                    const slotLabel = slotParts.join(" ") || "칸 정보 없음";

                    return (
                      <tr
                        key={item.key}
                        style={{ background: item.isReissued ? "#f8fafc" : item.isPastDate ? "#fff5f5" : "#ffffff" }}
                      >
                        <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <b>{item.date || "-"}</b>
                            {!item.isReissued && item.isPastDate && (
                              <span className="badge badge-red" style={{ fontSize: 10.5 }}>지난 날짜</span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: "#334155", marginTop: 2 }}>
                            {slotLabel}{item.subject ? ` · ${item.subject}` : ""}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: 12.5, color: "#0f172a" }}>
                            <b>{item.tripTeacherName}</b>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                            <span className={`badge ${item.kindMeta.badgeClass}`}>{item.kindMeta.label}</span>
                            {item.origin.sourceId && (
                              <span style={{ fontSize: 11, color: "#64748b" }}>원본: {item.origin.sourceId}</span>
                            )}
                          </div>
                        </td>
                        <td style={{ fontVariantNumeric: "tabular-nums" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                            <span className={`badge ${item.byAdmin ? "badge-amber" : "badge-gray"}`}>
                              {item.byAdmin ? "일과계 철회" : "교사 철회"}
                            </span>
                            <span style={{ fontSize: 12, color: "#0f172a", fontWeight: 600 }}>{item.withdrawnBy}</span>
                          </div>
                          <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                            {item.withdrawnAtLabel}
                          </div>
                        </td>
                        <td style={{ fontVariantNumeric: "tabular-nums" }}>
                          {item.isReissued ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "flex-start" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                                <span className="badge badge-green">✓ 재발행 완료</span>
                                {item.reissuePastConfirmed && (
                                  <span className="badge badge-amber" style={{ fontSize: 10.5 }}>
                                    사후 등록 확인
                                  </span>
                                )}
                              </div>
                              {item.reissuedRequestId && (
                                <span style={{ fontSize: 11, color: "#334155" }}>새 요청: {item.reissuedRequestId}</span>
                              )}
                              {item.reissueReason && (
                                <span style={{ fontSize: 11.5, color: "#475569" }}>사유: {item.reissueReason}</span>
                              )}
                              <span style={{ fontSize: 11, color: "#64748b" }}>
                                {item.reissuedBy ? `${item.reissuedBy} · ` : ""}{item.reissuedAtLabel}
                              </span>
                            </div>
                          ) : (
                            <span className="badge badge-blue">미재발행 (자동 재생성 차단)</span>
                          )}
                        </td>
                        <td>
                          {item.isReissued ? (
                            <span style={{ fontSize: 11.5, color: "#64748b" }}>완료됨</span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={!isAdmin}
                              onClick={() =>
                                setSelectedTargetState({ requestId: item.requestId, fallbackItem: item })
                              }
                            >
                              <RotateCcw size={12} aria-hidden="true" /> 재발행
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <AutoTripReissueModal
        open={Boolean(selectedTargetState)}
        onOpenChange={(next) => { if (!next) setSelectedTargetState(null); }}
        item={resolvedSelectedTarget.item}
        itemMissing={resolvedSelectedTarget.isMissing}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        onReissued={onReissued}
        onConflictRefresh={onConflictRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}
