import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, RefreshCw, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import AutoTripCancelModal from "./AutoTripCancelModal";
import AutoTripReviewsSection from "./AutoTripReviewsSection";
import AutoTripWithdrawalsSection from "./AutoTripWithdrawalsSection";
import {
  buildAutoTripReviewAlertItems,
  filterAutoTripReviews,
  normalizeAutoTripReviews,
  resolveActiveAutoTripTarget,
  shouldFetchAutoTripReviews,
  summarizeAutoTripReviews,
} from "./autoTripReviewUtils";
import {
  normalizeAutoTripWithdrawals,
  summarizeAutoTripWithdrawals,
} from "./autoTripWithdrawalUtils";

function formatFetchError(err, fallback) {
  if (Number(err?.status || 0) === 403) {
    return "일과계 관리자 권한(403)이 없어 목록을 조회할 수 없습니다.";
  }
  return toFriendlyApiError(err, fallback);
}

// AutoTripReviewListCard는 일과계 전용으로 (1) 원본 변경된 승인 출장 대강 확인·명시 취소·지난 날짜 정정,
// (2) 철회된 자동 출장 대강 목록 및 사유 필수 재발행을 제공합니다.
export default function AutoTripReviewListCard({
  serverUrl = "",
  user = null,
  isAdmin = false,
  requests = [],
  cells = [],
  events = [],
  teachersMap = {},
  onRefresh,
  onNotify,
}) {
  const [activeTab, setActiveTab] = useState("reviews");
  const [rawReviews, setRawReviews] = useState([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [reviewsLoadedOnce, setReviewsLoadedOnce] = useState(false);
  const [reviewsError, setReviewsError] = useState("");
  const [reasonFilter, setReasonFilter] = useState("ALL");

  const [rawWithdrawals, setRawWithdrawals] = useState([]);
  const [withdrawalsLoading, setWithdrawalsLoading] = useState(false);
  const [withdrawalsLoadedOnce, setWithdrawalsLoadedOnce] = useState(false);
  const [withdrawalsError, setWithdrawalsError] = useState("");

  const [cancelTargetState, setCancelTargetState] = useState(null);
  const [lastBanner, setLastBanner] = useState(null);

  const reviewSeqRef = useRef(0);
  const withdrawalSeqRef = useRef(0);
  const onNotifyRef = useRef(onNotify);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const userId = String(user?.id || "").trim();
  const canFetch = shouldFetchAutoTripReviews({
    isAdmin,
    serverUrl,
    userId,
  });

  const loadReviews = useCallback(
    async (manual = false) => {
      if (!canFetch || !userId) return;
      const seq = ++reviewSeqRef.current;
      setReviewsLoading(true);
      setReviewsError("");
      try {
        const res = await apiFetch(serverUrl, "/api/timetable/auto-trip-reviews", userId);
        if (seq !== reviewSeqRef.current) return;
        const list = Array.isArray(res) ? res : [];
        setRawReviews(list);
        setReviewsLoadedOnce(true);
        if (manual) {
          onNotifyRef.current?.(
            "출장 대강 확인 목록 새로고침 완료",
            list.length > 0
              ? `원본 변경으로 확인이 필요한 승인 출장 대강 ${list.length}건을 불러왔습니다.`
              : "현재 확인이 필요한 승인 출장 대강이 없습니다."
          );
        }
      } catch (err) {
        if (seq !== reviewSeqRef.current) return;
        const msg = formatFetchError(
          err,
          "원본 변경 출장 대강 확인 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
        );
        setReviewsError(msg);
        setReviewsLoadedOnce(true);
        if (manual) onNotifyRef.current?.("확인 목록 조회 실패", msg, true);
      } finally {
        if (seq === reviewSeqRef.current) setReviewsLoading(false);
      }
    },
    [canFetch, serverUrl, userId]
  );

  const loadWithdrawals = useCallback(
    async (manual = false) => {
      if (!canFetch || !userId) return;
      const seq = ++withdrawalSeqRef.current;
      setWithdrawalsLoading(true);
      setWithdrawalsError("");
      try {
        const res = await apiFetch(serverUrl, "/api/timetable/auto-trip-withdrawals", userId);
        if (seq !== withdrawalSeqRef.current) return;
        const list = Array.isArray(res) ? res : [];
        setRawWithdrawals(list);
        setWithdrawalsLoadedOnce(true);
        if (manual) {
          onNotifyRef.current?.(
            "철회 기록 새로고침 완료",
            list.length > 0
              ? `철회된 자동 출장 대강 기록 ${list.length}건을 불러왔습니다.`
              : "현재 철회된 자동 출장 대강 기록이 없습니다."
          );
        }
      } catch (err) {
        if (seq !== withdrawalSeqRef.current) return;
        const msg = formatFetchError(
          err,
          "철회된 자동 출장 대강 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
        );
        setWithdrawalsError(msg);
        setWithdrawalsLoadedOnce(true);
        if (manual) onNotifyRef.current?.("철회 목록 조회 실패", msg, true);
      } finally {
        if (seq === withdrawalSeqRef.current) setWithdrawalsLoading(false);
      }
    },
    [canFetch, serverUrl, userId]
  );

  useEffect(() => {
    if (!canFetch) {
      setRawReviews([]);
      setReviewsError("");
      setReviewsLoadedOnce(false);
      setRawWithdrawals([]);
      setWithdrawalsError("");
      setWithdrawalsLoadedOnce(false);
      return;
    }
    loadReviews(false);
    loadWithdrawals(false);
  }, [canFetch, loadReviews, loadWithdrawals, requests, events]);

  const items = useMemo(
    () => normalizeAutoTripReviews(rawReviews, { requests, cells, teachersMap }),
    [rawReviews, requests, cells, teachersMap]
  );
  const summary = useMemo(() => summarizeAutoTripReviews(items), [items]);
  const filteredItems = useMemo(
    () => filterAutoTripReviews(items, reasonFilter),
    [items, reasonFilter]
  );
  const alertItems = useMemo(() => buildAutoTripReviewAlertItems(summary), [summary]);

  const withdrawalItems = useMemo(
    () => normalizeAutoTripWithdrawals(rawWithdrawals, { cells, teachersMap }),
    [rawWithdrawals, cells, teachersMap]
  );
  const withdrawalSummary = useMemo(
    () => summarizeAutoTripWithdrawals(withdrawalItems),
    [withdrawalItems]
  );
  const resolvedCancelTarget = useMemo(
    () =>
      resolveActiveAutoTripTarget(cancelTargetState, items, {
        loadedOnce: reviewsLoadedOnce,
        loading: reviewsLoading,
      }),
    [cancelTargetState, items, reviewsLoadedOnce, reviewsLoading]
  );

  const handleCancelCompleted = (res, targetItem) => {
    const warnings = Array.isArray(res?.warnings) ? res.warnings.filter(Boolean) : [];
    const pendingIds = Array.isArray(res?.pendingRelatedIds) ? res.pendingRelatedIds.filter(Boolean) : [];
    const bannerItems = [
      {
        badge: "취소 보존 (CANCELLED)",
        tone: "green",
        message: `${targetItem.date || "-"} ${targetItem.tripTeacherName} 출장 대강(${targetItem.requestId})이 취소·정정되었습니다. 관련 교사에게 알렸습니다.`,
      },
    ];
    if (pendingIds.length > 0) {
      bannerItems.push({
        badge: `같은 칸 대기 신청 ${pendingIds.length}건`,
        tone: "amber",
        message: `대기 신청(${pendingIds.join(", ")})이 같은 칸에 걸려 있습니다. 승인 전 다시 확인하세요.`,
      });
    }
    warnings.forEach((w, idx) => {
      bannerItems.push({ badge: `서버 안내 ${idx + 1}`, tone: "amber", message: w });
    });
    setLastBanner({
      tone: warnings.length > 0 || pendingIds.length > 0 ? "amber" : "green",
      title: "출장 대강 명시 취소·정정 완료",
      items: bannerItems,
    });
    onNotify?.(
      "출장 대강 명시 취소·정정 완료",
      `${targetItem.date || "-"} ${targetItem.tripTeacherName} 출장 대강이 CANCELLED로 처리되었습니다.`
    );
    loadReviews(false);
    loadWithdrawals(false);
    onRefresh?.();
  };

  const handleReissued = (newReq, withdrawalItem) => {
    const newId = String(newReq?.id || "").trim();
    setLastBanner({
      tone: "green",
      title: "자동 출장 대강 재발행 완료",
      items: [
        {
          badge: "새 대기 건 생성",
          tone: "green",
          message: `${withdrawalItem.date || "-"} ${withdrawalItem.tripTeacherName} 출장 대강이 새 요청(${newId || "대기 건"})으로 재발행되었습니다. 참여 교사 동의를 새로 확인하세요.`,
        },
      ],
    });
    onNotify?.(
      "자동 출장 대강 재발행 완료",
      `${withdrawalItem.date || "-"} 출장 대강이 새 대기 건(${newId || "신규"})으로 재발행되었습니다.`
    );
    loadReviews(false);
    loadWithdrawals(false);
    onRefresh?.();
  };

  const handleConflictRefresh = () => {
    loadReviews(false);
    loadWithdrawals(false);
    onRefresh?.();
  };

  if (!isAdmin) return null;

  const headingId = "auto-trip-review-list-heading";
  const isLoadingCurrent = activeTab === "reviews" ? reviewsLoading : withdrawalsLoading;

  return (
    <section
      className="card"
      aria-labelledby={headingId}
      aria-busy={isLoadingCurrent}
      style={{ display: "flex", flexDirection: "column", gap: 10 }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3
            id={headingId}
            style={{ margin: 0, fontSize: 14.5, display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <AlertTriangle size={15} color={summary.total > 0 ? "#d97706" : "#475569"} aria-hidden="true" />
            자동 출장 대강 확인 · 철회 재발행
          </h3>
          <span className="badge badge-gray">일과계 전용</span>
          <span className="badge badge-amber">자동 취소 안 됨</span>
          <HelpTip
            label="자동 출장 대강 관리 기준"
            text="행사·외부 시험감독이 삭제·변경돼도 이미 승인된 출장 대강은 자동으로 취소·삭제되지 않으며, 일과계가 확인 후 사유와 함께 직접 취소·정정합니다. 철회된 대기 건은 자동 재생성되지 않으며 필요 시 일과계가 사유를 남겨 새 ID로 재발행합니다."
          />
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={isLoadingCurrent || !canFetch}
          aria-label="자동 출장 대강 목록 새로고침"
          onClick={() => (activeTab === "reviews" ? loadReviews(true) : loadWithdrawals(true))}
        >
          <RefreshCw size={12} aria-hidden="true" />
          {isLoadingCurrent ? "불러오는 중..." : "새로고침"}
        </button>
      </div>

      <div className="segmented-control" role="tablist" aria-label="자동 출장 대강 관리 탭" style={{ alignSelf: "flex-start" }}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "reviews"}
          className={`segmented-btn ${activeTab === "reviews" ? "active" : ""}`}
          onClick={() => setActiveTab("reviews")}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          원본 변경 승인 건
          {summary.total > 0 && (
            <span className={`badge ${summary.doubleApplied > 0 || summary.sourceRemoved > 0 ? "badge-red" : "badge-amber"}`} style={{ marginLeft: 5 }}>
              {summary.total}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "withdrawals"}
          className={`segmented-btn ${activeTab === "withdrawals" ? "active" : ""}`}
          onClick={() => setActiveTab("withdrawals")}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          철회 · 재발행
          {withdrawalSummary.pending > 0 && (
            <span className="badge badge-blue" style={{ marginLeft: 5 }}>
              {withdrawalSummary.pending}
            </span>
          )}
        </button>
      </div>

      {lastBanner && (
        <div role="status" aria-live="polite" style={{ position: "relative" }}>
          <AlertBox tone={lastBanner.tone} title={lastBanner.title} items={lastBanner.items} />
          <button
            type="button"
            className="btn btn-sm"
            aria-label="처리 결과 안내 닫기"
            onClick={() => setLastBanner(null)}
            style={{ position: "absolute", top: 8, right: 8, padding: "2px 6px" }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      )}

      {activeTab === "withdrawals" ? (
        <AutoTripWithdrawalsSection
          items={withdrawalItems}
          summary={withdrawalSummary}
          loading={withdrawalsLoading}
          loadedOnce={withdrawalsLoadedOnce}
          error={withdrawalsError}
          serverUrl={serverUrl}
          user={user}
          isAdmin={isAdmin}
          onReload={loadWithdrawals}
          onReissued={handleReissued}
          onConflictRefresh={handleConflictRefresh}
          onNotify={onNotify}
        />
      ) : (
        <AutoTripReviewsSection
          filteredItems={filteredItems}
          summary={summary}
          alertItems={alertItems}
          reasonFilter={reasonFilter}
          onChangeReasonFilter={setReasonFilter}
          loading={reviewsLoading}
          loadedOnce={reviewsLoadedOnce}
          error={reviewsError}
          onReload={loadReviews}
          onSelectCancel={(item) =>
            setCancelTargetState(item ? { requestId: item.requestId, fallbackItem: item } : null)
          }
        />
      )}

      <AutoTripCancelModal
        open={Boolean(cancelTargetState)}
        onOpenChange={(next) => { if (!next) setCancelTargetState(null); }}
        item={resolvedCancelTarget.item}
        itemMissing={resolvedCancelTarget.isMissing}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        onCompleted={handleCancelCompleted}
        onConflictRefresh={handleConflictRefresh}
        onNotify={onNotify}
      />
    </section>
  );
}
