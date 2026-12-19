import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, CalendarClock, Send, Users } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { addDaysISO } from "./MultiWeekAbsenceView";
import MakeupDonorSurplusBox from "./MakeupDonorSurplusBox";
import MakeupSameDayConfirmBox from "./MakeupSameDayConfirmBox";
import MakeupRescheduleCompareBox from "./MakeupRescheduleCompareBox";
import MakeupRescheduleCandidatePicker from "./MakeupRescheduleCandidatePicker";
import { getLocalTodayISO } from "./makeupNotHeldUtils";
import {
  buildCandidateQueryString,
  formatTeacherNames,
  isMakeupReplaceRequest,
  MAKEUP_MODE_REPLACE_LESSON,
  MAKEUP_REQUEST_TYPE,
  validateCandidateQuery,
} from "./makeupReplaceUtils";
import {
  buildMakeupRescheduleSubmitPayload,
  canRescheduleApprovedMakeup,
  formatMakeupRescheduleError,
  getIsoDayOfWeek,
  getRescheduleOriginalSummary,
  getRescheduleParticipantIds,
  MAKEUP_MODE_BLANK,
  RESCHEDULE_REASON_CHIPS,
  validateMakeupRescheduleInput,
} from "./makeupRescheduleUtils";

const PERIOD_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// MakeupRescheduleModal은 승인된 실시 전 보강(빈 교시·수업 대체형)의 일정 재편성 신청 및
// 일과계 즉시 반영(당일 기존 보강 미실시 확인 포함)을 처리하는 모달입니다.
export default function MakeupRescheduleModal({
  open,
  onOpenChange,
  request,
  requests = [],
  serverUrl,
  user,
  isAdmin = false,
  teachers = [],
  teachersMap = {},
  onChanged,
  onNotify,
}) {
  const todayISO = useMemo(() => getLocalTodayISO(), [open]);
  const origIsReplace = isMakeupReplaceRequest(request);
  const origTarget = request?.targetCell || {};
  const origClass = String(origTarget.className || request?.sourceCell?.className || "").trim();
  const origSubject = String(origTarget.subject || request?.sourceCell?.subject || "").trim();
  const origTeacherId = String(origTarget.teacherId || request?.requesterId || user?.id || "").trim();

  const [nextMode, setNextMode] = useState(MAKEUP_MODE_BLANK);
  const [targetDate, setTargetDate] = useState("");
  const [period, setPeriod] = useState(1);
  const [makeupTeacherId, setMakeupTeacherId] = useState("");
  const [room, setRoom] = useState("");
  const [reason, setReason] = useState(RESCHEDULE_REASON_CHIPS[0]);
  const [instantApply, setInstantApply] = useState(false);
  const [donorSurplusConfirmed, setDonorSurplusConfirmed] = useState(false);
  const [donorSurplusNote, setDonorSurplusNote] = useState("");
  const [confirmOriginalSameDayNotHeld, setConfirmOriginalSameDayNotHeld] = useState(false);
  const [serverSameDayRequired, setServerSameDayRequired] = useState(false);

  const [fromDate, setFromDate] = useState(todayISO);
  const [toDate, setToDate] = useState(() => addDaysISO(todayISO, 27));
  const [loadingCands, setLoadingCands] = useState(false);
  const [searchedCands, setSearchedCands] = useState(false);
  const [candError, setCandError] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [selectedCandKey, setSelectedCandKey] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);

  useEffect(() => {
    if (!open || !request) return;
    const baseDate = request.targetDate && request.targetDate >= todayISO ? request.targetDate : todayISO;
    setNextMode(origIsReplace ? MAKEUP_MODE_REPLACE_LESSON : MAKEUP_MODE_BLANK);
    setTargetDate(baseDate);
    setPeriod(Number(origTarget.period || 1));
    setMakeupTeacherId(origTeacherId);
    setRoom(origTarget.room || "");
    setReason(RESCHEDULE_REASON_CHIPS[0]);
    setInstantApply(false);
    setDonorSurplusConfirmed(false);
    setDonorSurplusNote("");
    setConfirmOriginalSameDayNotHeld(false);
    setServerSameDayRequired(false);
    setFromDate(todayISO);
    setToDate(addDaysISO(todayISO, 27));
    setCandidates([]);
    setSearchedCands(false);
    setSelectedCandKey("");
    setCandError("");
    setErrorInfo(null);
  }, [open, request?.id, todayISO]);

  const eligibility = useMemo(
    () => canRescheduleApprovedMakeup(request, { userId: user?.id, isAdmin, requests, todayISO }),
    [request, user?.id, isAdmin, requests, todayISO]
  );

  const teacherOptions = useMemo(() => {
    const list = (teachers || []).filter((t) => t && t.id);
    if (origTeacherId && !list.some((t) => t.id === origTeacherId)) {
      const fallback = teachersMap[origTeacherId] || { id: origTeacherId, name: origTeacherId };
      return [fallback, ...list];
    }
    return list;
  }, [teachers, teachersMap, origTeacherId]);

  const candKey = (c) => `${c.date}|${c.className}|${c.period}`;
  const selectedCandidate = useMemo(
    () => candidates.find((c) => candKey(c) === selectedCandKey) || null,
    [candidates, selectedCandKey]
  );

  const isReplaceNext = nextMode === MAKEUP_MODE_REPLACE_LESSON;
  const requiresOriginalSameDayConfirm = eligibility.sameDay || serverSameDayRequired;
  const isInstant = Boolean(isAdmin && instantApply);

  const originalSummary = useMemo(
    () => (request ? getRescheduleOriginalSummary({ reschedulesMakeupId: request.id }, [request], teachersMap) : null),
    [request, teachersMap]
  );

  const nextSummary = useMemo(() => {
    const teacherName = teachersMap[makeupTeacherId]?.name || makeupTeacherId || "-";
    const base = { className: origClass, subject: origSubject, isReplace: isReplaceNext, makeupTeacherIds: makeupTeacherId ? [makeupTeacherId] : [], makeupTeacherNames: teacherName };
    if (isReplaceNext) {
      if (!selectedCandidate) return { ...base, date: "", dayOfWeek: 0, period: 0, donorSubject: "", donorTeacherNames: "", room: room || "-" };
      return {
        ...base, date: selectedCandidate.date, dayOfWeek: selectedCandidate.dayOfWeek || getIsoDayOfWeek(selectedCandidate.date),
        period: selectedCandidate.period, donorSubject: selectedCandidate.lesson?.subject || "-",
        donorTeacherNames: formatTeacherNames(selectedCandidate.donorTeacherIds, teachersMap), room: room || selectedCandidate.lesson?.room || "-",
      };
    }
    return { ...base, date: targetDate, dayOfWeek: getIsoDayOfWeek(targetDate), period: Number(period || 0), room: room || origTarget.room || "-" };
  }, [isReplaceNext, selectedCandidate, targetDate, period, origClass, origSubject, makeupTeacherId, room, origTarget.room, teachersMap]);

  const participantIds = useMemo(() => {
    if (!request) return [];
    const uid = String(user?.id || "").trim();
    return getRescheduleParticipantIds(
      {
        requestType: MAKEUP_REQUEST_TYPE,
        makeupMode: isReplaceNext ? MAKEUP_MODE_REPLACE_LESSON : MAKEUP_MODE_BLANK,
        reschedulesMakeupId: request.id,
        requesterId: uid,
        partnerId: isReplaceNext ? selectedCandidate?.lesson?.teacherId || "" : "",
        sourceCell: isReplaceNext ? selectedCandidate?.lesson || null : null,
        targetCell: { teacherId: makeupTeacherId },
      },
      request
    );
  }, [request, isReplaceNext, selectedCandidate, makeupTeacherId, user?.id]);

  const validation = useMemo(() => validateMakeupRescheduleInput({
    originalReq: request, nextMode, targetDate, period: Number(period || 0), makeupTeacherId, candidate: selectedCandidate,
    isAdmin, instantApply: isInstant, donorSurplusConfirmed, donorSurplusNote,
    originalSameDay: requiresOriginalSameDayConfirm, confirmOriginalSameDayNotHeld, todayISO,
  }), [request, nextMode, targetDate, period, makeupTeacherId, selectedCandidate, isAdmin, isInstant, donorSurplusConfirmed, donorSurplusNote, requiresOriginalSameDayConfirm, confirmOriginalSameDayNotHeld, todayISO]);

  const handleSearchCandidates = async () => {
    const check = validateCandidateQuery({ teacherId: makeupTeacherId, className: origClass, from: fromDate, to: toDate });
    if (!check.valid) { setCandError(check.error); return; }
    setCandError(""); setLoadingCands(true);
    try {
      const qs = buildCandidateQueryString({ teacherId: makeupTeacherId, className: origClass, subject: origSubject, from: fromDate, to: toDate });
      const res = await apiFetch(serverUrl, `/api/timetable/makeup-replace-candidates?${qs}`, user.id);
      setCandidates(Array.isArray(res) ? res : []);
      setSearchedCands(true); setSelectedCandKey(""); setDonorSurplusConfirmed(false); setDonorSurplusNote("");
    } catch (err) { setCandError(err.message || "대체 후보 조회에 실패했습니다."); }
    finally { setLoadingCands(false); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!eligibility.canReschedule || !validation.valid || submitting) return;
    setSubmitting(true);
    setErrorInfo(null);
    try {
      const payload = buildMakeupRescheduleSubmitPayload({
        originalReq: request,
        nextMode,
        targetDate,
        period: Number(period || 0),
        makeupTeacherId,
        candidate: selectedCandidate,
        room,
        reason,
        requesterId: user?.id,
        requesterName: user?.name,
        teachersMap,
        isAdmin,
        instantApply: isInstant,
        donorSurplusConfirmed,
        donorSurplusNote,
        originalSameDay: requiresOriginalSameDayConfirm,
        confirmOriginalSameDayNotHeld,
      });
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onNotify?.(
        isInstant ? "보강 일정 즉시 재편성 완료" : "보강 일정 재편성 신청 완료",
        isInstant
          ? `기존 보강이 대체(CANCELLED)되고 ${nextSummary.date} ${nextSummary.period}교시 새 보강이 반영되었습니다.`
          : participantIds.length > 0
            ? "재편성 신청이 등록되었습니다. 동의 대상 교사 전원 동의 및 일과계 승인 전까지 기존 보강은 시간표·원장에 그대로 유지됩니다."
            : "재편성 신청이 등록되었습니다. 일과계 승인 전까지 기존 보강은 시간표·원장에 그대로 유지됩니다."
      );
      onChanged?.();
      onOpenChange?.(false);
    } catch (err) {
      const formatted = formatMakeupRescheduleError(err);
      setErrorInfo(formatted);
      if (formatted.needsSameDayConfirm) {
        setServerSameDayRequired(true);
        setConfirmOriginalSameDayNotHeld(false);
      }
      onNotify?.(formatted.title, formatted.message, true);
      if (formatted.isConflict && !formatted.needsSameDayConfirm) {
        onChanged?.();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 760, width: "95vw", maxHeight: "90vh", overflowY: "auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 17, fontWeight: 800, display: "flex", alignItems: "center", gap: 6 }}>
              <CalendarClock size={17} color="#3b5bdb" /> 승인 보강 일정 재편성
            </Dialog.Title>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="badge badge-blue">학급·과목 고정 ({origClass}반 {origSubject})</span>
              <HelpTip
                label="보강 일정 재편성 기준"
                text="실시 전(당일 포함) 승인 보강의 날짜·교시·보강 교사·방식을 바꿉니다. 새 신청이 승인되기 전까지 기존 보강은 유지되며, 승인 시 기존 보강은 CANCELLED로 보존되고 새 보강으로 대체됩니다. 되돌리기는 제공하지 않습니다."
              />
            </div>
          </div>

          {!request ? (
            <div style={{ padding: 20, textAlign: "center", color: "#64748b", fontSize: 13 }}>
              선택된 보강 정보가 없습니다.
            </div>
          ) : !eligibility.canReschedule ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <AlertBox
                tone="amber"
                title="현재 상태에서는 보강 일정을 재편성할 수 없습니다"
                items={[
                  {
                    badge: eligibility.hasPendingReschedule ? "대기 신청 1건 존재" : "재편성 제한",
                    tone: "amber",
                    message: eligibility.blockedReason,
                  },
                ]}
              />
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <Dialog.Close asChild>
                  <button type="button" className="btn btn-sm">닫기</button>
                </Dialog.Close>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <AlertBox
                tone="blue"
                title="새 승인 전 기존 보강 유지 · 승인 시 원자적 대체"
                items={[
                  {
                    badge: "기존 보강 유지",
                    tone: "blue",
                    message: "신청·동의·반려·철회 동안 기존 보강은 승인 상태로 그대로 유지됩니다. 일과계 승인 시 기존 보강이 대체(CANCELLED)되고 새 보강이 반영됩니다.",
                  },
                ]}
              />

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

              {/* 보강 방식 선택 */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5, fontWeight: 800, color: "#0f172a" }}>새 보강 방식 선택</span>
                <div className="segmented-control" role="tablist" aria-label="새 보강 방식">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isReplaceNext}
                    className={`segmented-btn ${!isReplaceNext ? "active" : ""}`}
                    onClick={() => { setNextMode(MAKEUP_MODE_BLANK); setErrorInfo(null); }}
                  >
                    빈 교시 보강
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isReplaceNext}
                    className={`segmented-btn ${isReplaceNext ? "active" : ""}`}
                    onClick={() => { setNextMode(MAKEUP_MODE_REPLACE_LESSON); setErrorInfo(null); }}
                  >
                    수업 대체형 보강
                  </button>
                </div>
              </div>

              {/* 방식별 새 일정 입력 */}
              {!isReplaceNext ? (
                <div className="grid-4" style={{ gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
                    새 보강 날짜
                    <input className="input" type="date" min={todayISO} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
                    새 교시
                    <select className="select" value={period} onChange={(e) => setPeriod(Number(e.target.value))}>
                      {PERIOD_OPTIONS.map((p) => (
                        <option key={p} value={p}>{p}교시</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
                    보강 담당 교사
                    <select className="select" value={makeupTeacherId} onChange={(e) => setMakeupTeacherId(e.target.value)}>
                      {teacherOptions.map((t) => (
                        <option key={t.id} value={t.id}>{t.name} ({t.subject || "-"})</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
                    교실 (선택)
                    <input className="input" value={room} onChange={(e) => setRoom(e.target.value)} placeholder={origTarget.room || "기존 유지"} />
                  </label>
                </div>
              ) : (
                <MakeupRescheduleCandidatePicker
                  todayISO={todayISO}
                  teacherOptions={teacherOptions}
                  teachersMap={teachersMap}
                  makeupTeacherId={makeupTeacherId}
                  onChangeTeacher={(v) => { setMakeupTeacherId(v); setSelectedCandKey(""); }}
                  fromDate={fromDate}
                  toDate={toDate}
                  onChangeFromDate={setFromDate}
                  onChangeToDate={setToDate}
                  loading={loadingCands}
                  searched={searchedCands}
                  error={candError}
                  candidates={candidates}
                  selectedKey={selectedCandKey}
                  onSelectKey={setSelectedCandKey}
                  onSearch={handleSearchCandidates}
                  userId={user?.id}
                  isAdmin={isAdmin}
                />
              )}

              {/* 기존 vs 신규 비교 박스 */}
              <MakeupRescheduleCompareBox
                originalSummary={originalSummary}
                nextSummary={nextSummary}
                originalSameDay={requiresOriginalSameDayConfirm}
              />

              {/* 동의 대상 교사 */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "7px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: "#475569" }}>
                  <Users size={13} /> 동의 대상 교사
                </span>
                <HelpTip
                  label="보강 재편성 동의 대상"
                  text="기존·새 보강 교사(협력 교사 포함)와 수업 대체형 시 새 내어주는 교사(신청자 제외) 전원 동의가 필요합니다. 일반 교사 신청은 빈 교시 방식이어도 미동의로 시작하며, 기존 내어준 교사는 수업이 돌아오므로 알림만 받습니다."
                />
                {participantIds.length > 0 ? (
                  participantIds.map((pid) => <span key={pid} className="badge badge-blue">{teachersMap[pid]?.name || pid}</span>)
                ) : !(isReplaceNext && !selectedCandidate) ? (
                  <span className="badge badge-green">별도 상대 동의 불필요 (일과계 승인 대기)</span>
                ) : null}
                {isReplaceNext && !selectedCandidate && (
                  <span className="badge badge-amber">후보 선택 시 새 내어주는 교사 추가</span>
                )}
                {isInstant && participantIds.length > 0 && (
                  <span className="badge badge-green">즉시 반영 · 전원 동의 확인 처리</span>
                )}
              </div>

              {/* 사유 입력 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {RESCHEDULE_REASON_CHIPS.map((chip) => (
                    <button key={chip} type="button" className="btn btn-sm" style={{ fontSize: 11.5 }} onClick={() => setReason(chip)}>
                      {chip}
                    </button>
                  ))}
                </div>
                <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="보강 일정 재편성 사유를 입력하세요" />
              </div>

              {/* 일과계 즉시 반영 옵션 */}
              {isAdmin && (
                <label style={{ fontSize: 12.5, fontWeight: 700, color: "#087f5b", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={instantApply} onChange={(e) => setInstantApply(e.target.checked)} />
                  일과계 즉시 반영 (승인 대기 생략 · 기존 보강 즉시 대체)
                </label>
              )}

              {isInstant && isReplaceNext && selectedCandidate && (
                <MakeupDonorSurplusBox
                  className={origClass}
                  donorSubject={selectedCandidate.lesson?.subject}
                  donorTeacherNames={formatTeacherNames(selectedCandidate.donorTeacherIds, teachersMap)}
                  confirmed={donorSurplusConfirmed}
                  note={donorSurplusNote}
                  onChangeConfirmed={setDonorSurplusConfirmed}
                  onChangeNote={setDonorSurplusNote}
                  disabled={submitting}
                />
              )}

              {isInstant && requiresOriginalSameDayConfirm && (
                <MakeupSameDayConfirmBox
                  idPrefix="makeup-reschedule-orig-same-day"
                  checked={confirmOriginalSameDayNotHeld}
                  onChange={setConfirmOriginalSameDayNotHeld}
                  disabled={submitting}
                  dateLabel={originalSummary?.date || "-"}
                  classLabel={origClass ? `${origClass}반` : "-"}
                  periodLabel={originalSummary?.period ? `${originalSummary.period}교시` : "-"}
                />
              )}

              {!validation.valid && validation.error && (
                <div style={{ fontSize: 12, color: "#b91c1c", display: "flex", alignItems: "center", gap: 5 }}>
                  <AlertTriangle size={13} /> {validation.error}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <Dialog.Close asChild>
                  <button type="button" className="btn btn-sm" disabled={submitting}>닫기</button>
                </Dialog.Close>
                <button type="submit" className="btn btn-primary btn-sm" disabled={!validation.valid || submitting}>
                  <Send size={13} />{" "}
                  {submitting ? "처리 중..." : isInstant ? "즉시 재편성 반영 (기존 보강 대체)" : "재편성 신청 (기존 보강 유지)"}
                </button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
