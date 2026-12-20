import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList } from "lucide-react";
import {
  apiFetch, buildBrowserWebSocketUrl, checkInClassNow, clearAuthToken, connectDesktopBridge,
  disconnectDesktopBridge, formatIncomingDomainEvent, getAuthToken, getDefaultServerUrl, hasRole,
  isFacultyTeacher, isWailsRuntime, resolveServerUrl, setAuthToken, setUnauthorizedHandler,
  subscribeDesktopEvents, toggleSideDockBridge,
} from "./events/eventStore";
import { ChunkErrorBoundary, lazyWithRetry } from "./utils/lazyWithRetry";
import { AppTooltipProvider } from "./components/ui/AppTooltip";
import SidebarNav from "./components/ui/SidebarNav";
import TopBar from "./components/ui/TopBar";
import UpdateNotificationBanner from "./components/ui/UpdateNotificationBanner";
import UpdateProgressModal from "./components/ui/UpdateProgressModal";
import UserGuideModal from "./components/ui/UserGuideModal";
import { DraftWorkspaceBanner, DraftWorkspaceModal, DraftWorkspaceTopButton, useDraftWorkspaceState } from "./components/ui/DraftWorkspaceControls";
import PartnerAgreementBanner from "./components/ui/PartnerAgreementBanner";
import ToastHub from "./components/ui/ToastHub";
import TeacherProfileModal from "./components/ui/TeacherProfileModal";
import ApprovalModal from "./components/ui/ApprovalModal";
import CommandPalette from "./components/ui/CommandPalette";
import SideDockWidget from "./components/ui/SideDockWidget";
import PasswordChangeModal from "./components/ui/PasswordChangeModal";
import LoginView from "./features/login/LoginView";
import DashboardView from "./features/dashboard/DashboardView";
import DemoFeedbackWidget from "./components/DemoFeedbackWidget";
import DutyAlertBanner from "./features/duty/DutyAlertBanner";

const SchoolSetupView = lazyWithRetry(() => import("./features/setup/SchoolSetupView"));
const TimetablePlanningView = lazyWithRetry(() => import("./features/timetable/TimetablePlanningView"));
const TimetableView = lazyWithRetry(() => import("./features/timetable/TimetableView"));
const InternalExamView = lazyWithRetry(() => import("./features/internal-exam/InternalExamView"));
const ExternalExamView = lazyWithRetry(() => import("./features/external-exam/ExternalExamView"));
const CalendarView = lazyWithRetry(() => import("./features/calendar/CalendarView"));
const RoomBookingView = lazyWithRetry(() => import("./features/room-booking/RoomBookingView"));
const SurveyView = lazyWithRetry(() => import("./features/survey/SurveyView"));
const DutyScheduleView = lazyWithRetry(() => import("./features/duty/DutyScheduleView"));
const ClassroomBoardView = lazyWithRetry(() => import("./features/classroom/ClassroomBoardView"));
const ReportsSettlementView = lazyWithRetry(() => import("./features/reports/ReportsSettlementView"));
const AdminRemoteView = lazyWithRetry(() => import("./features/admin-remote/AdminRemoteView"));

