import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, CalendarX2, CheckCircle2, ClipboardCheck, History, Lock, RotateCcw } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import MakeupLinkHistoryBox from "./MakeupLinkHistoryBox";
import MakeupSourceLessonModal from "./MakeupSourceLessonModal";
import { formatMakeupReplaceSummary, isHeldMakeupRequest, isMakeupReplaceRequest } from "./makeupReplaceUtils";
import { getEffectiveSourceLessonResult, getSourceLessonStateMeta } from "./makeupSourceLessonUtils";
import {
  buildMakeupNotHeldPayload,
  canCorrectMakeupNotHeld,
  countReasonChars,
  formatMakeupNotHeldError,
  getLatestNotHeldCorrection,
  getLocalTodayISO,
  getNotHeldCorrectionMeta,
  isNotHeldMakeupRequest,
  MAKEUP_NOT_HELD_ACTION_MARK,
  MAKEUP_NOT_HELD_ACTION_RESTORE,
  MAX_NOT_HELD_REASON_LEN,
  NOT_HELD_REASON_CHIPS,
  RESTORE_REASON_CHIPS,
  validateMakeupNotHeldInput,
  wasHeldAtLastNotHeldMark,
} from "./makeupNotHeldUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// MakeupNotHeldModal은 승인된 보강(MAKEUP_CLASS)의 사후 미실시 정정(NOT_HELD) 및 복원(RESTORE)과
// 누적 정정 이력(notHeldHistory)을 확인·처리하는 모달입니다.
export default function MakeupNotHeldModal({
  open,
  onOpenChange,
  request,
  heldMakeupIds = [],
  serverUrl,
  user,
  isAdmin = false,
  teachersMap = {},
  onChanged,
  onNotify,
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [lastWarnings, setLastWarnings] = useState([]);
  const [lastRestoredAsHeld, setLastRestoredAsHeld] = useState(false);
  const [localRequest, setLocalRequest] = useState(request || null);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);

  useEffect(() => {
    setLocalRequest(request || null);
  }, [request]);

  useEffect(() => {
    if (!open) {
      setReason("");
      setErrorInfo(null);
      setLastWarnings([]);
      setLastRestoredAsHeld(false);
    } else {
      setErrorInfo(null);
      setLastWarnings([]);
      setLastRestoredAsHeld(false);
    }
  }, [open, request?.id]);

  const activeReq = localRequest || request;
  const todayISO = useMemo(() => getLocalTodayISO(), [open]);
  const eligibility = useMemo(
    () => canCorrectMakeupNotHeld(activeReq, isAdmin, todayISO),
    [activeReq, isAdmin, todayISO]
  );

  const isNotHeld = isNotHeldMakeupRequest(activeReq);
  const isReplace = isMakeupReplaceRequest(activeReq);
  const sourceResult = getEffectiveSourceLessonResult(activeReq);
  const sourceStateMeta = getSourceLessonStateMeta(sourceResult);
  const latestCorrection = getLatestNotHeldCorrection(activeReq);
  const latestCorrMeta = latestCorrection ? getNotHeldCorrectionMeta(latestCorrection) : null;
  const isHeld =
    isHeldMakeupRequest(activeReq, heldMakeupIds) ||
    (!isNotHeld && Boolean(latestCorrMeta?.restoredAsHeld));
  const wasHeldBeforeMark = isNotHeld && wasHeldAtLastNotHeldMark(activeReq);
  const targetAction = isNotHeld ? MAKEUP_NOT_HELD_ACTION_RESTORE : MAKEUP_NOT_HELD_ACTION_MARK;
  const canSubmitAction = isNotHeld ? eligibility.canRestore : eligibility.canMark;

  const validation = useMemo(
    () =>
      validateMakeupNotHeldInput({
        requestId: activeReq?.id,
        action: targetAction,
        reason,
      }),
    [activeReq?.id, targetAction, reason]
  );

  const charCount = countReasonChars(reason);
  const charOver = charCount > MAX_NOT_HELD_REASON_LEN;
  const history = Array.isArray(activeReq?.notHeldHistory) ? [...activeReq.notHeldHistory].reverse() : [];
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
    if (!canSubmitAction || !validation.valid || saving) return;
    setSaving(true);
    setErrorInfo(null);
    setLastWarnings([]);
    try {
      const payload = buildMakeupNotHeldPayload({
        requestId: activeReq.id,
        action: targetAction,
        reason,
      });
      const res = await apiFetch(serverUrl, "/api/timetable/requests/makeup-not-held", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res?.request) setLocalRequest(res.request);
      const warnings = Array.isArray(res?.warnings) ? res.warnings.filter(Boolean) : [];
      const restoredAsHeld =
        targetAction === MAKEUP_NOT_HELD_ACTION_RESTORE && Boolean(res?.correction?.wasHeld);
      setLastRestoredAsHeld(restoredAsHeld);
      setLastWarnings(warnings);
      setReason("");
      onNotify?.(
        restoredAsHeld
          ? "보강 적용 보류 상태로 복원됨"
          : targetAction === MAKEUP_NOT_HELD_ACTION_RESTORE
            ? "보강 미실시 정정 복원 완료"
            : "보강 미실시 정정 완료",
        restoredAsHeld
          ? `${dateLabel} ${classLabel} ${periodLabel} 보강이 적용 보류(미반영) 상태로 복원되었습니다. 원장 추가·실시 집계에는 포함되지 않습니다.`
          : targetAction === MAKEUP_NOT_HELD_ACTION_RESTORE
            ? `${dateLabel} ${classLabel} ${periodLabel} 보강이 승인(실시) 상태로 복원되었습니다.`
            : isReplace
              ? `${dateLabel} ${classLabel} ${periodLabel} 보강이 미실시(NOT_HELD)로 정정되었습니다. 내어준 원수업은 '실시 확인 필요'로 표시됩니다.`
              : `${dateLabel} ${classLabel} ${periodLabel} 보강이 미실시(NOT_HELD)로 정정되어 원장·나이스 집계에서 제외되었습니다.`
      );
      onChanged?.();
    } catch (err) {
      const formatted = formatMakeupNotHeldError(err, targetAction);
      setErrorInfo(formatted);
      onNotify?.(formatted.title, formatted.message, true);
      if (formatted.isConflict) {
        onChanged?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const quickChips = isNotHeld ? RESTORE_REASON_CHIPS : NOT_HELD_REASON_CHIPS;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 680, width: "95vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              <CalendarX2 size={17} color={isNotHeld ? "#c92a2a" : "#3b5bdb"} /> 보강 사후 미실시 정정 · 이력
            </Dialog.Title>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {!isAdmin && (
                <span className="badge badge-gray">
                  <Lock size={11} /> 읽기 전용 · 일과계만 정정 가능
                </span>
              )}
              <HelpTip
                label="보강 미실시 정정 규칙"
                text="보강은 날짜가 지나면 자동 실시로 집계됩니다. 실제로 실시되지 않았음을 확인한 경우 일과계 담당자만 날짜가 지난(당일 제외) 승인 보강을 사유(500자 이내)와 함께 NOT_HELD로 정정하거나, 오정정 시 다시 복원(RESTORE)할 수 있습니다."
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
                  background: isNotHeld ? "#fff5f5" : "#f8fafc",
                  border: `1px solid ${isNotHeld ? "#fecaca" : "#e2e8f0"}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge ${isNotHeld ? "badge-red" : isHeld ? "badge-amber" : "badge-green"}`}>
                    {isNotHeld ? "미실시 정정 (NOT_HELD)" : isHeld ? "적용 보류 (미반영)" : "승인 완료 (APPROVED)"}
                  </span>
                  <span className="badge badge-blue">{isReplace ? "수업 대체형 보강" : "빈 교시 보강"}</span>
                  {isNotHeld && isReplace && (
                    <span className={`badge badge-${sourceStateMeta.tone}`}>
                      {sourceStateMeta.symbol} {sourceStateMeta.label}
                    </span>
                  )}
                  {isNotHeld && isReplace && isAdmin && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ fontSize: 11, padding: "2px 8px" }}
                      onClick={() => setSourceModalOpen(true)}
                    >
                      <ClipboardCheck size={11} /> 원수업 확인 · 취소
                    </button>
                  )}
                  {activeReq.linkedSubstitutionId && (
                    <span className="badge badge-gray">대강 연결됨</span>
                  )}
                  <span style={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {dateLabel} ({dayLabel}) {periodLabel} · {classLabel}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: "#1e293b" }}>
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
              </div>

              {/* 서버 처리 후 안내 경고 */}
              {lastWarnings.length > 0 && (
                <AlertBox
                  tone="amber"
                  title={lastRestoredAsHeld ? "적용 보류(미반영) 상태로 복원됨 · 확인 사항" : "정정 처리 후 확인 사항"}
                  items={lastWarnings.map((w, idx) => ({
                    badge: lastRestoredAsHeld && idx === lastWarnings.length - 1 ? "보류 복원" : `안내 ${idx + 1}`,
                    tone: "amber",
                    message: w,
                  }))}
                />
              )}

              {/* 오류 표시 (복원 409 충돌 포함) */}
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

              {/* 일과계 정정/복원 입력 폼 또는 제한 안내 */}
              {canSubmitAction ? (
                <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <AlertBox
                    tone={isNotHeld ? "blue" : "amber"}
                    title={isNotHeld ? "승인(실시) 상태로 복원합니다 (RESTORE)" : "사후 미실시로 정정합니다 (NOT_HELD)"}
                    items={[
                      {
                        badge: isNotHeld ? "복원 검증" : "집계 제외",
                        tone: isNotHeld ? "blue" : "red",
                        message: isNotHeld
                          ? "NOT_HELD를 승인(APPROVED) 상태로 되돌립니다. 정정 이후 같은 교시 시간표나 연결 대강 상태가 바뀌었다면 충돌 검증(409)으로 복원이 거부됩니다."
                          : "기록은 삭제되지 않고 NOT_HELD 상태로 보존되며, 학기 원장 추가 시수·예정·실시·내어준 건수·연결 대강 보충·적용 보류·나이스 도우미에서 제외됩니다.",
                      },
                      ...(isNotHeld && wasHeldBeforeMark
                        ? [
                            {
                              badge: "보류 복원 가능",
                              tone: "amber",
                              message: "정정 당시 적용 보류 상태였던 보강입니다. 시간표 충돌이 남아 있으면 실시 상태가 아니라 '적용 보류(미반영)' 상태로 복원됩니다.",
                            },
                          ]
                        : []),
                      ...(!isNotHeld && isReplace
                        ? [
                            {
                              badge: "원수업 실시 확인 필요",
                              tone: "amber",
                              message: "내어준 원수업의 실제 진행 여부는 확정되지 않습니다. 주차 시간표에 '원수업 실시 확인 필요'로 표시되고 나이스 일괄 자료·교사별 시수 합계·보강 여유 예상에서 실시 수업으로 세지 않으며, 원장 기존 계산(미차감)은 유지하되 확인 필요 건수로 표시합니다.",
                            },
                          ]
                        : []),
                    ]}
                  />

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <label htmlFor="makeup-not-held-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        {isNotHeld ? "복원 사유 (필수)" : "미실시 정정 사유 (필수)"}
                      </label>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontVariantNumeric: "tabular-nums",
                          color: charOver ? "#c92a2a" : "#64748b",
                          fontWeight: charOver ? 700 : 500,
                        }}
                      >
                        {charCount} / {MAX_NOT_HELD_REASON_LEN}자
                      </span>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {quickChips.map((chip) => (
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
                      id="makeup-not-held-reason"
                      className="input"
                      rows={3}
                      maxLength={MAX_NOT_HELD_REASON_LEN + 20}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={
                        isNotHeld
                          ? "오정정 확인 등 승인(실시) 상태로 되돌리는 사유를 입력하세요 (500자 이내)"
                          : "보강이 실제로 실시되지 않은 사유를 입력하세요 (500자 이내)"
                      }
                      style={{ resize: "vertical", minHeight: 72 }}
                    />
                    {reason.length > 0 && !validation.valid && (
                      <div style={{ fontSize: 12, color: "#c92a2a", display: "flex", alignItems: "center", gap: 4 }}>
                        <AlertTriangle size={12} /> {validation.error}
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
                      className={`btn btn-sm ${isNotHeld ? "btn-primary" : "btn-danger"}`}
                      disabled={!validation.valid || saving}
                    >
                      {isNotHeld ? <RotateCcw size={13} /> : <CalendarX2 size={13} />}
                      {saving
                        ? "처리 중..."
                        : isNotHeld
                          ? "승인(실시) 상태로 복원"
                          : "미실시(NOT_HELD)로 정정"}
                    </button>
                  </div>
                </form>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {eligibility.needsSourceLessonClear && (
                    <AlertBox
                      tone="amber"
                      title="정정 복원 전 원수업 확인 취소(CLEAR)가 필요합니다"
                      items={[
                        {
                          badge: sourceStateMeta.label,
                          tone: sourceStateMeta.tone,
                          message: eligibility.blockedReason,
                        },
                      ]}
                    />
                  )}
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
                    <span>{eligibility.blockedReason || "현재 상태에서는 정정할 수 없습니다."}</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      {eligibility.needsSourceLessonClear && isAdmin && (
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => setSourceModalOpen(true)}>
                          <ClipboardCheck size={12} /> 원수업 확인 취소(CLEAR) 열기
                        </button>
                      )}
                      <Dialog.Close asChild>
                        <button type="button" className="btn btn-sm">닫기</button>
                      </Dialog.Close>
                    </div>
                  </div>
                </div>
              )}

              {/* 누적 정정·복원 이력 */}
              <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                  <History size={14} color="#3b5bdb" /> 정정 · 복원 이력 ({history.length}건)
                </div>
                {history.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "#64748b" }}>아직 미실시 정정·복원 이력이 없습니다.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 200, overflowY: "auto" }}>
                    {history.map((h, idx) => {
                      const meta = getNotHeldCorrectionMeta(h);
                      const bg = meta.isMark ? "#fff5f5" : meta.restoredAsHeld ? "#fffbeb" : "#f0fdf4";
                      const border = meta.isMark ? "#fecaca" : meta.restoredAsHeld ? "#fde68a" : "#bbf7d0";
                      return (
                        <div
                          key={`${h.decidedAt || idx}-${idx}`}
                          style={{
                            padding: "8px 10px",
                            borderRadius: 8,
                            background: bg,
                            border: `1px solid ${border}`,
                            fontSize: 12,
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span className={`badge badge-${meta.tone}`}>
                              {meta.isMark ? <CalendarX2 size={11} /> : meta.restoredAsHeld ? <AlertTriangle size={11} /> : <CheckCircle2 size={11} />}
                              {" "}{meta.actionLabel}
                            </span>
                            <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {h.prevStatus} → {h.newStatus}
                            </span>
                            {meta.heldBadge && <span className="badge badge-amber">{meta.heldBadge}</span>}
                            <span style={{ color: "#475569", fontVariantNumeric: "tabular-nums" }}>
                              {h.decidedBy || h.decidedById || (isAdmin ? "-" : "비공개")} · {h.decidedAt || "-"}
                            </span>
                          </div>
                          <div style={{ color: h.reason ? "#1e293b" : "#64748b" }}>
                            {h.reason || (isAdmin ? "-" : "정정 사유·처리자는 일과계 담당자에게만 공개됩니다.")}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <MakeupLinkHistoryBox history={activeReq?.makeupLinkHistory} isAdmin={isAdmin} />
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
      <MakeupSourceLessonModal
        open={sourceModalOpen}
        onOpenChange={setSourceModalOpen}
        request={activeReq}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        onChanged={onChanged}
        onNotify={onNotify}
      />
    </Dialog.Root>
  );
}
