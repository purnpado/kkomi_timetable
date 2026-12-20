import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, ArrowRight, CheckCircle2, GitBranch, Users, XCircle } from "lucide-react";
import { getRequestParticipants, isRequestAllParticipantsAgreed } from "./PartnerAgreementBanner";
import { AlertBox } from "./SmartVisualKit";
import SubstitutionCreditSelector from "../../features/timetable/SubstitutionCreditSelector";
import MakeupDonorSurplusBox from "../../features/timetable/MakeupDonorSurplusBox";
import MakeupSameDayConfirmBox from "../../features/timetable/MakeupSameDayConfirmBox";
import MakeupRescheduleCompareBox from "../../features/timetable/MakeupRescheduleCompareBox";
import { getLocalTodayISO } from "../../features/timetable/makeupNotHeldUtils";
import { formatApprovalCommitError, formatRequestCellTeachers } from "../../features/timetable/agreementUiUtils";
import { getRescheduleNextSummary, getRescheduleOriginalSummary, isRescheduleMakeupRequest, isRescheduleOriginalSameDay } from "../../features/timetable/makeupRescheduleUtils";
import { formatEmptyMakeupSummary, formatMakeupReplaceSummary, isEmptyPeriodMakeupRequest, isMakeupReplaceRequest, validateDonorSurplusInput } from "../../features/timetable/makeupReplaceUtils";
import {
  autoSameSubjectSubstitution,
  CREDIT_MODE_DEFAULT,
  CREDIT_STAGE_APPROVAL,
  getDefaultSubstitutionCredit,
  isSubstitutionCreditTarget,
  validateSubstitutionCreditInput,
} from "../../features/timetable/substitutionCreditUtils";

const DAYS = ["", "월", "화", "수", "목", "금"];
const REJECT_CHIPS = ["동시간대 시간표 충돌", "학년 행사 중복", "담임교사 협의 필요", "연강 제한 초과"];
const FORCE_APPROVE_CHIPS = ["교무실 구두 합의 확인", "업무 메신저 합의 확인", "긴급 결보강 일과계 직권 반영"];
const REQUEST_TYPE_LABELS = {
  MOVE: "교시 이동",
  SWAP: "맞교환",
  TRIANGLE: "삼각 연쇄 교환",
  QUAD: "사각 연쇄 교환",
  CHAIN_SWAP: "연쇄 교환",
  SUBSTITUTE: "대강(보강)",
  ABSENCE_SUBSTITUTE: "결근 대강",
  EXTERNAL_TRIP: "외부감독 대강",
  EVENT_TRIP: "행사출장 대강",
  CROSS_WEEK_SWAP: "다른 주 교환",
  BLOCK_MOVE: "블록 통째 이동",
  BLOCK_SWAP: "블록 통째 맞교환",
  MAKEUP_CLASS: "보강",
};

function formatRequestTypeLabel(type, item = null) {
  if (item && isRescheduleMakeupRequest(item)) {
    return isMakeupReplaceRequest(item) ? "보강 재편성 (수업 대체형)" : "보강 일정 재편성";
  }
  if (item && isMakeupReplaceRequest(item)) return "수업 대체형 보강";
  if (item && isEmptyPeriodMakeupRequest(item)) return "빈 교시 보강";
  return REQUEST_TYPE_LABELS[String(type || "").toUpperCase()] || type || "수업 변경";
}

function formatSlot(day, period, dateStr) {
  const dLabel = DAYS[day] ? `${DAYS[day]}요일` : "";
  const pLabel = period ? `${period}교시` : "";
  const base = [dLabel, pLabel].filter(Boolean).join(" ");
  return dateStr ? `${dateStr} ${base}` : base || "-";
}

