import React from "react";
import { ArrowLeftRight, CalendarPlus, Compass, Replace, UserCheck } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";

// TimetableQuickActionBar는 주간 시간표 화면 상단에서
// 수업교환·대강·빈 교시 보강·수업 대체 보강 진입점과 드래그앤드롭 지원 범위를 한눈에 제공합니다.
export default function TimetableQuickActionBar({
  isClassCanvas = false,
  onOpenSwapExplorer,
  onOpenSubstitute,
  onOpenEmptyMakeup,
  onOpenReplaceMakeup,
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        padding: "8px 10px",
        marginBottom: 10,
        borderRadius: 10,
        background: "#f8fafc",
        border: "1px solid #e2e8f0",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: "#475569", marginRight: 2 }}>결보강 신청</span>
        <button type="button" className="btn btn-sm btn-primary" onClick={onOpenSwapExplorer}>
          <Compass size={13} /> 수업교환 탐색
        </button>
        <button type="button" className="btn btn-sm" onClick={onOpenSubstitute}>
          <UserCheck size={13} /> 대강 신청
        </button>
        <button type="button" className="btn btn-sm" onClick={onOpenEmptyMakeup}>
          <CalendarPlus size={13} /> 빈 교시 보강
        </button>
        <button type="button" className="btn btn-sm" onClick={onOpenReplaceMakeup}>
          <Replace size={13} /> 수업 대체 보강
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
        <span className={`badge ${isClassCanvas ? "badge-blue" : "badge-gray"}`}>
          <ArrowLeftRight size={11} />{" "}
          {isClassCanvas ? "드래그: 이동·맞교환·연쇄교환" : "전체 학급: 클릭 2번 이동·맞교환"}
        </span>
        <span className="badge badge-amber">대강·보강 드래그 미지원</span>
        <HelpTip
          label="드래그 지원 범위 안내"
          text={
            isClassCanvas
              ? "개별 학급 시간표에서 수업을 끌어 이동·1:1 맞교환·삼각/사각 연쇄교환·블록 이동을 신청할 수 있습니다. 대강과 보강(빈 교시·수업 대체)은 드래그앤드롭을 지원하지 않으므로 왼쪽 신청 버튼을 이용해 주세요."
              : "전체 학급 보기에서는 수업을 클릭한 뒤 같은 학급의 목표 교시를 클릭해 이동·맞교환을 신청할 수 있습니다. 드래그앤드롭은 왼쪽 학급 필터에서 개별 학급을 선택하면 사용할 수 있으며, 이동·맞교환·연쇄교환만 지원합니다(대강·보강은 왼쪽 신청 버튼 이용)."
          }
        />
      </div>
    </div>
  );
}
