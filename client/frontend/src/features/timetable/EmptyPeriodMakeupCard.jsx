import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarPlus, CheckCircle2, RefreshCw, Send } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { getMondayISO } from "./MultiWeekAbsenceView";
import {
  buildEmptyMakeupSubmitPayload,
  evaluateEmptyMakeupSlots,
  findLinkableSubstitutions,
  getDefaultMakeupWeekdayISO,
  getEmptyMakeupAgreementState,
  getEmptyMakeupWeekGate,
  getLocalTodayISO,
  getWeekdayFromISO,
  isPastDateISO,
  resolveEmptyMakeupSubject,
  validateEmptyMakeupInput,
} from "./emptyMakeupUtils";

const DAYS = ["", "월", "화", "수", "목", "금"];
const INITIAL_WEEK_LOAD_STATE = { status: "idle", requestedMonday: "", loadedMonday: "", cells: [], error: "" };

// EmptyPeriodMakeupCard는 학급의 빈 교시 × 보강 교사 공강 시간에 보강(MAKEUP_CLASS, makeupMode="")을 신청합니다.
export default function EmptyPeriodMakeupCard({
  serverUrl,
  user,
  isAdmin = false,
  cells = [],
  requests = [],
  resolvedSubstitutionIds = [],
  teachers = [],
  teachersMap = {},
  bellSchedule = [],
  schoolConfig = null,
  selectedWeekStart = "",
  onRefresh,
  onNotify,
}) {
  const todayISO = useMemo(() => getLocalTodayISO(), []);
  const classOptions = useMemo(() => {
    const set = new Set((cells || []).map((c) => c.className).filter(Boolean));
    return Array.from(set).sort();
  }, [cells]);

  const teacherOptions = useMemo(() => (teachers || []).filter((t) => t && t.id), [teachers]);
  const defaultTeacherId = useMemo(() => {
    if (teacherOptions.some((t) => t.id === user?.id)) return user.id;
    return teacherOptions[0]?.id || user?.id || "";
  }, [teacherOptions, user?.id]);

  const maxPeriod = useMemo(() => {
    let mp = 7;
    (bellSchedule || []).forEach((b) => {
      if (!b.isBreak && Number(b.period) > mp && Number(b.period) <= 8) mp = Number(b.period);
    });
    (cells || []).forEach((c) => {
      if (Number(c.period) > mp && Number(c.period) <= 8) mp = Number(c.period);
    });
    return mp;
  }, [bellSchedule, cells]);

  const [teacherId, setTeacherId] = useState(defaultTeacherId);
  const [className, setClassName] = useState(classOptions[0] || "");
  const [subject, setSubject] = useState(() => teachersMap[defaultTeacherId]?.subject || "");
  const [subjectEdited, setSubjectEdited] = useState(false);
  const [targetDate, setTargetDate] = useState(() => getDefaultMakeupWeekdayISO(selectedWeekStart));
  const [pastDateConfirmed, setPastDateConfirmed] = useState(false);
  const [period, setPeriod] = useState(7);
  const [room, setRoom] = useState("");
  const [linkedSubstitutionId, setLinkedSubstitutionId] = useState("");
  const [reason, setReason] = useState("보강 시수 확보");
  const [instantApply, setInstantApply] = useState(false);
  const [weekLoadState, setWeekLoadState] = useState(INITIAL_WEEK_LOAD_STATE);
  const [retrySeq, setRetrySeq] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(className)) {
      setClassName(classOptions[0]);
    }
  }, [classOptions, className]);

  useEffect(() => {
    if (!teacherId && defaultTeacherId) {
      setTeacherId(defaultTeacherId);
    }
  }, [defaultTeacherId, teacherId]);

  // 교사 목록이 늦게 로드되어도 사용자가 아직 과목을 입력하지 않았다면 담당 과목 기본값을 채우고,
  // 사용자가 이미 직접 입력한 과목은 덮어쓰지 않고 보존합니다.
  const currentTeacherSubject = teachersMap[teacherId]?.subject || "";
  useEffect(() => {
    setSubject((prev) =>
      resolveEmptyMakeupSubject({
        currentSubject: prev,
        teacherSubject: currentTeacherSubject,
        userEdited: subjectEdited,
        teacherChanged: false,
      })
    );
  }, [currentTeacherSubject, subjectEdited]);

  useEffect(() => {
    setPastDateConfirmed(false);
  }, [targetDate]);

  const targetMonday = useMemo(
    () => (getWeekdayFromISO(targetDate) > 0 ? getMondayISO(targetDate) : ""),
    [targetDate]
  );

  useEffect(() => {
    let alive = true;
    if (!serverUrl || !user?.id || !targetMonday) {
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
          error: toFriendlyApiError(err, "선택한 주차의 시간표를 불러오지 못했습니다."),
        });
      });
    return () => { alive = false; };
  }, [serverUrl, user?.id, targetMonday, requests, retrySeq]);

  const weekGate = useMemo(
    () => getEmptyMakeupWeekGate({ targetDate, targetMonday, weekLoadState }),
    [targetDate, targetMonday, weekLoadState]
  );
  const loadingWeek = weekGate.reason === "LOADING";

  // 주차 시간표가 실제로 로드된 경우에만 슬롯을 판정합니다(이전 주·정규 시간표 폴백 금지).
  const slots = useMemo(
    () =>
      weekGate.ready
        ? evaluateEmptyMakeupSlots({
            weekCells: weekLoadState.cells,
            targetDate,
            className,
            teacherId,
            maxPeriod,
          })
        : [],
    [weekGate.ready, weekLoadState.cells, targetDate, className, teacherId, maxPeriod]
  );

  const availableSlots = useMemo(() => slots.filter((s) => s.status === "AVAILABLE"), [slots]);
  const selectedSlot = useMemo(() => slots.find((s) => s.period === Number(period)) || null, [slots, period]);

  const linkableSubs = useMemo(
    () =>
      findLinkableSubstitutions({
        requests,
        className,
        subject,
        teachersMap,
        crossSubjectSubCredit: Boolean(schoolConfig?.crossSubjectSubCredit),
        resolvedSubstitutionIds,
      }),
    [requests, className, subject, teachersMap, schoolConfig?.crossSubjectSubCredit, resolvedSubstitutionIds]
  );

  useEffect(() => {
    if (linkedSubstitutionId && !linkableSubs.some((s) => s.id === linkedSubstitutionId)) {
      setLinkedSubstitutionId("");
    }
  }, [linkableSubs, linkedSubstitutionId]);

  const validation = validateEmptyMakeupInput({ targetDate, className, period, subject, teacherId });
  const isPastDate = isPastDateISO(targetDate, todayISO);
  const needsPastConfirm = isPastDate && !pastDateConfirmed;
  const agreeState = getEmptyMakeupAgreementState({
    isAdmin,
    instantApply,
    requesterId: user?.id,
    teacherId,
  });
  const isSlotBlocked = Boolean(!weekGate.ready || (selectedSlot && selectedSlot.status !== "AVAILABLE"));
  const canSubmit = Boolean(validation.valid && weekGate.ready && !isSlotBlocked && !needsPastConfirm && !submitting);

  const handleTeacherChange = (nextId) => {
    setTeacherId(nextId);
    setSubject((prev) =>
      resolveEmptyMakeupSubject({
        currentSubject: prev,
        teacherSubject: teachersMap[nextId]?.subject || "",
        userEdited: subjectEdited,
        teacherChanged: true,
      })
    );
  };

  const handleSubjectChange = (nextVal) => {
    setSubjectEdited(true);
    setSubject(nextVal);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    const instant = Boolean(isAdmin && instantApply);
    setSubmitting(true);
    try {
      const payload = buildEmptyMakeupSubmitPayload({
        targetDate,
        className,
        period,
        subject,
        room,
        teacherId,
        reason,
        linkedSubstitutionId,
        user,
        teachersMap,
        isAdmin,
        instantApply: instant,
      });
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onNotify?.(
        instant ? "빈 교시 보강 즉시 반영 완료" : "빈 교시 보강 신청 완료",
        instant
          ? `${targetDate} ${className}반 ${period}교시 ${subject.trim()} 보강이 해당 주 시간표에 반영되었습니다.`
          : `${targetDate} ${className}반 ${period}교시 ${subject.trim()} 보강이 승인 대기열에 등록되었습니다.`
      );
      setRoom("");
      setLinkedSubstitutionId("");
      onRefresh?.();
    } catch (err) {
      onNotify?.("빈 교시 보강 신청 실패", toFriendlyApiError(err, "빈 교시 보강 신청을 등록하지 못했습니다."), true);
    } finally {
      setSubmitting(false);
    }
  };

  const weekday = getWeekdayFromISO(targetDate);

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <CalendarPlus size={15} color="#099268" /> 빈 교시 보강 신청
          </h3>
          <span className="badge badge-green">일회성 · 해당 날짜 한정</span>
          <HelpTip
            label="빈 교시 보강 안내"
            text="대상 학급에 수업이 없는 빈 교시(예: 7교시)와 보강 교사 공강이 겹치는 시간에 보강을 추가합니다. 이미 수업이 있는 교시를 바꾸려면 [수업 대체 보강] 탭을 이용해 주세요."
          />
        </div>
        <span
          className={`badge ${weekGate.reason === "ERROR" ? "badge-red" : weekGate.ready ? "badge-gray" : "badge-amber"}`}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {loadingWeek
            ? "주차 시간표 확인 중..."
            : weekGate.reason === "ERROR"
              ? "주차 시간표 확인 실패"
              : weekGate.ready
                ? `선택일 빈 교시 ${availableSlots.length}칸`
                : "평일 날짜 선택 필요"}
        </span>
      </div>

      <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="grid-4">
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            보강 교사
            <select className="select" value={teacherId} onChange={(e) => handleTeacherChange(e.target.value)}>
              {teacherOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.subject || "과목 미지정"}){t.id === user?.id ? " · 본인" : ""}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            대상 학급
            <select className="select" value={className} onChange={(e) => setClassName(e.target.value)}>
              {classOptions.length === 0 ? (
                <option value="">학급 없음</option>
              ) : (
                classOptions.map((c) => <option key={c} value={c}>{c}반</option>)
              )}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            보강 과목
            <input className="input" value={subject} onChange={(e) => handleSubjectChange(e.target.value)} placeholder="예: 수학" />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            보강 일자 {weekday > 0 ? `(${DAYS[weekday]}요일)` : "(평일 선택)"}
            <input className="input" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </label>
        </div>

        {/* 교시별 빈 교시 · 공강 현황 칩 */}
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "#475569", flexWrap: "wrap" }}>
            <span>보강 교시 선택</span>
            <span className="badge badge-green">빈 교시·공강만 신청 가능</span>
            {loadingWeek && <RefreshCw size={12} color="#64748b" />}
          </div>
          {weekGate.reason === "ERROR" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <AlertBox
                tone="red"
                title="선택한 주차의 실제 시간표를 불러오지 못해 빈 교시를 확인할 수 없습니다"
                items={[
                  {
                    badge: "조회 실패",
                    tone: "red",
                    message: `${weekGate.message} 정규 시간표나 이전 주 기준으로 오판하지 않도록 신청을 차단했습니다.`,
                  },
                ]}
              />
              <div>
                <button type="button" className="btn btn-sm" onClick={() => setRetrySeq((n) => n + 1)}>
                  <RefreshCw size={12} /> 주차 시간표 다시 불러오기
                </button>
              </div>
            </div>
          ) : !weekGate.ready ? (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                background: "#f8fafc",
                border: "1px dashed #cbd5e1",
                fontSize: 12,
                color: "#475569",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              {loadingWeek && <RefreshCw size={13} color="#2563eb" />}
              <span>{weekGate.message}</span>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))", gap: 6 }}>
              {slots.map((s) => {
                const active = Number(period) === s.period;
                const ok = s.status === "AVAILABLE";
                return (
                  <button
                    key={s.period}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPeriod(s.period)}
                    style={{
                      padding: "7px 8px",
                      borderRadius: 8,
                      textAlign: "left",
                      cursor: "pointer",
                      border: active ? "2px solid #2563eb" : ok ? "1px solid #8ce99a" : "1px solid #e2e8f0",
                      background: active ? "#edf2ff" : ok ? "#ebfbee" : "#f8fafc",
                      color: ok ? "#0f172a" : "#64748b",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, fontWeight: 800 }}>
                      <span>{s.period}교시</span>
                      {active && ok && <CheckCircle2 size={12} color="#2563eb" />}
                    </div>
                    <div style={{ fontSize: 10.5, fontWeight: 700, color: ok ? "#087f5b" : s.status === "EVENT_BLOCKED" ? "#b45309" : "#c92a2a", marginTop: 2 }}>
                      {s.label}
                    </div>
                    <div style={{ fontSize: 10, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {s.detail}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {weekGate.ready && isSlotBlocked && selectedSlot && (
          <AlertBox
            tone="red"
            title={`${targetDate} ${className}반 ${selectedSlot.period}교시는 빈 교시 보강을 넣을 수 없습니다`}
            items={[
              {
                badge: selectedSlot.label,
                tone: "red",
                message:
                  selectedSlot.status === "CLASS_BUSY"
                    ? `${selectedSlot.detail}. 기존 수업을 보강으로 바꾸려면 [수업 대체 보강] 탭을 이용해 주세요.`
                    : selectedSlot.detail,
              },
            ]}
          />
        )}

        {isPastDate && validation.valid && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <AlertBox
              tone="amber"
              title={`지난 날짜(${targetDate}) 빈 교시 보강 사후 신청입니다`}
              items={[
                {
                  badge: "사후 기록",
                  tone: "amber",
                  message:
                    "서버는 지난 날짜 보강의 사후 등록을 허용하지만, 승인 시 이미 실시된 보강으로 자동 집계되며 일반 취소가 불가합니다(사후 미실시 정정만 가능).",
                },
              ]}
            />
            <label style={{ fontSize: 12, fontWeight: 700, color: "#92400e", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input type="checkbox" checked={pastDateConfirmed} onChange={(e) => setPastDateConfirmed(e.target.checked)} />
              지난 날짜 보강(사후 기록)이며 승인 시 실시 완료로 집계됨을 확인했습니다.
            </label>
          </div>
        )}

        <div className="grid-2">
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="보강 신청 사유 (예: 결손 시수 보충)" />
          <input className="input" value={room} onChange={(e) => setRoom(e.target.value)} placeholder="보강 교실 (선택, 비워 두면 학급 교실)" />
        </div>

        {linkableSubs.length > 0 && (
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            연결할 시수 미인정 대강 (선택 · 같은 학급·과목 {linkableSubs.length}건)
            <select className="select" value={linkedSubstitutionId} onChange={(e) => setLinkedSubstitutionId(e.target.value)}>
              <option value="">연결 안 함 (일반 빈 교시 보강)</option>
              {linkableSubs.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.targetDate || sub.sourceDate} {sub.sourceCell?.className}반 {sub.sourceCell?.period}교시 {sub.sourceCell?.subject} (대강: {sub.partnerName || teachersMap[sub.partnerId]?.name || sub.partnerId})
                </option>
              ))}
            </select>
          </label>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12 }}>
          <span className={`badge badge-${agreeState.tone}`}>{agreeState.badge}</span>
          <span style={{ color: "#334155", fontWeight: 600 }}>{agreeState.summary}</span>
        </div>

        {!validation.valid && (
          <div style={{ fontSize: 12, color: "#c92a2a", fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
            <AlertTriangle size={13} /> {validation.error}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            <Send size={14} /> {submitting ? "처리 중..." : isAdmin && instantApply ? "빈 교시 보강 즉시 반영" : "빈 교시 보강 신청"}
          </button>
          {isAdmin && (
            <label style={{ fontSize: 12, fontWeight: 700, color: "#087f5b", display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
              <input type="checkbox" checked={instantApply} onChange={(e) => setInstantApply(e.target.checked)} />
              일과계 즉시 반영 (승인 대기 생략)
            </label>
          )}
        </div>
      </form>
    </div>
  );
}
