import React from "react";
import { RefreshCw } from "lucide-react";
import { AlertBox } from "../../components/ui/SmartVisualKit";

// SubstitutionSlotAlerts는 대강 신청 폼의 주차 조회·날짜·선택 칸 상태(행사 막힘·승인 보강·이미 대강 반영·동일 교사·지난 날짜)를
// AlertBox와 필수 확인 체크박스로 표시합니다.
export default function SubstitutionSlotAlerts({
  isDateOnly = true,
  effectiveTargetDate = "",
  weekGate = { ready: true, reason: "", message: "" },
  loadingWeek = false,
  dateCellsCount = 0,
  slotStatus = null,
  sameTeacherError = "",
  isPastDate = false,
  reSubstituteConfirmed = false,
  setReSubstituteConfirmed,
  pastDateConfirmed = false,
  setPastDateConfirmed,
  onRetryWeek,
}) {
  return (
    <>
      {isDateOnly && weekGate.reason === "ERROR" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <AlertBox
            tone="red"
            title="선택한 주차의 실제 시간표를 불러오지 못해 대강 원수업을 확인할 수 없습니다"
            items={[
              {
                badge: "조회 실패",
                tone: "red",
                message: `${weekGate.message} 정규 시간표나 이전 주 기준으로 잘못 신청되지 않도록 차단했습니다.`,
              },
            ]}
          />
          <div>
            <button type="button" className="btn btn-sm" onClick={onRetryWeek}>
              <RefreshCw size={12} /> 주차 시간표 다시 불러오기
            </button>
          </div>
        </div>
      )}

      {isDateOnly && (weekGate.reason === "WEEKEND" || weekGate.reason === "INVALID_DATE") && (
        <AlertBox
          tone="red"
          title="일회성 대강은 평일(월~금) 날짜에만 신청할 수 있습니다"
          items={[
            {
              badge: weekGate.reason === "WEEKEND" ? "주말" : "날짜 오류",
              tone: "red",
              message: weekGate.message,
            },
          ]}
        />
      )}

      {loadingWeek && (
        <div
          style={{
            padding: "8px 10px",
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
          <RefreshCw size={13} color="#2563eb" />
          <span>{weekGate.message}</span>
        </div>
      )}

      {isDateOnly && weekGate.ready && dateCellsCount === 0 && (
        <AlertBox
          tone="amber"
          title={`선택한 날짜(${effectiveTargetDate})에 실제 시간표 수업이 없습니다`}
          items={[
            {
              badge: "수업 없음",
              tone: "amber",
              message:
                "해당 날짜의 실제 주차 시간표에 선택할 원수업이 없어 대강 신청을 진행할 수 없습니다. 다른 평일 날짜를 선택해 주세요.",
            },
          ]}
        />
      )}

      {isDateOnly && weekGate.ready && slotStatus && !slotStatus.allowed && slotStatus.title && (
        <AlertBox
          tone="red"
          title={slotStatus.title}
          items={[
            {
              badge: slotStatus.badge || "신청 불가",
              tone: "red",
              message: slotStatus.message,
            },
          ]}
        />
      )}

      {isDateOnly && weekGate.ready && slotStatus?.needsConfirm && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <AlertBox
            tone="amber"
            title={slotStatus.title}
            items={[
              {
                badge: slotStatus.badge || "재대강",
                tone: "amber",
                message: slotStatus.message,
              },
            ]}
          />
          <label
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: "#92400e",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={reSubstituteConfirmed}
              onChange={(e) => setReSubstituteConfirmed?.(e.target.checked)}
            />
            이미 대강이 반영된 칸에 재대강 신청임을 확인했습니다.
          </label>
        </div>
      )}

      {sameTeacherError && (
        <AlertBox
          tone="red"
          title="현재 담당 교사와 같은 교사를 대강 교사로 지정할 수 없습니다"
          items={[
            {
              badge: "동일 교사",
              tone: "red",
              message: sameTeacherError,
            },
          ]}
        />
      )}

      {isPastDate && (!slotStatus || slotStatus.allowed) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <AlertBox
            tone="amber"
            title={`지난 날짜(${effectiveTargetDate}) 대강 사후 신청입니다`}
            items={[
              {
                badge: "사후 기록",
                tone: "amber",
                message:
                  "서버는 지난 날짜 대강의 사후 등록을 허용하지만, 당시 시간표 기준이 달라졌을 경우 원장에서 '확인 필요'로 표시될 수 있습니다.",
              },
            ]}
          />
          <label
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: "#92400e",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={pastDateConfirmed}
              onChange={(e) => setPastDateConfirmed?.(e.target.checked)}
            />
            지난 날짜 대강(사후 기록)임을 확인했습니다.
          </label>
        </div>
      )}
    </>
  );
}