// ApprovalModal은 시간표 담당교사가 대기열(STAGING) 요청의 변경 전/후 또는
// 3인 이상(삼각·사각) 전체 연쇄 경로(1~4단계)와 참여 교사별 개별 동의 배지를 확인하고
// [최종 선택(서버 반영)] 또는 연속 승인을 수행하는 Radix Dialog 모달입니다.
export default function ApprovalModal({ open, onOpenChange, queue, currentIndex, teachersMap = {}, schoolConfig = null, onCommit }) {
  const [rejectReason, setRejectReason] = useState("");
  const [forceApprove, setForceApprove] = useState(false);
  const [forceApproveReason, setForceApproveReason] = useState("");
  const [creditMode, setCreditMode] = useState(CREDIT_MODE_DEFAULT);
  const [creditReason, setCreditReason] = useState("");
  const [donorSurplusConfirmed, setDonorSurplusConfirmed] = useState(false);
  const [donorSurplusNote, setDonorSurplusNote] = useState("");
  const [confirmOriginalSameDayNotHeld, setConfirmOriginalSameDayNotHeld] = useState(false);
  const [serverSameDayRequired, setServerSameDayRequired] = useState(false);
  const [serverForceApproveRequired, setServerForceApproveRequired] = useState(false);
  const [commitError, setCommitError] = useState(null);
  const todayISO = useMemo(() => getLocalTodayISO(), [open]);
  const item = queue && queue.length > 0 ? queue[Math.min(currentIndex, queue.length - 1)] : null;

  useEffect(() => {
    setRejectReason("");
    setForceApprove(false);
    setForceApproveReason("");
    setCreditMode(CREDIT_MODE_DEFAULT);
    setCreditReason("");
    setDonorSurplusConfirmed(false);
    setDonorSurplusNote("");
    setConfirmOriginalSameDayNotHeld(false);
    setServerSameDayRequired(false);
    setServerForceApproveRequired(false);
    setCommitError(null);
  }, [item?.id, open]);

  if (!item) return null;

  const src = item.sourceCell || {};
  const tgt = item.targetCell || {};
  const chainSteps = Array.isArray(item.chainSteps) ? item.chainSteps : [];
  const isMultiChain = chainSteps.length >= 2;
  const participants = getRequestParticipants(item, teachersMap);
  const agreedCount = participants.filter((p) => p.agreed).length;
  const allParticipantsAgreed = isRequestAllParticipantsAgreed(item, participants);
  const needsForceApprove = (participants.length > 0 && !allParticipantsAgreed) || serverForceApproveRequired;
  const isSubTarget = isSubstitutionCreditTarget(item);
  const isMakeupReplace = isMakeupReplaceRequest(item);
  const isEmptyMakeup = isEmptyPeriodMakeupRequest(item);
  const isReschedule = isRescheduleMakeupRequest(item);
  const makeupReplaceInfo = isMakeupReplace ? formatMakeupReplaceSummary(item, teachersMap) : null;
  const emptyMakeupInfo = isEmptyMakeup ? formatEmptyMakeupSummary(item, teachersMap) : null;
  const rescheduleOrigSummary = isReschedule ? getRescheduleOriginalSummary(item, [], teachersMap) : null;
  const rescheduleNextSummary = isReschedule ? getRescheduleNextSummary(item, teachersMap) : null;
  const requiresOrigSameDayConfirm = isReschedule && (isRescheduleOriginalSameDay(item, [], todayISO) || serverSameDayRequired);
  const crossSubjectSubCredit = Boolean(schoolConfig?.crossSubjectSubCredit);
  const sameSubject = isSubTarget ? autoSameSubjectSubstitution(item, teachersMap) : true;
  const defaultCredited = isSubTarget ? getDefaultSubstitutionCredit(item, teachersMap, crossSubjectSubCredit) : true;
  const creditValidation = isSubTarget
    ? validateSubstitutionCreditInput({ mode: creditMode, reason: creditReason, defaultCredited, stage: CREDIT_STAGE_APPROVAL })
    : { valid: true };
  const surplusValidation = isMakeupReplace
    ? validateDonorSurplusInput({ confirmed: donorSurplusConfirmed, note: donorSurplusNote })
    : { valid: true };
  const canApprove =
    (!needsForceApprove || (forceApprove && forceApproveReason.trim().length > 0)) &&
    creditValidation.valid &&
    surplusValidation.valid &&
    (!requiresOrigSameDayConfirm || confirmOriginalSameDayNotHeld);
  const approveOpts = {
    ...(needsForceApprove ? { forceApprove: true, forceApproveReason: forceApproveReason.trim() } : {}),
    ...(isSubTarget ? { creditMode, creditReason: creditReason.trim() } : {}),
    ...(isMakeupReplace ? { donorSurplusConfirmed, donorSurplusNote: donorSurplusNote.trim() } : {}),
    ...(requiresOrigSameDayConfirm && confirmOriginalSameDayNotHeld ? { confirmOriginalSameDayNotHeld: true } : {}),
  };
  const runCommit = async (approve, reasonText, openNext, opts) => {
    setCommitError(null);
    const res = await onCommit(item.id, approve, reasonText, openNext, opts);
    if (res && res.ok === false && res.error) {
      const formatted = formatApprovalCommitError(res.error, { isReschedule });
      setCommitError(formatted);
      if (formatted.needsSameDayConfirm) {
        setServerSameDayRequired(true);
        setConfirmOriginalSameDayNotHeld(false);
      }
      if (formatted.needsForceApprove) {
        setServerForceApproveRequired(true);
      }
    }
  };
  const originalTeacherNames = formatRequestCellTeachers(src, teachersMap, item.requesterName);
  const targetTeacherNames = formatRequestCellTeachers(tgt, teachersMap, item.partnerName || "보강 미지정");

  const getTeacherAgreeBadge = (teacherId) => {
    if (!teacherId) return null;
    if (teacherId === item.requesterId) {
      return <span className="badge badge-blue">요청자</span>;
    }
    const found = participants.find((p) => p.id === teacherId);
    if (!found) return null;
    return (
      <span className={`badge ${found.agreed ? "badge-green" : "badge-red"}`}>
        {found.agreed ? "동의 완료" : "동의 대기"}
      </span>
    );
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={isMultiChain ? { maxWidth: 820, width: "95vw" } : undefined}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              {isMultiChain && <GitBranch size={17} color="#3b5bdb" />}
              수업 변경·결보강 {isMultiChain ? `${chainSteps.length}단계 연쇄 교환 승인` : "전/후 비교 승인"} ({currentIndex + 1} / {queue.length})
            </Dialog.Title>
            <span className="badge badge-amber">승인 대기 중 · 담당자 최종 확정 전</span>
          </div>

          <div style={{ fontSize: 13, color: "#475569", marginBottom: 12, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            {item.scope === "DATE_ONLY" || item.requestType === "CROSS_WEEK_SWAP" ? (
              <span className="badge badge-blue">일회성 · 해당 일자·주간 한정</span>
            ) : (
              <span className="badge badge-amber">정규 시간표 영구 수정</span>
            )}
            <span className={`badge ${allParticipantsAgreed ? "badge-green" : "badge-red"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
              {participants.length > 0
                ? allParticipantsAgreed
                  ? `참여 교사 전원 동의 (${agreedCount}/${participants.length}명)`
                  : `참여 교사 동의 대기 (${agreedCount}/${participants.length}명 완료)`
                : allParticipantsAgreed
                  ? "본인 이동 · 합의 완료"
                  : "상대 교사 합의 확인 필요"}
            </span>
            <span>
              {item.sourceDate ? `원본일 ${item.sourceDate} ↔ ` : ""}적용일 <b>{item.targetDate || "정규 공통"}</b> · 요청자 <b>{item.requesterName}</b> · 유형{" "}
              <b>{formatRequestTypeLabel(item.requestType, item)}</b> · 사유: {item.reason}
              {item.agreementNote ? ` (참고 메모: ${item.agreementNote})` : ""}
            </span>
          </div>

          {participants.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 6,
                padding: "8px 12px",
                borderRadius: 10,
                background: allParticipantsAgreed ? "#ebfbee" : "#fff5f5",
                border: `1px solid ${allParticipantsAgreed ? "#8ce99a" : "#ffa8a8"}`,
                marginBottom: 14,
                fontSize: 12,
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: "#1e293b", marginRight: 4 }}>
                <Users size={13} /> 참여 교사별 동의 현황
              </span>
              <span className="badge badge-blue">{item.requesterName} (요청자)</span>
              {participants.map((p) => (
                <span key={p.id} className={`badge ${p.agreed ? "badge-green" : "badge-red"}`}>
                  {p.name}: {p.agreed ? "동의 완료" : "동의 대기"}
                </span>
              ))}
              {isReschedule && (
                <span style={{ fontSize: 11.5, color: "#475569", marginLeft: "auto" }}>
                  기존·새 보강(협력 포함)·새 내어주는 교사 동의 필요 (기존 내어준 교사는 알림만 발송)
                </span>
              )}
            </div>
          )}

          {commitError && (
            <div style={{ marginBottom: 12 }}>
              <AlertBox
                tone="red"
                title={commitError.title}
                items={[{ badge: commitError.status ? `HTTP ${commitError.status}` : "오류", tone: "red", message: commitError.hint ? `${commitError.message} — ${commitError.hint}` : commitError.message }]}
              />
            </div>
          )}

          {isMultiChain ? (
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 12.5, fontWeight: 800, color: "#1e3a8a", marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                <GitBranch size={14} /> 전체 연쇄 교환 경로 ({chainSteps.map((s) => `${s.step}단계`).join(" → ")} 일괄 반영)
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {chainSteps.map((st, idx) => (
                  <React.Fragment key={`${st.step}-${st.cellId || idx}`}>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "minmax(0, 1.35fr) minmax(0, 1.15fr)",
                        gap: 10,
                        alignItems: "center",
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: idx === 0 ? "#edf2ff" : "#f8fafc",
                        border: `1px solid ${idx === 0 ? "#91a7ff" : "#cbd5e1"}`,
                      }}
                    >
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>{st.step || idx + 1}단계</span>
                          <b style={{ fontSize: 13.5, color: "#0f172a" }}>
                            {teachersMap[st.teacherId]?.name || st.teacherName || st.teacherId}
                          </b>
                          {getTeacherAgreeBadge(st.teacherId)}
                        </div>
                        <div style={{ fontSize: 12.5, color: "#334155" }}>
                          <b>{st.className}반</b> · {st.subject}
                          <span style={{ color: "#64748b", marginLeft: 6 }}>교실: {st.room || "-"}</span>
                        </div>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "flex-end",
                          gap: 8,
                          flexWrap: "wrap",
                          fontSize: 12.5,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        <span style={{ padding: "4px 8px", borderRadius: 6, background: "#ffffff", border: "1px solid #cbd5e1", color: "#475569" }}>
                          {formatSlot(st.fromDay, st.fromPeriod, st.fromDate)}
                        </span>
                        <ArrowRight size={14} color="#3b5bdb" />
                        <span style={{ padding: "4px 8px", borderRadius: 6, background: "#ffffff", border: "1px solid #748ffc", color: "#1e3a8a", fontWeight: 700 }}>
                          {formatSlot(st.toDay, st.toPeriod, st.toDate)}
                        </span>
                      </div>
                    </div>
                    {idx < chainSteps.length - 1 && (
                      <div style={{ textAlign: "center", fontSize: 11, fontWeight: 700, color: "#64748b", lineHeight: 1 }}>
                        ↓ 다음 연쇄 이동 ({st.step || idx + 1}단계 → {chainSteps[idx + 1].step || idx + 2}단계)
                      </div>
                    )}
                  </React.Fragment>
                ))}
              </div>
            </div>
          ) : isReschedule ? (
            <div style={{ marginBottom: 16 }}>
              <MakeupRescheduleCompareBox
                originalSummary={rescheduleOrigSummary}
                nextSummary={rescheduleNextSummary}
                originalSameDay={requiresOrigSameDayConfirm}
              />
            </div>
          ) : (
            <div className="grid-2" style={{ marginBottom: 16 }}>
              <div className="card" style={{ background: "#f8fafc" }}>
                <div style={{ fontWeight: 700, fontSize: 12.5, color: "#64748b", marginBottom: 8 }}>
                  {isMakeupReplace ? "대체 전 (내어주는 원수업)" : isEmptyMakeup ? "추가 대상 칸 (기존 빈 교시)" : "변경 전 (원 시간표)"}
                </div>
                <div style={{ padding: 12, borderRadius: 8, background: "#fff", border: "1px solid #cbd5e1" }}>
                  <div style={{ fontWeight: 700 }}>
                    {isEmptyMakeup
                      ? `${emptyMakeupInfo.className}반 ${DAYS[emptyMakeupInfo.dayOfWeek] || ""} ${emptyMakeupInfo.period}교시`
                      : `${src.className}반 ${DAYS[src.dayOfWeek] || ""} ${src.period}교시`}
                  </div>
                  <div style={{ fontSize: 14, marginTop: 4 }}>
                    {isEmptyMakeup ? "빈 교시 (기존 수업 없음)" : `${src.subject} (${isMakeupReplace ? makeupReplaceInfo.donorTeacherNames : originalTeacherNames})`}
                  </div>
                  <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
                    {isEmptyMakeup ? `일자: ${emptyMakeupInfo.date || "-"}` : `교실: ${src.room || "-"}`}
                  </div>
                </div>
              </div>

              <div className="card" style={{ background: "#edf2ff", borderColor: "#91a7ff" }}>
                <div style={{ fontWeight: 700, fontSize: 12.5, color: "#364fc7", marginBottom: 8 }}>
                  <ArrowRight size={13} style={{ verticalAlign: "middle" }} />{" "}
                  {isMakeupReplace ? "대체 후 (보강 반영 예정)" : isEmptyMakeup ? "보강 반영 예정 (빈 교시 추가)" : "변경 후 (서버 반영 예정)"}
                </div>
                <div style={{ padding: 12, borderRadius: 8, background: "#fff", border: "1px solid #748ffc" }}>
                  <div style={{ fontWeight: 700 }}>
                    {tgt.className || src.className}반 {DAYS[tgt.dayOfWeek || src.dayOfWeek] || ""} {tgt.period || src.period}교시
                  </div>
                  <div style={{ fontSize: 14, marginTop: 4 }}>
                    {tgt.subject || src.subject} ({isMakeupReplace ? makeupReplaceInfo.makeupTeacherNames : isEmptyMakeup ? emptyMakeupInfo.makeupTeacherNames : targetTeacherNames})
                  </div>
                  <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>교실: {tgt.room || src.room || "-"}</div>
                </div>
              </div>
            </div>
          )}

          {isSubTarget && (
            <div style={{ marginBottom: 14 }}>
              <SubstitutionCreditSelector
                stage={CREDIT_STAGE_APPROVAL}
                sameSubject={sameSubject}
                defaultCredited={defaultCredited}
                crossSubjectSubCredit={crossSubjectSubCredit}
                mode={creditMode}
                reason={creditReason}
                onChangeMode={setCreditMode}
                onChangeReason={setCreditReason}
              />
            </div>
          )}

          {isMakeupReplace && (
            <div style={{ marginBottom: 14 }}>
              <MakeupDonorSurplusBox
                className={makeupReplaceInfo.className}
                donorSubject={makeupReplaceInfo.donorSubject}
                donorTeacherNames={makeupReplaceInfo.donorTeacherNames}
                confirmed={donorSurplusConfirmed}
                note={donorSurplusNote}
                onChangeConfirmed={setDonorSurplusConfirmed}
                onChangeNote={setDonorSurplusNote}
              />
            </div>
          )}

          {requiresOrigSameDayConfirm && (
            <div style={{ marginBottom: 14 }}>
              <MakeupSameDayConfirmBox
                idPrefix="approval-reschedule-orig-same-day"
                checked={confirmOriginalSameDayNotHeld}
                onChange={setConfirmOriginalSameDayNotHeld}
                dateLabel={rescheduleOrigSummary?.date || "-"}
                classLabel={rescheduleOrigSummary?.className ? `${rescheduleOrigSummary.className}반` : "-"}
                periodLabel={rescheduleOrigSummary?.period ? `${rescheduleOrigSummary.period}교시` : "-"}
              />
            </div>
          )}

          {needsForceApprove && (
            <div
              style={{
                marginBottom: 14,
                padding: "10px 12px",
                borderRadius: 10,
                background: "#fff9db",
                border: "1px solid #fcc419",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 800, color: "#9c4221" }}>
                  <AlertTriangle size={14} /> 참여 교사 미동의 상태 · 일반 확정 차단
                </span>
                <span className="badge badge-red">예외 확정 시 사유 필수</span>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: "#1e293b", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={forceApprove}
                  onChange={(e) => setForceApprove(e.target.checked)}
                />
                구두·메신저 합의를 확인하여 일과계 예외 확정으로 반영합니다
              </label>
              {forceApprove && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                    {FORCE_APPROVE_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="btn btn-sm"
                        style={forceApproveReason === chip ? { borderColor: "#d9480f", color: "#d9480f", background: "#fff4e6" } : {}}
                        onClick={() => setForceApproveReason(chip)}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <input
                    className="input"
                    placeholder="예외 확정 사유를 입력하세요 (감사 로그에 처리자와 함께 영구 기록)"
                    value={forceApproveReason}
                    onChange={(e) => setForceApproveReason(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>반려 시 사유 칩 선택 (또는 직접 입력)</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
              {REJECT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="btn btn-sm"
                  style={rejectReason === chip ? { borderColor: "#e03131", color: "#e03131", background: "#fff5f5" } : {}}
                  onClick={() => setRejectReason(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
            <input
              className="input"
              placeholder="반려 사유를 입력하거나 위 칩을 선택하세요"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <button
              className="btn btn-danger"
              onClick={() => { runCommit(false, rejectReason || "담당교사 반려", false); setRejectReason(""); }}
            >
              <XCircle size={15} /> 반려
            </button>

            <div style={{ display: "flex", gap: 8 }}>
              <Dialog.Close asChild>
                <button className="btn">닫기</button>
              </Dialog.Close>
              <button className="btn btn-green" disabled={!canApprove} onClick={() => runCommit(true, "", false, approveOpts)}>
                <CheckCircle2 size={15} /> {needsForceApprove ? "예외 확정(서버 반영)" : "최종 선택(서버 반영)"}
              </button>
              {queue.length > 1 && (
                <button className="btn btn-primary" disabled={!canApprove} onClick={() => runCommit(true, "", true, approveOpts)}>
                  {needsForceApprove ? "예외 확정 후 다음 건" : "승인 후 다음 건 열기"}
                </button>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
