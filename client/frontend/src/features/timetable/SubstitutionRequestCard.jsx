import React, { useEffect, useMemo, useState } from "react";
import { PlusCircle, UserCheck } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import { getMondayISO } from "./MultiWeekAbsenceView";
import SubstitutionCreditSelector from "./SubstitutionCreditSelector";
import SubstitutionSlotAlerts from "./SubstitutionSlotAlerts";
import {
  getDefaultMakeupWeekdayISO,
  getLocalTodayISO,
  getWeekdayFromISO,
  isPastDateISO,
} from "./emptyMakeupUtils";
import {
  countSubstitutionEligibleCells,
  formatSubstitutionCellOptionLabel,
  getDateEffectiveCells,
  getSubstitutionAgreementPreview,
  getSubstitutionSlotStatus,
  getSubstitutionWeekGate,
  pickDateSourceIdForDateChange,
  resolveEffectiveSubstitutionSourceCell,
  validateSubstitutionRequestInput,
} from "./substitutionRequestUtils";
import {
  AGREEMENT_FLOW_HELP_TEXT,
  AGREEMENT_MEMO_HELPER,
  AGREEMENT_MEMO_PLACEHOLDER,
  buildManualTimetableRequestPayload,
  buildSubstitutionSubmitNotification,
} from "./agreementUiUtils";
import {
  autoSameSubjectSubstitution,
  CREDIT_MODE_DEFAULT,
  CREDIT_STAGE_APPROVAL,
  getDefaultSubstitutionCredit,
  validateSubstitutionCreditInput,
} from "./substitutionCreditUtils";

const INITIAL_WEEK_LOAD_STATE = {
  status: "idle",
  requestedMonday: "",
  loadedMonday: "",
  cells: [],
  error: "",
};

