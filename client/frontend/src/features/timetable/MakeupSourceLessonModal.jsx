import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, CheckCircle2, ClipboardCheck, History, Lock, RotateCcw, XCircle } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { countReasonChars, MAX_NOT_HELD_REASON_LEN } from "./makeupNotHeldUtils";
import { formatMakeupReplaceSummary } from "./makeupReplaceUtils";
import { getSourceNotHeldModeMeta, getSourceNotHeldSkipMeta } from "./sourceNotHeldPolicyUtils";
import {
  buildSourceLessonConfirmPayload,
  canConfirmSourceLesson,
  formatSourceLessonConfirmError,
  getEffectiveSourceLessonResult,
  getLatestSourceLessonConfirmation,
  getSourceLessonActionMeta,
  getSourceLessonStateMeta,
  normalizeSourceLessonResult,
  SLOT_NOT_FOUND_WARNING_TEXT,
  SOURCE_LESSON_ACTION_CLEAR,
  SOURCE_LESSON_HELD,
  SOURCE_LESSON_NOT_HELD,
  SOURCE_LESSON_REASON_CHIPS,
  validateSourceLessonConfirmInput,
} from "./makeupSourceLessonUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// MakeupSourceLessonModal은 미실시 정정된 수업 대체형 보강의 원수업 실제 진행 여부를
// 일과계가 HELD(실시)·NOT_HELD(미실시)·CLEAR(확인 취소)로 사유와 함께 기록하고 이력을 조회하는 모달입니다.
export default function MakeupSourceLessonModal({
  open,
  onOpenChange,
  request = null,
  reviewItem = null,
  serverUrl,
  user,
  isAdmin = false,
  teachersMap = {},
  onChanged,
  onNotify,
}) {
  const [localRequest, setLocalRequest] = useState(request || null);
  const [selectedAction, setSelectedAction] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [lastWarnings, setLastWarnings] = useState([]);
  const [lastSlotFound, setLastSlotFound] = useState(null);
  const [lastLedgerEffect, setLastLedgerEffect] = useState(null);

  useEffect(() => {
    setLocalRequest(request || null);
  }, [request]);

  const activeReq = localRequest || request;
  const activeId = activeReq?.id || reviewItem?.requestId || "";
  const currentResult = activeReq
    ? getEffectiveSourceLessonResult(activeReq)
    : normalizeSourceLessonResult(reviewItem?.result);

  const eligibility = useMemo(
    () => canConfirmSourceLesson(activeReq, isAdmin, reviewItem?.result),
    [activeReq, isAdmin, reviewItem?.result]
  );

  useEffect(() => {
    if (!open) {
      setReason("");
      setErrorInfo(null);
      setLastWarnings([]);
      setLastSlotFound(null);
      setLastLedgerEffect(null);
      setSelectedAction("");
      return;
    }
    setErrorInfo(null);
    setLastWarnings([]);
    setLastSlotFound(null);
    setLastLedgerEffect(null);
    const first = eligibility.availableActions[0] || "";
    setSelectedAction(first);
  }, [open, activeId]);

  // 처리 후 현재 결과가 바뀌면 다음 선택 가능한 기본 action으로 자동 조정
  useEffect(() => {
    if (!open) return;
    if (selectedAction && eligibility.availableActions.includes(selectedAction)) return;
    setSelectedAction(eligibility.availableActions[0] || "");
  }, [open, eligibility.availableActions, selectedAction]);

  const stateMeta = getSourceLessonStateMeta(currentResult);
  const latestConf = getLatestSourceLessonConfirmation(activeReq);
  const slotFoundKnown =
    lastSlotFound !== null
      ? lastSlotFound
      : typeof reviewItem?.slotFound === "boolean"
        ? reviewItem.slotFound
        : typeof latestConf?.slotFound === "boolean"
          ? latestConf.slotFound
          : null;
  const slotMissing = slotFoundKnown === false;

  const validation = useMemo(
    () =>
      validateSourceLessonConfirmInput({
        requestId: activeId,
        result: selectedAction,
        reason,
        currentResult,
      }),
    [activeId, selectedAction, reason, currentResult]
  );

  const charCount = countReasonChars(reason);
  const charOver = charCount > MAX_NOT_HELD_REASON_LEN;
  const history = Array.isArray(activeReq?.sourceLessonHistory)
    ? [...activeReq.sourceLessonHistory].reverse()
    : [];

  const mrInfo = activeReq ? formatMakeupReplaceSummary(activeReq, teachersMap) : null;
  const dateLabel = activeReq?.targetDate || activeReq?.sourceDate || reviewItem?.date || "-";
  const dayLabel = mrInfo?.dayOfWeek ? DAYS[mrInfo.dayOfWeek] || "-" : "";
  const periodLabel = mrInfo?.period || reviewItem?.period ? `${mrInfo?.period || reviewItem?.period}교시` : "-";
  const classLabel = mrInfo?.className || reviewItem?.className ? `${mrInfo?.className || reviewItem?.className}반` : "-";
  const srcSubject = mrInfo?.donorSubject || reviewItem?.sourceSubject || "-";
  const srcTeacher = mrInfo?.donorTeacherNames || reviewItem?.sourceTeacher || "-";
  const mkSubject = mrInfo?.makeupSubject || reviewItem?.makeupSubject || "-";
  const mkTeacher = mrInfo?.makeupTeacherNames || reviewItem?.makeupTeacher || "-";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!eligibility.canConfirm || !validation.valid || saving) return;
    setSaving(true);
    setErrorInfo(null);
    setLastWarnings([]);
    setLastLedgerEffect(null);
    try {
      const payload = buildSourceLessonConfirmPayload({
        requestId: activeId,
        result: selectedAction,
        reason,
      });
      const res = await apiFetch(serverUrl, "/api/timetable/requests/makeup-source-lesson", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res?.request) setLocalRequest(res.request);
      if (typeof res?.confirmation?.slotFound === "boolean") {
        setLastSlotFound(res.confirmation.slotFound);
      }
      setLastLedgerEffect(res?.ledgerEffect || null);
      const warnings = Array.isArray(res?.warnings) ? res.warnings.filter(Boolean) : [];
      setLastWarnings(warnings);
      setReason("");
      const actMeta = getSourceLessonActionMeta(selectedAction);
      onNotify?.(
        `원수업 ${actMeta.label} 완료`,
        `${dateLabel} ${classLabel} ${periodLabel} 원수업(${srcSubject})이 '${getSourceLessonStateMeta(res?.confirmation?.newResult).shortLabel}' 상태로 기록되었습니다.`
      );
      onChanged?.();
    } catch (err) {
      const formatted = formatSourceLessonConfirmError(err, selectedAction);
      setErrorInfo(formatted);
      onNotify?.(formatted.title, formatted.message, true);
      if (formatted.isConflict) {
        onChanged?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const quickChips = SOURCE_LESSON_REASON_CHIPS[selectedAction] || [];
  const actionButtons = [
    { id: SOURCE_LESSON_HELD, label: "원수업 실시 확인 (HELD)", desc: "정상 수업으로 집계", icon: CheckCircle2, activeBg: "#ebfbee", activeBorder: "#2f9e44", activeColor: "#2b8a3e" },
    { id: SOURCE_LESSON_NOT_HELD, label: "원수업 미실시 확인 (NOT_HELD)", desc: "실시 수업 제외 · 원장 기준 반영", icon: XCircle, activeBg: "#fff5f5", activeBorder: "#e03131", activeColor: "#c92a2a" },
    { id: SOURCE_LESSON_ACTION_CLEAR, label: "확인 취소 (CLEAR)", desc: "다시 '확인 필요'로 되돌림", icon: RotateCcw, activeBg: "#fff9db", activeBorder: "#f59f00", activeColor: "#b86e00" },
  ];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 680, width: "95vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              <ClipboardCheck size={17} color="#3b5bdb" /> 미실시 보강 · 원수업 실시 여부 확인
            </Dialog.Title>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {!isAdmin && (
                <span className="badge badge-gray">
                  <Lock size={11} /> 읽기 전용 · 일과계만 처리 가능
                </span>
              )}
              <HelpTip
                label="원수업 실시 확인 기준"
                text="미실시로 정정된 수업 대체 보강의 내어준 원수업이 실제로 진행됐는지(HELD) 또는 진행되지 않았는지(NOT_HELD) 사유와 함께 기록합니다. 원장 시수는 설정된 기준에 따라 반영하며, 보강 미실시 정정을 복원하려면 먼저 원수업 확인을 취소(CLEAR)해야 합니다."
              />
            </div>
          </div>

          {!activeId ? (
            <div style={{ padding: 20, textAlign: "center", color: "#64748b", fontSize: 13 }}>
              선택된 보강 정보가 없습니다.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {/* 대상 보강 및 원수업 요약 */}
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: currentResult === SOURCE_LESSON_NOT_HELD ? "#fff5f5" : currentResult === SOURCE_LESSON_HELD ? "#f0fdf4" : "#fffbeb",
                  border: `1px solid ${currentResult === SOURCE_LESSON_NOT_HELD ? "#fecaca" : currentResult === SOURCE_LESSON_HELD ? "#bbf7d0" : "#fde68a"}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge badge-${stateMeta.tone}`}>
                    {stateMeta.symbol} {stateMeta.label}
                  </span>
                  <span className="badge badge-red">보강 미실시 (NOT_HELD)</span>
                  {slotMissing && <span className="badge badge-amber">시간표 칸 미발견</span>}
                  <span style={{ fontSize: 12.5, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {dateLabel}{dayLabel ? ` (${dayLabel})` : ""} {periodLabel} · {classLabel}
                  </span>
                </div>
                <div style={{ fontSize: 13, color: "#1e293b", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span>
                    원수업 <b>{srcSubject}</b> ({srcTeacher})
                  </span>
                  <span style={{ color: "#94a3b8" }}>|</span>
                  <span style={{ color: "#64748b", textDecoration: "line-through" }}>
                    미실시 보강 {mkSubject} ({mkTeacher})
                  </span>
                </div>
              </div>

              {/* 시간표 칸 미발견(slotFound=false) 경고 */}
              {slotMissing && (
                <AlertBox tone="amber" title="현재 주차 시간표에서 원수업 칸을 찾지 못했습니다" items={[{ badge: "시간표 칸 미발견", tone: "amber", message: SLOT_NOT_FOUND_WARNING_TEXT }]} />
              )}

              {/* 처리 후 서버 안내 경고 */}
              {(lastWarnings.length > 0 || lastLedgerEffect?.skipReason || lastLedgerEffect?.deducted) && (() => {
                const effBadge = lastLedgerEffect?.deducted
                  ? { badge: `원장 차감 · ${getSourceNotHeldModeMeta(lastLedgerEffect.mode).shortLabel}`, tone: "green" }
                  : lastLedgerEffect?.skipReason
                    ? (() => {
                        const m = getSourceNotHeldSkipMeta(lastLedgerEffect.skipReason);
                        return { badge: `${m.symbol} ${m.label}`, tone: m.tone };
                      })()
                    : null;
                let effApplied = false;
                const items = lastWarnings.map((w, idx) => {
                  if (effBadge && !effApplied && w.includes("원장") && !w.includes("보충완료로 표시했던")) {
                    effApplied = true;
                    return { badge: effBadge.badge, tone: effBadge.tone, message: w };
                  }
                  return { badge: `안내 ${idx + 1}`, tone: w.includes("찾지 못했습니다") ? "amber" : "blue", message: w };
                });
                if (effBadge && !effApplied) {
                  const fallbackMsg = lastLedgerEffect?.deducted
                    ? (lastLedgerEffect.debtId ? `원장 실제 시수에서 차감되고 결손 항목(${lastLedgerEffect.debtId})으로 등록되었습니다.` : "원장 실제 시수에서 차감되었습니다.")
                    : getSourceNotHeldSkipMeta(lastLedgerEffect?.skipReason).description;
                  items.push({ badge: effBadge.badge, tone: effBadge.tone, message: fallbackMsg });
                }
                const boxTone = lastLedgerEffect?.skipReason && lastLedgerEffect.skipReason !== "REFERENCE_MODE" ? "amber" : "blue";
                return <AlertBox tone={boxTone} title="원수업 실시 확인 처리 결과 안내" items={items} />;
              })()}

              {/* 오류 표시 */}
              {errorInfo && (
                <AlertBox
                  tone="red"
                  title={errorInfo.title}
                  items={[{ badge: errorInfo.status ? `HTTP ${errorInfo.status}` : "오류", tone: "red", message: errorInfo.hint ? `${errorInfo.message} — ${errorInfo.hint}` : errorInfo.message }]}
                />
              )}

              {/* 일과계 전용 처리 폼 */}
              {eligibility.canConfirm ? (
                <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8 }}>
                    {actionButtons.map((btn) => {
                      const Icon = btn.icon;
                      const allowed = eligibility.availableActions.includes(btn.id);
                      const active = selectedAction === btn.id;
                      const isCurrent = btn.id !== SOURCE_LESSON_ACTION_CLEAR && currentResult === btn.id;
                      return (
                        <button
                          key={btn.id}
                          type="button"
                          disabled={!allowed || saving}
                          onClick={() => setSelectedAction(btn.id)}
                          style={{
                            textAlign: "left",
                            padding: "10px 11px",
                            borderRadius: 10,
                            border: `2px solid ${active ? btn.activeBorder : "#e2e8f0"}`,
                            background: active ? btn.activeBg : allowed ? "#ffffff" : "#f8fafc",
                            color: active ? btn.activeColor : allowed ? "#1e293b" : "#94a3b8",
                            cursor: allowed && !saving ? "pointer" : "not-allowed",
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                            opacity: allowed ? 1 : 0.65,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 800 }}>
                            <Icon size={14} /> {btn.label}
                          </div>
                          <div style={{ fontSize: 11, color: active ? btn.activeColor : "#64748b" }}>
                            {isCurrent ? "현재 기록된 상태" : !allowed && btn.id === SOURCE_LESSON_ACTION_CLEAR ? "취소할 확인 기록 없음" : btn.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {selectedAction && (
                    <AlertBox
                      tone={selectedAction === SOURCE_LESSON_NOT_HELD ? "red" : selectedAction === SOURCE_LESSON_HELD ? "green" : "amber"}
                      title={
                        selectedAction === SOURCE_LESSON_HELD
                          ? "원수업이 실제로 진행됨(HELD)으로 기록합니다"
                          : selectedAction === SOURCE_LESSON_NOT_HELD
                            ? "원수업도 진행되지 않음(NOT_HELD)으로 기록합니다"
                            : "원수업 확인 기록을 취소(CLEAR)합니다"
                      }
                      items={[
                        {
                          badge: getSourceLessonActionMeta(selectedAction).label,
                          tone: getSourceLessonActionMeta(selectedAction).tone,
                          message:
                            selectedAction === SOURCE_LESSON_HELD
                              ? "주차 시간표의 '실시 확인 필요' 표시가 해제되어 출력·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 정상 수업으로 셉니다."
                              : selectedAction === SOURCE_LESSON_NOT_HELD
                                ? "주차 시간표에 '원수업 미실시 확인'으로 표시되고 출력·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 제외됩니다. 원장 시수와 결손은 설정된 기준에 따라 반영합니다."
                                : "확인 기록을 취소해 다시 '원수업 실시 확인 필요' 상태로 되돌립니다. 보강 미실시 정정을 승인 상태로 복원하려면 먼저 확인 취소가 필요합니다.",
                        },
                      ]}
                    />
                  )}

                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <label htmlFor="source-lesson-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#0f172a" }}>
                        {selectedAction === SOURCE_LESSON_ACTION_CLEAR ? "확인 취소 사유 (필수)" : "원수업 실시 확인 사유 (필수)"}
                      </label>
                      <span style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums", color: charOver ? "#c92a2a" : "#64748b", fontWeight: charOver ? 700 : 500 }}>
                        {charCount} / {MAX_NOT_HELD_REASON_LEN}자
                      </span>
                    </div>

                    {quickChips.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {quickChips.map((chip) => (
                          <button key={chip} type="button" className="btn btn-sm" style={{ fontSize: 11.5 }} onClick={() => setReason(chip)}>{chip}</button>
                        ))}
                      </div>
                    )}

                    <textarea
                      id="source-lesson-reason"
                      className="input"
                      rows={3}
                      maxLength={MAX_NOT_HELD_REASON_LEN + 20}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="담당 교사 확인 내용 등 사유를 입력하세요 (500자 이내, 사유·처리자는 일과계에게만 공개)"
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
                      className={`btn btn-sm ${selectedAction === SOURCE_LESSON_NOT_HELD ? "btn-danger" : selectedAction === SOURCE_LESSON_HELD ? "btn-green" : "btn-primary"}`}
                      disabled={!validation.valid || saving}
                    >
                      {saving
                        ? "저장 중..."
                        : selectedAction === SOURCE_LESSON_HELD
                          ? "원수업 실시 확인 저장"
                          : selectedAction === SOURCE_LESSON_NOT_HELD
                            ? "원수업 미실시 확인 저장"
                            : "원수업 확인 취소(CLEAR)"}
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
                  <span>{eligibility.blockedReason}</span>
                  <Dialog.Close asChild>
                    <button type="button" className="btn btn-sm">닫기</button>
                  </Dialog.Close>
                </div>
              )}

              {/* 누적 원수업 확인 이력 */}
              <div style={{ borderTop: "1px solid #e2e8f0", paddingTop: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                  <History size={14} color="#3b5bdb" /> 원수업 실시 확인 이력 ({history.length}건)
                </div>
                {history.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "#64748b" }}>아직 원수업 실시 확인 이력이 없습니다.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 200, overflowY: "auto" }}>
                    {history.map((h, idx) => {
                      const actMeta = getSourceLessonActionMeta(h.action);
                      const prevMeta = getSourceLessonStateMeta(h.prevResult);
                      const newMeta = getSourceLessonStateMeta(h.newResult);
                      const bg = actMeta.tone === "green" ? "#f0fdf4" : actMeta.tone === "red" ? "#fff5f5" : "#fffbeb";
                      const border = actMeta.tone === "green" ? "#bbf7d0" : actMeta.tone === "red" ? "#fecaca" : "#fde68a";
                      return (
                        <div
                          key={`${h.decidedAt || idx}-${idx}`}
                          style={{ padding: "8px 10px", borderRadius: 8, background: bg, border: `1px solid ${border}`, fontSize: 12, display: "flex", flexDirection: "column", gap: 4 }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span className={`badge badge-${actMeta.tone}`}>{actMeta.symbol} {actMeta.label}</span>
                            <span className="badge badge-gray">{prevMeta.shortLabel} → {newMeta.shortLabel}</span>
                            {h.slotFound === false && <span className="badge badge-amber">시간표 칸 미발견</span>}
                            <span style={{ color: "#475569", fontVariantNumeric: "tabular-nums" }}>
                              {h.decidedBy || h.decidedById || (isAdmin ? "-" : "비공개")} · {h.decidedAt || "-"}
                            </span>
                          </div>
                          <div style={{ color: h.reason ? "#1e293b" : "#64748b" }}>
                            {h.reason || (isAdmin ? "-" : "확인 사유·처리자는 일과계 담당자에게만 공개됩니다.")}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
