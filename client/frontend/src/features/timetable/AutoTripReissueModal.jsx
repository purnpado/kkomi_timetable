import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { RotateCcw } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { countAutoTripReasonChars, MAX_AUTO_TRIP_REASON_LEN } from "./autoTripReviewUtils";
import {
  AUTO_TRIP_REISSUE_REASON_CHIPS,
  buildAutoTripReissuePayload,
  formatAutoTripReissueError,
  validateAutoTripReissueInput,
} from "./autoTripWithdrawalUtils";

// AutoTripReissueModal은 철회된 자동 출장 대강 발생분의 일과계 사유 필수 재발행
// (POST /api/timetable/auto-trip-withdrawals/reissue)과 지난 날짜 확인(confirmPastReissue)을 처리합니다.
export default function AutoTripReissueModal({
  open,
  onOpenChange,
  item,
  itemMissing = false,
  serverUrl = "",
  user = null,
  isAdmin = false,
  onReissued,
  onConflictRefresh,
  onNotify,
}) {
  const [reason, setReason] = useState("");
  const [confirmPastReissue, setConfirmPastReissue] = useState(false);
  const [serverPastRequired, setServerPastRequired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);

  useEffect(() => {
    setReason("");
    setConfirmPastReissue(false);
    setServerPastRequired(false);
    setErrorInfo(null);
  }, [open, item?.requestId]);

  const userId = String(user?.id || "").trim();
  const requirePastConfirm = Boolean(item?.isPastDate) || serverPastRequired;
  const isAlreadyReissued = Boolean(item?.isReissued);
  const isBlocked = itemMissing || isAlreadyReissued;

  const validation = useMemo(
    () =>
      validateAutoTripReissueInput({
        requestId: item?.requestId,
        reason,
        isReissued: isAlreadyReissued,
        isPastDate: Boolean(item?.isPastDate),
        requirePastConfirm,
        confirmPastReissue,
      }),
    [item?.requestId, isAlreadyReissued, item?.isPastDate, reason, requirePastConfirm, confirmPastReissue]
  );

  const canSubmit = Boolean(
    isAdmin && serverUrl && userId && item && !isBlocked && validation.valid && !saving
  );

  const charCount = countAutoTripReasonChars(reason);
  const charOver = charCount > MAX_AUTO_TRIP_REASON_LEN;

  const handleSubmitReissue = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setErrorInfo(null);
    try {
      const payload = buildAutoTripReissuePayload({
        requestId: item.requestId,
        reason,
        isPastDate: Boolean(item.isPastDate),
        requirePastConfirm,
        confirmPastReissue,
      });
      const newReq = await apiFetch(
        serverUrl,
        "/api/timetable/auto-trip-withdrawals/reissue",
        userId,
        {
          method: "POST",
          body: JSON.stringify(payload),
        }
      );
      onReissued?.(newReq, item);
      onOpenChange?.(false);
    } catch (err) {
      const formatted = formatAutoTripReissueError(err);
      setErrorInfo(formatted);
      if (formatted.needsPastConfirm) {
        setServerPastRequired(true);
        setConfirmPastReissue(false);
      }
      onNotify?.(formatted.title, formatted.message, true);
      if (formatted.isConflict && !formatted.needsPastConfirm) {
        onConflictRefresh?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const infoItems = [
    {
      badge: "새 ID · 동의 재확인",
      tone: "blue",
      message: "철회된 ID를 복원하지 않고 새 ID의 대기 건을 만들며, 참여 교사 동의를 새로 받습니다.",
    },
    {
      badge: "409 거부 조건",
      tone: "amber",
      message: "이미 재발행됐거나 원천 행사·공고가 삭제·변경되어 대상에서 제외된 경우 409로 거부됩니다.",
    },
  ];
  if (requirePastConfirm) {
    infoItems.unshift({
      badge: "지난 날짜 사후 등록 확인",
      tone: "red",
      message:
        "이미 날짜가 지난 출장 대강입니다. 그날 실제로 출장·대강이 있었고 사후 등록을 위해 새 대기 건을 발행하는지 확인이 필요합니다(승인 시 학기 원장이 소급해 바뀝니다).",
    });
  }
  if (itemMissing) {
    infoItems.unshift({
      badge: "목록에서 제외됨 · 제출 차단",
      tone: "red",
      message:
        "목록 새로고침 결과 이 철회 기록이 더 이상 존재하지 않습니다. 입력한 사유는 아래에 보존됩니다.",
    });
  } else if (isAlreadyReissued) {
    infoItems.unshift({
      badge: "이미 재발행됨 · 제출 차단",
      tone: "red",
      message: `다른 사용자가 먼저 재발행했습니다${item?.reissuedRequestId ? ` (새 요청: ${item.reissuedRequestId})` : ""}. 입력한 사유는 아래에 보존됩니다.`,
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!saving) onOpenChange?.(next); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 560, width: "95vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, fontWeight: 800, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <RotateCcw size={16} color={requirePastConfirm ? "#c92a2a" : "#3b5bdb"} aria-hidden="true" />
              {requirePastConfirm ? "지난 날짜 철회 출장 대강 재발행" : "철회된 자동 출장 대강 재발행"}
            </Dialog.Title>
            <HelpTip
              label="재발행 동작 방식"
              text="원천 행사·외부 감독 공고가 지금도 이 발생분을 대상으로 할 때만 새 요청 ID(-vN)의 대기 건으로 다시 만듭니다. 기존 철회 전 동의 기록은 이어받지 않으며 동의를 새로 받아야 합니다."
            />
          </div>
          <Dialog.Description style={{ margin: "0 0 12px", fontSize: 12.5, color: "#475569" }}>
            철회된 발생분을 새 ID의 승인 대기 건으로 다시 생성합니다. (일과계 전용)
          </Dialog.Description>

          {item && (
            <form onSubmit={handleSubmitReissue} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: requirePastConfirm ? "#fff5f5" : "#f8fafc",
                  border: `1px solid ${requirePastConfirm ? "#fecaca" : "#e2e8f0"}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  fontSize: 12.5,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge ${item.kindMeta.badgeClass}`}>{item.kindMeta.label}</span>
                  {requirePastConfirm && <span className="badge badge-red">지난 날짜</span>}
                  <b style={{ fontVariantNumeric: "tabular-nums" }}>{item.date || "-"}</b>
                  <span>
                    {item.className ? `${item.className}반 ` : ""}
                    {item.period > 0 ? `${item.period}교시` : ""}
                    {item.subject ? ` · ${item.subject}` : ""}
                  </span>
                </div>
                <div style={{ color: "#334155" }}>
                  출장 교사 <b>{item.tripTeacherName}</b> · 원본 ID: <b>{item.origin.sourceId || "-"}</b>
                </div>
                <div style={{ fontSize: 11.5, color: "#64748b" }}>
                  철회 기록: {item.withdrawnBy} ({item.withdrawnAtLabel}) · 기존 ID {item.requestId}
                </div>
              </div>

              <AlertBox
                tone={isBlocked || requirePastConfirm ? "red" : "blue"}
                title="재발행 안내"
                items={infoItems}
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

              {requirePastConfirm && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 8,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "#fff5f5",
                    border: "1px solid #e03131",
                    cursor: "pointer",
                    fontSize: 12.5,
                    color: "#991b1b",
                    fontWeight: 600,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmPastReissue}
                    disabled={saving || isBlocked}
                    onChange={(e) => setConfirmPastReissue(e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    지난 날짜({item.date})에 실제로 출장·대강이 있었으며 사후 등록을 위해 새 대기 건으로 재발행함을 확인합니다. (필수)
                  </span>
                </label>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <label htmlFor="auto-trip-reissue-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                    재발행 사유 (필수 · 감사 로그 기록)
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
                  {AUTO_TRIP_REISSUE_REASON_CHIPS.map((chip) => (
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
                  id="auto-trip-reissue-reason"
                  className="input"
                  rows={3}
                  disabled={saving || isBlocked}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="철회된 자동 출장 대강을 다시 발행해야 하는 사유를 입력하세요."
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
                  className="btn btn-sm btn-primary"
                  disabled={!canSubmit}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  {saving ? "재발행 중..." : "새 대기 건 재발행"}
                </button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