// SubstitutionRequestCard는 원수업 1교시를 다른 교사에게 맡기는 대강(SUBSTITUTE) 신청 폼입니다.
// 일회성 대강(DATE_ONLY)은 선택 날짜의 실제 주차 시간표 셀을 서버에서 조회해 일치하는 실제 셀만 제출합니다.
export default function SubstitutionRequestCard({
  serverUrl,
  user,
  isAdmin = false,
  isLocked = false,
  cells = [],
  requests = [],
  teachersMap = {},
  partnerTeachers = [],
  schoolConfig = null,
  sourceId,
  setSourceId,
  partnerId,
  setPartnerId,
  reason,
  setReason,
  changeScope,
  setChangeScope,
  selectedWeekStart = "",
  onRefresh,
  onNotify,
}) {
  const todayISO = useMemo(() => getLocalTodayISO(), []);
  const [agreementNote, setAgreementNote] = useState("");
  const [instantApply, setInstantApply] = useState(false);
  const [creditMode, setCreditMode] = useState(CREDIT_MODE_DEFAULT);
  const [creditReason, setCreditReason] = useState("");
  const [targetDate, setTargetDate] = useState(() => getDefaultMakeupWeekdayISO(selectedWeekStart));
  const [dateSourceId, setDateSourceId] = useState("");
  const [pastDateConfirmed, setPastDateConfirmed] = useState(false);
  const [reSubstituteConfirmed, setReSubstituteConfirmed] = useState(false);
  const [weekLoadState, setWeekLoadState] = useState(INITIAL_WEEK_LOAD_STATE);
  const [retrySeq, setRetrySeq] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const effectiveScope = isLocked ? "DATE_ONLY" : changeScope;
  const isDateOnly = effectiveScope === "DATE_ONLY";
  const effectiveTargetDate = isDateOnly ? targetDate : "";

  const targetMonday = useMemo(
    () => (isDateOnly && getWeekdayFromISO(targetDate) > 0 ? getMondayISO(targetDate) : ""),
    [isDateOnly, targetDate]
  );

  // 일회성 대강: 선택 날짜가 속한 주의 실제 주차 시간표를 조회(실패·조회 중 정규 폴백 금지)
  useEffect(() => {
    let alive = true;
    if (!isDateOnly || !serverUrl || !user?.id || !targetMonday) {
      setWeekLoadState(INITIAL_WEEK_LOAD_STATE);
      return () => { alive = false; };
    }
    setWeekLoadState({
      status: "loading",
      requestedMonday: targetMonday,
      loadedMonday: "",
      cells: [],
      error: "",
    });
    apiFetch(serverUrl, `/api/timetable/cells?weekStart=${encodeURIComponent(targetMonday)}`, user.id)
      .then((res) => {
        if (!alive) return;
        setWeekLoadState({
          status: "ready",
          requestedMonday: targetMonday,
          loadedMonday: targetMonday,
          cells: Array.isArray(res) ? res : [],
          error: "",
        });
      })
      .catch((err) => {
        if (!alive) return;
        setWeekLoadState({
          status: "error",
          requestedMonday: targetMonday,
          loadedMonday: "",
          cells: [],
          error: toFriendlyApiError(err, "선택한 주차의 실제 시간표를 불러오지 못했습니다."),
        });
      });
    return () => { alive = false; };
  }, [isDateOnly, serverUrl, user?.id, targetMonday, requests, cells, retrySeq]);

  const weekGate = useMemo(
    () =>
      getSubstitutionWeekGate({
        scope: effectiveScope,
        targetDate: effectiveTargetDate,
        targetMonday,
        weekLoadState,
      }),
    [effectiveScope, effectiveTargetDate, targetMonday, weekLoadState]
  );
  const loadingWeek = isDateOnly && weekGate.reason === "LOADING";

  // 주차 시간표가 실제로 로드된 경우에만 선택일의 실제 수업 목록을 구성합니다.
  const dateCells = useMemo(
    () =>
      isDateOnly && weekGate.ready
        ? getDateEffectiveCells(weekLoadState.cells, effectiveTargetDate)
        : [],
    [isDateOnly, weekGate.ready, weekLoadState.cells, effectiveTargetDate]
  );

  // 선택일 변경 또는 주차 시간표 로드 완료 시 해당일 실제 수업을 자동 선택(일치 셀 우선 유지)
  useEffect(() => {
    if (!isDateOnly || !weekGate.ready) return;
    setDateSourceId((prev) =>
      pickDateSourceIdForDateChange({
        dateCells,
        currentId: prev,
        preferredId: sourceId,
        targetDate: effectiveTargetDate,
      })
    );
  }, [isDateOnly, weekGate.ready, dateCells, effectiveTargetDate, sourceId]);

  useEffect(() => {
    setPastDateConfirmed(false);
  }, [effectiveTargetDate, effectiveScope]);

  const selectedSrcCell = useMemo(() => {
    if (isDateOnly) {
      if (!weekGate.ready) return null;
      return resolveEffectiveSubstitutionSourceCell({
        dateCells,
        selectedId: dateSourceId,
        targetDate: effectiveTargetDate,
      });
    }
    return (cells || []).find((c) => c.id === sourceId) || cells?.[0] || null;
  }, [isDateOnly, weekGate.ready, dateCells, dateSourceId, effectiveTargetDate, cells, sourceId]);

  const selectableCells = isDateOnly ? dateCells : cells || [];
  const activeSelectValue = isDateOnly ? selectedSrcCell?.id || "" : selectedSrcCell?.id || sourceId || "";
  const eligibleDateCellCount = useMemo(
    () => (isDateOnly && weekGate.ready ? countSubstitutionEligibleCells(dateCells) : 0),
    [isDateOnly, weekGate.ready, dateCells]
  );
  const selectedSlotStatus = useMemo(
    () => (isDateOnly && weekGate.ready && selectedSrcCell ? getSubstitutionSlotStatus(selectedSrcCell) : null),
    [isDateOnly, weekGate.ready, selectedSrcCell]
  );

  useEffect(() => {
    setReSubstituteConfirmed(false);
  }, [effectiveTargetDate, effectiveScope, selectedSrcCell?.id]);

  const handleSourceChange = (nextId) => {
    if (isDateOnly) {
      setDateSourceId(nextId);
      if ((cells || []).some((c) => c.id === nextId)) {
        setSourceId?.(nextId);
      }
      return;
    }
    setSourceId?.(nextId);
  };

  const isPastDate =
    isDateOnly &&
    weekGate.ready &&
    dateCells.length > 0 &&
    isPastDateISO(effectiveTargetDate, todayISO);

  const isInstantSub = Boolean(isAdmin && instantApply && partnerId && selectedSrcCell);
  const crossSubjectSubCredit = Boolean(schoolConfig?.crossSubjectSubCredit);
  const instantSubPreviewReq = isInstantSub
    ? {
        requestType: "SUBSTITUTE",
        partnerId,
        sourceCell: selectedSrcCell,
        targetCell: { ...selectedSrcCell, teacherId: partnerId },
      }
    : null;
  const instantSubSameSubject = isInstantSub ? autoSameSubjectSubstitution(instantSubPreviewReq, teachersMap) : true;
  const instantSubDefaultCredited = isInstantSub
    ? getDefaultSubstitutionCredit(instantSubPreviewReq, teachersMap, crossSubjectSubCredit)
    : true;
  const instantCreditValidation = isInstantSub
    ? validateSubstitutionCreditInput({
        mode: creditMode,
        reason: creditReason,
        defaultCredited: instantSubDefaultCredited,
        stage: CREDIT_STAGE_APPROVAL,
      })
    : { valid: true };

  const manualAgreeState = getSubstitutionAgreementPreview({
    isAdmin,
    instantApply,
    requesterId: user?.id,
    partnerId,
    sourceCell: selectedSrcCell,
    teachersMap,
  });

  const submitValidation = validateSubstitutionRequestInput({
    scope: effectiveScope,
    targetDate: effectiveTargetDate,
    weekGate,
    dateCells,
    sourceCell: selectedSrcCell,
    partnerId,
    isInstantSub,
    instantCreditValidation,
    todayISO,
    pastDateConfirmed,
    reSubstituteConfirmed,
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!submitValidation.valid || submitting) return;
    const src = selectedSrcCell;
    const instant = Boolean(isAdmin && instantApply);
    setSubmitting(true);
    try {
      const saved = await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify(
          buildManualTimetableRequestPayload({
            reqType: "SUBSTITUTE",
            scope: effectiveScope,
            targetDate: effectiveTargetDate,
            user,
            partnerId,
            partnerName: teachersMap[partnerId]?.name || partnerId,
            agreementNote,
            sourceCell: src,
            reason,
            isAdmin,
            instantApply,
            isInstantSub,
            creditMode,
            creditReason,
          })
        ),
      });
      const notice = buildSubstitutionSubmitNotification({
        savedRequest: saved,
        instantApply: instant,
        teachersMap,
      });
      onNotify?.(notice.title, notice.message);
      setAgreementNote("");
      setCreditMode(CREDIT_MODE_DEFAULT);
      setCreditReason("");
      setReSubstituteConfirmed(false);
      onRefresh?.();
    } catch (err) {
      onNotify?.("신청 실패", toFriendlyApiError(err, "대강 신청을 등록하지 못했습니다. 잠시 후 다시 시도해 주세요."), true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <UserCheck size={15} color="#3b5bdb" /> 대강 신청 (원수업 → 대강 교사)
          </h3>
          <span className="badge badge-blue">기본: 상대 동의 대기</span>
        </div>
        {isDateOnly && (
          <span
            className={`badge ${
              weekGate.reason === "ERROR" || weekGate.reason === "WEEKEND" || weekGate.reason === "INVALID_DATE"
                ? "badge-red"
                : weekGate.ready
                  ? dateCells.length > 0 && eligibleDateCellCount === 0
                    ? "badge-amber"
                    : "badge-gray"
                  : "badge-amber"
            }`}
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {loadingWeek
              ? "주차 시간표 확인 중..."
              : weekGate.reason === "ERROR"
                ? "주차 시간표 확인 실패"
                : weekGate.ready
                  ? eligibleDateCellCount < dateCells.length
                    ? `대강 가능 ${eligibleDateCellCount}건 / 전체 ${dateCells.length}건`
                    : `선택일 실제 수업 ${dateCells.length}건`
                  : "평일 날짜 선택 필요"}
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: "#1d4ed8" }}>
            <input type="radio" checked={effectiveScope === "DATE_ONLY"} onChange={() => setChangeScope("DATE_ONLY")} />
            일회성 (해당 주·일자만)
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: isLocked ? "#94a3b8" : "#b91c1c" }}>
            <input type="radio" disabled={isLocked} checked={effectiveScope === ""} onChange={() => setChangeScope("")} />
            정규 시간표 영구 수정 {isLocked ? "(잠금됨)" : ""}
          </label>
          {isDateOnly && (
            <input className="input" type="date" style={{ width: 150 }} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          )}
        </div>

        <SubstitutionSlotAlerts
          isDateOnly={isDateOnly}
          effectiveTargetDate={effectiveTargetDate}
          weekGate={weekGate}
          loadingWeek={loadingWeek}
          dateCellsCount={dateCells.length}
          slotStatus={selectedSlotStatus}
          sameTeacherError={submitValidation.code === "SAME_TEACHER" ? submitValidation.error : ""}
          isPastDate={isPastDate}
          reSubstituteConfirmed={reSubstituteConfirmed}
          setReSubstituteConfirmed={setReSubstituteConfirmed}
          pastDateConfirmed={pastDateConfirmed}
          setPastDateConfirmed={setPastDateConfirmed}
          onRetryWeek={() => setRetrySeq((n) => n + 1)}
        />

        <div className="grid-2">
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            {isDateOnly ? `대상 원수업 (${effectiveTargetDate || "날짜 선택"} 실제 주차 시간표)` : "대상 원수업 (정규 시간표)"}
            <select
              className="select"
              value={activeSelectValue}
              disabled={isDateOnly && (!weekGate.ready || dateCells.length === 0)}
              onChange={(e) => handleSourceChange(e.target.value)}
            >
              {isDateOnly && !weekGate.ready ? (
                <option value="">{loadingWeek ? "실제 주차 시간표 확인 중..." : "평일 날짜의 주차 시간표 확인 필요"}</option>
              ) : selectableCells.length === 0 ? (
                <option value="">선택 가능한 수업 없음</option>
              ) : (
                selectableCells.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatSubstitutionCellOptionLabel(c, teachersMap)}
                  </option>
                ))
              )}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            대강 교사
            <select className="select" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              {partnerTeachers.length === 0 ? (
                <option value="">선택 가능한 교사 없음</option>
              ) : (
                partnerTeachers.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.subject})</option>)
              )}
            </select>
          </label>
        </div>

        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="대강 신청 사유 (예: 출장, 병가, 연수)" />

        <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
            <span className={`badge badge-${manualAgreeState.tone}`}>{manualAgreeState.badge}</span>
            <span style={{ color: "#334155", fontWeight: 600 }}>{manualAgreeState.summary}</span>
            <HelpTip label="동의 절차 안내" text={AGREEMENT_FLOW_HELP_TEXT} />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span className="badge badge-gray">참고 메모</span>
              <span style={{ fontSize: 11.5, color: "#64748b" }}>{AGREEMENT_MEMO_HELPER}</span>
            </div>
            <input
              className="input"
              value={agreementNote}
              onChange={(e) => setAgreementNote(e.target.value)}
              placeholder={AGREEMENT_MEMO_PLACEHOLDER}
            />
          </div>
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
          <button type="submit" className="btn btn-primary" disabled={!submitValidation.valid || submitting}>
            <PlusCircle size={15} /> {submitting ? "처리 중..." : isAdmin && instantApply ? "대강 즉시 반영 등록" : "대강 승인 대기 등록"}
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
  );
}
