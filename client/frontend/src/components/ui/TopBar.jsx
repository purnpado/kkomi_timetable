import React from "react";
import { Bell, BellOff, BookOpen, Clock, Columns, Menu, Search } from "lucide-react";
import AppTooltip from "./AppTooltip";
import { StatusDot } from "./SmartVisualKit";

// TopBar는 상단 빠른 검색(Ctrl+K), 수업 중 방해금지 상태, WebSocket 실시간 상태 및 사이드 위젯 전환 버튼을 제공합니다.
export default function TopBar({ inClassStatus, wsStatus, clockText, onOpenPalette, onEnableDock, onOpenMobileNav, onOpenGuide, extraActions }) {
  return (
    <header className="topbar no-print">
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {onOpenMobileNav && (
          <button type="button" className="btn btn-sm mobile-menu-btn" onClick={onOpenMobileNav} aria-label="전체 메뉴 열기">
            <Menu size={15} /> 메뉴
          </button>
        )}
        <AppTooltip content="교사 현재 위치·학급·행사를 즉시 검색합니다 (Ctrl+K)">
          <button type="button" className="btn btn-sm" onClick={onOpenPalette}>
            <Search size={14} /> 교사 위치·학급·행사 검색 <span className="badge badge-gray">Ctrl+K</span>
          </button>
        </AppTooltip>
        <span className={`badge ${inClassStatus.inClass ? "badge-amber" : "badge-green"}`}>
          {inClassStatus.inClass ? <BellOff size={12} /> : <Bell size={12} />}
          {inClassStatus.inClass ? `수업 중 방해금지 (${inClassStatus.periodLabel})` : "쉬는시간 실시간 알림"}
        </span>
        <span className={`badge ${wsStatus === "connected" ? "badge-green" : "badge-amber"}`}>
          <StatusDot
            tone={wsStatus === "connected" ? "green" : "amber"}
            label={wsStatus === "connected" ? "실시간 연결" : "재연결 중"}
          />
        </span>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        {extraActions}
        <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
          <Clock size={12} /> {clockText}
        </span>
        {onOpenGuide && (
          <AppTooltip content="교실 전자칠판 연결법·시수 배포·행사표 출력 등 전체 사용설명서를 엽니다">
            <button type="button" className="btn btn-sm" onClick={onOpenGuide}>
              <BookOpen size={14} /> 사용설명서
            </button>
          </AppTooltip>
        )}
        <AppTooltip content="화면 측면에 260px 미니 위젯 모드로 고정합니다">
          <button type="button" className="btn btn-sm" onClick={onEnableDock}>
            <Columns size={14} /> 미니 위젯
          </button>
        </AppTooltip>
      </div>
    </header>
  );
}
