import React, { useMemo, useState } from "react";
import { CheckSquare, PlusCircle } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { getRequestParticipants } from "../../components/ui/PartnerAgreementBanner";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import SubstitutionCreditSelector from "./SubstitutionCreditSelector";
import SubstitutionCreditListCard from "./SubstitutionCreditListCard";
import MakeupReplaceRequestCard from "./MakeupReplaceRequestCard";
import ApprovedMakeupReplaceListCard from "./ApprovedMakeupReplaceListCard";
import MakeupNotHeldListCard from "./MakeupNotHeldListCard";
import StagingAgreementQueueCard from "./StagingAgreementQueueCard";
import NeisHelperCard from "./NeisHelperCard";
import LedgerOverlayHoldsSection from "./LedgerOverlayHoldsSection";
import {
  buildHeldMakeupIdSet,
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
import {
  AGREEMENT_FLOW_HELP_TEXT,
  AGREEMENT_MEMO_HELPER,
  AGREEMENT_MEMO_PLACEHOLDER,
  buildAgreementRespondPayload,
  buildManualTimetableRequestPayload,
  getManualRequestAgreementState,
} from "./agreementUiUtils";
import {
  autoSameSubjectSubstitution,
  CREDIT_MODE_DEFAULT,
  CREDIT_STAGE_APPROVAL,
  getDefaultSubstitutionCredit,
  validateSubstitutionCreditInput,
} from "./substitutionCreditUtils";

// TimetableRequestAndNEISPanel은 수동 결보강 신청(기본값: 상대 동의 대기),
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
  heldMakeupIds = [],
  heldSubstitutionIds = [],
  heldLinkedMakeupIds = [],
  overlayHolds = [],
  teachersMap,
  teachers = [],
  partnerTeachers,
  schoolConfig = null,
  reqType,
  setReqType,
  sourceId,
  setSourceId,
  partnerId,
  setPartnerId,
  reason,
  setReason,
  changeScope,
  setChangeScope,
  selectedWeekStart,
  onOpenApproval,
  onRespondAgreement,
  onRefresh,
  onNotify,
}) {
  const [agreementNote, setAgreementNote] = useState("");
  const [instantApply, setInstantApply] = useState(false);
  const [creditMode, setCreditMode] = useState(CREDIT_MODE_DEFAULT);
  const [creditReason, setCreditReason] = useState("");
  const [targetDate, setTargetDate] = useState(() => selectedWeekStart || new Date().toISOString().slice(0, 10));
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [formTab, setFormTab] = useState("manual");

  const effectiveScope = isLocked ? "DATE_ONLY" : changeScope;
  const effectiveTargetDate = effectiveScope === "DATE_ONLY" ? targetDate || selectedWeekStart || new Date().toISOString().slice(0, 10) : "";
  const selectedSrcCell = (cells || []).find((c) => c.id === sourceId) || cells?.[0];
  const isInstantSub = Boolean(isAdmin && instantApply && reqType === "SUBSTITUTE" && partnerId && selectedSrcCell);
  const crossSubjectSubCredit = Boolean(schoolConfig?.crossSubjectSubCredit);
  const instantSubPreviewReq = isInstantSub
    ? { requestType: reqType, partnerId, sourceCell: selectedSrcCell, targetCell: { ...selectedSrcCell, teacherId: partnerId } }
    : null;
  const instantSubSameSubject = isInstantSub ? autoSameSubjectSubstitution(instantSubPreviewReq, teachersMap) : true;
  const instantSubDefaultCredited = isInstantSub ? getDefaultSubstitutionCredit(instantSubPreviewReq, teachersMap, crossSubjectSubCredit) : true;
  const instantCreditValidation = isInstantSub
    ? validateSubstitutionCreditInput({ mode: creditMode, reason: creditReason, defaultCredited: instantSubDefaultCredited, stage: CREDIT_STAGE_APPROVAL })
    : { valid: true };

  const manualAgreeState = getManualRequestAgreementState({
    isAdmin,
    instantApply,
    requesterId: user?.id,
    partnerId,
  });

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    const src = selectedSrcCell;
    if (!src || !partnerId) return;
    if (isInstantSub && !instantCreditValidation.valid) return;
    const instant = Boolean(isAdmin && instantApply);
    try {
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify(
          buildManualTimetableRequestPayload({
            reqType,
            scope: effectiveScope,
            targetDate: effectiveTargetDate,
            user,
            partnerId,
            partnerName: teachersMap[partnerId]?.name || partnerId,
            agreementNote,
            sourceCell: src,
            reason,
            isAdmin,
            instantApply,
            isInstantSub,
            creditMode,
            creditReason,
          })
        ),
      });
      onNotify(
        instant ? "시간표 즉시 반영 완료" : "수업 변경 신청 완료",
        instant
          ? "일과계 즉시 반영으로 처리되었습니다."
          : "상대 교사 동의 대기 상태로 등록되었습니다. 상대 교사 화면에 동의 알림이 표시됩니다."
      );
      setAgreementNote("");
      setCreditMode(CREDIT_MODE_DEFAULT);
      setCreditReason("");
      onRefresh();
    } catch (err) {
      onNotify("신청 실패", toFriendlyApiError(err, "수업 변경 신청을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요."), true);
    }
  };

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
                  aria-selected={formTab === "manual"}
                  className={`segmented-btn ${formTab === "manual" ? "active" : ""}`}
                  onClick={() => setFormTab("manual")}
                >
                  수업 교환 · 대강 신청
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
                  aria-selected={formTab === "makeup_replace"}
                  className={`segmented-btn ${formTab === "makeup_replace" ? "active" : ""}`}
                  onClick={() => setFormTab("makeup_replace")}
                >
                  수업 대체형 보강 신청
                  {heldReplaceCount > 0 && (
                    <span className="badge badge-red" style={{ marginLeft: 5, fontVariantNumeric: "tabular-nums" }}>
                      보류 {heldReplaceCount}
                    </span>
                  )}
                </button>
              </div>
              {isAdmin && onOpenApproval && (
                <button type="button" className="btn btn-sm btn-primary" onClick={onOpenApproval}>
                  <CheckSquare size={13} /> 대기열 비교 승인 ({stagingToConfirm.length}건)
                </button>
              )}
            </div>

            {formTab === "makeup_replace" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <MakeupReplaceRequestCard
                  serverUrl={serverUrl}
                  user={user}
                  isAdmin={isAdmin}
                  cells={cells}
                  teachers={teachers.length > 0 ? teachers : partnerTeachers}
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
                  teachers={teachers.length > 0 ? teachers : partnerTeachers}
                  teachersMap={teachersMap}
                  onRefresh={onRefresh}
                  onNotify={onNotify}
                />
              </div>
            ) : (
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                  <h3 style={{ margin: 0, fontSize: 15 }}>수업 교환 / 결보강 수동 신청 (기본: 상대 동의 대기)</h3>
                </div>
            <form onSubmit={handleManualSubmit} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: "#1d4ed8" }}>
                  <input type="radio" checked={effectiveScope === "DATE_ONLY"} onChange={() => setChangeScope("DATE_ONLY")} />
                  일회성 (해당 주·일자만)
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: isLocked ? "#94a3b8" : "#b91c1c" }}>
                  <input type="radio" disabled={isLocked} checked={effectiveScope === ""} onChange={() => setChangeScope("")} />
                  정규 시간표 영구 수정 {isLocked ? "(잠금됨)" : ""}
                </label>
                {effectiveScope === "DATE_ONLY" && (
                  <input className="input" type="date" style={{ width: 145 }} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
                )}
              </div>

              <div className="grid-2">
                <select className="select" value={reqType} onChange={(e) => setReqType(e.target.value)}>
                  <option value="SWAP">수업 맞교환</option>
                  <option value="SUBSTITUTE">결보강 신청</option>
                </select>
                <select className="select" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                  {(cells || []).map((c) => (
                    <option key={c.id} value={c.id}>{c.className} {["", "월", "화", "수", "목", "금"][c.dayOfWeek] || c.dayOfWeek}요일 {c.period}교시 ({c.subject})</option>
                  ))}
                </select>
              </div>
              <div className="grid-2">
                <select className="select" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                  {partnerTeachers.length === 0 ? (
                    <option value="">선택 가능한 교사 없음</option>
                  ) : (
                    partnerTeachers.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.subject})</option>)
                  )}
                </select>
                <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="신청 사유" />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
                  <span className={`badge badge-${manualAgreeState.tone}`}>{manualAgreeState.badge}</span>
                  <span style={{ color: "#334155", fontWeight: 600 }}>{manualAgreeState.summary}</span>
                  <HelpTip label="동의 절차 안내" text={AGREEMENT_FLOW_HELP_TEXT} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span className="badge badge-gray">참고 메모</span>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>{AGREEMENT_MEMO_HELPER}</span>
                  </div>
                  <input
                    className="input"
                    value={agreementNote}
                    onChange={(e) => setAgreementNote(e.target.value)}
                    placeholder={AGREEMENT_MEMO_PLACEHOLDER}
                  />
                </div>
              </div>

              {isInstantSub && (
                <SubstitutionCreditSelector
                  stage={CREDIT_STAGE_APPROVAL}
                  sameSubject={instantSubSameSubject}
                  defaultCredited={instantSubDefaultCredited}
                  crossSubjectSubCredit={crossSubjectSubCredit}
                  mode={creditMode}
                  reason={creditReason}
                  onChangeMode={setCreditMode}
                  onChangeReason={setCreditReason}
                />
              )}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <button type="submit" className="btn btn-primary" disabled={!cells?.length || (isInstantSub && !instantCreditValidation.valid)}>
                  <PlusCircle size={15} /> {isAdmin && instantApply ? "즉시 반영 등록" : "대기열 등록 요청"}
                </button>
                {isAdmin && (
                  <label style={{ fontSize: 12, fontWeight: 700, color: "#087f5b", display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <input type="checkbox" checked={instantApply} onChange={(e) => setInstantApply(e.target.checked)} />
                    일과계 즉시 반영 (승인 대기 생략)
                  </label>
                )}
              </div>
            </form>
          </div>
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
        teachers={teachers.length > 0 ? teachers : partnerTeachers}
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
