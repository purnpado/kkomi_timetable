import React, { useMemo, useState } from "react";
import { Check, CheckSquare, Handshake, PlusCircle, Trash2, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { getRequestParticipants, isRequestAllParticipantsAgreed } from "../../components/ui/PartnerAgreementBanner";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import SubstitutionCreditSelector from "./SubstitutionCreditSelector";
import SubstitutionCreditListCard from "./SubstitutionCreditListCard";
import MakeupReplaceRequestCard from "./MakeupReplaceRequestCard";
import ApprovedMakeupReplaceListCard from "./ApprovedMakeupReplaceListCard";
import MakeupNotHeldListCard from "./MakeupNotHeldListCard";
import NeisHelperCard from "./NeisHelperCard";
import {
  buildHeldMakeupIdSet,
  formatMakeupReplaceSummary,
  isHeldMakeupRequest,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";
import {
  getRescheduleNextSummary,
  getRescheduleOriginalSummary,
  isRescheduleMakeupRequest,
} from "./makeupRescheduleUtils";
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
  const [partnerAgreed, setPartnerAgreed] = useState(false);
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

  const handleManualSubmit = async (e) => {
    e.preventDefault();
    const src = selectedSrcCell;
    if (!src || !partnerId) return;
    if (isInstantSub && !instantCreditValidation.valid) return;
    const instant = Boolean(isAdmin && instantApply);
    try {
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify({
          requestType: reqType,
          scope: effectiveScope,
          sourceDate: effectiveTargetDate,
          targetDate: effectiveTargetDate,
          requesterId: user.id,
          requesterName: user.name,
          partnerId,
          partnerName: teachersMap[partnerId]?.name || partnerId,
          partnerAgreed: instant ? true : partnerAgreed,
          agreementNote: agreementNote.trim(),
          autoApprove: instant,
          sourceCell: src,
          targetCell: { ...src, teacherId: partnerId },
          reason,
          ...(isInstantSub ? { creditMode, creditReason: creditReason.trim() } : {}),
        }),
      });
      onNotify(
        instant ? "시간표 즉시 반영 완료" : "수업 변경 신청 완료",
        instant
          ? "일과계 즉시 반영으로 처리되었습니다."
          : partnerAgreed
            ? "담당교사의 승인 대기열로 전달되었습니다."
            : "상대 교사 동의 대기 상태로 등록되었습니다. 상대 교사 화면에 원클릭 동의 배너가 표시됩니다."
      );
      setAgreementNote("");
      setPartnerAgreed(false);
      setCreditMode(CREDIT_MODE_DEFAULT);
      setCreditReason("");
      onRefresh();
    } catch (err) {
      onNotify("신청 실패", err.message, true);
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
        body: JSON.stringify({
          requestId: reqItem.id,
          agreed: agreedVal,
          decline,
          note: decline ? `${user.name} 요청 거절` : `${user.name} ${agreedVal ? "사전 합의 동의" : "동의 보류"}`,
        }),
      });
      onNotify(
        decline ? "수업교환 요청 거절" : "사전 합의 상태 변경",
        decline ? "요청이 거절(반려) 처리되었습니다." : agreedVal ? "상대 교사 합의 동의가 기록되었습니다." : "합의 동의가 취소되었습니다."
      );
      onRefresh();
    } catch (err) {
      onNotify("합의 처리 실패", err.message, true);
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
      onNotify("신청 취소 실패", err.message, true);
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

  const neisCard = (
    <NeisHelperCard
      approvedList={approvedList}
      requests={requests}
      heldMakeupIds={heldMakeupIds}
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

              <div className="grid-2">
                <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input type="checkbox" checked={partnerAgreed} onChange={(e) => setPartnerAgreed(e.target.checked)} />
                  구두 사전 합의 완료 (미체크 시 상대 교사에게 동의 요청 발송)
                </label>
                <input className="input" value={agreementNote} onChange={(e) => setAgreementNote(e.target.value)} placeholder="합의 메모 (선택, 예: 쉬는 시간 구두 합의)" />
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

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0, fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}>
            <Handshake size={15} color="#3b5bdb" /> 대기 중인 수업 변경 · 참여 교사 동의 현황 ({stagingToConfirm.length}건)
          </h3>
        </div>
        {stagingToConfirm.length === 0 ? (
          <div style={{ fontSize: 13, color: "#64748b" }}>현재 승인 대기 중인 수업교환·결보강 요청이 없습니다.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {stagingToConfirm.map((r) => {
              const participants = getRequestParticipants(r, teachersMap);
              const allAgreed = isRequestAllParticipantsAgreed(r, participants);
              const myParticipant = participants.find((p) => p.id === user.id);
              const canAct = Boolean(isAdmin || myParticipant);
              const canCancel = Boolean(isAdmin || r.requesterId === user.id);
              const isMakeupReplace = isMakeupReplaceRequest(r);
              const isReschedule = isRescheduleMakeupRequest(r);
              const mrInfo = isMakeupReplace ? formatMakeupReplaceSummary(r, teachersMap) : null;
              const rsOrig = isReschedule ? getRescheduleOriginalSummary(r, requests, teachersMap) : null;
              const rsNext = isReschedule ? getRescheduleNextSummary(r, teachersMap) : null;
              return (
                <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, padding: "8px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span className={`badge ${r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? "badge-blue" : "badge-amber"}`}>
                        {r.scope === "DATE_ONLY" || r.requestType === "CROSS_WEEK_SWAP" ? `일회성(${r.targetDate || "해당 주"})` : "정규"}
                      </span>
                      {(r.chainSteps || []).length >= 2 && (
                        <span className="badge badge-amber">{r.chainSteps.length}단계 연쇄</span>
                      )}
                      {isReschedule && (
                        <>
                          <span className="badge badge-blue">보강 재편성</span>
                          <span className="badge badge-amber">기존 보강 유지 중</span>
                        </>
                      )}
                      {isMakeupReplace && (
                        <>
                          <span className="badge badge-blue">수업 대체 보강</span>
                          <span className="badge badge-amber">여유 수동확인 필요</span>
                        </>
                      )}
                      {isReschedule ? (
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>
                          기존 {rsOrig.date || "-"} {rsOrig.period}교시({rsOrig.makeupTeacherNames}) → <b>새 {rsNext.date || "-"} {rsNext.period}교시 {rsNext.className}반 {rsNext.subject}</b>({rsNext.makeupTeacherNames})
                          {rsNext.isReplace ? ` · 원수업 ${rsNext.donorSubject}(${rsNext.donorTeacherNames}) 대체` : ""}
                        </span>
                      ) : isMakeupReplace ? (
                        <span>
                          <b>{mrInfo.className}반 {mrInfo.period}교시</b>{" "}
                          원수업 {mrInfo.donorSubject}({mrInfo.donorTeacherNames}) → <b>보강 {mrInfo.makeupSubject}({mrInfo.makeupTeacherNames})</b>
                        </span>
                      ) : (
                        <>
                          <b>{r.requesterName}</b> ↔ <b>{r.partnerName}</b> ({r.sourceCell?.className} {r.sourceCell?.period}교시 {r.sourceCell?.subject})
                        </>
                      )}
                      <span style={{ color: "#64748b" }}>{r.agreementNote || r.reason}</span>
                    </div>
                    {participants.length > 0 && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                        {participants.map((p) => (
                          <span key={p.id} className={`badge ${p.agreed ? "badge-green" : "badge-red"}`}>
                            {p.name}: {p.agreed ? "동의 완료" : "동의 대기"}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className={`badge ${allAgreed ? "badge-green" : "badge-red"}`}>
                      {allAgreed ? "전원 합의 완료" : "동의 대기 중"}
                    </span>
                    {canAct && myParticipant && !myParticipant.agreed && (
                      <>
                        <button type="button" className="btn btn-sm btn-green" onClick={() => handleAgreeAction(r, true, false)}>
                          <Check size={12} /> 동의
                        </button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => handleAgreeAction(r, false, true)}>
                          <X size={12} /> 거절
                        </button>
                      </>
                    )}
                    {canAct && (!myParticipant || myParticipant.agreed) && (
                      <button type="button" className="btn btn-sm" onClick={() => handleAgreeAction(r, !allAgreed, false)}>
                        <Check size={12} /> {allAgreed ? "합의 취소" : "전원 동의 확인"}
                      </button>
                    )}
                    {canCancel && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setCancelTarget(r)}>
                        <Trash2 size={12} /> 신청 취소
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <SubstitutionCreditListCard
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        requests={requests}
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
