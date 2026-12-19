import React, { useCallback, useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, CheckCircle2, History, Lock, RefreshCw, Save, Scale, XCircle } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox } from "../../components/ui/SmartVisualKit";
import SubstitutionCreditSelector from "./SubstitutionCreditSelector";
import LinkedMakeupsSection from "./LinkedMakeupsSection";
import {
  autoSameSubjectSubstitution,
  CREDIT_MODE_DEFAULT,
  CREDIT_STAGE_CHANGE,
  formatCreditedLabel,
  formatCreditModeLabel,
  formatCreditStageLabel,
  validateSubstitutionCreditInput,
} from "./substitutionCreditUtils";
import {
  buildConfirmSameDayNotHeldMakeupIds,
  buildLinkedMakeupActionsPayload,
  formatLinkedSameDayConflictMessage,
  formatMakeupLinkResultSummary,
  isActiveLinkedMakeup,
  reconcileMakeupActions,
  reconcileSameDayConfirmIds,
  toggleSameDayConfirmId,
  validateLinkedMakeupActions,
} from "./makeupLinkUtils";

function formatStatusMeta(status) {
  if (status === "APPROVED") return { label: "승인 완료", cls: "badge-green" };
  if (status === "REJECTED") return { label: "반려됨", cls: "badge-red" };
  return { label: "승인 대기", cls: "badge-amber" };
}

