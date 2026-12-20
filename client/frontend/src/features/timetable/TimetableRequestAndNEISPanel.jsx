import React, { useEffect, useMemo, useState } from "react";
import { CheckSquare, Compass } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { getRequestParticipants } from "../../components/ui/PartnerAgreementBanner";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import SubstitutionRequestCard from "./SubstitutionRequestCard";
import EmptyPeriodMakeupCard from "./EmptyPeriodMakeupCard";
import SubstitutionCreditListCard from "./SubstitutionCreditListCard";
import MakeupReplaceRequestCard from "./MakeupReplaceRequestCard";
import ApprovedMakeupReplaceListCard from "./ApprovedMakeupReplaceListCard";
import MakeupNotHeldListCard from "./MakeupNotHeldListCard";
import StagingAgreementQueueCard from "./StagingAgreementQueueCard";
import AutoTripReviewListCard from "./AutoTripReviewListCard";
import NeisHelperCard from "./NeisHelperCard";
import LedgerOverlayHoldsSection from "./LedgerOverlayHoldsSection";
import {
  buildHeldMakeupIdSet,
  formatEmptyMakeupSummary,
  formatMakeupReplaceSummary,
  isEmptyPeriodMakeupRequest,
  isHeldMakeupRequest,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";
import {
  buildOverlayHoldMap,
  filterVisibleOverlayHoldItems,
  resolveHeldLinkedMakeupItems,
  resolveOverlayHoldItems,
} from "./overlayHoldUtils";
import { isRescheduleMakeupRequest } from "./makeupRescheduleUtils";
import { buildAgreementRespondPayload } from "./agreementUiUtils";

const ALLOWED_FORM_TABS = new Set(["substitute", "makeup_empty", "makeup_replace"]);

// TimetableRequestAndNEISPanel은 대강·빈 교시 보강·수업 대체 보강 신청,
// 참여 교사별 다자 동의/거절 확인 및 나이스(NEIS) 입력 도우미를 제공합니다.
export default function TimetableRequestAndNEISPanel({
  mode = "all",
  serverUrl,
  user,
  isAdmin,
  isLocked = false,
  cells,
  requests,
  approvedList,
  events = [],
  heldMakeupIds = [],
  heldSubstitutionIds = [],
  heldLinkedMakeupIds = [],
  overlayHolds = [],
  resolvedSubstitutionIds = [],
  teachersMap,
  teachers = [],
  partnerTeachers,
  bellSchedule = [],
  schoolConfig = null,
  sourceId,
  setSourceId,
  partnerId,
  setPartnerId,
  reason,
  setReason,
  changeScope,
  setChangeScope,
  selectedWeekStart,
  requestedFormTab = "",
  onOpenSwapExplorer,
  onOpenApproval,
  onRespondAgreement,
  onRefresh,
  onNotify,
}) {
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [formTab, setFormTab] = useState(ALLOWED_FORM_TABS.has(requestedFormTab) ? requestedFormTab : "substitute");

  useEffect(() => {
    if (requestedFormTab && ALLOWED_FORM_TABS.has(requestedFormTab)) {
      setFormTab(requestedFormTab);
    }
  }, [requestedFormTab]);

  const handleAgreeAction = async (reqItem, agreedVal, decline = false) => {
    if (onRespondAgreement) {
      await onRespondAgreement(reqItem, agreedVal, decline);
      return;
    }
    try {
      await apiFetch(serverUrl, "/api/timetable/requests/agree", user.id, {
        method: "POST",
        body: JSON.stringify(
          buildAgreementRespondPayload({
            requestId: reqItem.id,
            userName: user.name,
            agreed: agreedVal,
            decline,
          })
        ),
      });
      onNotify(
        decline ? "수업교환 요청 거절" : agreedVal ? "수업교환 동의 완료" : "내 동의 취소 완료",
        decline ? "요청이 거절(반려) 처리되었습니다." : agreedVal ? "상대 교사 직접 동의가 기록되었습니다." : "내 동의가 취소되어 동의 대기 상태로 전환되었습니다."
      );
      onRefresh();
    } catch (err) {
      onNotify("합의 처리 실패", toFriendlyApiError(err, "동의 처리에 실패했습니다. 잠시 후 다시 시도해 주세요."), true);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await apiFetch(serverUrl, `/api/timetable/requests?id=${encodeURIComponent(cancelTarget.id)}`, user.id, {
        method: "DELETE",
      });
      onNotify("수업 변경 신청 취소", "대기 중이던 수업 변경·결보강 신청이 취소되었습니다.");
      setCancelTarget(null);
      onRefresh();
    } catch (err) {
      onNotify("신청 취소 실패", toFriendlyApiError(err, "신청을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요."), true);
    } finally {
      setCancelling(false);
    }
  };

  const stagingToConfirm = (requests || []).filter((r) => {
    if (r.status !== "STAGING") return false;
    if (isAdmin || r.requesterId === user.id || r.partnerId === user.id) return true;
    if ((r.chainSteps || []).some((st) => st.teacherId === user.id)) return true;
    return getRequestParticipants(r, teachersMap).some((p) => p.id === user.id);
  });

  const showRequestForm = mode === "all" || mode === "requests";
  const showNeis = mode === "all" || mode === "neis";
  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);
  const heldReplaceCount = useMemo(
    () => (requests || []).filter((r) => isMakeupReplaceRequest(r) && isHeldMakeupRequest(r, heldIdSet)).length,
    [requests, heldIdSet]
  );
  const overlayHoldMap = useMemo(
    () => buildOverlayHoldMap(overlayHolds, heldSubstitutionIds),
    [overlayHolds, heldSubstitutionIds]
  );
  const visibleOverlayHoldItems = useMemo(() => {
    const resolved = resolveOverlayHoldItems(overlayHolds, heldSubstitutionIds, requests || []);
    return filterVisibleOverlayHoldItems(resolved, user, isAdmin);
  }, [overlayHolds, heldSubstitutionIds, requests, user, isAdmin]);
  const visibleHeldLinkedMakeupItems = useMemo(() => {
    const resolved = resolveHeldLinkedMakeupItems(heldLinkedMakeupIds, requests || [], overlayHoldMap);
    return filterVisibleOverlayHoldItems(
      resolved.map((it) => ({ ...it, hold: it.linkedHold })),
      user,
      isAdmin
    );
  }, [heldLinkedMakeupIds, requests, overlayHoldMap, user, isAdmin]);
  const visibleExcludedOverlayCount = useMemo(
    () => visibleOverlayHoldItems.filter((it) => !it.isPastReview).length,
    [visibleOverlayHoldItems]
  );
  const visibleReviewOverlayCount = useMemo(
    () => visibleOverlayHoldItems.filter((it) => it.isPastReview).length,
    [visibleOverlayHoldItems]
  );
  const resolvedTeachers = teachers.length > 0 ? teachers : partnerTeachers;

  const neisCard = (
    <NeisHelperCard
      serverUrl={serverUrl}
      user={user}
      approvedList={approvedList}
      requests={requests}
      heldMakeupIds={heldMakeupIds}
      heldSubstitutionIds={heldSubstitutionIds}
      heldLinkedMakeupIds={heldLinkedMakeupIds}
      overlayHolds={overlayHolds}
      teachersMap={teachersMap}
      onNotify={onNotify}
    />
  );

  if (mode === "neis") return neisCard;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className={showNeis ? "grid-2" : ""}>
        {showRequestForm && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <div className="segmented-control" role="tablist" aria-label="결보강 신청 유형">
                <button
                  type="button"
                  role="tab"
                  aria-selected={formTab === "substitute"}
                  className={`segmented-btn ${formTab === "substitute" ? "active" : ""}`}
                  onClick={() => setFormTab("substitute")}
                >
                  대강 신청
                  {visibleExcludedOverlayCount > 0 && (
                    <span className="badge badge-red" style={{ marginLeft: 5, fontVariantNumeric: "tabular-nums" }}>
                      보류 {visibleExcludedOverlayCount}
                    </span>
                  )}
                  {visibleReviewOverlayCount > 0 && (
                    <span className="badge badge-amber" style={{ marginLeft: 5, fontVariantNumeric: "tabular-nums" }}>
                      확인 {visibleReviewOverlayCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={formTab === "makeup_empty"}
                  className={`segmented-btn ${formTab === "makeup_empty" ? "active" : ""}`}
                  onClick={() => setFormTab("makeup_empty")}
                >
                  빈 교시 보강
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={formTab === "makeup_replace"}
                  className={`segmented-btn ${formTab === "makeup_replace" ? "active" : ""}`}
                  onClick={() => setFormTab("makeup_replace")}
                >
                  수업 대체 보강
                  {heldReplaceCount > 0 && (
                    <span className="badge badge-red" style={{ marginLeft: 5, fontVariantNumeric: "tabular-nums" }}>
                      보류 {heldReplaceCount}
                    </span>
                  )}
                </button>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {onOpenSwapExplorer && (
                  <button type="button" className="btn btn-sm" onClick={onOpenSwapExplorer}>
                    <Compass size={13} /> 수업교환 탐색
                  </button>
                )}
                {isAdmin && onOpenApproval && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={onOpenApproval}>
                    <CheckSquare size={13} /> 대기열 비교 승인 ({stagingToConfirm.length}건)
                  </button>
                )}
              </div>
            </div>

            {formTab === "makeup_replace" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <MakeupReplaceRequestCard
                  serverUrl={serverUrl}
                  user={user}
                  isAdmin={isAdmin}
                  cells={cells}
                  teachers={resolvedTeachers}
                  teachersMap={teachersMap}
                  selectedWeekStart={selectedWeekStart}
                  onRefresh={onRefresh}
                  onNotify={onNotify}
                />
                <ApprovedMakeupReplaceListCard
                  serverUrl={serverUrl}
                  user={user}
                  isAdmin={isAdmin}
                  requests={requests}
                  heldMakeupIds={heldMakeupIds}
                  heldLinkedMakeupIds={heldLinkedMakeupIds}
                  overlayHolds={overlayHolds}
                  teachers={resolvedTeachers}
                  teachersMap={teachersMap}
                  onRefresh={onRefresh}
                  onNotify={onNotify}
                />
              </div>
            ) : formTab === "makeup_empty" ? (
              <EmptyPeriodMakeupCard
                serverUrl={serverUrl}
                user={user}
                isAdmin={isAdmin}
                cells={cells}
                requests={requests}
                resolvedSubstitutionIds={resolvedSubstitutionIds}
                teachers={resolvedTeachers}
                teachersMap={teachersMap}
                bellSchedule={bellSchedule}
                schoolConfig={schoolConfig}
                selectedWeekStart={selectedWeekStart}
                onRefresh={onRefresh}
                onNotify={onNotify}
              />
            ) : (
              <SubstitutionRequestCard
                serverUrl={serverUrl}
                user={user}
                isAdmin={isAdmin}
                isLocked={isLocked}
                cells={cells}
                requests={requests}
                teachersMap={teachersMap}
                partnerTeachers={partnerTeachers}
                schoolConfig={schoolConfig}
                sourceId={sourceId}
                setSourceId={setSourceId}
                partnerId={partnerId}
                setPartnerId={setPartnerId}
                reason={reason}
                setReason={setReason}
                changeScope={changeScope}
                setChangeScope={setChangeScope}
                selectedWeekStart={selectedWeekStart}
                onRefresh={onRefresh}
                onNotify={onNotify}
              />
            )}
          </div>
        )}
        {showNeis && neisCard}
      </div>

      <StagingAgreementQueueCard
        items={stagingToConfirm}
        allRequests={requests}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        onAgreeAction={handleAgreeAction}
        onOpenApproval={onOpenApproval}
        onCancelRequest={setCancelTarget}
      />

      {isAdmin && (
        <AutoTripReviewListCard
          serverUrl={serverUrl}
          user={user}
          isAdmin={isAdmin}
          requests={requests}
          cells={cells}
          events={events}
          teachersMap={teachersMap}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      )}

      <LedgerOverlayHoldsSection
        items={visibleOverlayHoldItems}
        heldLinkedMakeupItems={visibleHeldLinkedMakeupItems}
        teachersMap={teachersMap}
      />

      <SubstitutionCreditListCard
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        requests={requests}
        heldSubstitutionIds={heldSubstitutionIds}
        overlayHolds={overlayHolds}
        teachersMap={teachersMap}
        schoolConfig={schoolConfig}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      <MakeupNotHeldListCard
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        requests={requests}
        heldMakeupIds={heldMakeupIds}
        heldLinkedMakeupIds={heldLinkedMakeupIds}
        overlayHolds={overlayHolds}
        teachers={resolvedTeachers}
        teachersMap={teachersMap}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => { if (!open && !cancelling) setCancelTarget(null); }}
        title="수업 변경 신청을 취소할까요?"
        description={cancelTarget
          ? isRescheduleMakeupRequest(cancelTarget)
            ? `${cancelTarget.targetDate || ""} ${cancelTarget.targetCell?.className || ""}반 ${cancelTarget.targetCell?.period || ""}교시 보강 재편성 대기 신청을 철회합니다. 기존 승인 보강은 그대로 유지됩니다.`
            : isEmptyPeriodMakeupRequest(cancelTarget)
              ? (() => {
                  const em = formatEmptyMakeupSummary(cancelTarget, teachersMap);
                  return `${em.date ? `${em.date} ` : ""}${em.className}반 ${em.period}교시 ${em.subject} (${em.makeupTeacherNames}) 빈 교시 보강 대기 신청을 철회합니다.`;
                })()
              : isMakeupReplaceRequest(cancelTarget)
                ? (() => {
                    const mr = formatMakeupReplaceSummary(cancelTarget, teachersMap);
                    return `${mr.date ? `${mr.date} ` : ""}${mr.className}반 ${mr.period}교시 ${mr.makeupSubject} (${mr.makeupTeacherNames}) 수업 대체 보강 대기 신청을 철회합니다.`;
                  })()
                : `${cancelTarget.requesterName} ↔ ${cancelTarget.partnerName} (${cancelTarget.sourceCell?.className || ""} ${cancelTarget.sourceCell?.period || ""}교시 ${cancelTarget.sourceCell?.subject || ""}) 대기 신청을 철회합니다.`
          : ""}
        confirmLabel={cancelling ? "취소 중..." : "신청 취소"}
        cancelLabel="닫기"
        danger
        busy={cancelling}
        onConfirm={handleConfirmCancel}
      />
    </div>
  );
}
