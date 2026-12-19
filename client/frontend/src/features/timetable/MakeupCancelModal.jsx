import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Ban, History, Link2, Lock } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { formatMakeupReplaceSummary, isHeldMakeupRequest, isMakeupReplaceRequest } from "./makeupReplaceUtils";
import { countReasonChars, getLocalTodayISO } from "./makeupNotHeldUtils";
import {
  buildMakeupCancelPayload,
  canCancelApprovedMakeup,
  CANCEL_REASON_CHIPS,
  createInitialMakeupCancelFormState,
  findLinkedSubstitutionRequest,
  formatLinkedSubstitutionBrief,
  formatMakeupCancelError,
  isCancelledMakeupRequest,
  MAX_CANCEL_REASON_LEN,
  validateMakeupCancelInput,
} from "./makeupCancelUtils";
import MakeupSameDayConfirmBox from "./MakeupSameDayConfirmBox";
import MakeupLinkHistoryBox from "./MakeupLinkHistoryBox";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// MakeupCancelModal은 승인된 실시 전 보강(MAKEUP_CLASS)의 일과계 개별 취소(CANCELLED)와
// 보존된 취소 이력(cancelHistory)을 확인·처리하는 모달입니다.
export default function MakeupCancelModal({
  open,
  onOpenChange,
  request,
  requests = [],
  heldMakeupIds = [],
  serverUrl,
  user,
  isAdmin = false,
  teachersMap = {},
  onChanged,
  onNotify,
}) {
  const [formState, setFormState] = useState(createInitialMakeupCancelFormState);
  const { reason, confirmSameDayNotHeld, serverSameDayRequired } = formState;
  const [saving, setSaving] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [lastResult, setLastResult] = useState(null);
  const [localRequest, setLocalRequest] = useState(request || null);

  const setReason = (nextReason) => setFormState((prev) => ({ ...prev, reason: nextReason }));
  const setConfirmSameDayNotHeld = (checked) =>
    setFormState((prev) => ({ ...prev, confirmSameDayNotHeld: Boolean(checked) }));

  useEffect(() => {
    setLocalRequest(request || null);
  }, [request]);

  useEffect(() => {
    setFormState(createInitialMakeupCancelFormState());
    setErrorInfo(null);
    setLastResult(null);
  }, [open, request?.id]);

  const activeReq = localRequest || request;
  const todayISO = useMemo(() => getLocalTodayISO(), [open]);
  const eligibility = useMemo(
    () => canCancelApprovedMakeup(activeReq, isAdmin, todayISO),
    [activeReq, isAdmin, todayISO]
  );
  const requiresSameDayConfirm = eligibility.sameDay || serverSameDayRequired;

  const isCancelled = isCancelledMakeupRequest(activeReq);
  const isReplace = isMakeupReplaceRequest(activeReq);
  const isHeld = !isCancelled && isHeldMakeupRequest(activeReq, heldMakeupIds);
  const linkedSubId = String(activeReq?.linkedSubstitutionId || "").trim();
  const linkedSubReq = useMemo(
    () => findLinkedSubstitutionRequest(activeReq, requests),
    [activeReq, requests]
  );
  const linkedSubBrief = useMemo(
    () => formatLinkedSubstitutionBrief(linkedSubReq, linkedSubId, teachersMap),
    [linkedSubReq, linkedSubId, teachersMap]
  );

  const validation = useMemo(
    () =>
      validateMakeupCancelInput({
        requestId: activeReq?.id,
        reason,
        sameDay: requiresSameDayConfirm,
        confirmSameDayNotHeld,
      }),
    [activeReq?.id, reason, requiresSameDayConfirm, confirmSameDayNotHeld]
  );

  const charCount = countReasonChars(reason);
  const charOver = charCount > MAX_CANCEL_REASON_LEN;
  const history = Array.isArray(activeReq?.cancelHistory) ? [...activeReq.cancelHistory].reverse() : [];
  const mrInfo = isReplace ? formatMakeupReplaceSummary(activeReq, teachersMap) : null;
  const tgt = activeReq?.targetCell || {};
  const src = activeReq?.sourceCell || {};
  const dateLabel = activeReq?.targetDate || activeReq?.sourceDate || "-";
  const dayLabel = DAYS[tgt.dayOfWeek || src.dayOfWeek] || "-";
  const periodLabel = tgt.period || src.period ? `${tgt.period || src.period}교시` : "-";
  const classLabel = tgt.className || src.className ? `${tgt.className || src.className}반` : "-";
  const makeupTeacherName =
    teachersMap[tgt.teacherId]?.name || activeReq?.partnerName || activeReq?.requesterName || "-";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!eligibility.canCancel || !validation.valid || saving) return;
    setSaving(true);
    setErrorInfo(null);
    setLastResult(null);
    try {
      const payload = buildMakeupCancelPayload({
        requestId: activeReq.id,
        reason,
        expectedStatus: activeReq.status || "APPROVED",
        sameDay: requiresSameDayConfirm,
        confirmSameDayNotHeld,
      });
      const res = await apiFetch(serverUrl, "/api/timetable/requests/makeup-cancel", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res?.request) setLocalRequest(res.request);
      setLastResult({
        warnings: Array.isArray(res?.warnings) ? res.warnings.filter(Boolean) : [],
        linkedDebtId: String(res?.linkedDebtId || "").trim(),
        pendingRelatedIds: Array.isArray(res?.pendingRelatedIds) ? res.pendingRelatedIds.filter(Boolean) : [],
      });
      setFormState(createInitialMakeupCancelFormState());
      onNotify?.(
        "승인 보강 개별 취소 완료",
        linkedSubId
          ? `${dateLabel} ${classLabel} ${periodLabel} 보강이 취소(CANCELLED)되었습니다. 관련 교사에게 알렸으며 연결 대강 상태를 확인하세요.`
          : `${dateLabel} ${classLabel} ${periodLabel} 보강이 취소(CANCELLED)되어 기록이 보존되었습니다. 관련 교사에게 알렸습니다.`
      );
      onChanged?.();
    } catch (err) {
      const formatted = formatMakeupCancelError(err);
      setErrorInfo(formatted);
      if (formatted.needsSameDayConfirm) {
        setFormState((prev) => ({
          ...prev,
          serverSameDayRequired: true,
          confirmSameDayNotHeld: false,
        }));
      }
      onNotify?.(formatted.title, formatted.message, true);
      if (formatted.isConflict && !formatted.needsSameDayConfirm) {
        onChanged?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const preCancelAlertItems = [];
  if (requiresSameDayConfirm) {
    preCancelAlertItems.push({
      badge: "당일 보강 주의",
      tone: "red",
      message:
        "오늘 날짜 보강입니다. 이미 실시한 보강이라면 취소하지 말고 실시 기록을 유지해야 합니다(날짜가 지나면 자동 실시 처리).",
    });
  }
  preCancelAlertItems.push({
    badge: "취소 보존 (CANCELLED)",
    tone: "red",
    message:
      "기록은 삭제되지 않고 CANCELLED 상태로 보존되며 원장 추가 시수·예정·내어준 건수·적용 보류·나이스 도우미에서 제외됩니다. 취소한 보강은 복원할 수 없으며, 다시 필요하면 새 보강으로 신청·승인해야 합니다.",
  });
  if (linkedSubId) {
    preCancelAlertItems.push({
      badge: "연결 대강 영향",
      tone: "amber",
      message: `${linkedSubBrief} — 연결된 미인정 대강의 결손은 다시 미보충 상태가 되며 새 보강을 연결할 수 있습니다.`,
    });
  }
  if (isHeld) {
    preCancelAlertItems.push({
      badge: "적용 보류 상태",
      tone: "amber",
      message:
        "이미 실제 시간표 적용 보류(미반영) 상태입니다. 취소하면 CANCELLED로 보존되며 보류 목록에서도 빠집니다.",
    });
  } else if (isReplace) {
    preCancelAlertItems.push({
      badge: "원수업 복원 · 교사 알림",
      tone: "blue",
      message:
        "내어받았던 원수업이 주차 시간표에 원래대로 다시 들어가며 관련 교사에게 알립니다(별도 동의 불필요). 후속 변경이나 교사 시간표 충돌이 있으면 409로 거부됩니다.",
    });
  } else {
    preCancelAlertItems.push({
      badge: "교사 알림",
      tone: "blue",
      message:
        "관련 교사에게 취소 알림이 전송되며 별도 동의는 필요하지 않습니다. 이 보강 칸을 전제로 한 후속 변경이 있으면 409로 거부됩니다.",
    });
  }

  const postCancelAlertItems = [];
  if (lastResult) {
    if (lastResult.linkedDebtId) {
      postCancelAlertItems.push({
        badge: "연결 대강 미보충 복귀",
        tone: "amber",
        message: `연결 대강 결손(${lastResult.linkedDebtId})이 다시 미보충 상태가 되었습니다. 필요 시 새 보강을 연결할 수 있습니다.`,
      });
    }
    if (lastResult.pendingRelatedIds.length > 0) {
      postCancelAlertItems.push({
        badge: `같은 칸 대기 신청 ${lastResult.pendingRelatedIds.length}건`,
        tone: "amber",
        message: `승인 대기 신청(${lastResult.pendingRelatedIds.join(", ")})이 같은 칸에 걸려 있습니다. 승인 전 다시 확인하세요.`,
      });
    }
    lastResult.warnings.forEach((w, idx) => {
      postCancelAlertItems.push({
        badge: `안내 ${idx + 1}`,
        tone: "amber",
        message: w,
      });
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 680, width: "95vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              <Ban size={17} color={isCancelled ? "#64748b" : "#c92a2a"} /> 승인 보강 개별 취소 · 이력
            </Dialog.Title>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {!isAdmin && (
                <span className="badge badge-gray">
                  <Lock size={11} /> 읽기 전용 · 일과계만 취소 가능
                </span>
              )}
              <HelpTip
                label="보강 개별 취소 기준"
                text="승인(APPROVED) 상태이며 날짜가 오늘 이후(당일 포함)인 실시 전 보강만 일과계 담당자가 사유(500자 이내)와 함께 개별 취소할 수 있습니다. 기록은 삭제되지 않고 CANCELLED로 보존되며 복원이나 자동 재편성은 제공하지 않습니다."
              />
            </div>
          </div>

          {!activeReq ? (
            <div style={{ padding: 20, textAlign: "center", color: "#64748b", fontSize: 13 }}>
              선택된 보강 정보가 없습니다.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {/* 대상 보강 요약 */}
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: isCancelled ? "#f8fafc" : requiresSameDayConfirm ? "#fff5f5" : "#f8fafc",
                  border: `1px solid ${isCancelled ? "#cbd5e1" : requiresSameDayConfirm ? "#fecaca" : "#e2e8f0"}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge ${isCancelled ? "badge-gray" : isHeld ? "badge-amber" : "badge-blue"}`}>
                    {isCancelled ? "취소됨 (CANCELLED)" : isHeld ? "적용 보류 (미반영)" : "승인 완료 · 실시 전"}
                  </span>
                  <span className="badge badge-blue">{isReplace ? "수업 대체형 보강" : "빈 교시 보강"}</span>
                  {!isCancelled && requiresSameDayConfirm && (
                    <span className="badge badge-red">오늘(당일) 보강</span>
                  )}
                  {linkedSubId && (
                    <span className="badge badge-amber">
                      <Link2 size={10} /> 대강 연결됨
                    </span>
                  )}
                  <span style={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {dateLabel} ({dayLabel}) {periodLabel} · {classLabel}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: isCancelled ? "#64748b" : "#1e293b", textDecoration: isCancelled ? "line-through" : undefined }}>
                  {isReplace ? (
                    <>
                      원수업 {mrInfo.donorSubject}({mrInfo.donorTeacherNames}) → <b>보강 {mrInfo.makeupSubject}</b>({mrInfo.makeupTeacherNames})
                    </>
                  ) : (
                    <>
                      보강 과목 <b>{tgt.subject || src.subject || "-"}</b> · 담당 {makeupTeacherName}
                    </>
                  )}
                </div>
                {linkedSubId && (
                  <div style={{ fontSize: 12, color: "#475569", display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                    <span className="badge badge-gray">연결 대강</span>
                    <span>{linkedSubBrief}</span>
                  </div>
                )}
              </div>

              {/* 서버 처리 후 결과 안내 */}
              {postCancelAlertItems.length > 0 && (
                <AlertBox
                  tone="amber"
                  title="보강 취소 처리 완료 · 확인 사항"
                  items={postCancelAlertItems}
                />
              )}

              {/* 오류 표시 (409 충돌 포함) */}
              {errorInfo && (
                <AlertBox
                  tone="red"
                  title={errorInfo.title}
                  items={[
                    {
                      badge: errorInfo.status ? `HTTP ${errorInfo.status}` : "오류",
                      tone: "red",
                      message: errorInfo.hint ? `${errorInfo.message} — ${errorInfo.hint}` : errorInfo.message,
                    },
                  ]}
                />
              )}

              {/* 일과계 개별 취소 입력 폼 또는 제한 안내 */}
              {eligibility.canCancel ? (
                <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <AlertBox
                    tone={requiresSameDayConfirm ? "red" : "amber"}
                    title={
                      requiresSameDayConfirm
                        ? "오늘 날짜 보강을 취소합니다 (이미 실시했다면 취소 금지)"
                        : "실시 전 승인 보강을 개별 취소합니다 (CANCELLED)"
                    }
                    items={preCancelAlertItems}
                  />

                  {requiresSameDayConfirm && (
                    <MakeupSameDayConfirmBox
                      checked={confirmSameDayNotHeld}
                      onChange={setConfirmSameDayNotHeld}
                      disabled={saving}
                      dateLabel={dateLabel}
                      classLabel={classLabel}
                      periodLabel={periodLabel}
                    />
                  )}

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <label htmlFor="makeup-cancel-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        보강 취소 사유 (필수 · 일과계 전용 공개)
                      </label>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontVariantNumeric: "tabular-nums",
                          color: charOver ? "#c92a2a" : "#64748b",
                          fontWeight: charOver ? 700 : 500,
                        }}
                      >
                        {charCount} / {MAX_CANCEL_REASON_LEN}자
                      </span>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {CANCEL_REASON_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          className="btn btn-sm"
                          style={{ fontSize: 11.5 }}
                          onClick={() => setReason(chip)}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>

                    <textarea
                      id="makeup-cancel-reason"
                      className="input"
                      rows={3}
                      maxLength={MAX_CANCEL_REASON_LEN + 20}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="승인된 보강을 취소하는 사유를 입력하세요 (500자 이내, 일반 교사 알림에는 노출되지 않음)"
                      style={{ resize: "vertical", minHeight: 72 }}
                    />
                    {reason.length > 0 && validation.reasonError && (
                      <div style={{ fontSize: 12, color: "#c92a2a", display: "flex", alignItems: "center", gap: 4 }}>
                        <AlertTriangle size={12} /> {validation.reasonError}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                    <Dialog.Close asChild>
                      <button type="button" className="btn btn-sm" disabled={saving}>
                        닫기
                      </button>
                    </Dialog.Close>
                    <button
                      type="submit"
                      className="btn btn-sm btn-danger"
                      disabled={!validation.valid || saving}
                    >
                      <Ban size={13} /> {saving ? "취소 처리 중..." : "보강 취소 (CANCELLED)"}
                    </button>
                  </div>
                </form>
              ) : (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    fontSize: 12.5,
                    color: "#475569",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <span>{eligibility.blockedReason || "현재 상태에서는 개별 취소할 수 없습니다."}</span>
                  <Dialog.Close asChild>
                    <button type="button" className="btn btn-sm">
                      닫기
                    </button>
                  </Dialog.Close>
                </div>
              )}

              {/* 보존된 개별 취소 이력 */}
              <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                  <History size={14} color="#3b5bdb" /> 취소 이력 보존 ({history.length}건)
                </div>
                {history.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "#64748b" }}>아직 개별 취소 이력이 없습니다.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 200, overflowY: "auto" }}>
                    {history.map((h, idx) => (
                      <div
                        key={`${h.decidedAt || idx}-${idx}`}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 8,
                          background: "#f8fafc",
                          border: "1px solid #cbd5e1",
                          fontSize: 12,
                          display: "flex",
                          flexDirection: "column",
                          gap: 4,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span className={`badge ${h.rescheduledToId ? "badge-blue" : "badge-red"}`}>
                            <Ban size={11} /> {h.rescheduledToId ? "재편성 대체" : "개별 취소"}
                          </span>
                          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {h.prevStatus || "APPROVED"} → {h.newStatus || "CANCELLED"}
                          </span>
                          {h.sameDay && <span className="badge badge-red">당일 취소</span>}
                          {h.sameDayNotHeldConfirmed && <span className="badge badge-amber">실제 미실시 확인</span>}
                          {h.wasHeld && <span className="badge badge-amber">취소 당시 적용 보류</span>}
                          {h.linkedSubstitutionId && <span className="badge badge-amber">대강 연결됨</span>}
                          <span style={{ color: "#475569", fontVariantNumeric: "tabular-nums" }}>
                            {h.decidedBy || h.decidedById || (isAdmin ? "-" : "비공개")} · {h.decidedAt || "-"}
                          </span>
                        </div>
                        <div style={{ color: h.reason ? "#1e293b" : "#64748b" }}>
                          {h.reason || (isAdmin ? "-" : "취소 사유·처리자는 일과계 담당자에게만 공개됩니다.")}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <MakeupLinkHistoryBox history={activeReq?.makeupLinkHistory} isAdmin={isAdmin} />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
