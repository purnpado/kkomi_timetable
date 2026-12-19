import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, CheckCircle2, Lock, RefreshCw, Save, Scale, ShieldCheck, XCircle } from "lucide-react";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { formatCreditedLabel, MAX_CREDIT_REASON_RUNES } from "../timetable/substitutionCreditUtils";
import LinkedMakeupsSection from "../timetable/LinkedMakeupsSection";
import { isActionableLinkedMakeup, isActiveLinkedMakeup, isExecutedLinkedMakeup, toggleSameDayConfirmId } from "../timetable/makeupLinkUtils";
import {
  buildCreditPolicyChangePayload,
  buildInitialCreditPolicyActions,
  collectPolicyActiveLinkedMakeups,
  CREDIT_POLICY_ACTION_APPLY,
  CREDIT_POLICY_ACTION_PRESERVE,
  CREDIT_POLICY_REASON_CHIPS,
  formatPolicyValueLabel,
  reconcilePolicyMakeupActions,
  reconcilePolicySameDayConfirmIds,
  setAllCreditPolicyActions,
  setItemCreditPolicyAction,
  summarizeCreditPolicySelection,
  validateCreditPolicyChangeInput,
} from "./creditPolicyUtils";

// CreditPolicyImpactModal은 타교과 대강 시수 인정 설정 변경 시 영향 미리보기,
// 건별 PRESERVE(기존 결과 보존)·APPLY(새 기준 소급 적용) 선택, 사유 입력과 저장을 처리합니다.
export default function CreditPolicyImpactModal({
  open,
  onOpenChange,
  impact,
  loading = false,
  saving = false,
  errorMsg = "",
  hasOtherChanges = false,
  teachersMap = {},
  onReloadImpact,
  onConfirmPolicy,
  onConfirmNoImpact,
}) {
  const [policyState, setPolicyState] = useState({ itemActions: {}, makeupActions: {}, sameDayConfirmIds: [] });
  const { itemActions, makeupActions, sameDayConfirmIds } = policyState;
  const [reason, setReason] = useState("");

  // 영향 미리보기 결과가 새로 도착하면 기존 선택 중 유효한 항목을 유지하고 막힌 건은 PRESERVE로 고정합니다.
  useEffect(() => {
    if (!open) {
      setPolicyState({ itemActions: {}, makeupActions: {}, sameDayConfirmIds: [] });
      setReason("");
      return;
    }
    if (impact) {
      setPolicyState((prev) => {
        const nextItems = buildInitialCreditPolicyActions(impact, prev.itemActions);
        const nextMk = reconcilePolicyMakeupActions(impact, nextItems, prev.makeupActions);
        return {
          itemActions: nextItems,
          makeupActions: nextMk,
          sameDayConfirmIds: reconcilePolicySameDayConfirmIds(impact, nextItems, nextMk, prev.sameDayConfirmIds),
        };
      });
    }
  }, [open, impact]);

  const items = useMemo(() => (Array.isArray(impact?.items) ? impact.items : []), [impact]);
  const affectedCount = Number(impact?.affectedCount ?? items.length);
  const selection = useMemo(() => summarizeCreditPolicySelection(impact, itemActions), [impact, itemActions]);
  const activeLinkedEntries = useMemo(() => collectPolicyActiveLinkedMakeups(impact, itemActions), [impact, itemActions]);
  const validation = useMemo(
    () => validateCreditPolicyChangeInput({ impact, itemActions, makeupActions, sameDayConfirmIds, reason }),
    [impact, itemActions, makeupActions, sameDayConfirmIds, reason]
  );

  const updateItemActions = (nextItems) => {
    setPolicyState((prev) => {
      const nextMk = reconcilePolicyMakeupActions(impact, nextItems, prev.makeupActions);
      return {
        itemActions: nextItems,
        makeupActions: nextMk,
        sameDayConfirmIds: reconcilePolicySameDayConfirmIds(impact, nextItems, nextMk, prev.sameDayConfirmIds),
      };
    });
  };

  const handleChangeMakeupAction = (mkId, act) => {
    setPolicyState((prev) => {
      const nextMk = { ...prev.makeupActions, [mkId]: act };
      return {
        ...prev,
        makeupActions: nextMk,
        sameDayConfirmIds: reconcilePolicySameDayConfirmIds(impact, prev.itemActions, nextMk, prev.sameDayConfirmIds),
      };
    });
  };

  const handleToggleSameDayConfirm = (mkId, checked) => {
    setPolicyState((prev) => ({
      ...prev,
      sameDayConfirmIds: reconcilePolicySameDayConfirmIds(
        impact,
        prev.itemActions,
        prev.makeupActions,
        toggleSameDayConfirmId(prev.sameDayConfirmIds, mkId, checked)
      ),
    }));
  };

  const blockedWarningItems = useMemo(() => {
    if (!impact || !impact.applyBlockedCount) return [];
    return [
      {
        badge: `소급 불가 ${impact.applyBlockedCount}건`,
        tone: "red",
        message:
          "수동 보충완료 표시가 있거나 대강 연결 정보가 없는 기존 승인 보충이 있는 미인정 대강은 시수 이중 집계를 막기 위해 '새 기준 소급(APPLY)'이 차단되며 '기존 결과 보존(PRESERVE)'으로 고정됩니다.",
      },
    ];
  }, [impact]);

  const handleSubmit = () => {
    if (saving || loading || !impact) return;
    if (affectedCount === 0) {
      onConfirmNoImpact?.();
      return;
    }
    if (!validation.valid) return;
    const payload = buildCreditPolicyChangePayload({ impact, itemActions, makeupActions, sameDayConfirmIds, reason });
    onConfirmPolicy?.(payload);
  };

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!saving) onOpenChange?.(next); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 880, width: "96vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              <Scale size={17} color="#3b5bdb" /> 타교과 대강 시수 인정 기준 변경 · 영향 확인
              <HelpTip
                label="보존과 소급 적용 안내"
                text="기존 결과 보존(PRESERVE)은 지난 대강을 승인 당시 인정 결과로 고정합니다. 새 기준 소급(APPLY)은 바뀐 학교 기준을 반영합니다. 모든 선택은 기준 변경(POLICY) 이력으로 남으며 나중에 사후 변경으로 되돌릴 수 있습니다."
              />
            </Dialog.Title>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading || saving}
              onClick={() => onReloadImpact?.()}
            >
              <RefreshCw size={12} className={loading ? "spin" : ""} /> 영향 다시 확인
            </button>
          </div>

          {errorMsg && (
            <div style={{ marginBottom: 12 }}>
              <AlertBox
                tone="red"
                title="영향 확인 또는 저장 오류"
                items={[{ badge: "확인 필요", tone: "red", message: errorMsg }]}
              />
            </div>
          )}

          {loading && !impact && (
            <div style={{ padding: 28, textAlign: "center", color: "#64748b", fontSize: 13 }}>
              타교과 대강 인정 기준 변경 시 영향 받는 기존 대강을 확인하는 중입니다...
            </div>
          )}

          {impact && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 변경 방향 + 핵심 수치 요약 표 */}
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 12,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>설정 변경</span>
                  <span className={`badge ${impact.currentCrossSubjectSubCredit ? "badge-green" : "badge-gray"}`}>
                    현재: {formatPolicyValueLabel(impact.currentCrossSubjectSubCredit)}
                  </span>
                  <ArrowRight size={14} color="#64748b" />
                  <span className={`badge ${impact.newCrossSubjectSubCredit ? "badge-blue" : "badge-amber"}`}>
                    변경: {formatPolicyValueLabel(impact.newCrossSubjectSubCredit)}
                  </span>
                  {hasOtherChanges && (
                    <span className="badge badge-blue">함께 수정한 다른 학교 설정도 같이 저장됨</span>
                  )}
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8 }}>
                  {[
                    { label: "영향 받는 대강", value: affectedCount, color: "#0f172a" },
                    { label: "소급 시 미인정→인정", value: impact.toCreditCount || 0, color: impact.toCreditCount > 0 ? "#087f5b" : "#94a3b8" },
                    { label: "소급 시 인정→미인정", value: impact.toNoCreditCount || 0, color: impact.toNoCreditCount > 0 ? "#c92a2a" : "#94a3b8" },
                    { label: "소급 불가 (기존 미연결)", value: impact.applyBlockedCount || 0, color: impact.applyBlockedCount > 0 ? "#c92a2a" : "#94a3b8", danger: impact.applyBlockedCount > 0 },
                    {
                      label: "건별 고정 제외",
                      value: impact.pinnedCount || 0,
                      color: "#475569",
                      tip: "승인 또는 사후 변경에서 건별 인정·미인정으로 직접 지정된 대강은 학교 설정 변경의 영향을 받지 않습니다.",
                    },
                  ].map((tile) => (
                    <div key={tile.label} style={{ background: "#fff", border: tile.danger ? "1px solid #fca5a5" : "1px solid #e2e8f0", borderRadius: 8, padding: "8px 10px" }}>
                      <div style={{ fontSize: 11, color: "#64748b", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4 }}>
                        {tile.label}
                        {tile.tip && <HelpTip label={tile.label} text={tile.tip} />}
                      </div>
                      <div style={{ fontSize: 16, fontWeight: 800, color: tile.color, fontVariantNumeric: "tabular-nums" }}>
                        {tile.value}건
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {blockedWarningItems.length > 0 && (
                <AlertBox tone="red" title="보충 연결로 소급 적용이 차단된 건 안내" items={blockedWarningItems} />
              )}

              {affectedCount === 0 ? (
                <AlertBox
                  tone="green"
                  title="기존 대강 영향 없음"
                  items={[
                    {
                      badge: "바로 저장 가능",
                      tone: "green",
                      message: "이 설정 변경으로 시수 인정 여부가 달라지는 기존 일반 기준 대강이 없습니다. 바로 학교 설정을 저장할 수 있습니다.",
                    },
                  ]}
                />
              ) : (
                <>
                  {/* 일괄 선택 바 + 현재 선택 카운트 */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 12.5, fontWeight: 800, color: "#0f172a" }}>건별 처리 선택</span>
                      <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                        보존 {selection.preserveCount}건
                      </span>
                      <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
                        소급 적용 {selection.applyCount}건
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={saving || loading}
                        onClick={() => updateItemActions(setAllCreditPolicyActions(impact, CREDIT_POLICY_ACTION_PRESERVE))}
                      >
                        <ShieldCheck size={13} /> 전체 기존 결과 보존
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={saving || loading || selection.eligibleForApplyCount === 0}
                        title={
                          selection.eligibleForApplyCount === 0
                            ? "소급 적용 가능한 건이 없습니다."
                            : "소급 불가 건을 제외한 나머지 건에 새 기준을 소급 적용합니다."
                        }
                        onClick={() => updateItemActions(setAllCreditPolicyActions(impact, CREDIT_POLICY_ACTION_APPLY))}
                      >
                        가능 건 모두 소급 적용 ({selection.eligibleForApplyCount}건)
                      </button>
                    </div>
                  </div>

                  {/* 영향 건별 테이블 */}
                  <div style={{ maxHeight: 270, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
                    <table className="table" style={{ margin: 0 }}>
                      <thead>
                        <tr>
                          <th style={{ width: 138 }}>일시 · 학급</th>
                          <th>과목 · 원수업 → 대강 교사</th>
                          <th style={{ width: 225 }}>인정 변화 · 주의 표시</th>
                          <th style={{ width: 196 }}>처리 방식</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => {
                          const selected = item.applyBlocked ? CREDIT_POLICY_ACTION_PRESERVE : itemActions[item.requestId] || CREDIT_POLICY_ACTION_PRESERVE;
                          const origTeacherName = teachersMap[item.originalTeacherId]?.name || item.originalTeacherId || "-";
                          const subTeacherName = item.substituteTeacherName || teachersMap[item.substituteTeacherId]?.name || item.substituteTeacherId || "-";
                          const relatedCount = Array.isArray(item.relatedMakeupIds) ? item.relatedMakeupIds.length : 0;
                          const itemLinked = Array.isArray(item.linkedMakeups) ? item.linkedMakeups.filter(isActiveLinkedMakeup) : [];
                          const itemActionableCount = itemLinked.filter(isActionableLinkedMakeup).length;
                          const itemExecutedCount = itemLinked.filter(isExecutedLinkedMakeup).length;
                          return (
                            <tr key={item.requestId} style={item.applyBlocked ? { background: "#fff5f5" } : undefined}>
                              <td style={{ fontVariantNumeric: "tabular-nums", fontSize: 12 }}>
                                <div style={{ fontWeight: 700, color: "#0f172a" }}>{item.targetDate || "정규"}</div>
                                <div style={{ color: "#475569" }}>
                                  {item.className}반 {item.period}교시
                                </div>
                              </td>
                              <td style={{ fontSize: 12.5 }}>
                                <div style={{ fontWeight: 700, color: "#0f172a" }}>{item.originalSubject || "-"}</div>
                                <div style={{ fontSize: 11.5, color: "#475569" }}>
                                  {origTeacherName} → {subTeacherName}
                                </div>
                              </td>
                              <td>
                                <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                                  <span className={`badge ${item.currentCredited ? "badge-green" : "badge-red"}`}>
                                    {item.currentCredited ? <CheckCircle2 size={10} /> : <XCircle size={10} />}
                                    {" "}{formatCreditedLabel(item.currentCredited)}
                                  </span>
                                  <ArrowRight size={11} color="#64748b" />
                                  <span className={`badge ${item.newCredited ? "badge-green" : "badge-red"}`}>
                                    {formatCreditedLabel(item.newCredited)}
                                  </span>
                                </div>
                                {(item.applyBlocked || item.legacy || item.drifted || itemLinked.length > 0) && (
                                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                                    {item.applyBlocked && (
                                      <span className="badge badge-red">
                                        <Lock size={10} /> 소급 불가 · 보존 고정
                                      </span>
                                    )}
                                    {item.linkedDebtResolved && (
                                      <span className="badge badge-amber">수동 보충완료 표시</span>
                                    )}
                                    {relatedCount > 0 && (
                                      <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
                                        미연결 보충 {relatedCount}건
                                      </span>
                                    )}
                                    {itemActionableCount > 0 && (
                                      <span
                                        className={`badge ${selected === CREDIT_POLICY_ACTION_APPLY ? "badge-amber" : "badge-blue"}`}
                                        style={{ fontVariantNumeric: "tabular-nums" }}
                                      >
                                        연결 보강(실시 전) {itemActionableCount}건
                                      </span>
                                    )}
                                    {itemExecutedCount > 0 && (
                                      <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
                                        연결 보강(실시 완료) {itemExecutedCount}건
                                      </span>
                                    )}
                                    {item.legacy && <span className="badge badge-gray">이전 자료</span>}
                                    {item.drifted && <span className="badge badge-amber">기준 변동됨</span>}
                                  </div>
                                )}
                              </td>
                              <td>
                                <div className="segmented-control" role="group" aria-label={`${item.className}반 ${item.period}교시 처리 방식`}>
                                    <button
                                      type="button"
                                      className={`segmented-btn ${selected === CREDIT_POLICY_ACTION_PRESERVE ? "active" : ""}`}
                                      aria-pressed={selected === CREDIT_POLICY_ACTION_PRESERVE}
                                      disabled={saving || loading}
                                      onClick={() => updateItemActions(setItemCreditPolicyAction(impact, itemActions, item.requestId, CREDIT_POLICY_ACTION_PRESERVE))}
                                    >
                                      기존 보존
                                    </button>
                                    <button
                                      type="button"
                                      className={`segmented-btn ${selected === CREDIT_POLICY_ACTION_APPLY ? "active" : ""}`}
                                      aria-pressed={selected === CREDIT_POLICY_ACTION_APPLY}
                                      disabled={saving || loading || item.applyBlocked}
                                      title={item.applyBlocked ? "수동 보충완료 표시 또는 대강 연결 없는 보충이 있어 소급 인정할 수 없습니다." : "새 학교 기준을 이 대강 건에 소급 적용합니다."}
                                      onClick={() => updateItemActions(setItemCreditPolicyAction(impact, itemActions, item.requestId, CREDIT_POLICY_ACTION_APPLY))}
                                    >
                                      {item.applyBlocked ? <><Lock size={11} /> 소급 불가</> : "새 기준 소급"}
                                    </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* 소급 적용(APPLY)으로 미인정→인정이 되는 대강의 연결 보강 처리 선택 */}
                  {activeLinkedEntries.length > 0 && (
                    <LinkedMakeupsSection
                      entries={activeLinkedEntries}
                      selectionActive={true}
                      makeupActions={makeupActions}
                      onChangeAction={handleChangeMakeupAction}
                      sameDayConfirmIds={sameDayConfirmIds}
                      onToggleSameDayConfirm={handleToggleSameDayConfirm}
                      teachersMap={teachersMap}
                      disabled={saving || loading}
                      title="소급 인정 대강의 연결 보강 처리"
                      showSubstitutionColumn={true}
                      validationError={validation.makeupValidation?.error || ""}
                    />
                  )}

                  {/* 사유 입력 + 빠른 사유 칩 */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <label htmlFor="credit-policy-reason" style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b", display: "inline-flex", alignItems: "center", gap: 6 }}>
                        기준 변경 사유 메모
                        <span className="badge badge-red">필수</span>
                      </label>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontVariantNumeric: "tabular-nums",
                          color: validation.charCount > MAX_CREDIT_REASON_RUNES ? "#c92a2a" : "#64748b",
                          fontWeight: 700,
                        }}
                      >
                        {validation.charCount} / {MAX_CREDIT_REASON_RUNES}자
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {CREDIT_POLICY_REASON_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          className="btn btn-sm"
                          style={{ padding: "3px 8px", fontSize: 11.5 }}
                          disabled={saving || loading}
                          onClick={() => setReason(chip)}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <textarea
                      id="credit-policy-reason"
                      className="input"
                      rows={2}
                      placeholder="예: 학교 내규 변경으로 이후 대강부터 새 기준을 적용하며, 지난 대강은 승인 당시 기준을 유지합니다."
                      value={reason}
                      disabled={saving || loading}
                      onChange={(e) => setReason(e.target.value)}
                      style={{ resize: "vertical", fontFamily: "inherit", fontSize: 12.5 }}
                    />
                    {!validation.valid && validation.error && (
                      <div style={{ fontSize: 11.5, color: "#c92a2a", fontWeight: 600 }}>
                        {validation.error}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn" disabled={saving}>취소</button>
            </Dialog.Close>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || saving || !impact || (affectedCount > 0 && !validation.valid)}
              onClick={handleSubmit}
            >
              <Save size={14} />{" "}
              {saving
                ? "저장 중..."
                : affectedCount === 0
                  ? "학교 설정 저장"
                  : `보존 ${selection.preserveCount}건 · 소급 ${selection.applyCount}건 적용 후 저장`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
