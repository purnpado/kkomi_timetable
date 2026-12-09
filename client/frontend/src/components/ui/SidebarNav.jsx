import React from "react";
import {
  BarChart3, CalendarDays, ClipboardCheck, DoorOpen, Globe, KeyRound, LayoutDashboard,
  LogOut, Menu, Rocket, ServerCog, ShieldAlert, ShieldCheck, SlidersHorizontal, TableProperties, X,
} from "lucide-react";
import { formatUserDisplayName, hasRole, ROLE_LABELS } from "../../events/eventStore";
import { computeSetupProgress } from "../../constants/curriculumPresets2022";

const NAV_GROUPS = [
  {
    key: "setup",
    label: "초기 설정 · 편성",
    items: [
      { id: "school-setup", label: "학교 초기 설정", icon: Rocket, setupAdminOnly: true },
      { id: "timetable-planning", label: "시간표 편성", teacherLabel: "교과협의회 · 편성", icon: SlidersHorizontal },
    ],
  },
  {
    key: "daily",
    label: "일상 교무 운영",
    items: [
      { id: "dashboard", label: "오늘의 대시보드", icon: LayoutDashboard },
      { id: "timetable", label: "결보강 · 시간표 운영", icon: TableProperties },
      { id: "internal-exam", label: "교내 시험감독", icon: ShieldCheck },
      { id: "external-exam", label: "외부 시험감독", icon: Globe },
      { id: "calendar", label: "주중·월중 행사", icon: CalendarDays },
      { id: "room-booking", label: "특별실 예약", icon: DoorOpen },
      { id: "surveys", label: "교직원 설문조사", icon: ClipboardCheck },
      { id: "duty", label: "생활·안전지도", icon: ShieldAlert, dutyModuleOnly: true },
    ],
  },
  {
    key: "system",
    label: "정산 · 시스템",
    items: [
      { id: "reports", label: "통계·정산·공문", icon: BarChart3 },
      { id: "admin-remote", label: "권한·백업·업데이트", icon: ServerCog, masterOnly: true },
    ],
  },
];

// SidebarNav는 3그룹 사이드바 메뉴(초기 설정·기준 / 일상 교무 운영 / 정산·시스템)와 학교 프로필을 표시합니다.
export default function SidebarNav({
  user,
  summary,
  teachers = [],
  cellsCount = 0,
  activeTab,
  pendingQueueCount = 0,
  pendingEventCount = 0,
  updateSlot = null,
  mobileOpen = false,
  onCloseMobile,
  onOpenMobile,
  onSelectTab,
  onOpenPassword,
  onLogout,
}) {
  const schoolCfg = summary?.schoolConfig || {};
  const canSetup = hasRole(user, "MASTER", "TIMETABLE_ADMIN");
  const isMaster = hasRole(user, "MASTER");
  const setupProg = computeSetupProgress({
    schoolConfig: schoolCfg,
    bellSchedule: summary?.bellSchedule || [],
    teachers,
    teachingLoadsCount: summary?.teachingLoadsCount || 0,
    cellsCount,
  });

  const handlePick = (tabId) => {
    onSelectTab(tabId);
    if (onCloseMobile) onCloseMobile();
  };

  return (
    <>
    {mobileOpen && <div className="mobile-drawer-backdrop no-print" onClick={onCloseMobile} />}
    <aside className={`sidebar no-print ${mobileOpen ? "mobile-open" : ""}`}>
      <div className="brand-box">
        <img
          src="./kkomi-pixel-wink.jpg"
          alt="꼬미시간 로고"
          style={{ width: 42, height: 42, borderRadius: 13, objectFit: "cover", flexShrink: 0, border: "2px solid #fff", imageRendering: "pixelated", boxShadow: "0 4px 10px rgba(255,123,71,0.18)" }}
        />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 900, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--text)" }}>
            {schoolCfg.schoolName || "꼬미시간"}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            꼬미시간 v{summary?.serverVersion || "0.2.1"} · {schoolCfg.schoolLevel === "MIDDLE" ? "중학교" : "고등학교"}
          </div>
        </div>
        {mobileOpen && (
          <button type="button" className="btn btn-sm" onClick={onCloseMobile} aria-label="메뉴 닫기" style={{ padding: 5 }}>
            <X size={14} />
          </button>
        )}
      </div>

      {NAV_GROUPS.map((grp) => {
        const visibleItems = grp.items.filter((item) => {
          if (item.masterOnly) return isMaster;
          if (item.setupAdminOnly) return canSetup;
          if (item.dutyModuleOnly) return Boolean(schoolCfg.enableDutyModule);
          return true;
        });
        if (visibleItems.length === 0) return null;
        return (
          <div key={grp.key} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <div className="nav-group-label">{grp.label}</div>
            {visibleItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-btn ${activeTab === item.id ? "active" : ""}`}
                  onClick={() => handlePick(item.id)}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
                    <Icon size={16} /> {!canSetup && item.teacherLabel ? item.teacherLabel : item.label}
                  </span>
                  {item.id === "school-setup" && (
                    <span
                      className={`badge ${setupProg.isAllDone ? "badge-green" : "badge-amber"}`}
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      {setupProg.isAllDone ? "완료" : `${setupProg.completedCount}/${setupProg.totalCount}`}
                    </span>
                  )}
                  {item.id === "timetable-planning" && !canSetup && <span className="badge badge-gray">제출</span>}
                  {item.id === "timetable" && pendingQueueCount > 0 && <span className="badge badge-amber">{pendingQueueCount}</span>}
                  {item.id === "calendar" && pendingEventCount > 0 && <span className="badge badge-amber">{pendingEventCount}</span>}
                </button>
              );
            })}
          </div>
        );
      })}

      <div className="sidebar-footer">
        {updateSlot}
        <div style={{ padding: "0 4px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span style={{ fontWeight: 700, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {formatUserDisplayName(user)}
            </span>
            <span className="badge badge-blue" style={{ fontSize: 10.5, padding: "2px 7px" }}>
              {ROLE_LABELS[(user.roles || [])[0]] || "교사"}
              {(user.roles || []).length > 1 ? ` +${user.roles.length - 1}` : ""}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="sidebar-ghost-btn" onClick={onOpenPassword}>
            <KeyRound size={12} /> 비밀번호
          </button>
          <button type="button" className="sidebar-ghost-btn" onClick={onLogout}>
            <LogOut size={12} /> 로그아웃
          </button>
        </div>
      </div>
    </aside>
    <nav className="mobile-bottom-dock no-print" aria-label="모바일 빠른 메뉴">
      {[
        { id: "dashboard", label: "홈", icon: LayoutDashboard },
        { id: "timetable", label: "시간표", icon: TableProperties },
        { id: "calendar", label: "행사", icon: CalendarDays },
        { id: "room-booking", label: "특별실", icon: DoorOpen },
      ].map((m) => {
        const MIcon = m.icon;
        return (
          <button key={m.id} type="button" className={`mobile-dock-btn ${activeTab === m.id ? "active" : ""}`} onClick={() => handlePick(m.id)}>
            <MIcon size={17} />
            <span>{m.label}</span>
          </button>
        );
      })}
      <button type="button" className={`mobile-dock-btn ${mobileOpen ? "active" : ""}`} onClick={onOpenMobile}>
        <Menu size={17} />
        <span>더보기</span>
      </button>
    </nav>
    </>
  );
}
