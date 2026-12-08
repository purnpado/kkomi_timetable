import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { Download, FileSpreadsheet, FileText, Lock, Printer, RefreshCw, Shield, SlidersHorizontal, Trash2, Unlock, Upload, UserCheck } from "lucide-react";
import { apiFetch, getAuthToken, hasRole } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import { buildInternalExamNoticeText, copyTextToClipboard } from "../../utils/messengerNotice";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import ActionMenu from "../../components/ui/ActionMenu";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import { TeacherNameTrigger } from "../../components/ui/TeacherProfileModal";
import ExamFairnessPanel from "./ExamFairnessPanel";
import MultiDayExamEditor from "./MultiDayExamEditor";
import InternalExamSwapAndPersonalPanel from "./InternalExamSwapAndPersonalPanel";
import ResetInternalExamModal from "./ResetInternalExamModal";

function calcMinutes(start, end) {
  if (!start || !end) return 45;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const diff = eh * 60 + em - (sh * 60 + sm);
  return diff > 0 ? diff : 45;
}

// InternalExamView는 다중일(3~5일) 교내 지필고사 통합 편성, 연강 감독 방지,
// 일자별 사전 봉인·공개, 당일 아침 긴급 대타 및 한글/엑셀 배정표 출력을 제어합니다.
export default function InternalExamView({ serverUrl, user, onNotify }) {
  const [config, setConfig] = useState(null);
  const [slots, setSlots] = useState([]);
  const [specs, setSpecs] = useState([]);
  const [fairness, setFairness] = useState(null);
  const [roomCatalog, setRoomCatalog] = useState(null);
  const [slotFilterDate, setSlotFilterDate] = useState("ALL");
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [subCandidates, setSubCandidates] = useState([]);
  const [newSubId, setNewSubId] = useState("");
  const [confirmUnsealDate, setConfirmUnsealDate] = useState(null); // null | "" (all) | "YYYY-MM-DD"
  const [viewTab, setViewTab] = useState("schedule"); // "schedule" | "swap" | "fairness"
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const isExamAdmin = hasRole(user, "INTERNAL_EXAM_ADMIN");

  const loadData = useCallback(async () => {
    try {
      const res = await apiFetch(serverUrl, "/api/internal-exam/slots", user.id);
      setConfig(res.config);
      setSlots(res.slots || []);
      setSpecs(res.specs || []);
      setFairness(res.fairness || null);
      setRoomCatalog(res.roomCatalog || null);
    } catch (err) {
      onNotifyRef.current?.("시험감독 조회 오류", err.message, true);
    }
  }, [serverUrl, user?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const examDates = useMemo(() => {
    const set = new Set(config?.examDates || []);
    if (config?.examDate) set.add(config.examDate);
    slots.forEach((s) => {
      if (s.examDate) set.add(s.examDate);
    });
    return Array.from(set).filter(Boolean).sort();
  }, [config?.examDate, config?.examDates, slots]);

  const visibleSlots = useMemo(
    () => (slotFilterDate === "ALL" ? slots : slots.filter((s) => s.examDate === slotFilterDate)),
    [slots, slotFilterDate]
  );

  const handleRegenerate = async () => {
    try {
      const normalizedSpecs = specs
        .filter((sp) => String(sp.subject || "").trim() !== "" || sp.sessionMode === "SELF_STUDY" || sp.sessionMode === "REGULAR_CLASS")
        .map((sp) => ({
        ...sp,
        examDate: sp.examDate || config?.examDate || "",
        period: Number(sp.period),
        grade: Number(sp.grade),
        durationMinutes: Number(sp.durationMinutes) || calcMinutes(sp.startTime, sp.endTime),
        classRooms: Array.isArray(sp.classRooms)
          ? sp.classRooms.filter(Boolean)
          : String(sp.classRooms || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
        studyHallRooms: Array.isArray(sp.studyHallRooms)
          ? sp.studyHallRooms.filter(Boolean)
          : String(sp.studyHallRooms || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
        authorTeacherIds: Array.isArray(sp.authorTeacherIds) ? sp.authorTeacherIds : [],
      }));
      await apiFetch(serverUrl, "/api/internal-exam/generate", user.id, {
        method: "POST",
        body: JSON.stringify({ config, specs: normalizedSpecs }),
      });
      onNotifyRef.current?.("교내 감독 배정 완료", "다중일 시험시간·연강 방지·담임 배제 및 연간 균등화가 반영되었습니다.");
      loadData();
    } catch (err) {
      onNotifyRef.current?.("배정 실패", err.message, true);
    }
  };

  const handleUnseal = async (targetDate = "") => {
    try {
      await apiFetch(serverUrl, "/api/internal-exam/unseal", user.id, {
        method: "POST",
        body: JSON.stringify(targetDate ? { examDate: targetDate } : {}),
      });
      onNotifyRef.current?.(
        targetDate ? `${targetDate} 고사장 발표 완료` : "전체 시험 고사장 발표 완료",
        "전 교원 PC에 고사장 배정이 일괄 공개되었습니다.",
        true
      );
      loadData();
    } catch (err) {
      onNotifyRef.current?.("발표 실패", err.message, true);
    }
  };

  const handleLoadSubCandidates = async (slotId) => {
    setSelectedSlotId(slotId);
    try {
      const recs = await apiFetch(serverUrl, `/api/internal-exam/substitute/recommend?slotId=${slotId}`, user.id);
      setSubCandidates(recs || []);
      if (recs?.length > 0) setNewSubId(recs[0].id);
    } catch (err) {
      onNotifyRef.current?.("대타 추천 오류", err.message, true);
    }
  };

  const handleApplySubstitute = async () => {
    if (!selectedSlotId || !newSubId) return;
    try {
      await apiFetch(serverUrl, "/api/internal-exam/substitute/apply", user.id, {
        method: "POST",
        body: JSON.stringify({ slotId: selectedSlotId, newTeacherId: newSubId }),
      });
      onNotifyRef.current?.("긴급 대타 교체 완료", "대체 교사에게 최상단 긴급 알림이 전송되었습니다.", true);
      setSelectedSlotId("");
      loadData();
    } catch (err) {
      onNotifyRef.current?.("대타 교체 실패", err.message, true);
    }
  };

  const unsealedSet = useMemo(() => new Set(config?.unsealedDates || []), [config?.unsealedDates]);

  const handleImportSpecsXLSX = async (file) => {
    if (!file) return;
    try {
      const form = new FormData();
      form.append("file", file);
      const token = getAuthToken();
      const resp = await fetch(`${serverUrl}/api/internal-exam/import-specs-xlsx`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : { "X-Teacher-ID": user.id },
        body: form,
      });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.error || "시험시간표 엑셀 업로드 실패");
      if (Array.isArray(res.specs) && res.specs.length > 0) {
        setSpecs(res.specs);
        onNotifyRef.current?.("시험시간표 엑셀 업로드 완료", `${res.importedCount}개 교시가 편성표에 채워졌습니다. [규칙·다중일 통합 자동 배정]을 눌러 확정하세요.`);
      }
    } catch (err) {
      onNotifyRef.current?.("엑셀 업로드 실패", err.message, true);
    }
  };

  const exportItems = [
    {
      label: "교내 시험감독 배정표 (.hwpx)",
      icon: FileText,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/hwpx?kind=internal-exam", "교내시험감독_배정표.hwpx").catch((err) => onNotifyRef.current?.("출력 실패", err.message, true)),
    },
    {
      label: "시수·배정 현황 (.xlsx)",
      icon: FileSpreadsheet,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=internal-exam", "교내시험감독_배정_시수표.xlsx").catch((err) => onNotifyRef.current?.("엑셀 실패", err.message, true)),
    },
    {
      label: "시험시간표 업로드 양식 (.xlsx)",
      icon: Download,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=internal-exam-template", "교내시험시간표_업로드양식.xlsx").catch((err) => onNotifyRef.current?.("양식 받기 실패", err.message, true)),
    },
    { separator: true },
    {
      label: "고대비 시험감독 인쇄 / PDF 저장",
      icon: Printer,
      onSelect: () => downloadAuthenticatedFile(serverUrl, "/api/export/print?kind=internal-exam", "시험감독_인쇄판.html", { openInTab: true }).catch((err) => onNotifyRef.current?.("인쇄 실패", err.message, true)),
    },
    {
      label: "메신저 공지문 복사 (쿨메신저·카톡)",
      icon: FileText,
      onSelect: async () => {
        const text = buildInternalExamNoticeText(config, slots, slotFilterDate === "ALL" ? "" : slotFilterDate);
        if (!text) {
          onNotifyRef.current?.("복사할 배정 없음", "먼저 시험감독 자동 배정을 실행해 주세요.", true);
          return;
        }
        const ok = await copyTextToClipboard(text);
        onNotifyRef.current?.(ok ? "시험감독 공지문 복사 완료" : "복사 실패", ok ? "메신저에 바로 붙여넣을 수 있도록 클립보드에 복사했습니다." : "클립보드 접근이 거부되었습니다.", !ok);
      },
    },
  ];

  const examDateRangeLabel = examDates.length > 1
    ? `${examDates[0]} ~ ${examDates[examDates.length - 1]} · ${examDates.length}일간`
    : (config?.examDate || "");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {config && (
        <div className="card" style={{ padding: "14px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: 16.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                  {config.title}{examDateRangeLabel ? ` (${examDateRangeLabel})` : ""}
                  <HelpTip
                    label="사전 봉인 및 자동 배정"
                    text="사전 봉인 중에는 당일 지정 시각(기본 08:20) 전까지 고사실 번호가 숨겨집니다. 담임·해당 교과·출제 교사 배제 및 시·분 겹침 차단이 자동 적용됩니다."
                  />
                </h2>
                <span className={`badge ${config.isSealed ? "badge-amber" : "badge-green"}`}>
                  {config.isSealed ? <Lock size={11} /> : <Unlock size={11} />}
                  {config.isSealed ? `사전 봉인 (${config.unsealTime})` : "전체 공개"}
                </span>
                {fairness && (
                  <span className={`badge ${fairness.overlapConflictCount === 0 ? "badge-green" : "badge-red"}`}>
                    시각 겹침 {fairness.overlapConflictCount || 0}건
                  </span>
                )}
                {fairness?.maxFatigue > 0 && (
                  <span className={`badge ${fairness.fatigueGap <= 1.2 ? "badge-green" : "badge-amber"}`}>
                    피로도 편차 {fairness.fatigueGap}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: "#64748b", marginTop: 3, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span>{config.deputyMode ? "정·부감독 2인" : "정감독 단독"} · 담임·교과 배제 · 시·분 겹침 차단</span>
                {fairness?.selfStudySlotCount > 0 && <span className="badge badge-blue">자습감독 {fairness.selfStudySlotCount}건</span>}
                {fairness?.regularClassExcluded > 0 && <span className="badge badge-gray">정규수업 제외 {fairness.regularClassExcluded}건</span>}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {isExamAdmin && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={rulesOpen ? { borderColor: "var(--primary)", color: "var(--primary)", background: "var(--primary-soft)" } : undefined}
                  onClick={() => setRulesOpen((v) => !v)}
                >
                  <SlidersHorizontal size={13} /> 배정 규칙 설정
                </button>
              )}
              {isExamAdmin && (
                <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                  <Upload size={13} /> 엑셀 업로드
                  <input type="file" accept=".xlsx" style={{ display: "none" }} onChange={(e) => { handleImportSpecsXLSX(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
              )}
              <ActionMenu triggerLabel="출력·인쇄" triggerIcon={FileText} items={exportItems} />
              {isExamAdmin && config.isSealed && (
                <button type="button" className="btn btn-sm" onClick={() => setConfirmUnsealDate("")}>
                  <Unlock size={13} /> 고사장 일괄 발표
                </button>
              )}
              {isExamAdmin && (slots.length > 0 || specs.length > 0 || Boolean(config.examDate)) && (
                <button type="button" className="btn btn-sm btn-danger" onClick={() => setResetOpen(true)}>
                  <Trash2 size={13} /> 초기화
                </button>
              )}
              {isExamAdmin && (
                <button type="button" className="btn btn-primary btn-sm" onClick={handleRegenerate}>
                  <RefreshCw size={13} /> 자동 배정 실행
                </button>
              )}
            </div>
          </div>

          {isExamAdmin && config.isSealed && examDates.length > 1 && (
            <div style={{ marginTop: 10, padding: "7px 10px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "#92400e" }}>일자별 부분 공개:</span>
              {examDates.map((d) =>
                unsealedSet.has(d) ? (
                  <span key={d} className="badge badge-green">{d} 공개됨</span>
                ) : (
                  <button key={d} type="button" className="btn btn-sm" onClick={() => setConfirmUnsealDate(d)}>
                    <Unlock size={12} /> {d} 고사장 공개
                  </button>
                )
              )}
            </div>
          )}

          {isExamAdmin && (
            <>
              {rulesOpen && (
                <div className="surface-flat" style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                  <select className="select" style={{ width: 200, padding: "5px 8px" }} value={config.deputyMode ? "DEPUTY" : "SINGLE"} onChange={(e) => setConfig({ ...config, deputyMode: e.target.value === "DEPUTY" })}>
                    <option value="SINGLE">운영 방식: 정감독 1인 단독</option>
                    <option value="DEPUTY">운영 방식: 정·부감독 2인 공동</option>
                  </select>
                  <select className="select" style={{ width: 235, padding: "5px 8px" }} value={config.balanceMode || "TOTAL_AND_ROLE"} onChange={(e) => setConfig({ ...config, balanceMode: e.target.value, fatigueBalanceOn: e.target.value === "FATIGUE" ? true : config.fatigueBalanceOn })}>
                    <option value="TOTAL_AND_ROLE">균등 기준: 1년 총 횟수 + 정·부 교차</option>
                    <option value="FATIGUE">균등 기준: 피로도 지수 + 연간 횟수</option>
                    <option value="STRICT_ROLE">균등 기준: 정감독·부감독 각각 균등</option>
                  </select>
                  <select className="select" style={{ width: 205, padding: "5px 8px" }} value={config.subjectTeacherPolicy || "CORRIDOR_FIRST"} onChange={(e) => setConfig({ ...config, subjectTeacherPolicy: e.target.value })}>
                    <option value="CORRIDOR_FIRST">담당과목: 복도감독 우선</option>
                    <option value="HQ_STANDBY">담당과목: 평가본부 대기/공강</option>
                  </select>
                  <select className="select" style={{ width: 205, padding: "5px 8px" }} value={config.subjectExcludeMode || "ALL_SUBJECT"} onChange={(e) => setConfig({ ...config, subjectExcludeMode: e.target.value })}>
                    <option value="ALL_SUBJECT">과목 배제: 동일 교과 전체</option>
                    <option value="GRADE_ONLY">과목 배제: 해당 학년 담당만</option>
                    <option value="AUTHORS_ONLY">과목 배제: 출제 교사만</option>
                  </select>
                  <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
                    <input type="checkbox" checked={Boolean(config.fatigueBalanceOn || config.balanceMode === "FATIGUE")} onChange={(e) => setConfig({ ...config, fatigueBalanceOn: e.target.checked })} />
                    피로도 균등화
                  </label>
                  <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
                    <input type="checkbox" checked={config.honoraryParentOn} onChange={(e) => setConfig({ ...config, honoraryParentOn: e.target.checked })} />
                    학부모 명예감독
                  </label>
                  <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
                    <input
                      type="checkbox"
                      checked={specs.some((sp) => Array.isArray(sp.classRooms) && sp.classRooms.includes("별도고사실(독감·감염병)"))}
                      onChange={(e) => {
                        const tag = "별도고사실(독감·감염병)";
                        setSpecs((prev) => prev.map((sp) => {
                          const cur = Array.isArray(sp.classRooms) ? sp.classRooms.filter(Boolean) : [];
                          return { ...sp, classRooms: e.target.checked ? Array.from(new Set([...cur, tag])) : cur.filter((r) => r !== tag) };
                        }));
                      }}
                    />
                    별도 고사실 일괄 개설
                  </label>
                  <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
                    <input type="checkbox" checked={!config.instantRevealMode} onChange={(e) => setConfig({ ...config, instantRevealMode: !e.target.checked, isSealed: !e.target.checked })} />
                    사전 봉인 후 당일 발표
                  </label>
                  <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 5 }}>
                    <input type="checkbox" checked={Boolean(config.preventSameRoomRepeat)} onChange={(e) => setConfig({ ...config, preventSameRoomRepeat: e.target.checked })} />
                    동일 고사실 중복 금지
                  </label>
                </div>
              )}
              <MultiDayExamEditor serverUrl={serverUrl} user={user} config={config} setConfig={setConfig} specs={specs} setSpecs={setSpecs} roomCatalog={roomCatalog} stats={fairness?.stats || []} onNotify={onNotify} />
            </>
          )}
        </div>
      )}

      <Tabs.Root value={viewTab} onValueChange={setViewTab}>
        <Tabs.List className="radix-tabs-list" aria-label="교내 시험감독 세부 탭">
          <Tabs.Trigger value="schedule" className="radix-tabs-trigger">배정표 · 긴급대타 ({visibleSlots.length}건)</Tabs.Trigger>
          <Tabs.Trigger value="swap" className="radix-tabs-trigger">수동 맞교환 · 개인 감독 시간표</Tabs.Trigger>
          <Tabs.Trigger value="fairness" className="radix-tabs-trigger">시수 균등 · 차등 감면 정책</Tabs.Trigger>
        </Tabs.List>
      </Tabs.Root>

      {isExamAdmin && selectedSlotId && viewTab === "schedule" && (
        <div className="card" style={{ background: "#fff9db", borderColor: "#ffd43b" }}>
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>당일 아침 돌발 결원 긴급 대타 추천 (연강·일일상한 회피 우선)</h3>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <select className="select" style={{ width: 320 }} value={newSubId} onChange={(e) => setNewSubId(e.target.value)}>
              {subCandidates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.subject} · {t.homeroomClass ? `${t.homeroomClass} 담임` : "비담임 공강"} · 누적 {t.internalExamCount}회)
                </option>
              ))}
            </select>
            <button className="btn btn-danger btn-sm" onClick={handleApplySubstitute}>
              <UserCheck size={14} /> 원클릭 대타 교체 및 긴급 알림 발송
            </button>
            <button className="btn btn-sm" onClick={() => setSelectedSlotId("")}>취소</button>
          </div>
        </div>
      )}

      {viewTab === "schedule" && (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            <Shield size={15} style={{ verticalAlign: "middle" }} /> 일자·교시별 시험감독 배정표 ({visibleSlots.length}건)
          </h3>
          {examDates.length > 1 && (
            <Tabs.Root value={slotFilterDate} onValueChange={setSlotFilterDate}>
              <Tabs.List className="radix-tabs-list" aria-label="시험 일자별 필터">
                <Tabs.Trigger value="ALL" className="radix-tabs-trigger">전체 일자</Tabs.Trigger>
                {examDates.map((d, idx) => (
                  <Tabs.Trigger key={d} value={d} className="radix-tabs-trigger">
                    {idx + 1}일차 ({d})
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
            </Tabs.Root>
          )}
        </div>
        <table className="table">
          <thead>
            <tr><th>시험일자 · 교시 · 시험시간</th><th>학년/과목</th><th>역할</th><th>배정 고사장 / 복도</th><th>감독교사</th><th>비고</th>{isExamAdmin && <th>긴급대타</th>}</tr>
          </thead>
          <tbody>
            {visibleSlots.map((s) => (
              <tr key={s.id}>
                <td>
                  <span style={{ fontSize: 12, color: "#475569", marginRight: 6 }}>{s.examDate}</span>
                  <b>{s.period}교시</b>{" "}
                  {s.startTime && (
                    <span className="badge badge-blue" style={{ marginLeft: 4 }}>
                      {s.startTime}~{s.endTime} ({s.durationMinutes || 45}분)
                    </span>
                  )}
                </td>
                <td>{s.grade}학년 <b>{s.subject}</b></td>
                <td>
                  <span className={`badge ${s.slotRole === "CORRIDOR" ? "badge-blue" : s.slotRole === "HONORARY" || s.slotRole === "STUDY_HALL" || s.slotRole === "SELF_STUDY" ? "badge-green" : "badge-gray"}`}>
                    {s.slotRole === "MAIN" ? "정감독" : s.slotRole === "SUB" ? "부감독" : s.slotRole === "CORRIDOR" ? "복도감독" : s.slotRole === "SELF_STUDY" ? "자습감독" : s.slotRole === "STUDY_HALL" ? "공강자습" : "학부모명예"}
                  </span>
                </td>
                <td>{s.actualRoomHidden ? <span className="badge badge-amber">{s.roomName}</span> : <b>{s.roomName}</b>}</td>
                <td><TeacherNameTrigger teacherId={s.teacherId} name={s.teacherName} /></td>
                <td style={{ fontSize: 12, color: "#64748b" }}>{s.note || "-"}</td>
                {isExamAdmin && (
                  <td><button className="btn btn-sm" onClick={() => handleLoadSubCandidates(s.id)}>대타 교체</button></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {viewTab === "swap" && (
        <InternalExamSwapAndPersonalPanel serverUrl={serverUrl} user={user} slots={slots} fairness={fairness} isExamAdmin={isExamAdmin} onRefresh={loadData} onNotify={onNotify} />
      )}

      {viewTab === "fairness" && (
        <ExamFairnessPanel serverUrl={serverUrl} user={user} fairness={fairness} isExamAdmin={isExamAdmin} onRefresh={loadData} onNotify={onNotify} />
      )}

      <ConfirmDialog
        open={confirmUnsealDate !== null}
        onOpenChange={(open) => !open && setConfirmUnsealDate(null)}
        title={confirmUnsealDate ? `${confirmUnsealDate} 고사장 공개 확인` : "전체 고사장 일괄 발표 확인"}
        description={
          confirmUnsealDate
            ? `${confirmUnsealDate} 날짜의 시험 고사장 배정을 전 교원 PC에 즉시 공개하시겠습니까?`
            : "봉인된 전체 시험 기간의 고사장 배정을 전 교원 PC에 즉시 일괄 공개하시겠습니까?"
        }
        confirmLabel="지금 공개 발표"
        onConfirm={async () => {
          const target = confirmUnsealDate;
          setConfirmUnsealDate(null);
          await handleUnseal(target || "");
        }}
      />
      <ResetInternalExamModal
        open={resetOpen}
        onOpenChange={setResetOpen}
        serverUrl={serverUrl}
        user={user}
        slotsCount={slots.length}
        specsCount={specs.length}
        onResetDone={() => {
          setSlotFilterDate("ALL");
          setSelectedSlotId("");
          loadData();
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
