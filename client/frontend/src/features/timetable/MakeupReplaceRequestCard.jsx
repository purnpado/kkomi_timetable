import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, RefreshCw, Search, Send, Users } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import { addDaysISO } from "./MultiWeekAbsenceView";
import MakeupDonorSurplusBox from "./MakeupDonorSurplusBox";
import {
  buildCandidateQueryString,
  buildMakeupReplaceSubmitPayload,
  canSubmitMakeupReplaceCandidate,
  formatTeacherNames,
  getMakeupReplaceParticipantIds,
  MAKEUP_MODE_REPLACE_LESSON,
  MAKEUP_REQUEST_TYPE,
  validateCandidateQuery,
  validateDonorSurplusInput,
} from "./makeupReplaceUtils";

const DAYS = ["", "월", "화", "수", "목", "금"];

// MakeupReplaceRequestCard는 보강 교사 공강 × 대상 학급 실제 원수업 후보 조회
// (GET /api/timetable/makeup-replace-candidates) 및 수업 대체형 보강 신청을 제공합니다.
export default function MakeupReplaceRequestCard({
  serverUrl,
  user,
  isAdmin = false,
  cells = [],
  teachers = [],
  teachersMap = {},
  selectedWeekStart = "",
  onRefresh,
  onNotify,
}) {
  const todayISO = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const classOptions = useMemo(() => {
    const set = new Set((cells || []).map((c) => c.className).filter(Boolean));
    return Array.from(set).sort();
  }, [cells]);

  const teacherOptions = useMemo(() => {
    const list = (teachers || []).filter((t) => t && t.id);
    return list;
  }, [teachers]);

  const defaultTeacherId = useMemo(() => {
    if (teacherOptions.some((t) => t.id === user?.id)) return user.id;
    return teacherOptions[0]?.id || user?.id || "";
  }, [teacherOptions, user?.id]);

  const [makeupTeacherId, setMakeupTeacherId] = useState(defaultTeacherId);
  const [className, setClassName] = useState(classOptions[0] || "");
  const [subject, setSubject] = useState(() => teachersMap[defaultTeacherId]?.subject || "");
  const [fromDate, setFromDate] = useState(() => (selectedWeekStart && selectedWeekStart >= todayISO ? selectedWeekStart : todayISO));
  const [toDate, setToDate] = useState(() => addDaysISO(selectedWeekStart && selectedWeekStart >= todayISO ? selectedWeekStart : todayISO, 27));

  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [queryError, setQueryError] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [selectedKey, setSelectedKey] = useState("");

  const [room, setRoom] = useState("");
  const [reason, setReason] = useState("보강 시수 확보");
  const [instantApply, setInstantApply] = useState(false);
  const [donorSurplusConfirmed, setDonorSurplusConfirmed] = useState(false);
  const [donorSurplusNote, setDonorSurplusNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (classOptions.length > 0 && !classOptions.includes(className)) {
      setClassName(classOptions[0]);
    }
  }, [classOptions, className]);

  useEffect(() => {
    if (!makeupTeacherId && defaultTeacherId) {
      setMakeupTeacherId(defaultTeacherId);
    }
  }, [defaultTeacherId, makeupTeacherId]);

  const candidateKey = (c) => `${c.date}|${c.className}|${c.period}`;
  const selectedCandidate = useMemo(
    () => candidates.find((c) => candidateKey(c) === selectedKey) || null,
    [candidates, selectedKey]
  );

  const handleTeacherChange = (nextId) => {
    setMakeupTeacherId(nextId);
    const subj = teachersMap[nextId]?.subject || "";
    if (subj) setSubject(subj);
    setSelectedKey("");
  };

  const handleSearchCandidates = async (e) => {
    if (e) e.preventDefault();
    const check = validateCandidateQuery({
      teacherId: makeupTeacherId,
      className,
      from: fromDate,
      to: toDate,
    });
    if (!check.valid) {
      setQueryError(check.error);
      return;
    }
    setQueryError("");
    setLoading(true);
    try {
      const qs = buildCandidateQueryString({
        teacherId: makeupTeacherId,
        className,
        subject,
        from: fromDate,
        to: toDate,
      });
      const res = await apiFetch(serverUrl, `/api/timetable/makeup-replace-candidates?${qs}`, user.id);
      const list = Array.isArray(res) ? res : [];
      setCandidates(list);
      setSearched(true);
      setSelectedKey("");
      setDonorSurplusConfirmed(false);
      setDonorSurplusNote("");
    } catch (err) {
      setQueryError(err.message || "후보 조회에 실패했습니다.");
      onNotify?.("보강 후보 조회 실패", err.message, true);
    } finally {
      setLoading(false);
    }
  };

  const selectedParticipantIds = useMemo(() => {
    if (!selectedCandidate) return [];
    return getMakeupReplaceParticipantIds({
      requestType: MAKEUP_REQUEST_TYPE,
      makeupMode: MAKEUP_MODE_REPLACE_LESSON,
      requesterId: user?.id || "",
      partnerId: selectedCandidate.lesson?.teacherId || "",
      sourceCell: selectedCandidate.lesson,
      targetCell: { teacherId: makeupTeacherId },
    });
  }, [selectedCandidate, user?.id, makeupTeacherId]);

  const isSelectedEligible = selectedCandidate
    ? canSubmitMakeupReplaceCandidate({
      candidate: selectedCandidate,
      makeupTeacherId,
      userId: user?.id,
      isAdmin,
    })
    : false;

  const isInstant = Boolean(isAdmin && instantApply);
  const surplusValidation = isInstant
    ? validateDonorSurplusInput({ confirmed: donorSurplusConfirmed, note: donorSurplusNote })
    : { valid: true, error: "" };

  const canSubmit = Boolean(
    selectedCandidate &&
    isSelectedEligible &&
    String(subject || "").trim() &&
    surplusValidation.valid &&
    !submitting
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedCandidate || !canSubmit) return;
    setSubmitting(true);
    try {
      const payload = buildMakeupReplaceSubmitPayload({
        candidate: selectedCandidate,
        makeupTeacherId,
        subject,
        room,
        reason,
        requesterId: user?.id,
        requesterName: user?.name,
        isAdmin,
        instantApply: isInstant,
        donorSurplusConfirmed,
        donorSurplusNote,
      });
      await apiFetch(serverUrl, "/api/timetable/requests", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onNotify?.(
        isInstant ? "수업 대체형 보강 즉시 반영 완료" : "수업 대체형 보강 신청 완료",
        isInstant
          ? `${selectedCandidate.date} ${selectedCandidate.className}반 ${selectedCandidate.period}교시 원수업(${selectedCandidate.lesson?.subject})이 ${subject.trim()} 보강으로 반영되었습니다.`
          : "상대 교사 동의 대기 상태로 등록되었습니다. 동의 완료 후 일과계가 여유 시수를 확인해 승인합니다."
      );
      setSelectedKey("");
      setRoom("");
      setDonorSurplusConfirmed(false);
      setDonorSurplusNote("");
      onRefresh?.();
      await handleSearchCandidates();
    } catch (err) {
      onNotify?.("수업 대체형 보강 신청 실패", err.message, true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>수업 대체형 보강 신청 (공강 × 학급 원수업)</h3>
          <span className="badge badge-blue">REPLACE_LESSON</span>
          <span className="badge badge-amber">예상 시수 확인</span>
          <HelpTip
            label="수업 대체형 보강 절차"
            text="보강 교사의 공강 시간에 대상 학급의 실제 원수업을 보강 과목으로 바꿉니다(해당 날짜 한정). 일반 교사는 보강 교사 또는 내어주는 교사 본인만 신청할 수 있으며, 상대 교사 동의 후 일과계가 여유 시수를 수동 확인해 승인합니다."
          />
        </div>
      </div>

      <AlertBox
        tone="amber"
        title="예상 시수 확인 안내"
        items={[
          {
            badge: "일과계 최종 확인",
            tone: "amber",
            message: "예상 시수는 확정된 일정과 편제 기준을 바탕으로 표시합니다. 계산에 필요한 정보가 부족하면 수동 확인으로 표시하며, 승인 시 일과계가 여유를 최종 확인합니다.",
          },
        ]}
      />

      {/* 1단계: 후보 조회 폼 */}
      <form onSubmit={handleSearchCandidates} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="grid-4">
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            보강 교사
            <select className="select" value={makeupTeacherId} onChange={(e) => handleTeacherChange(e.target.value)}>
              {teacherOptions.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.subject || "과목 미지정"}){t.id === user?.id ? " · 본인" : ""}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            대상 학급
            <select className="select" value={className} onChange={(e) => { setClassName(e.target.value); setSelectedKey(""); }}>
              {classOptions.length === 0 ? (
                <option value="">학급 없음</option>
              ) : (
                classOptions.map((c) => <option key={c} value={c}>{c}반</option>)
              )}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            보강 과목
            <input
              className="input"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="예: 수학 (같은 과목 원수업 제외)"
            />
          </label>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
            조회 기간 (최대 62일)
            <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <input className="input" type="date" aria-label="후보 조회 시작일" style={{ minWidth: 0 }} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              <span>~</span>
              <input className="input" type="date" aria-label="후보 조회 종료일" style={{ minWidth: 0 }} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "#64748b" }}>
            분반·이동수업·행사·고정 수업·이미 대강/보강이 반영된 교시는 후보에서 자동 제외됩니다.
          </span>
          <button type="submit" className="btn btn-primary btn-sm" disabled={loading || !className}>
            {loading ? <RefreshCw size={13} /> : <Search size={13} />}
            {" "}{loading ? "후보 조회 중..." : "대체 후보 조회"}
          </button>
        </div>

        {queryError && (
          <div style={{ fontSize: 12, color: "#c92a2a", fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
            <AlertTriangle size={13} /> {queryError}
          </div>
        )}
      </form>

      {/* 2단계: 후보 목록 표 */}
      {searched && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: "#0f172a" }}>
              조회된 대체 후보 <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>{candidates.length}건</span>
            </div>
            <span className="badge badge-gray">실제 날짜 시간표 기준</span>
          </div>

          {candidates.length === 0 ? (
            <div style={{ padding: "12px 14px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12.5, color: "#64748b" }}>
              선택한 기간에 보강 교사 공강과 겹치는 대체 가능 원수업이 없습니다. 날짜 범위나 대상 학급을 조정해 다시 조회해 보세요.
            </div>
          ) : (
            <div style={{ maxHeight: 240, overflowY: "auto", overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>일자 · 교시</th>
                    <th>대체될 원수업</th>
                    <th>내어주는 교사</th>
                    <th>여유 시수</th>
                    <th>대기 신청</th>
                    <th>선택</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((c) => {
                    const key = candidateKey(c);
                    const active = key === selectedKey;
                    const eligible = canSubmitMakeupReplaceCandidate({
                      candidate: c,
                      makeupTeacherId,
                      userId: user?.id,
                      isAdmin,
                    });
                    const noSurplus = c.surplusBasis === "PROJECTED" && Number.isInteger(c.surplusHours) && c.surplusHours <= 0;
                    const donorNames = formatTeacherNames(c.donorTeacherIds, teachersMap);
                    const pendingLen = Array.isArray(c.pendingRequests) ? c.pendingRequests.length : 0;
                    return (
                      <tr key={key} style={active ? { background: "#edf2ff" } : undefined}>
                        <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          <b>{c.date}</b> ({DAYS[c.dayOfWeek] || "-"}) {c.period}교시
                        </td>
                        <td>
                          <b>{c.lesson?.subject || "-"}</b>
                          {c.lesson?.room && <span style={{ fontSize: 11.5, color: "#64748b", marginLeft: 5 }}>({c.lesson.room})</span>}
                        </td>
                        <td>{donorNames}</td>
                        <td>
                          {c.surplusBasis === "PROJECTED" && Number.isInteger(c.surplusHours) ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4, fontVariantNumeric: "tabular-nums" }}>
                              <span className={`badge ${c.surplusHours > 0 ? "badge-green" : "badge-amber"}`}>{c.surplusHours > 0 ? "여유" : c.surplusHours === 0 ? "여유 없음" : "부족"} {c.surplusHours > 0 ? "+" : ""}{c.surplusHours}시간</span>
                              <span style={{ fontSize: 12 }}>예상 {c.projectedHours} / 기준 {c.targetHours}시간 · 확인 필요</span>
                            </div>
                          ) : (
                            <span className="badge badge-amber">수동 확인 필요</span>
                          )}
                        </td>
                        <td style={{ fontVariantNumeric: "tabular-nums" }}>
                          {pendingLen > 0 ? <span className="badge badge-amber">대기 {pendingLen}건</span> : <span style={{ color: "#94a3b8", fontSize: 12 }}>없음</span>}
                        </td>
                        <td>
                          {eligible && !noSurplus ? (
                            <button
                              type="button"
                              aria-pressed={active}
                              className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                              onClick={() => {
                                setSelectedKey(key);
                                setDonorSurplusConfirmed(false);
                                setDonorSurplusNote("");
                              }}
                            >
                              {active ? <><CheckCircle2 size={12} /> 선택됨</> : "선택"}
                            </button>
                          ) : (
                            <span className="badge badge-gray">{noSurplus ? "여유 부족 · 선택 불가" : "권한 없음"}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 3단계: 선택한 후보 신청 폼 */}
      {selectedCandidate && (
        <form
          onSubmit={handleSubmit}
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            background: "#f8fafc",
            border: "1.5px solid #91a7ff",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12.5 }}>
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
              {selectedCandidate.date} ({DAYS[selectedCandidate.dayOfWeek]}) {selectedCandidate.period}교시
            </span>
            <span className="badge badge-gray">
              원수업: {selectedCandidate.className}반 {selectedCandidate.lesson?.subject} ({formatTeacherNames(selectedCandidate.donorTeacherIds, teachersMap)})
            </span>
            <ArrowRight size={13} color="#3b5bdb" />
            <span className="badge badge-green">
              보강: {selectedCandidate.className}반 {subject.trim() || "과목 입력 필요"} ({teachersMap[makeupTeacherId]?.name || makeupTeacherId})
            </span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
              fontSize: 12,
              padding: "6px 10px",
              borderRadius: 8,
              background: "#ffffff",
              border: "1px solid #e2e8f0",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 700, color: "#475569" }}>
              <Users size={13} /> 동의 대상 교사
            </span>
            <span style={{ color: "#cbd5e1" }}>|</span>
            {selectedParticipantIds.length > 0 ? (
              selectedParticipantIds.map((pid) => (
                <span key={pid} className="badge badge-blue">{teachersMap[pid]?.name || pid}</span>
              ))
            ) : (
              <span className="badge badge-gray">없음</span>
            )}
            {!isAdmin && (
              <span style={{ color: "#64748b", fontSize: 11.5 }}>
                · 일반 교사 신청은 항상 상대 교사 동의 대기 상태로 등록됩니다.
              </span>
            )}
          </div>

          <div className="grid-2">
            <input
              className="input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="보강 신청 사유 (예: 수학 시수 확보)"
            />
            <input
              className="input"
              value={room}
              onChange={(e) => setRoom(e.target.value)}
              placeholder={`교실 (비워 두면 원수업 교실 '${selectedCandidate.lesson?.room || "유지"}')`}
            />
          </div>

          {isAdmin && (
            <label style={{ fontSize: 12.5, fontWeight: 700, color: "#087f5b", display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={instantApply}
                onChange={(e) => setInstantApply(e.target.checked)}
              />
              일과계 즉시 반영 (승인 대기 생략 · 여유 시수 수동 확인 필수)
            </label>
          )}

          {isInstant && (
            <MakeupDonorSurplusBox
              className={selectedCandidate.className}
              donorSubject={selectedCandidate.lesson?.subject}
              donorTeacherNames={formatTeacherNames(selectedCandidate.donorTeacherIds, teachersMap)}
              confirmed={donorSurplusConfirmed}
              note={donorSurplusNote}
              onChangeConfirmed={setDonorSurplusConfirmed}
              onChangeNote={setDonorSurplusNote}
              disabled={submitting}
            />
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedKey("")}>
              선택 해제
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              <Send size={14} /> {submitting ? "처리 중..." : isInstant ? "여유 확인 후 즉시 반영" : "수업 대체형 보강 신청"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
