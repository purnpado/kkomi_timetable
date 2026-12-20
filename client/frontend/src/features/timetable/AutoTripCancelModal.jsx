import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Ban, CheckCircle2, Link2 } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import {
  AUTO_TRIP_EXEC_STATE,
  countAutoTripReasonChars,
  getAutoTripExecutionStateMeta,
  MAX_AUTO_TRIP_REASON_LEN,
} from "./autoTripReviewUtils";
import {
  AUTO_TRIP_CANCEL_REASON_CHIPS,
  buildAutoTripCancelPayload,
  formatAutoTripCancelError,
  resolveEffectiveCancelExecutionState,
  validateAutoTripCancelInput,
} from "./autoTripCancelUtils";

// AutoTripCancelModal은 원천 변경으로 대상에서 빠진 승인 자동 출장 대강을
// 일과계가 사유·필수 확인 체크와 함께 명시 취소·지난 날짜 정정(POST /api/timetable/auto-trip-reviews/cancel)하는 모달입니다.
export default function AutoTripCancelModal({
  open,
  onOpenChange,
  item,
  itemMissing = false,
  serverUrl = "",
  user = null,
  isAdmin = false,
  onCompleted,
  onConflictRefresh,
  onNotify,
}) {
  const [reason, setReason] = useState("");
  const [confirmSameDayNotHeld, setConfirmSameDayNotHeld] = useState(false);
  const [confirmPastNotHeld, setConfirmPastNotHeld] = useState(false);
  const [serverExecutionOverride, setServerExecutionOverride] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);

  useEffect(() => {
    setReason("");
    setConfirmSameDayNotHeld(false);
    setConfirmPastNotHeld(false);
    setServerExecutionOverride("");
    setErrorInfo(null);
  }, [open, item?.requestId]);

  // 목록 새로고침으로 최신 항목의 executionState가 갱신되면 사유는 보존한 채 체크 상태만 동기화합니다.
  useEffect(() => {
    if (!open || !item?.executionState) return;
    setServerExecutionOverride((prev) => (prev && prev === item.executionState ? "" : prev));
    setConfirmSameDayNotHeld(false);
    setConfirmPastNotHeld(false);
  }, [open, item?.executionState]);

  const userId = String(user?.id || "").trim();
  const effectiveExecutionState = resolveEffectiveCancelExecutionState(
    item?.executionState,
    serverExecutionOverride
  );
  const effectiveExecMeta = getAutoTripExecutionStateMeta(effectiveExecutionState);
  const requireSameDay = effectiveExecutionState === AUTO_TRIP_EXEC_STATE.SAME_DAY;
  const requirePast = effectiveExecutionState === AUTO_TRIP_EXEC_STATE.PAST;
  const linkedMakeups = useMemo(
    () => (Array.isArray(item?.linkedMakeups) ? item.linkedMakeups : []),
    [item?.linkedMakeups]
  );
  const linkedMakeupItems = useMemo(
    () => (Array.isArray(item?.linkedMakeupItems) ? item.linkedMakeupItems : []),
    [item?.linkedMakeupItems]
  );
  const replacements = useMemo(
    () => (Array.isArray(item?.replacements) ? item.replacements : []),
    [item?.replacements]
  );
  const hasLinkedMakeups = linkedMakeups.length > 0;
  const expectedStatus = item?.currentStatus || item?.requestStatus || "APPROVED";
  const isApproved = expectedStatus === "APPROVED";
  const isBlocked = itemMissing || !isApproved || hasLinkedMakeups;

  const validation = useMemo(
    () =>
      validateAutoTripCancelInput({
        requestId: item?.requestId,
        reason,
        executionState: item?.executionState || AUTO_TRIP_EXEC_STATE.FUTURE,
        serverExecutionOverride,
        requireSameDayConfirm: requireSameDay,
        confirmSameDayNotHeld,
        requirePastConfirm: requirePast,
        confirmPastNotHeld,
        linkedMakeups,
      }),
    [
      item?.requestId,
      item?.executionState,
      reason,
      serverExecutionOverride,
      requireSameDay,
      confirmSameDayNotHeld,
      requirePast,
      confirmPastNotHeld,
      linkedMakeups,
    ]
  );

  const canSubmit = Boolean(
    isAdmin && serverUrl && userId && item && !itemMissing && isApproved && validation.valid && !saving
  );

  const charCount = countAutoTripReasonChars(reason);
  const charOver = charCount > MAX_AUTO_TRIP_REASON_LEN;
  const reasonChips =
    AUTO_TRIP_CANCEL_REASON_CHIPS[effectiveExecutionState] ||
    AUTO_TRIP_CANCEL_REASON_CHIPS[AUTO_TRIP_EXEC_STATE.FUTURE];

  const linkedMakeupSummary =
    linkedMakeupItems.length > 0
      ? linkedMakeupItems.map((mk) => mk.summaryLabel).join(", ")
      : `진행 중 보강 ${linkedMakeups.length}건`;

  const preAlertItems = [];
  if (itemMissing) {
    preAlertItems.push({
      badge: "목록에서 제외됨 · 제출 차단",
      tone: "red",
      message:
        "목록 새로고침 결과 이 항목은 더 이상 확인 대상 목록에 없습니다. 이미 취소·정정되었거나 원천 행사·공고가 복구되었을 수 있습니다. 입력한 사유는 아래에 보존됩니다.",
    });
  } else if (!isApproved) {
    preAlertItems.push({
      badge: `상태 변경 (${item?.statusMeta?.label || expectedStatus}) · 제출 차단`,
      tone: "red",
      message: "승인 상태가 아닌 출장 대강은 취소·정정할 수 없습니다. 모달을 닫고 최신 목록을 확인하세요.",
    });
  }
  if (item?.doubleApplied) {
    preAlertItems.push({
      badge: "이중 반영 주의",
      tone: "red",
      message:
        "같은 원천·교사의 새 날짜 출장 대강도 이미 승인되어 옛 날짜와 새 날짜가 모두 원장·주차 시간표에 반영 중입니다. 옛 건을 정리해야 이중 집계를 막을 수 있습니다.",
    });
  }
  if (hasLinkedMakeups) {
    preAlertItems.push({
      badge: `연결 보강 ${linkedMakeups.length}건 · 취소 불가`,
      tone: "red",
      message: `이 대강에 연결된 진행 중 보강(${linkedMakeupSummary})이 있습니다. 해당 보강을 먼저 취소·정리한 뒤 다시 시도하세요.`,
    });
  }
  if (requireSameDay) {
    preAlertItems.push({
      badge: "당일 확인 필수",
      tone: "amber",
      message:
        "오늘 날짜 출장 대강입니다. 실제로 대강이 이뤄지지 않고 원 교사가 수업한다는 확인이 필요합니다.",
    });
  }
  if (requirePast) {
    preAlertItems.push({
      badge: "지난 날짜 소급 정정",
      tone: "red",
      message:
        "지난 날짜 출장 대강을 취소 정정하면 학기 원장·나이스 도우미 집계가 소급해 바뀝니다. 그날 출장·대강이 실제로 없었는지 확인하세요.",
    });
  }
  preAlertItems.push({
    badge: "취소 보존 · 복원 불가",
    tone: "blue",
    message:
      "기록은 삭제되지 않고 CANCELLED 상태로 보존되며 다시 승인으로 복원할 수 없습니다. 출장·대강 교사에게 취소 알림이 가며 일과계 사유·처리자는 알림에서 숨겨집니다.",
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setErrorInfo(null);
    try {
      const payload = buildAutoTripCancelPayload({
        requestId: item.requestId,
        reason,
        expectedStatus,
        executionState: item.executionState || AUTO_TRIP_EXEC_STATE.FUTURE,
        serverExecutionOverride,
        requireSameDayConfirm: requireSameDay,
        confirmSameDayNotHeld,
        requirePastConfirm: requirePast,
        confirmPastNotHeld,
      });
      const res = await apiFetch(serverUrl, "/api/timetable/auto-trip-reviews/cancel", userId, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onCompleted?.(res, item);
      onOpenChange?.(false);
    } catch (err) {
      const formatted = formatAutoTripCancelError(err);
      setErrorInfo(formatted);
      if (formatted.serverRequiredExecutionState) {
        setServerExecutionOverride(formatted.serverRequiredExecutionState);
        setConfirmSameDayNotHeld(false);
        setConfirmPastNotHeld(false);
      }
      onNotify?.(formatted.title, formatted.message, true);
      if (formatted.isConflict && !formatted.serverRequiredExecutionState) {
        onConflictRefresh?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const slotParts = [];
  if (item?.className) slotParts.push(`${item.className}반`);
  if (item?.period > 0) slotParts.push(`${item.period}교시`);
  const slotLabel = slotParts.join(" ") || "학급·교시 정보 없음";

  const titleText = requirePast
    ? "지난 날짜 승인 출장 대강 미실시 정정"
    : requireSameDay
      ? "당일 승인 출장 대강 명시 취소"
      : "원본 변경 승인 출장 대강 명시 취소";

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!saving) onOpenChange?.(next); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 640, width: "95vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, fontWeight: 800, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Ban size={16} color="#c92a2a" aria-hidden="true" />
              {titleText}
            </Dialog.Title>
            <HelpTip
              label="출장 대강 명시 취소·정정 기준"
              text="원천 행사·공고가 바뀌어 더는 대상이 아닌 승인 출장 대강만 일과계가 사유와 함께 취소·정정할 수 있습니다. 후속 변경이나 교사 시간표 충돌, 연결된 진행 중 보강이 있으면 409로 거부됩니다."
            />
          </div>
          <Dialog.Description style={{ margin: "0 0 12px", fontSize: 12.5, color: "#475569" }}>
            승인 기록을 CANCELLED로 변경해 시간표·원장·나이스 집계에서 제외합니다. (일과계 전용)
          </Dialog.Description>

          {!item ? (
            <div style={{ fontSize: 13, color: "#64748b", padding: 12 }}>선택된 출장 대강 항목이 없습니다.</div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge ${effectiveExecMeta.badgeClass}`}>
                    {effectiveExecMeta.symbol} {effectiveExecMeta.label}
                  </span>
                  <span className={`badge ${item.reasonMeta.badgeClass}`}>
                    {item.reasonMeta.symbol} {item.reasonMeta.shortLabel}
                  </span>
                  <span className={`badge ${item.kindMeta.badgeClass}`}>{item.kindMeta.label}</span>
                  <span className={`badge ${item.statusMeta.badgeClass}`}>
                    {item.statusMeta.symbol} {item.statusMeta.label}
                  </span>
                  {item.doubleApplied && <span className="badge badge-red">이중 반영</span>}
                </div>
                <div style={{ fontSize: 13, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>
                  <b>{item.date || "-"}</b> · {slotLabel}
                  {item.subject ? ` · ${item.subject}` : ""}
                </div>
                <div style={{ fontSize: 12.5, color: "#334155" }}>
                  출장 <b>{item.tripTeacherName}</b>
                  {item.substituteTeacherName ? <> · 대강 <b>{item.substituteTeacherName}</b></> : null}
                  {" · "}원본: <b>{item.sourceDisplayTitle}</b>
                </div>
                {linkedMakeupItems.length > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
                    <span className="badge badge-red">연결 보강</span>
                    {linkedMakeupItems.map((mk) => (
                      <span
                        key={mk.requestId}
                        className="badge badge-red"
                        style={{ fontVariantNumeric: "tabular-nums" }}
                      >
                        {mk.summaryLabel}
                      </span>
                    ))}
                  </div>
                )}
                {replacements.length > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
                    <span className="badge badge-gray">
                      <Link2 size={10} aria-hidden="true" /> 같은 원천 새 날짜 건
                    </span>
                    {replacements.map((rep) => (
                      <span
                        key={`${rep.requestId}-${rep.date}`}
                        className={`badge ${rep.status === "APPROVED" ? "badge-red" : "badge-amber"}`}
                        style={{ fontVariantNumeric: "tabular-nums" }}
                      >
                        {rep.date} ({rep.statusMeta.label})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <AlertBox
                tone={itemMissing || !isApproved || item.doubleApplied || hasLinkedMakeups || requirePast ? "red" : "amber"}
                title="취소·정정 전 확인 사항"
                items={preAlertItems}
              />

              {errorInfo && (
                <div role="alert">
                  <AlertBox
                    tone="red"
                    title={errorInfo.title}
                    items={[{ badge: errorInfo.status ? `HTTP ${errorInfo.status}` : "오류", tone: "red", message: errorInfo.message }]}
                  />
                </div>
              )}

              {requireSameDay && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "#fffbeb",
                    border: "1px solid #f59f00",
                    cursor: hasLinkedMakeups ? "not-allowed" : "pointer",
                    fontSize: 12.5,
                    color: "#78350f",
                    fontWeight: 600,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmSameDayNotHeld}
                    disabled={saving || isBlocked}
                    onChange={(e) => setConfirmSameDayNotHeld(e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    오늘({item.date}) 출장 대강이 실제로 이뤄지지 않았으며 원래 교사가 수업함을 확인했습니다. (필수)
                  </span>
                </label>
              )}

              {requirePast && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "#fff5f5",
                    border: "1px solid #e03131",
                    cursor: hasLinkedMakeups ? "not-allowed" : "pointer",
                    fontSize: 12.5,
                    color: "#991b1b",
                    fontWeight: 600,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmPastNotHeld}
                    disabled={saving || isBlocked}
                    onChange={(e) => setConfirmPastNotHeld(e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    지난 날짜({item.date})에 출장·대강이 실제로 없었음을 확인했으며, 학기 원장·나이스 집계가 소급해 바뀌는 정정에 동의합니다. (필수)
                  </span>
                </label>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <label htmlFor="auto-trip-cancel-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    취소·정정 사유 (필수 · 감사 로그 기록, 교사 알림 비공개)
                  </label>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontVariantNumeric: "tabular-nums",
                      color: charOver ? "#c92a2a" : "#64748b",
                      fontWeight: charOver ? 700 : 500,
                    }}
                  >
                    {charCount} / {MAX_AUTO_TRIP_REASON_LEN}자
                  </span>
                </div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {reasonChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className="btn btn-sm"
                      disabled={saving || isBlocked}
                      onClick={() => setReason(chip)}
                      style={{ fontSize: 11.5 }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                <textarea
                  id="auto-trip-cancel-reason"
                  className="input"
                  rows={3}
                  disabled={saving || isBlocked}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="원천 변경 내용과 실제 수업·대강 진행 확인 결과를 구체적으로 입력하세요."
                  style={{ resize: "vertical", minHeight: 72 }}
                />
                {!validation.valid && reason.trim().length > 0 && (
                  <div style={{ fontSize: 12, color: "#c92a2a" }}>{validation.message}</div>
                )}
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={saving}
                  onClick={() => onOpenChange?.(false)}
                >
                  닫기
                </button>
                <button
                  type="submit"
                  className="btn btn-sm btn-danger"
                  disabled={!canSubmit}
                >
                  <CheckCircle2 size={13} aria-hidden="true" />
                  {saving ? "처리 중..." : effectiveExecMeta.actionLabel}
                </button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