export default function App() {
  const [serverUrl, setServerUrl] = useState(() => getDefaultServerUrl());
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState("dashboard");
  const [setupStep, setSetupStep] = useState(1);
  const [planningSubTab, setPlanningSubTab] = useState("");
  const [timetableSubTab, setTimetableSubTab] = useState("");
  const [dockMode, setDockMode] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalIndex, setApprovalIndex] = useState(0);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [clockText, setClockText] = useState(() => new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }));
  const [wsStatus, setWsStatus] = useState(() => (isWailsRuntime() ? "connected" : "reconnecting"));
  const [updateBanner, setUpdateBanner] = useState(null);
  const [restoringSession, setRestoringSession] = useState(() => Boolean(getAuthToken()));
  const [updateProgress, setUpdateProgress] = useState({ open: false });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [summary, setSummary] = useState(null);
  const [teachers, setTeachers] = useState([]);
  const teachersMapRef = useRef({});
  teachersMapRef.current = useMemo(() => Object.fromEntries((teachers || []).map((t) => [t.id, t])), [teachers]);
  const [cells, setCells] = useState([]);
  const [requests, setRequests] = useState([]);
  const [events, setEvents] = useState([]);

  const [toasts, setToasts] = useState([]);
  const [queuedAlerts, setQueuedAlerts] = useState([]);
  const draftWs = useDraftWorkspaceState(serverUrl, user, () => refreshAll(serverUrl, user), (t, m, e) => pushToast(t, m, e));

  useEffect(() => {
    let active = true;
    resolveServerUrl().then(async (srv) => {
      if (!active) return;
      setServerUrl(srv);
      const tok = getAuthToken();
      if (!tok) { setRestoringSession(false); return; }
      try {
        const me = await apiFetch(srv, "/api/auth/me", "");
        if (active && me?.id) {
          setUser(me);
          if (me.mustChangePassword) setPwModalOpen(true);
          connectDesktopBridge(srv, me.id, tok);
        }
      } catch { clearAuthToken(); }
      if (active) setRestoringSession(false);
    });
    const onProgress = (ev) => setUpdateProgress((prev) => ({ ...prev, ...(ev.detail || {}) }));
    window.addEventListener("kkomi:update-progress", onProgress);
    const timer = setInterval(() => setClockText(new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })), 15000);
    return () => { active = false; clearInterval(timer); window.removeEventListener("kkomi:update-progress", onProgress); };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const inClassStatus = useMemo(() => checkInClassNow(summary?.bellSchedule || []), [summary?.bellSchedule, clockText]);
  const inClassRef = useRef(inClassStatus);
  inClassRef.current = inClassStatus;
  const prevInClassRef = useRef(false);

  useEffect(() => {
    if (prevInClassRef.current && !inClassStatus.inClass && queuedAlerts.length > 0) {
      setToasts((prev) => [...prev.slice(-2), ...queuedAlerts]);
      setQueuedAlerts([]);
    }
    prevInClassRef.current = inClassStatus.inClass;
  }, [inClassStatus.inClass, queuedAlerts]);

  const pushToast = (title, message, urgent = false) => {
    const item = { id: `t-${Date.now()}-${Math.random()}`, title, message, urgent };
    if (!urgent && inClassRef.current.inClass) {
      setQueuedAlerts((prev) => [...prev, item]);
      return;
    }
    setToasts((prev) => [...prev.slice(-3), item]);
  };

  const resetClientSession = (noticeTitle, noticeMsg) => {
    clearAuthToken();
    disconnectDesktopBridge();
    setUser(null);
    setActiveTab("dashboard");
    setUpdateBanner(null);
    if (noticeTitle) {
      pushToast(noticeTitle, noticeMsg, true);
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetClientSession("로그인 세션 만료", "인증이 만료되어 로그인 화면으로 이동합니다.");
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const refreshAll = async (srv = serverUrl, usr = user) => {
    if (!usr) return;
    try {
      const [sum, tList, cList, rList, evList] = await Promise.all([
        apiFetch(srv, "/api/dashboard", usr.id),
        apiFetch(srv, "/api/teachers", usr.id),
        apiFetch(srv, "/api/timetable/cells", usr.id),
        apiFetch(srv, "/api/timetable/requests", usr.id),
        apiFetch(srv, "/api/calendar/events", usr.id),
      ]);
      setSummary(sum);
      setTeachers(tList || []);
      setCells(cList || []);
      setRequests(rList || []);
      setEvents(evList || []);
    } catch (err) {
      pushToast("데이터 동기화 오류", err.message, true);
    }
  };

  useEffect(() => {
    if (!user || user.mustChangePassword) return;
    refreshAll(serverUrl, user);

    const handleIncomingEvent = (evt) => {
      if (evt.type === "SystemReset" || evt.type === "SystemRestored") {
        resetClientSession(evt.title || "시스템 상태 변경", evt.message || "다시 로그인해 주세요.");
        return;
      }
      if (evt.type === "SystemUpdateAvailable") {
        setUpdateBanner(evt.payload || { version: "최신", message: evt.message });
      }
      const notice = formatIncomingDomainEvent(evt, teachersMapRef.current);
      pushToast(notice.title, notice.message, notice.urgent);
      refreshAll(serverUrl, user);
    };

    const unsubDesktop = subscribeDesktopEvents(handleIncomingEvent, (dock) => setDockMode(dock));

    // Wails 데스크톱 앱에서는 Go netclient가 단일 WebSocket을 관리하므로 브라우저 WS 중복 연결 금지
    if (isWailsRuntime()) {
      setWsStatus("connected");
      return () => unsubDesktop();
    }

    setWsStatus("reconnecting");
    let alive = true;
    let socket = null;
    let retryTimer = null;
    let backoffMs = 2000;

    const connectBrowserWS = () => {
      if (!alive) return;
      const wsUrl = buildBrowserWebSocketUrl(serverUrl, { token: getAuthToken(), teacherId: user.id });
      try {
        socket = new WebSocket(wsUrl);
        socket.onopen = () => {
          backoffMs = 2000;
          if (alive) setWsStatus("connected");
        };
        socket.onmessage = (msg) => {
          try {
            handleIncomingEvent(JSON.parse(msg.data));
          } catch { /* ignore */ }
        };
        socket.onclose = () => {
          if (!alive) return;
          setWsStatus("reconnecting");
          retryTimer = setTimeout(connectBrowserWS, backoffMs);
          backoffMs = Math.min(20000, backoffMs * 2);
        };
        socket.onerror = () => {
          if (socket) socket.close();
        };
      } catch {
        if (alive) {
          setWsStatus("reconnecting");
          retryTimer = setTimeout(connectBrowserWS, backoffMs);
          backoffMs = Math.min(20000, backoffMs * 2);
        }
      }
    };

    connectBrowserWS();
    return () => {
      alive = false;
      unsubDesktop();
      if (retryTimer) clearTimeout(retryTimer);
      if (socket) socket.close();
    };
  }, [user?.id, user?.mustChangePassword, serverUrl]);

  const handleLogout = async () => {
    try { await apiFetch(serverUrl, "/api/auth/logout", user?.id || "", { method: "POST" }); } catch { /* ignore */ }
    resetClientSession();
  };

  const handleCommitApproval = async (requestId, approve, rejectReason, openNext, opts = {}) => {
    try {
      await apiFetch(serverUrl, "/api/timetable/commit", user.id, {
        method: "POST",
        body: JSON.stringify({
          requestId, approve, rejectReason, forceApprove: Boolean(opts.forceApprove), forceApproveReason: opts.forceApproveReason || "",
          ...(approve && opts.creditMode ? { creditMode: opts.creditMode, creditReason: opts.creditReason || "" } : {}),
          ...(approve && opts.donorSurplusConfirmed ? { donorSurplusConfirmed: true, donorSurplusNote: opts.donorSurplusNote || "" } : {}),
          ...(approve && opts.confirmOriginalSameDayNotHeld ? { confirmOriginalSameDayNotHeld: true } : {}),
        }),
      });
      pushToast(approve ? "서버 최종 반영 완료" : "요청 반려", "변경 내역이 마스터 DB에 처리되었습니다.");
      await refreshAll();
      if (!openNext) setApprovalOpen(false);
      return { ok: true };
    } catch (err) { pushToast("승인 처리 실패", err.message, true); return { ok: false, error: err }; }
  };

  const handleRespondAgreement = async (reqItem, agreed, decline = false) => {
    try {
      await apiFetch(serverUrl, "/api/timetable/requests/agree", user.id, {
        method: "POST",
        body: JSON.stringify({ requestId: reqItem.id, agreed, decline, note: decline ? `${user.name} 요청 거절` : `${user.name} ${agreed ? "직접 동의" : "동의 취소"}` }),
      });
      pushToast(
        decline ? "수업교환 요청 거절 완료" : agreed ? "수업교환 동의 완료" : "내 동의 취소 완료",
        decline ? `${reqItem.requesterName} 선생님의 수업교환 요청을 거절했습니다.` : agreed ? `${reqItem.requesterName} 선생님의 요청에 직접 동의했습니다.` : "내 동의가 취소되어 동의 대기 상태로 변경되었습니다."
      );
      await refreshAll();
    } catch (err) { pushToast("동의/거절 처리 실패", err.message, true); }
  };

  const handleNavigate = (tab, options = {}) => {
    if (options.setupStep >= 1 && options.setupStep <= 5) setSetupStep(options.setupStep);
    if (tab === "timetable-planning") setPlanningSubTab(options.subTab || "");
    else if (tab === "timetable") setTimetableSubTab(options.subTab || "");
    setActiveTab(tab);
  };

  const renderMainContent = () => {
    const boardParam = new URLSearchParams(window.location.search).get("board");
    if (boardParam !== null) {
      return <Suspense fallback={<div style={{ padding: 24, textAlign: "center" }}>교실보드를 불러오는 중입니다...</div>}><ClassroomBoardView serverUrl={serverUrl} initialClass={boardParam} /></Suspense>;
    }
    if (restoringSession) {
      return <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", color: "var(--muted)", fontWeight: 600 }}>로그인 세션을 확인하는 중입니다...</div>;
    }
    if (!user) {
      return <LoginView initialServerUrl={serverUrl} onLoginSuccess={(srv, usr) => { setServerUrl(srv); setUser(usr); if (usr.mustChangePassword) setPwModalOpen(true); }} />;
    }
    if (dockMode) {
      return <SideDockWidget serverUrl={serverUrl} user={user} summary={summary} onRestoreFull={() => { setDockMode(false); toggleSideDockBridge(false); }} />;
    }

    const pendingQueue = requests.filter((r) => r.status === "STAGING");
    const openApprovalModal = (targetRequestId = "") => {
      const idx = typeof targetRequestId === "string" && targetRequestId ? pendingQueue.findIndex((item) => item.id === targetRequestId) : 0;
      setApprovalIndex(idx >= 0 ? idx : 0);
      setApprovalOpen(true);
    };
    const pendingEventCount = events.filter((e) => e.status === "STAGING").length;
    const isAnyAdmin = hasRole(user, "TIMETABLE_ADMIN", "INTERNAL_EXAM_ADMIN", "EXTERNAL_EXAM_ADMIN", "EVENT_ADMIN");
    const teachersMap = {};
    (teachers || []).forEach((t) => { teachersMap[t.id] = t; });

    return (
      <div className="app-shell">
        <SidebarNav
          user={user}
          summary={summary}
          teachers={teachers}
          cellsCount={cells.length}
          activeTab={activeTab}
          pendingQueueCount={pendingQueue.length}
          pendingEventCount={pendingEventCount}
          updateSlot={!user?.mustChangePassword && (
            <UpdateNotificationBanner variant="sidebar" serverUrl={serverUrl} user={user} inClassStatus={inClassStatus} wsUpdateEvent={updateBanner} onDismissWsEvent={() => setUpdateBanner(null)} onNotify={pushToast} />
          )}
          mobileOpen={mobileNavOpen}
          onOpenMobile={() => setMobileNavOpen(true)}
          onCloseMobile={() => setMobileNavOpen(false)}
          onSelectTab={(tabId) => handleNavigate(tabId)}
          onOpenPassword={() => setPwModalOpen(true)}
          onLogout={handleLogout}
        />

        <div className="main-area">
          <TopBar
            inClassStatus={inClassStatus}
            wsStatus={wsStatus}
            clockText={clockText}
            extraActions={<DraftWorkspaceTopButton ws={draftWs} />}
            onOpenPalette={() => setPaletteOpen(true)}
            onOpenMobileNav={() => setMobileNavOpen(true)}
            onOpenGuide={() => setGuideOpen(true)}
            onEnableDock={() => { setDockMode(true); toggleSideDockBridge(true); }}
          />
          <DraftWorkspaceBanner ws={draftWs} />

          <PartnerAgreementBanner requests={requests} user={user} teachersMap={teachersMap} onRespond={handleRespondAgreement} variant="banner" />
          <DutyAlertBanner serverUrl={serverUrl} user={user} enabled={Boolean(summary?.schoolConfig?.enableDutyModule)} onNavigate={handleNavigate} onNotify={pushToast} />

          {isAnyAdmin && (pendingQueue.length > 0 || pendingEventCount > 0) && (
            <div className="admin-summary-bar no-print">
              <div>
                <ClipboardList size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                <b>담당자 미처리 승인 대기:</b> 수업교환/결보강 <b>{pendingQueue.length}건</b> · 행사 취합 <b>{pendingEventCount}건</b>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {pendingQueue.length > 0 && hasRole(user, "TIMETABLE_ADMIN") && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => { setApprovalIndex(0); setApprovalOpen(true); }}>
                    결보강 비교 승인 열기
                  </button>
                )}
                {pendingEventCount > 0 && hasRole(user, "EVENT_ADMIN") && (
                  <button type="button" className="btn btn-sm" onClick={() => setActiveTab("calendar")}>행사 취합 확인</button>
                )}
              </div>
            </div>
          )}

          <main className="content-scroll">
            <ChunkErrorBoundary>
            <Suspense fallback={<div className="card" style={{ padding: 24, color: "#64748b" }}>화면을 불러오는 중입니다...</div>}>
            {activeTab === "school-setup" && hasRole(user, "MASTER", "TIMETABLE_ADMIN") && (
              <SchoolSetupView
                serverUrl={serverUrl}
                user={user}
                schoolConfig={summary?.schoolConfig}
                bellSchedule={summary?.bellSchedule || []}
                teachers={teachers}
                teachingLoadsCount={summary?.teachingLoadsCount || 0}
                cellsCount={cells.length}
                initialStep={setupStep}
                onRefresh={() => refreshAll()}
                onNavigate={handleNavigate}
                onNotify={pushToast}
              />
            )}
            {activeTab === "timetable-planning" && (
              <TimetablePlanningView
                serverUrl={serverUrl}
                user={user}
                cells={cells}
                teachers={teachers}
                bellSchedule={summary?.bellSchedule || []}
                schoolConfig={summary?.schoolConfig}
                requestedSubTab={planningSubTab}
                onNavigate={handleNavigate}
                onRefresh={() => refreshAll()}
                onNotify={pushToast}
              />
            )}
            {activeTab === "dashboard" && (
              <DashboardView
                serverUrl={serverUrl}
                user={user}
                summary={summary}
                teachers={teachers}
                requests={requests}
                teachersCount={teachers.filter(isFacultyTeacher).length}
                cellsCount={cells.length}
                onNavigate={handleNavigate}
                onOpenApproval={openApprovalModal}
                onRespondAgreement={handleRespondAgreement}
                onNotify={pushToast}
              />
            )}
            {activeTab === "timetable" && (
              <TimetableView
                serverUrl={serverUrl}
                user={user}
                cells={cells}
                teachers={teachers}
                requests={requests}
                events={events}
                bellSchedule={summary?.bellSchedule || []}
                schoolConfig={summary?.schoolConfig}
                requestedSubTab={timetableSubTab}
                onRefresh={() => refreshAll()}
                onOpenApproval={openApprovalModal}
                onRespondAgreement={handleRespondAgreement}
                onNotify={pushToast}
              />
            )}
            {activeTab === "internal-exam" && <InternalExamView serverUrl={serverUrl} user={user} onNotify={pushToast} />}
            {activeTab === "room-booking" && <RoomBookingView serverUrl={serverUrl} user={user} onNotify={pushToast} />}
            {activeTab === "surveys" && <SurveyView serverUrl={serverUrl} user={user} schoolConfig={summary?.schoolConfig} onNotify={pushToast} />}
            {activeTab === "external-exam" && <ExternalExamView serverUrl={serverUrl} user={user} onNotify={pushToast} onRefresh={() => refreshAll()} />}
            {activeTab === "calendar" && <CalendarView serverUrl={serverUrl} user={user} events={events} teachers={teachers} schoolConfig={summary?.schoolConfig} onRefresh={() => refreshAll()} onNotify={pushToast} />}
            {activeTab === "duty" && summary?.schoolConfig?.enableDutyModule && <DutyScheduleView serverUrl={serverUrl} user={user} teachers={teachers} onNotify={pushToast} />}
            {activeTab === "reports" && <ReportsSettlementView serverUrl={serverUrl} user={user} teachers={teachers} schoolConfig={summary?.schoolConfig} onNotify={pushToast} />}
            {activeTab === "admin-remote" && (
              <AdminRemoteView serverUrl={serverUrl} serverVersion={summary?.serverVersion || ""} user={user} teachers={teachers} schoolConfig={summary?.schoolConfig} onRefresh={() => refreshAll()} onResetComplete={() => resetClientSession()} onNotify={pushToast} />
            )}
            </Suspense>
            </ChunkErrorBoundary>
          </main>
        </div>

        <PasswordChangeModal
          open={pwModalOpen}
          onOpenChange={setPwModalOpen}
          serverUrl={serverUrl}
          user={user}
          forced={Boolean(user?.mustChangePassword)}
          onChanged={(updated) => {
            if (updated?.token) {
              setAuthToken(updated.token);
              connectDesktopBridge(serverUrl, updated.id, updated.token);
            }
            setUser(updated);
            pushToast("비밀번호 변경 완료", "새 비밀번호가 안전하게 저장되었습니다.");
          }}
        />
        <ApprovalModal
          open={approvalOpen}
          onOpenChange={setApprovalOpen}
          queue={pendingQueue}
          currentIndex={approvalIndex}
          teachersMap={teachersMap}
          schoolConfig={summary?.schoolConfig}
          onCommit={handleCommitApproval}
        />
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          teachers={teachers}
          cells={cells}
          events={events}
          onNavigate={setActiveTab}
        />
        <DemoFeedbackWidget serverUrl={serverUrl} user={user} activeTab={activeTab} serverVersion={summary?.serverVersion || ""} onNotify={pushToast} />
        <ToastHub toasts={toasts} queuedAlerts={queuedAlerts} inClassStatus={inClassStatus} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} onFlushQueue={() => { setToasts((prev) => [...prev, ...queuedAlerts]); setQueuedAlerts([]); }} onClearQueue={() => setQueuedAlerts([])} onNavigate={handleNavigate} />
      </div>
    );
  };

  return (
    <AppTooltipProvider>
      {renderMainContent()}
      <TeacherProfileModal teachers={teachers} cells={cells} onNavigate={handleNavigate} />
      <UpdateProgressModal state={updateProgress} onClose={() => setUpdateProgress({ open: false })} />
      <UserGuideModal open={guideOpen} onOpenChange={setGuideOpen} activeTab={activeTab} serverUrl={serverUrl} user={user} onNotify={pushToast} />
      <DraftWorkspaceModal ws={draftWs} serverUrl={serverUrl} user={user} onRefresh={() => refreshAll(serverUrl, user)} onNotify={pushToast} />
    </AppTooltipProvider>
  );
}