// SubstitutionCreditModal은 대강 1건의 시수 인정 판정 근거와 변경 이력을 서버(/api/timetable/requests/credit)에서 조회하고,
// 일과계 담당자에게는 승인 완료 건의 사후 변경 기능을 제공합니다.
export default function SubstitutionCreditModal({
  open,
  onOpenChange,
  requestId,
  serverUrl,
  user,
  isAdmin = false,
  teachersMap = {},
  schoolConfig = null,
  onChanged,
  onNotify,
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [saveErrorMsg, setSaveErrorMsg] = useState("");
  const [view, setView] = useState(null);
  const [creditMode, setCreditMode] = useState(CREDIT_MODE_DEFAULT);
  const [creditReason, setCreditReason] = useState("");
  const [makeupState, setMakeupState] = useState({ actions: {}, sameDayConfirmIds: [] });
  const { actions: makeupActions, sameDayConfirmIds } = makeupState;

  const loadCreditView = useCallback(async ({ preserveSaveError = false, preserveDraft = false } = {}) => {
    if (!requestId || !user?.id) return;
    setLoading(true);
    setErrorMsg("");
    if (!preserveSaveError) setSaveErrorMsg("");
    try {
      const data = await apiFetch(
        serverUrl,
        `/api/timetable/requests/credit?id=${encodeURIComponent(requestId)}`,
        user.id
      );
      setView(data);
      if (!preserveDraft) {
        setCreditMode(data?.mode || CREDIT_MODE_DEFAULT);
        setCreditReason("");
      }
      setMakeupState((prev) => {
        const actions = reconcileMakeupActions(data?.linkedMakeups, prev.actions);
        return { actions, sameDayConfirmIds: reconcileSameDayConfirmIds(data?.linkedMakeups, actions, prev.sameDayConfirmIds) };
      });
    } catch (err) {
      setView(null);
      setErrorMsg(err?.message || "대강 시수 인정 이력을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [requestId, serverUrl, user?.id]);

  useEffect(() => {
    if (open && requestId) {
      loadCreditView();
    } else if (!open) {
      setErrorMsg("");
      setSaveErrorMsg("");
      setCreditReason("");
      setMakeupState({ actions: {}, sameDayConfirmIds: [] });
    }
  }, [open, requestId, loadCreditView]);

  const crossSubjectSubCredit = Boolean(schoolConfig?.crossSubjectSubCredit);
  const sameSubject = view
    ? autoSameSubjectSubstitution(
        {
          partnerId: view.substituteTeacherId,
          sourceCell: { subject: view.originalSubject },
          targetCell: { subject: view.actualSubject },
        },
        teachersMap
      )
    : true;

  const canChange = Boolean(isAdmin && view && view.status === "APPROVED");
  const validation = view
    ? validateSubstitutionCreditInput({
        mode: creditMode,
        reason: creditReason,
        defaultCredited: view.defaultCredited,
        stage: CREDIT_STAGE_CHANGE,
        currentMode: view.mode,
        currentCredited: view.credited,
      })
    : { valid: false };

  const linkedMakeups = Array.isArray(view?.linkedMakeups) ? view.linkedMakeups : [];
  const hasActiveLinkedMakeups = linkedMakeups.some(isActiveLinkedMakeup);
  const isRaisingToCredit = Boolean(canChange && view && !view.credited && validation.credited);
  const blockedCreditRaise = Boolean(view?.creditRaiseBlocked && isRaisingToCredit);
  const makeupSelectionActive = Boolean(isRaisingToCredit && !blockedCreditRaise && hasActiveLinkedMakeups);
  const makeupValidation = validateLinkedMakeupActions(linkedMakeups, makeupActions, makeupSelectionActive, sameDayConfirmIds);

  useEffect(() => {
    if (!makeupSelectionActive) {
      setMakeupState((prev) => (prev.sameDayConfirmIds.length > 0 ? { ...prev, sameDayConfirmIds: [] } : prev));
    }
  }, [makeupSelectionActive]);

  const handleSaveChange = async () => {
    if (!canChange || !validation.valid || blockedCreditRaise || !makeupValidation.valid || saving) return;
    setSaving(true);
    setSaveErrorMsg("");
    try {
      const body = { requestId: view.requestId, creditMode, creditReason: creditReason.trim() };
      if (isRaisingToCredit) {
        const mActions = buildLinkedMakeupActionsPayload(linkedMakeups, makeupActions);
        if (Object.keys(mActions).length > 0) body.makeupActions = mActions;
        const confirmIds = buildConfirmSameDayNotHeldMakeupIds(linkedMakeups, mActions, sameDayConfirmIds);
        if (confirmIds.length > 0) body.confirmSameDayNotHeldMakeupIds = confirmIds;
      }
      const res = await apiFetch(serverUrl, "/api/timetable/requests/credit", user.id, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const makeupSummary = formatMakeupLinkResultSummary(res?.makeupLinkResult);
      onNotify?.(
        "대강 시수 인정 변경 완료",
        `${view.targetDate || ""} ${view.className}반 ${view.period}교시 판정이 ${formatCreditedLabel(validation.credited)}(으)로 변경되었습니다.${makeupSummary ? ` (${makeupSummary})` : ""}`
      );
      setMakeupState({ actions: {}, sameDayConfirmIds: [] });
      await loadCreditView();
      onChanged?.();
    } catch (err) {
      const msg = formatLinkedSameDayConflictMessage(err, "변경 처리 중 오류가 발생했습니다.");
      setSaveErrorMsg(msg);
      onNotify?.("시수 인정 변경 실패", msg, true);
      if (Number(err?.status) === 409) await loadCreditView({ preserveSaveError: true, preserveDraft: true });
    } finally {
      setSaving(false);
    }
  };

  const statusMeta = formatStatusMeta(view?.status);
  const originalTeacherName =
    teachersMap[view?.originalTeacherId]?.name || view?.originalTeacherId || "-";
  const substituteTeacherName =
    view?.substituteTeacherName || teachersMap[view?.substituteTeacherId]?.name || view?.substituteTeacherId || "-";
  const requesterName = teachersMap[view?.requesterId]?.name || view?.requesterId || "";
  const history = Array.isArray(view?.history) ? view.history : [];

  // 시수 변경 전 확인이 필요한 보충 내역과 기준 변경을 안내합니다.
  const relatedMakeupIds = Array.isArray(view?.relatedMakeupIds) ? view.relatedMakeupIds : [];
  const linkedNoticeItems = [];
  if (view?.defaultDrifted) {
    linkedNoticeItems.push({
      badge: "기본 기준 변경",
      tone: "amber",
      message: "승인 당시와 현재의 기본 기준이 달라 시수 인정 결과가 달라졌을 수 있습니다. 판정 이력을 확인해 주세요.",
    });
  }
  if (view?.creditRaiseBlocked) {
    const reasons = [];
    if (view.linkedDebtResolved) reasons.push("원장 미보충 항목 수동 보충완료 표시");
    if (relatedMakeupIds.length > 0) {
      reasons.push(`대강 연결 없는 같은 학급·과목 승인 보충 ${relatedMakeupIds.length}건`);
    }
    linkedNoticeItems.push({
      badge: "인정 변경 차단 · 기존 미연결 자료",
      tone: "red",
      message: `${reasons.length > 0 ? `${reasons.join(", ")}가 있어 ` : ""}이 대강과의 연결 여부를 알 수 없으므로 시수 이중 집계를 막기 위해 인정 변경이 차단됩니다(기존 표시·보충은 그대로 유지).`,
    });
  }
  if (view?.linkedDebtId && !view?.linkedDebtResolved) {
    linkedNoticeItems.push({
      badge: "원장 미보충 부채",
      tone: "red",
      message: "현재 미인정 판정으로 학기 원장에 미보충 부채가 잡혀 있습니다. 시수 인정으로 바꾸면 부채 집계에서 제외됩니다.",
    });
  }
  if (canChange && view && !view.credited && !view.creditRaiseBlocked && view.makeupDecisionRequired) {
    linkedNoticeItems.push({
      badge: "실시 전 연결 보강 선택 필요",
      tone: "amber",
      message: "시수 인정으로 바꾸려면 아래 연결된 보강 중 실시 전 항목의 유지 또는 취소를 반드시 선택해야 합니다.",
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 760, width: "95vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              <Scale size={17} color="#3b5bdb" /> 대강 시수 인정 판정 · 변경 이력
            </Dialog.Title>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {!isAdmin && (
                <span className="badge badge-gray">
                  <Lock size={11} /> 읽기 전용 · 당사자 열람
                </span>
              )}
              <button type="button" className="btn btn-sm" onClick={loadCreditView} disabled={loading}>
                <RefreshCw size={12} className={loading ? "spin" : ""} /> 새로고침
              </button>
            </div>
          </div>

          {loading && !view && (
            <div style={{ padding: 24, textAlign: "center", color: "#64748b", fontSize: 13 }}>
              대강 시수 인정 이력을 불러오는 중입니다...
            </div>
          )}

          {errorMsg && (
            <div style={{ marginBottom: 12 }}>
              <AlertBox
                tone="red"
                title="이력 조회 불가"
                items={[{ badge: "오류", tone: "red", message: errorMsg }]}
              />
            </div>
          )}

          {view && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {/* 상단 요약 뱃지 + 대상 수업 정보 */}
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge ${statusMeta.cls}`}>{statusMeta.label}</span>
                  <span className={`badge ${view.credited ? "badge-green" : "badge-red"}`}>
                    {view.credited ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                    {" "}현재: {formatCreditedLabel(view.credited)}
                  </span>
                  <span className="badge badge-blue">{formatCreditModeLabel(view.mode)}</span>
                  {view.decision?.overridden && <span className="badge badge-amber">학교 기본 기준과 다름</span>}
                  <span className="badge badge-gray">
                    기본 기준: {formatCreditedLabel(view.defaultCredited)}
                  </span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8, fontSize: 12.5 }}>
                  <div>
                    <div style={{ fontSize: 11, color: "#64748b", fontWeight: 700 }}>적용 일시 · 학급</div>
                    <div style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {view.targetDate || "정규"} · {view.className}반 {view.period}교시
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "#64748b", fontWeight: 700 }}>원과목 · 실제수업</div>
                    <div style={{ fontWeight: 700 }}>
                      {view.originalSubject || "-"}
                      {view.actualSubject && view.actualSubject !== view.originalSubject ? ` → ${view.actualSubject}` : ""}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "#64748b", fontWeight: 700 }}>원수업 → 대강 교사</div>
                    <div style={{ fontWeight: 700 }}>
                      {originalTeacherName} → {substituteTeacherName}
                      {view.requesterId && view.requesterId !== view.originalTeacherId && requesterName ? (
                        <span style={{ fontSize: 11, fontWeight: 500, color: "#64748b", marginLeft: 4 }}>
                          (대리 신청: {requesterName})
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {view.decision && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      flexWrap: "wrap",
                      fontSize: 12,
                      paddingTop: 6,
                      borderTop: "1px dashed #cbd5e1",
                      color: "#334155",
                    }}
                  >
                    <span style={{ fontWeight: 700, color: "#475569" }}>최종 판정</span>
                    <span style={{ color: "#cbd5e1" }}>|</span>
                    <span>
                      처리자 <b>{view.decision.decidedBy || "-"}</b>
                    </span>
                    <span style={{ fontVariantNumeric: "tabular-nums", color: "#64748b" }}>
                      ({view.decision.decidedAt || "-"})
                    </span>
                    {view.decision.reason && (
                      <span>
                        · 사유: <b>{view.decision.reason}</b>
                      </span>
                    )}
                  </div>
                )}
              </div>

              {linkedNoticeItems.length > 0 && (
                <AlertBox
                  tone={view?.creditRaiseBlocked ? "red" : "amber"}
                  title="원장 부채 · 연결 보강 안내"
                  items={linkedNoticeItems}
                />
              )}

              {saveErrorMsg && (
                <AlertBox
                  tone="red"
                  title="시수 인정 변경 거부 · 확인 필요"
                  items={[{ badge: "서버 안내", tone: "red", message: saveErrorMsg }]}
                />
              )}

              {/* 일과계 담당자 사후 변경 폼 */}
              {canChange && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <SubstitutionCreditSelector
                    stage={CREDIT_STAGE_CHANGE}
                    sameSubject={sameSubject}
                    defaultCredited={view.defaultCredited}
                    crossSubjectSubCredit={crossSubjectSubCredit}
                    currentMode={view.mode}
                    currentCredited={view.credited}
                    mode={creditMode}
                    reason={creditReason}
                    onChangeMode={setCreditMode}
                    onChangeReason={setCreditReason}
                    disabled={saving}
                  />
                  {linkedMakeups.length > 0 && (
                    <LinkedMakeupsSection
                      entries={linkedMakeups}
                      selectionActive={makeupSelectionActive}
                      makeupActions={makeupActions}
                      onChangeAction={(mkId, act) =>
                        setMakeupState((prev) => {
                          const actions = { ...prev.actions, [mkId]: act };
                          return { actions, sameDayConfirmIds: reconcileSameDayConfirmIds(linkedMakeups, actions, prev.sameDayConfirmIds) };
                        })
                      }
                      sameDayConfirmIds={sameDayConfirmIds}
                      onToggleSameDayConfirm={(mkId, checked) =>
                        setMakeupState((prev) => ({
                          ...prev,
                          sameDayConfirmIds: reconcileSameDayConfirmIds(linkedMakeups, prev.actions, toggleSameDayConfirmId(prev.sameDayConfirmIds, mkId, checked)),
                        }))
                      }
                      teachersMap={teachersMap}
                      disabled={saving}
                      title={makeupSelectionActive ? "인정 변경 시 연결 보강 처리 선택" : "이 대강에 연결된 보강"}
                      validationError={makeupSelectionActive ? makeupValidation.error : ""}
                    />
                  )}
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!validation.valid || blockedCreditRaise || !makeupValidation.valid || saving}
                      onClick={handleSaveChange}
                    >
                      <Save size={14} /> {saving ? "변경 저장 중..." : "시수 인정 사후 변경 저장"}
                    </button>
                  </div>
                </div>
              )}

              {/* 읽기 전용 또는 미승인 건에서도 연결 보강 이력을 표시 */}
              {!canChange && linkedMakeups.length > 0 && (
                <LinkedMakeupsSection
                  entries={linkedMakeups}
                  selectionActive={false}
                  teachersMap={teachersMap}
                  title="이 대강에 연결된 보강"
                />
              )}

              {/* 판정 · 변경 이력 테이블 */}
              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: "#0f172a", display: "flex", alignItems: "center", gap: 6 }}>
                    <History size={14} color="#3b5bdb" /> 판정 · 사후 변경 이력
                    <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>{history.length}건</span>
                  </div>
                </div>
                {history.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: "#64748b", padding: "10px 12px", background: "#f8fafc", borderRadius: 8 }}>
                    기록된 판정 이력이 아직 없습니다. (승인 완료 후 최초 판정이 기록됩니다.)
                  </div>
                ) : (
                  <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
                    <table className="table" style={{ margin: 0 }}>
                      <thead>
                        <tr>
                          <th style={{ width: 42 }}>#</th>
                          <th style={{ width: 82 }}>단계</th>
                          <th>판정 변화</th>
                          <th>사유 메모</th>
                          <th style={{ width: 150 }}>처리자 · 시각</th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.map((h, idx) => {
                          const isChg = String(h.stage || "").toUpperCase() === CREDIT_STAGE_CHANGE;
                          return (
                            <tr key={`${h.changedAt}-${idx}`}>
                              <td style={{ fontVariantNumeric: "tabular-nums", color: "#64748b" }}>{idx + 1}</td>
                              <td>
                                <span className={`badge ${isChg ? "badge-amber" : "badge-blue"}`}>
                                  {formatCreditStageLabel(h.stage)}
                                </span>
                              </td>
                              <td>
                                <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                                  {isChg && typeof h.prevCredited === "boolean" && (
                                    <>
                                      <span className={`badge ${h.prevCredited ? "badge-green" : "badge-red"}`}>
                                        {formatCreditedLabel(h.prevCredited)}
                                      </span>
                                      <ArrowRight size={12} color="#64748b" />
                                    </>
                                  )}
                                  <span className={`badge ${h.credited ? "badge-green" : "badge-red"}`}>
                                    {formatCreditedLabel(h.credited)}
                                  </span>
                                  <span style={{ fontSize: 11, color: "#64748b" }}>
                                    ({formatCreditModeLabel(h.mode)})
                                  </span>
                                </div>
                              </td>
                              <td style={{ fontSize: 12 }}>
                                {h.reason ? h.reason : <span style={{ color: "#94a3b8" }}>기본 기준 적용</span>}
                              </td>
                              <td style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums" }}>
                                <div style={{ fontWeight: 700 }}>{h.changedBy || "-"}</div>
                                <div style={{ color: "#64748b" }}>{h.changedAt || "-"}</div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn">닫기</button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
