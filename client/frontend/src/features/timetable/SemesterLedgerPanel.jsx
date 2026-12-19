import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BookOpenCheck, CheckCircle2, RotateCcw, Save } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import { AlertBox, FoldCard, HelpTip } from "../../components/ui/SmartVisualKit";
import {
  formatMakeupReplaceSummary,
  resolveHeldMakeupItems,
  summarizeHeldMakeups,
} from "./makeupReplaceUtils";
import {
  calculateSemesterWeeksFromSchoolConfig,
  computeEffectiveWeeksForSemester,
  normalizeLedgerConfigForm,
  validateAndBuildLedgerConfigPayload,
} from "./semesterLedgerUtils";
import MakeupReplaceRecheckPanel from "./MakeupReplaceRecheckPanel";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// SemesterLedgerPanel은 학기당 과목별 필수 시수 확보 원장 및 미보충 행사/결강 부채 잔고를 관리합니다.
export default function SemesterLedgerPanel({
  serverUrl,
  user,
  schoolConfig = null,
  requests = null,
  teachersMap = {},
  onLedgerLoaded,
  onNotify,
}) {
  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const [report, setReport] = useState(null);
  const [cfg, setCfg] = useState(() => normalizeLedgerConfigForm(null, schoolConfig));
  const [recheckReloadKey, setRecheckReloadKey] = useState(0);

  const applySchoolSemesterPreset = () => {
    if (!schoolConfig) return;
    const sem = Number(schoolConfig.semester) === 2 ? 2 : 1;
    const s1 = calculateSemesterWeeksFromSchoolConfig(schoolConfig, 1);
    const s2 = calculateSemesterWeeksFromSchoolConfig(schoolConfig, 2);
    const activeCalc = sem === 2 ? s2 : s1;
    setCfg((prev) => ({
      ...prev,
      semesterName: `${schoolConfig.academicYear || 2026}학년도 ${sem}학기`,
      totalWeeks: activeCalc.weeks,
      semester1Weeks: s1.hasDates ? String(s1.weeks) : prev.semester1Weeks,
      semester2Weeks: s2.hasDates ? String(s2.weeks) : prev.semester2Weeks,
      activeSemester: sem,
    }));
    const parts = [];
    if (s1.hasDates) parts.push(`1학기 ${s1.weeks}주`);
    if (s2.hasDates) parts.push(`2학기 ${s2.weeks}주${s2.deductedBreak ? "(겨울방학 차감)" : ""}`);
    onNotify?.(
      "학교 학기 일정 연동",
      `${schoolConfig.academicYear || 2026}학년도 ${sem}학기 기준${parts.length > 0 ? ` (${parts.join(" · ")})` : ` (${activeCalc.weeks}주)`}을 채웠습니다. [기준 저장]을 눌러 확정하세요.`
    );
  };

  const loadLedger = async () => {
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/ledger", user.id);
      setReport(res);
      onLedgerLoaded?.(res);
      if (res?.config) setCfg(normalizeLedgerConfigForm(res.config, schoolConfig));
    } catch (err) {
      onNotify?.("시수 원장 조회 실패", err.message, true);
    }
  };

  useEffect(() => { loadLedger(); }, [serverUrl, user?.id, requests]);

  const handleSaveConfig = async (e) => {
    e.preventDefault();
    const validation = validateAndBuildLedgerConfigPayload(cfg);
    if (!validation.valid) {
      onNotify?.("기준 주수 입력 오류", validation.error, true);
      return;
    }
    try {
      const saved = await apiFetch(serverUrl, "/api/timetable/ledger/config", user.id, {
        method: "POST",
        body: JSON.stringify(validation.payload),
      });
      const normalized = normalizeLedgerConfigForm(saved, schoolConfig);
      setCfg(normalized);
      setRecheckReloadKey((k) => k + 1);
      onNotify?.(
        "학기 원장 설정 저장",
        `${normalized.semesterName} (현재 ${normalized.activeSemester}학기 적용 ${normalized.effectiveWeeks}주) 기준이 저장되었습니다.`
      );
      loadLedger();
    } catch (err) {
      onNotify?.("설정 저장 실패", err.message, true);
    }
  };

  const handleToggleDebt = async (debtId, resolved) => {
    try {
      await apiFetch(serverUrl, "/api/timetable/ledger/debt", user.id, {
        method: "POST",
        body: JSON.stringify({ debtId, resolved }),
      });
      loadLedger();
    } catch (err) {
      onNotify?.("부채 상태 변경 실패", err.message, true);
    }
  };

  const summary = report?.summary || {};
  const rows = report?.rows || [];
  const debts = report?.debts || [];
  const balances = report?.teacherBalances || [];
  const donatedPlannedTotal = Number(summary.replaceMakeupDonatedPlannedCount || 0);
  const donatedDoneTotal = Number(summary.replaceMakeupDonatedDoneCount || 0);
  const hasReplaceMakeupLedger =
    donatedPlannedTotal > 0 ||
    donatedDoneTotal > 0 ||
    rows.some((r) => (r.donatedPlannedHours || 0) > 0 || (r.donatedDoneHours || 0) > 0);
  const heldSummary = useMemo(() => summarizeHeldMakeups(report), [report]);
  const heldItems = useMemo(
    () => resolveHeldMakeupItems(heldSummary.heldIds, requests || []),
    [heldSummary.heldIds, requests]
  );

  const ledgerAlertItems = [];
  if (hasReplaceMakeupLedger) {
    ledgerAlertItems.push({
      badge: `내어준 수업 참고: 예정 ${donatedPlannedTotal}건 · 실시 ${donatedDoneTotal}건`,
      tone: "amber",
      message: "현재 원장 합계는 내어준 과목 시수 차감을 반영하지 않으며 예정 보강이 포함될 수 있어 확정된 실제 시수로 볼 수 없습니다.",
    });
  }
  if (heldSummary.hasHeld) {
    ledgerAlertItems.push({
      badge: `적용 보류 보강 ${heldSummary.heldCount}건 (미반영)`,
      tone: "red",
      message: "승인 기록은 보존되지만 정규 시간표 변경·확정 행사 등으로 실제 주차 시간표에 들어가지 못해 보충·예정·실시·내어준 수업·연결 대강 집계에서 제외되었습니다.",
    });
  }
  const ledgerAlertTitle =
    hasReplaceMakeupLedger && heldSummary.hasHeld
      ? "보강 원장 집계 제한 및 적용 보류 안내 (확정 실제 시수 아님)"
      : hasReplaceMakeupLedger
        ? "수업 대체형 보강 원장 집계 제한 안내 (확정 실제 시수 아님)"
        : "적용 보류 보강 안내 (원장 집계 제외)";

  const activeSemester = cfg.activeSemester === 2 ? 2 : 1;
  const sem1Effective = computeEffectiveWeeksForSemester(cfg, 1);
  const sem2Effective = computeEffectiveWeeksForSemester(cfg, 2);
  const activeEffective = activeSemester === 2 ? sem2Effective : sem1Effective;
  const serverEffectiveWeeks = Number(report?.config?.effectiveWeeks) || activeEffective.weeks;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
            <BookOpenCheck size={17} color="#3b5bdb" /> 학기당 과목별 필수 시수 원장 & 미보충 부채 추적
          </h3>
          <form onSubmit={handleSaveConfig} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input className="input" style={{ width: 146 }} disabled={!isAdmin} value={cfg.semesterName} onChange={(e) => setCfg({ ...cfg, semesterName: e.target.value })} />
            <label style={{ fontSize: 12 }}>
              공통주수
              <input className="input" type="number" min={1} max={30} disabled={!isAdmin} style={{ width: 54, marginLeft: 4 }} value={cfg.totalWeeks} onChange={(e) => setCfg({ ...cfg, totalWeeks: e.target.value })} />
            </label>
            <label style={{ fontSize: 12 }}>
              1학기
              <input className="input" type="number" min={1} max={30} placeholder="공통" disabled={!isAdmin} style={{ width: 56, marginLeft: 4 }} value={cfg.semester1Weeks} onChange={(e) => setCfg({ ...cfg, semester1Weeks: e.target.value })} />
            </label>
            <label style={{ fontSize: 12 }}>
              2학기
              <input className="input" type="number" min={1} max={30} placeholder="공통" disabled={!isAdmin} style={{ width: 56, marginLeft: 4 }} value={cfg.semester2Weeks} onChange={(e) => setCfg({ ...cfg, semester2Weeks: e.target.value })} />
            </label>
            <label style={{ fontSize: 12 }}>
              최소확보율(%)
              <input className="input" type="number" min={50} max={100} disabled={!isAdmin} style={{ width: 54, marginLeft: 4 }} value={cfg.minRatioPct} onChange={(e) => setCfg({ ...cfg, minRatioPct: e.target.value })} />
            </label>
            {isAdmin && (schoolConfig?.semester1Start || schoolConfig?.semester2Start) && (
              <button type="button" className="btn btn-sm" onClick={applySchoolSemesterPreset}>
                초기설정 학기 연동
              </button>
            )}
            {isAdmin && (
              <button type="submit" className="btn btn-sm btn-primary"><Save size={13} /> 기준 저장</button>
            )}
          </form>
        </div>

        <div
          style={{
            marginTop: 10,
            padding: "7px 10px",
            borderRadius: 8,
            background: "#f8fafc",
            border: "1px solid #e2e8f0",
            display: "flex",
            alignItems: "center",
            gap: 6,
            flexWrap: "wrap",
            fontSize: 12,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span style={{ fontWeight: 700, color: "#475569" }}>적용 기준 주수</span>
          <span style={{ color: "#cbd5e1" }}>|</span>
          <span className="badge badge-blue">현재 {activeSemester}학기 · {serverEffectiveWeeks}주 적용</span>
          <span className="badge badge-gray">
            1학기 {sem1Effective.weeks}주 ({sem1Effective.source === "semester" ? "개별" : "공통"})
          </span>
          <span className="badge badge-gray">
            2학기 {sem2Effective.weeks}주 ({sem2Effective.source === "semester" ? "개별" : "공통"})
          </span>
          <HelpTip
            label="학기별 기준 주수 적용 규칙"
            text="1·2학기 개별 주수를 입력하면 각 학기 원장과 보강 여유 계산에 우선 적용됩니다. 비워 두면 공통 주수(기본 17주)를 그대로 사용합니다."
          />
        </div>

        <div className="grid-4" style={{ marginTop: 12 }}>
          <div className="card" style={{ padding: 12, background: "#f8fafc" }}>
            <div style={{ fontSize: 11.5, color: "#64748b" }}>전체 학기 목표 시수</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{summary.totalTargetHours || 0}시간</div>
          </div>
          <div className="card" style={{ padding: 12, background: "#edf2ff" }}>
            <div style={{ fontSize: 11.5, color: "#364fc7" }}>
              예상 확보 시수 {hasReplaceMakeupLedger ? "(참고 · 미확정)" : ""}
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#364fc7", fontVariantNumeric: "tabular-nums" }}>
              {summary.totalActualHours || 0}시간
            </div>
          </div>
          <div className="card" style={{ padding: 12, background: "#fff5f5" }}>
            <div style={{ fontSize: 11.5, color: "#c92a2a" }}>부족(미보충) 시수</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#c92a2a" }}>{summary.totalDeficitHours || 0}시간</div>
          </div>
          <div className="card" style={{ padding: 12, background: "#fff9db" }}>
            <div style={{ fontSize: 11.5, color: "#b86e00" }}>미해결 부채 항목</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 20, fontWeight: 700, color: "#b86e00", fontVariantNumeric: "tabular-nums" }}>{summary.unresolvedDebtCount || 0}건</span>
              {summary.creditOverrideCount > 0 && (
                <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
                  대강 예외 판정 {summary.creditOverrideCount}건
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {ledgerAlertItems.length > 0 && (
        <AlertBox
          tone="amber"
          title={ledgerAlertTitle}
          items={ledgerAlertItems}
        />
      )}

      {isAdmin && (
        <MakeupReplaceRecheckPanel
          serverUrl={serverUrl}
          user={user}
          teachersMap={teachersMap}
          requests={requests}
          reloadKey={recheckReloadKey}
          onNotify={onNotify}
        />
      )}

      {heldItems.length > 0 && (
        <FoldCard
          defaultOpen
          title="적용 보류 보강 목록 (시간표 미반영 · 집계 제외)"
          subtitle="승인 기록은 보존되지만 실제 주차 시간표에 적용되지 않아 실제 실시·확정 시수에 포함되지 않습니다."
          badge={`보류 ${heldItems.length}건`}
        >
          <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid #fecaca", borderRadius: 8 }}>
            <table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>일자 · 교시 · 학급</th>
                  <th>보강 유형</th>
                  <th>보강 내용 (미반영)</th>
                  <th>상태</th>
                </tr>
              </thead>
              <tbody>
                {heldItems.map(({ id, request, isReplace }) => {
                  const mr = isReplace ? formatMakeupReplaceSummary(request, teachersMap) : null;
                  const tgt = request?.targetCell || {};
                  const src = request?.sourceCell || {};
                  const dateLabel = request?.targetDate || request?.sourceDate || "-";
                  const dayLabel = DAYS[tgt.dayOfWeek || src.dayOfWeek] || "-";
                  const periodLabel = tgt.period || src.period ? `${tgt.period || src.period}교시` : "-";
                  const classLabel = tgt.className || src.className ? `${tgt.className || src.className}반` : "-";
                  return (
                    <tr key={id} style={{ background: "#fff5f5", color: "#64748b" }}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {request ? (
                          <><b>{dateLabel}</b> ({dayLabel}) {periodLabel} · {classLabel}</>
                        ) : (
                          <span>요청 ID: {id}</span>
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="badge badge-gray">{isReplace ? "수업 대체 보강" : "보강"}</span>
                      </td>
                      <td>
                        <div style={{ textDecoration: "line-through", color: "#64748b" }}>
                          {isReplace
                            ? `${mr.donorSubject}(${mr.donorTeacherNames}) → ${mr.makeupSubject}(${mr.makeupTeacherNames})`
                            : request
                              ? `${tgt.subject || src.subject || "-"} (${teachersMap[tgt.teacherId]?.name || request.partnerName || "-"})`
                              : `보강 요청 ${id}`}
                        </div>
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                          <AlertTriangle size={11} /> 실제 시간표 미반영 · 보충/예정/실시 집계 제외
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className="badge badge-red">적용 보류 (미반영)</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </FoldCard>
      )}

      <div className="card">
        <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>학급 · 과목별 학기 시수 확보 현황</h3>
        <div style={{ maxHeight: 280, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>학급</th>
                <th>과목</th>
                <th>담당</th>
                <th>주당</th>
                <th>학기목표</th>
                <th>행사/결손</th>
                <th>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    보충
                    <HelpTip
                      label="보충 시수 집계 기준"
                      text="실제 주차 시간표에 반영된 보강·교환만 보충 시수에 더해집니다. 적용 보류(미반영) 보강과 내어준 수업 참고값은 보충·실확보 시수에 반영되지 않습니다."
                    />
                  </span>
                </th>
                <th>실확보</th>
                <th>달성률</th>
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.className}-${r.subject}`}>
                  <td><b>{r.className}</b></td>
                  <td>{r.subject}</td>
                  <td>{r.teacherName}</td>
                  <td>{r.weeklyHours}</td>
                  <td>{r.targetHours}</td>
                  <td style={{ color: r.blockedHours > 0 ? "#c92a2a" : "#64748b" }}>{r.blockedHours}</td>
                  <td style={{ color: r.addedHours > 0 ? "#087f5b" : "#64748b", fontVariantNumeric: "tabular-nums" }}>
                    {r.addedHours}
                    {((r.donatedPlannedHours || 0) > 0 || (r.donatedDoneHours || 0) > 0) && (
                      <div style={{ marginTop: 2 }}>
                        <span className="badge badge-amber" style={{ fontSize: 10.5 }}>
                          내어줌 참고(미차감): 예정 {r.donatedPlannedHours || 0} · 실시 {r.donatedDoneHours || 0}
                        </span>
                      </div>
                    )}
                    {(r.heldMakeupHours || 0) > 0 && (
                      <div style={{ marginTop: 2 }}>
                        <span className="badge badge-red" style={{ fontSize: 10.5, fontVariantNumeric: "tabular-nums" }}>
                          적용 보류(미반영) {r.heldMakeupHours}건
                        </span>
                      </div>
                    )}
                  </td>
                  <td><b>{r.actualHours}</b></td>
                  <td>{r.achievedPct}%</td>
                  <td>
                    <span className={`badge ${r.status === "충족" ? "badge-green" : r.status === "주의" ? "badge-amber" : "badge-red"}`}>
                      {r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>행사 · 미보강 결손 부채 목록 ({debts.length}건)</h3>
          {debts.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>현재 추적된 미보충 수업 부채가 없습니다.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
              {debts.map((d) => (
                <div key={d.id} style={{ padding: "8px 10px", background: "#f8fafc", borderRadius: 8, fontSize: 12, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <div>
                    <span className={`badge ${d.status === "RESOLVED" ? "badge-green" : "badge-red"}`} style={{ marginRight: 6 }}>
                      {d.status === "RESOLVED" ? "보충완료" : "미보충"}
                    </span>
                    <b>{d.date} ({DAYS[d.dayOfWeek]} {d.period}교시)</b> · {d.className} {d.subject} ({d.teacherName})
                    <div style={{ color: "#64748b", marginTop: 2 }}>{d.reason}</div>
                  </div>
                  {isAdmin && (
                    <button type="button" className={`btn btn-sm ${d.status === "RESOLVED" ? "" : "btn-green"}`} onClick={() => handleToggleDebt(d.id, d.status !== "RESOLVED")}>
                      {d.status === "RESOLVED" ? <><RotateCcw size={12} /> 복원</> : <><CheckCircle2 size={12} /> 보충완료</>}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>교사별 결강 · 대강 보충 잔고</h3>
          {balances.length === 0 ? (
            <div style={{ fontSize: 12.5, color: "#64748b" }}>결강 및 대강 누적 이력이 아직 없습니다.</div>
          ) : (
            <table className="table">
              <thead>
                <tr><th>교사</th><th>결강(차감)</th><th>대강/보강(가산)</th><th>순잔고</th><th>미해결부채</th></tr>
              </thead>
              <tbody>
                {balances.map((b) => (
                  <tr key={b.teacherId}>
                    <td><b>{b.teacherName}</b></td>
                    <td>{b.missedHours}</td>
                    <td>{b.coveredHours}</td>
                    <td>
                      <span className={`badge ${b.netBalance >= 0 ? "badge-green" : "badge-amber"}`}>
                        {b.netBalance >= 0 ? `+${b.netBalance}` : b.netBalance}
                      </span>
                    </td>
                    <td>{b.pendingDebts}건</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
