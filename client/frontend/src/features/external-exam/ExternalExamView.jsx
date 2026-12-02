import React, { useEffect, useState } from "react";
import { CheckCircle2, Edit3, FileSpreadsheet, FileText, HandHeart, Plus, Printer, Settings2, Trash2 } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import ActionMenu from "../../components/ui/ActionMenu";
import { HelpTip, ProgressBar, StatusDot } from "../../components/ui/SmartVisualKit";
import ExternalExamRulePanel from "./ExternalExamRulePanel";
import ExternalExamConfigModal from "./ExternalExamConfigModal";

function formatDateTimeShort(dt) {
  if (!dt) return "";
  const s = String(dt).replace("T", " ");
  return s.length >= 16 ? s.slice(5, 16) : s;
}

function getNoticeWindowState(notice, nowMs) {
  if (!notice) return { status: "OPEN", label: "모집 중", badgeClass: "badge-amber", tone: "amber", canApply: true, remainText: "" };
  if (notice.isConfirmed) {
    return { status: "CONFIRMED", label: "파견 확정", badgeClass: "badge-green", tone: "green", canApply: false, remainText: "" };
  }
  const openMs = notice.openAt ? new Date(notice.openAt).getTime() : NaN;
  const closeMs = notice.closeAt ? new Date(notice.closeAt).getTime() : NaN;
  if (!Number.isNaN(openMs) && nowMs < openMs) {
    const sec = Math.max(1, Math.ceil((openMs - nowMs) / 1000));
    const days = Math.floor(sec / 86400);
    const hrs = Math.floor((sec % 86400) / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const remSec = sec % 60;
    const remainText = days > 0 ? `${days}일 ${hrs}시간 후` : hrs > 0 ? `${hrs}시간 ${mins}분 후` : mins > 0 ? `${mins}분 ${remSec}초 후` : `${remSec}초 후`;
    return { status: "SCHEDULED", label: `오픈 예정 (${formatDateTimeShort(notice.openAt)})`, badgeClass: "badge-blue", tone: "blue", canApply: false, remainText };
  }
  if (!Number.isNaN(closeMs) && nowMs > closeMs) {
    return { status: "CLOSED", label: "신청 마감", badgeClass: "badge-gray", tone: "gray", canApply: false, remainText: "" };
  }
  return { status: "OPEN", label: "모집 중", badgeClass: "badge-amber", tone: "amber", canApply: true, remainText: "" };
}

function dDayBadge(examDate) {
  if (!examDate) return { label: "일정미정", badgeClass: "badge-gray" };
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const parts = String(examDate).split("-").map(Number);
  if (parts.length !== 3 || !parts[0]) return { label: examDate, badgeClass: "badge-gray" };
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (diffDays === 0) return { label: "D-Day", badgeClass: "badge-red" };
  if (diffDays > 0 && diffDays <= 7) return { label: `D-${diffDays}`, badgeClass: "badge-amber" };
  if (diffDays > 7) return { label: `D-${diffDays}`, badgeClass: "badge-blue" };
  return { label: "종료", badgeClass: "badge-gray" };
}

// ExternalExamView는 대외 시험감독 공고 관리, 학교 기본 내규 프리셋, 가중치/별도 트랙 차출 조합기 및 파견 확정을 제공합니다.
// 실무 요구사항에 따라 계좌번호/은행명/수당 정산 기능은 포함하지 않습니다.
export default function ExternalExamView({ serverUrl, user, onNotify, onRefresh }) {
  const [notices, setNotices] = useState([]);
  const [schoolConfig, setSchoolConfig] = useState(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [editNotice, setEditNotice] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [activeId, setActiveId] = useState("");
  const [candidates, setCandidates] = useState([]);
  const [selectedNotice, setSelectedNotice] = useState(null);
  const [checkedIds, setCheckedIds] = useState([]);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState("검정고시");
  const [newDate, setNewDate] = useState("2026-11-26");
  const [newOpenAt, setNewOpenAt] = useState("");
  const [newCloseAt, setNewCloseAt] = useState("");
  const [newRequired, setNewRequired] = useState(4);
  const [createOpen, setCreateOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const hasScheduled = notices.some((n) => !n.isConfirmed && (n.openAt || n.closeAt));
    if (!hasScheduled) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [notices]);

  const isExtAdmin = hasRole(user, "EXTERNAL_EXAM_ADMIN");

  const loadNotices = async (pickId) => {
    try {
      const [list, cfg] = await Promise.all([
        apiFetch(serverUrl, "/api/external-exam/notices", user.id),
        apiFetch(serverUrl, "/api/external-exam/config", user.id).catch(() => null),
      ]);
      setNotices(list || []);
      if (cfg) {
        setSchoolConfig(cfg);
        if (cfg.categories?.length > 0 && !cfg.categories.some((c) => c.name === newCategory)) {
          setNewCategory(cfg.categories[0].name);
        }
      }
      const targetId = pickId || activeId || list?.[0]?.id;
      if (targetId && (list || []).some((n) => n.id === targetId)) {
        setActiveId(targetId);
        await loadCandidates(targetId);
      } else if (list?.[0]?.id) {
        setActiveId(list[0].id);
        await loadCandidates(list[0].id);
      } else {
        setActiveId("");
        setSelectedNotice(null);
        setCandidates([]);
      }
    } catch (err) {
      onNotify("외부감독 목록 조회 오류", err.message, true);
    }
  };

  const loadCandidates = async (noticeId) => {
    const res = await apiFetch(serverUrl, `/api/external-exam/candidates?noticeId=${noticeId}`, user.id);
    setSelectedNotice(res.notice);
    setCandidates(res.candidates || []);
    if (res.notice?.confirmedIds?.length > 0) {
      setCheckedIds(res.notice.confirmedIds);
    } else {
      const autoPick = (res.candidates || []).filter((c) => !c.isExempt).slice(0, res.notice?.requiredCount || 3).map((c) => c.teacher.id);
      setCheckedIds(autoPick);
    }
  };

  useEffect(() => { loadNotices(); }, [user?.id]);

  const handleVolunteer = async (noticeId) => {
    try {
      await apiFetch(serverUrl, "/api/external-exam/volunteer", user.id, {
        method: "POST",
        body: JSON.stringify({ noticeId }),
      });
      onNotify("외부감독 지원 상태 변경", "자발적 지원 현황이 반영되었습니다.");
      loadNotices(noticeId);
    } catch (err) {
      onNotify("지원 실패", err.message, true);
    }
  };

  const updateRules = async (ruleOpts) => {
    try {
      await apiFetch(serverUrl, "/api/external-exam/rules", user.id, {
        method: "POST",
        body: JSON.stringify({ noticeId: activeId, ...ruleOpts }),
      });
      await loadCandidates(activeId);
      onNotify("차출 순번 재산정 완료", "학교 내규 우선순위·가중치·유예 기준이 즉시 반영되었습니다.");
    } catch (err) {
      onNotify("규칙 변경 실패", err.message, true);
    }
  };

  const handleConfirm = async () => {
    try {
      await apiFetch(serverUrl, "/api/external-exam/confirm", user.id, {
        method: "POST",
        body: JSON.stringify({ noticeId: activeId, selectedIds: checkedIds }),
      });
      onNotify("외부감독 파견 명단 확정", "평일 시험일 경우 시간표 담당교사 결보강 대기열로 자동 이관되었습니다.", true);
      await loadNotices(activeId);
      onRefresh();
    } catch (err) {
      onNotify("확정 실패", err.message, true);
    }
  };

  const handleCreateNotice = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      const created = await apiFetch(serverUrl, "/api/external-exam/notices", user.id, {
        method: "POST",
        body: JSON.stringify({
          title: newTitle,
          examCategory: newCategory,
          examDate: newDate,
          openAt: newOpenAt || "",
          closeAt: newCloseAt || "",
          location: "관내 시험장",
          requiredCount: Number(newRequired) || 4,
        }),
      });
      setNewTitle("");
      setNewOpenAt("");
      setNewCloseAt("");
      setCreateOpen(false);
      loadNotices(created?.id);
    } catch (err) {
      onNotify("공고 등록 실패", err.message, true);
    }
  };

  const handleDeleteNotice = async (notice) => {
    try {
      await apiFetch(serverUrl, `/api/external-exam/notices?id=${encodeURIComponent(notice.id)}`, user.id, { method: "DELETE" });
      onNotify("외부 시험 공고 삭제", `${notice.title} 공고가 삭제되었습니다.`);
      loadNotices();
      onRefresh?.();
    } catch (err) {
      onNotify("삭제 실패", err.message, true);
    }
  };

  const categories = schoolConfig?.categories || [{ name: "검정고시" }, { name: "수능감독" }, { name: "임용고사" }];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="card" style={{ padding: "14px 16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
              대외 시험감독 지원 · 공정 차출
              <HelpTip
                label="대외 시험감독 차출 기준"
                text="1순위 자발적 지원자를 우선 배정한 뒤, 부족 인원은 학교 내규(누적 횟수·가중치·전입 유예·면제 규칙)에 따라 투명하게 산정된 순번대로 선발합니다."
              />
            </h2>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
              종목 가중치 · 전입 유예 · 초과 선발 · 동점 기준 자동 산정
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {isExtAdmin && (
              <button type="button" className="btn btn-sm" onClick={() => setConfigOpen(true)}>
                <Settings2 size={13} /> 학교 내규·종목
              </button>
            )}
            {selectedNotice && (
              <ActionMenu
                triggerLabel="파견명단 출력"
                triggerIcon={FileText}
                items={[
                  {
                    label: "교육청 파견 명단 (.xlsx)",
                    icon: FileSpreadsheet,
                    onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/xlsx?kind=external&noticeId=${encodeURIComponent(selectedNotice.id)}`, "외부시험감독_파견명단.xlsx").catch((err) => onNotify("엑셀 출력 실패", err.message, true)),
                  },
                  {
                    label: "외부 시험감독 파견 공문 (.hwpx)",
                    icon: FileText,
                    onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/hwpx?kind=external&noticeId=${encodeURIComponent(selectedNotice.id)}`, "외부시험감독_파견명단.hwpx").catch((err) => onNotify("한글 출력 실패", err.message, true)),
                  },
                  { separator: true },
                  {
                    label: "고대비 인쇄 / PDF 저장",
                    icon: Printer,
                    onSelect: () => downloadAuthenticatedFile(serverUrl, `/api/export/print?kind=external&noticeId=${encodeURIComponent(selectedNotice.id)}`, "외부시험감독_인쇄판.html", { openInTab: true }).catch((err) => onNotify("인쇄 열기 실패", err.message, true)),
                  },
                ]}
              />
            )}
            {isExtAdmin && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setCreateOpen((v) => !v)}>
                <Plus size={13} /> {createOpen ? "등록 닫기" : "새 공고 등록"}
              </button>
            )}
          </div>
        </div>

        {isExtAdmin && createOpen && (
          <form onSubmit={handleCreateNotice} className="surface-flat" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginTop: 10 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>종목</span>
              <select className="select" style={{ width: 120, padding: "5px 8px" }} value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                {categories.map((cat) => <option key={cat.name} value={cat.name}>{cat.name}</option>)}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>공고명</span>
              <input className="input" style={{ width: 210, padding: "5px 8px" }} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="예: 제1회 검정고시" required />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>시험 일자</span>
              <input className="input" style={{ width: 136, padding: "5px 8px" }} type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} required />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>인원</span>
              <input className="input" style={{ width: 64, padding: "5px 8px" }} type="number" min={1} max={50} value={newRequired} onChange={(e) => setNewRequired(e.target.value)} title="차출 인원" />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>신청 오픈 일시 (비우면 즉시)</span>
              <input className="input" style={{ width: 178, padding: "5px 8px" }} type="datetime-local" value={newOpenAt} onChange={(e) => setNewOpenAt(e.target.value)} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 11, color: "#64748b" }}>신청 마감 일시 (선택)</span>
              <input className="input" style={{ width: 178, padding: "5px 8px" }} type="datetime-local" value={newCloseAt} onChange={(e) => setNewCloseAt(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-sm btn-primary" style={{ height: 32 }}><Plus size={13} /> 등록</button>
          </form>
        )}

        {notices.length === 0 ? (
          <div
            className="surface-flat"
            style={{
              marginTop: 14,
              padding: "32px 20px",
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
            }}
          >
            <div style={{ width: 44, height: 44, borderRadius: 12, background: "#edf2ff", color: "#3b5bdb", display: "grid", placeItems: "center" }}>
              <HandHeart size={22} />
            </div>
            <div style={{ fontWeight: 800, fontSize: 15, color: "#0f172a" }}>등록된 대외 시험감독 공고가 없습니다</div>
            <div style={{ fontSize: 12.5, color: "#64748b", maxWidth: 460, lineHeight: 1.55 }}>
              {isExtAdmin
                ? "검정고시·수능·임용고사 등 외부 감독 공고를 등록하면 자발적 지원 접수와 학교 내규 기반 공정 차출 순번을 자동으로 산정합니다."
                : "담당자가 대외 시험감독 공고를 등록하면 이 화면에서 자발적 지원 신청과 공정 차출 순번을 확인할 수 있습니다."}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center", marginTop: 2 }}>
              <span className="badge badge-gray">1. 학교 내규·종목 확인</span>
              <span className="badge badge-gray">2. 새 공고 등록</span>
              <span className="badge badge-gray">3. 지원 접수 · 공정 차출 확정</span>
            </div>
            {isExtAdmin && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginTop: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => setConfigOpen(true)}>
                  <Settings2 size={13} /> 학교 내규·종목 설정
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setCreateOpen(true)}>
                  <Plus size={13} /> 첫 대외 시험감독 공고 등록
                </button>
              </div>
            )}
          </div>
        ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(235px, 1fr))", gap: 10, marginTop: 12 }}>
          {notices.map((n) => {
            const dday = dDayBadge(n.examDate);
            const win = getNoticeWindowState(n, nowMs);
            const volCount = n.volunteerIds?.length || 0;
            const reqCount = Math.max(1, n.requiredCount || 1);
            const active = n.id === activeId;
            return (
              <div
                key={n.id}
                onClick={() => { setActiveId(n.id); loadCandidates(n.id); }}
                style={{
                  padding: 11,
                  borderRadius: 10,
                  border: active ? "2px solid var(--primary)" : "1px solid var(--border)",
                  background: active ? "#f8faff" : "#ffffff",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                    <span className={`badge ${dday.badgeClass}`} style={{ fontVariantNumeric: "tabular-nums" }}>{dday.label}</span>
                    <span className="badge badge-gray">{n.examCategory || "기타"}</span>
                  </div>
                  <span className={`badge ${win.badgeClass}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    <StatusDot tone={win.tone} label={win.label} />
                  </span>
                </div>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 13.5 }}>{n.title}</div>
                  <div style={{ fontSize: 11.5, color: "#64748b", fontVariantNumeric: "tabular-nums", marginTop: 2 }}>
                    시험 {n.examDate} · {n.location || "관내 시험장"}
                  </div>
                  {(n.openAt || n.closeAt) && (
                    <div style={{ fontSize: 11, color: win.status === "SCHEDULED" ? "#2563eb" : "#64748b", fontVariantNumeric: "tabular-nums", marginTop: 2 }}>
                      {n.openAt ? `오픈 ${formatDateTimeShort(n.openAt)}` : "즉시 오픈"}
                      {n.closeAt ? ` ~ 마감 ${formatDateTimeShort(n.closeAt)}` : ""}
                      {win.remainText ? ` (${win.remainText})` : ""}
                    </div>
                  )}
                </div>
                <ProgressBar value={volCount} max={reqCount} tone={volCount >= reqCount ? "green" : "blue"} label={`지원 ${volCount} / 필요 ${reqCount}명`} showPct height={6} />
                {isExtAdmin && (
                  <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }} onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="btn btn-sm" title="공고 수정" onClick={() => setEditNotice(n)}><Edit3 size={12} /> 수정</button>
                    <button type="button" className="btn btn-sm btn-danger" title="공고 삭제" onClick={() => setDeleteTarget(n)}><Trash2 size={12} /> 삭제</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        )}
      </div>

      {selectedNotice && (() => {
        const selWin = getNoticeWindowState(selectedNotice, nowMs);
        const alreadyVol = selectedNotice.volunteerIds?.includes(user.id);
        return (
        <div className="card" style={{ padding: "14px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button
                className={`btn btn-sm ${alreadyVol ? "btn-green" : selWin.canApply && !isExtAdmin ? "btn-primary" : ""}`}
                disabled={!selWin.canApply}
                onClick={() => handleVolunteer(selectedNotice.id)}
              >
                <HandHeart size={14} />
                {selWin.status === "SCHEDULED"
                  ? `신청 오픈 예정 (${formatDateTimeShort(selectedNotice.openAt)} · ${selWin.remainText})`
                  : selWin.status === "CLOSED"
                    ? "신청 마감됨"
                    : selWin.status === "CONFIRMED"
                      ? "파견 명단 확정됨"
                      : alreadyVol
                        ? "자발적 지원 완료 (취소)"
                        : "자발적 감독 지원하기"}
              </button>
              <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                필요 {selectedNotice.requiredCount}명 · 선택 {checkedIds.length}명
              </span>
            </div>
            {isExtAdmin && (
              <button className="btn btn-sm btn-primary" onClick={handleConfirm}>
                <CheckCircle2 size={14} /> 파견 명단 확정 · 결보강 자동이관
              </button>
            )}
          </div>

          {isExtAdmin && <ExternalExamRulePanel notice={selectedNotice} onUpdateRules={updateRules} />}

          <table className="table table-compact">
            <thead>
              <tr><th>선택</th><th>순번</th><th>성명 (직위)</th><th>전입일</th><th>누적 · 환산점수</th><th>최근 파견일</th><th>산정 근거 배지</th></tr>
            </thead>
            <tbody>
              {candidates.map((c) => {
                const checked = checkedIds.includes(c.teacher.id);
                return (
                  <tr key={c.teacher.id} style={c.isExempt || c.isGracePeriod ? { opacity: 0.7 } : {}}>
                    <td>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!isExtAdmin}
                        onChange={(e) => {
                          setCheckedIds((prev) => e.target.checked ? [...prev, c.teacher.id] : prev.filter((id) => id !== c.teacher.id));
                        }}
                      />
                    </td>
                    <td><b>#{c.rank}</b></td>
                    <td>{c.teacher.name} <span style={{ fontSize: 12, color: "#64748b" }}>({c.teacher.position})</span></td>
                    <td>{c.teacher.transferDate}</td>
                    <td>{c.teacher.externalExamCount}회 ({c.effectiveScore ?? c.teacher.externalExamCount}점)</td>
                    <td>{c.teacher.lastExternalDispatch || "미파견"}</td>
                    <td>
                      <span className={`badge ${c.isVolunteer ? "badge-green" : c.isExempt ? "badge-red" : c.isGracePeriod ? "badge-amber" : "badge-blue"}`}>
                        {c.reasonBadge}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        );
      })()}

      <ExternalExamConfigModal
        configOpen={configOpen}
        onConfigOpenChange={setConfigOpen}
        editNotice={editNotice}
        onEditNoticeClose={() => setEditNotice(null)}
        schoolConfig={schoolConfig}
        serverUrl={serverUrl}
        user={user}
        onSaved={(id) => loadNotices(id)}
        onNotify={onNotify}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        danger
        title="외부 시험 공고 삭제 확인"
        description={`${deleteTarget?.title} (${deleteTarget?.examDate}) 공고와 미승인 결보강 이관을 삭제하시겠습니까?`}
        confirmLabel="공고 삭제"
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          await handleDeleteNotice(target);
        }}
      />
    </div>
  );
}
