import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Clock3, DoorOpen, Plus, Trash2, X } from "lucide-react";
import { apiFetch, hasRole } from "../../events/eventStore";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import RoomBookingModal, { PERIOD_SLOTS, periodLabel } from "./RoomBookingModal";

const WEEKDAY_KO = ["월", "화", "수", "목", "금"];

function getMondayISO(baseDate = new Date()) {
  const d = new Date(baseDate);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shiftDaysISO(iso, delta) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shortDate(iso) {
  return iso ? iso.slice(5).replace("-", "/") : "";
}

const SOURCE_STYLE = {
  TIMETABLE: { bg: "#eff6ff", border: "#bfdbfe", color: "#1d4ed8", badge: "수업" },
  EVENT: { bg: "#fffbeb", border: "#fde68a", color: "#b45309", badge: "행사" },
  EXAM: { bg: "#fef2f2", border: "#fecaca", color: "#b91c1c", badge: "시험" },
  BOOKING: { bg: "#f0fdf4", border: "#bbf7d0", color: "#15803d", badge: "예약" },
  PENDING: { bg: "#fffbeb", border: "#f59e0b", color: "#b45309", badge: "승인대기" },
};

// RoomBookingView는 정규 시간표·학사 행사·시험감독·일반 예약을 4중 연동하여 특별실 빈 시간을 확인·예약하는 화면입니다.
export default function RoomBookingView({ serverUrl, user, onNotify }) {
  const [weekStart, setWeekStart] = useState(() => getMondayISO());
  const [grid, setGrid] = useState({ weekStart: "", weekDates: [], rooms: [], occupancy: [] });
  const [viewMode, setViewMode] = useState("BY_DAY"); // BY_DAY(일자별 전체 특별실) | BY_ROOM(특별실별 주간)
  const [selectedDayIdx, setSelectedDayIdx] = useState(() => {
    const wd = new Date().getDay();
    return wd >= 1 && wd <= 5 ? wd - 1 : 0;
  });
  const [selectedRoom, setSelectedRoom] = useState("");
  const [modalTarget, setModalTarget] = useState(null);
  const [saving, setSaving] = useState(false);
  const [reviewNotes, setReviewNotes] = useState({});

  const isManager = hasRole(user, "MASTER", "EVENT_ADMIN", "TIMETABLE_ADMIN");

  const loadGrid = useCallback(async (ws = weekStart) => {
    try {
      const data = await apiFetch(serverUrl, `/api/rooms/grid?weekStart=${encodeURIComponent(ws)}`, user.id);
      setGrid(data || { weekStart: ws, weekDates: [], rooms: [], occupancy: [] });
      if (data?.rooms?.length > 0 && !selectedRoom) {
        setSelectedRoom(data.rooms[0].name);
      }
    } catch (err) {
      onNotify?.("특별실 현황 조회 실패", err.message, true);
    }
  }, [serverUrl, user.id, weekStart, selectedRoom, onNotify]);

  useEffect(() => { loadGrid(weekStart); }, [weekStart, serverUrl, user.id]);

  const occIndex = useMemo(() => {
    const map = new Map();
    (grid.occupancy || []).forEach((item) => {
      const key = `${item.roomName}|${item.date}|${item.period}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    });
    return map;
  }, [grid.occupancy]);

  const roomMetaMap = useMemo(() => {
    const m = {};
    (grid.rooms || []).forEach((r) => { m[r.name] = r; });
    return m;
  }, [grid.rooms]);

  const pendingBookings = useMemo(
    () => (grid.occupancy || []).filter((it) => it.source === "BOOKING" && it.status === "PENDING"),
    [grid.occupancy]
  );

  const handleCreateBooking = async (payload) => {
    setSaving(true);
    try {
      const created = await apiFetch(serverUrl, "/api/rooms/bookings", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setModalTarget(null);
      if (created?.status === "PENDING") {
        onNotify?.("특별실 승인 요청 전송", `${payload.roomName} 담당교사(${created.managerName || "담당자"})에게 승인 요청을 보냈습니다.`);
      } else {
        onNotify?.("특별실 예약 확정", `${payload.roomName} · ${payload.bookingDate} ${periodLabel(payload.period)} (${payload.title}) 예약이 완료되었습니다.`);
      }
      loadGrid(weekStart);
    } catch (err) {
      onNotify?.("예약 불가 (충돌)", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleReviewBooking = async (bookingId, approve, title) => {
    try {
      const note = String(reviewNotes[bookingId] || "").trim();
      await apiFetch(serverUrl, "/api/rooms/bookings/review", user.id, {
        method: "POST",
        body: JSON.stringify({ id: bookingId, approve, note }),
      });
      onNotify?.(
        approve ? "특별실 예약 승인 완료" : "특별실 예약 거절 완료",
        approve ? `'${title}' 예약이 최종 확정되었습니다.` : `'${title}' 예약을 거절하고 시간대를 해제했습니다.`
      );
      loadGrid(weekStart);
    } catch (err) {
      onNotify?.("승인/거절 처리 실패", err.message, true);
    }
  };

  const handleCancelBooking = async (bookingId, title) => {
    try {
      await apiFetch(serverUrl, `/api/rooms/bookings?id=${encodeURIComponent(bookingId)}`, user.id, {
        method: "DELETE",
      });
      onNotify?.("예약 취소 완료", `'${title}' 특별실 예약이 취소되었습니다.`);
      loadGrid(weekStart);
    } catch (err) {
      onNotify?.("예약 취소 실패", err.message, true);
    }
  };

  const renderCell = (roomName, date, period) => {
    const items = occIndex.get(`${roomName}|${date}|${period}`) || [];
    const maxConc = roomMetaMap[roomName]?.maxConcurrent || 1;
    const canBookMore = items.length < maxConc;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 4, minHeight: 46 }}>
        {items.map((it, idx) => {
          const isPending = it.source === "BOOKING" && it.status === "PENDING";
          const st = isPending ? SOURCE_STYLE.PENDING : (SOURCE_STYLE[it.source] || SOURCE_STYLE.BOOKING);
          const canCancel = it.source === "BOOKING" && (it.teacherId === user.id || isManager);
          return (
            <div
              key={`${it.source}-${it.bookingId || idx}`}
              style={{
                padding: "4px 6px",
                borderRadius: 6,
                background: st.bg,
                border: `1px ${isPending ? "dashed" : "solid"} ${st.border}`,
                fontSize: 11,
                lineHeight: 1.3,
              }}
              title={it.note ? `${it.title} · ${it.note}` : it.title}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                <span style={{ fontWeight: 700, color: st.color }}>
                  [{isPending ? "승인대기" : (it.purpose || st.badge)}] {it.title}
                </span>
                {canCancel && (
                  <button
                    type="button"
                    title="예약 취소"
                    aria-label="예약 취소"
                    style={{ border: 0, background: "transparent", color: "#dc2626", cursor: "pointer", padding: 1, flexShrink: 0 }}
                    onClick={() => handleCancelBooking(it.bookingId, it.title)}
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
              {it.subLabel && <div style={{ fontSize: 10.5, color: "#475569" }}>{it.subLabel}</div>}
            </div>
          );
        })}
        {canBookMore && (
          <button
            type="button"
            className="btn btn-sm"
            style={{
              width: "100%",
              justifyContent: "center",
              fontSize: 11,
              padding: "3px 6px",
              height: items.length > 0 ? 22 : 34,
              color: "#64748b",
              background: "#fafafa",
              borderStyle: "dashed",
            }}
            onClick={() => {
              const meta = roomMetaMap[roomName] || {};
              setModalTarget({
                roomName,
                date,
                period,
                requireApproval: Boolean(meta.requireApproval),
                managerTeacherId: meta.managerTeacherId || "",
                managerTeacherName: meta.managerTeacherName || "",
              });
            }}
          >
            <Plus size={11} /> {items.length > 0 ? `추가 (${items.length}/${maxConc})` : "예약"}
          </button>
        )}
      </div>
    );
  };

  const activeDate = grid.weekDates[selectedDayIdx] || grid.weekDates[0] || "";
  const activeRoomName = selectedRoom || grid.rooms[0]?.name || "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="toolbar-strip">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <b style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <DoorOpen size={16} color="#3b5bdb" /> 특별실 통합 예약
            <HelpTip
              label="4중 자동 충돌 차단"
              text="정규 시간표·확정 학사 행사·교내 지필고사·기존 특별실 예약을 실시간으로 통합 점검해 중복 예약을 원천 차단합니다."
            />
          </b>
          <div className="segmented-control" role="group" aria-label="주차 이동">
            <button type="button" className="segmented-btn" style={{ padding: "4px 6px" }} title="이전 주" onClick={() => setWeekStart((w) => shiftDaysISO(w, -7))}><ChevronLeft size={13} /></button>
            <button type="button" className="segmented-btn active" onClick={() => setWeekStart(getMondayISO())}>이번 주</button>
            <button type="button" className="segmented-btn" style={{ padding: "4px 6px" }} title="다음 주" onClick={() => setWeekStart((w) => shiftDaysISO(w, 7))}><ChevronRight size={13} /></button>
          </div>
          {grid.weekDates.length === 5 && (
            <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
              {shortDate(grid.weekDates[0])}(월) ~ {shortDate(grid.weekDates[4])}(금)
            </span>
          )}
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
          <div className="segmented-control" role="group" aria-label="보기 전환">
            <button type="button" className={`segmented-btn ${viewMode === "BY_DAY" ? "active" : ""}`} onClick={() => setViewMode("BY_DAY")}>
              일자별 전체 특별실
            </button>
            <button type="button" className={`segmented-btn ${viewMode === "BY_ROOM" ? "active" : ""}`} onClick={() => setViewMode("BY_ROOM")}>
              특별실별 주간표
            </button>
          </div>
          <span className="badge badge-blue">수업</span>
          <span className="badge badge-amber">행사</span>
          <span className="badge badge-red">시험</span>
          <span className="badge badge-green">예약</span>
        </div>
      </div>

      {pendingBookings.length > 0 && (
        <div className="card" style={{ padding: "10px 14px", borderColor: "#fde68a", background: "#fffbeb" }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: "#92400e", display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
            <Clock3 size={14} /> 특별실 예약 승인 대기 ({pendingBookings.length}건)
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {pendingBookings.map((pb) => {
              const canApprove = isManager || (pb.managerId && pb.managerId === user.id);
              return (
                <div
                  key={pb.bookingId}
                  style={{
                    display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap",
                    padding: "6px 10px", borderRadius: 8, background: "#fff", border: "1px solid #fde68a", fontSize: 12,
                  }}
                >
                  <div>
                    <span className="badge badge-blue" style={{ marginRight: 5 }}>{pb.roomName}</span>
                    <b>{pb.date} {periodLabel(pb.period)}</b> · [{pb.purpose}] {pb.title} ({pb.teacherName})
                    {pb.managerName && <span style={{ color: "#64748b", fontSize: 11 }}> · 담당 {pb.managerName}</span>}
                  </div>
                  {canApprove ? (
                    <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                      <input
                        className="input"
                        style={{ width: 150, padding: "3px 6px", fontSize: 11.5 }}
                        placeholder="승인/거절 사유 (선택)"
                        value={reviewNotes[pb.bookingId] || ""}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [pb.bookingId]: e.target.value }))}
                      />
                      <button type="button" className="btn btn-sm btn-green" onClick={() => handleReviewBooking(pb.bookingId, true, pb.title)}>
                        <Check size={12} /> 승인
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => handleReviewBooking(pb.bookingId, false, pb.title)}>
                        <X size={12} /> 거절
                      </button>
                    </div>
                  ) : (
                    <span className="badge badge-amber">담당교사 승인 대기 중</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card" style={{ padding: "12px 14px" }}>
        {viewMode === "BY_DAY" ? (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              {grid.weekDates.map((d, idx) => (
                <button
                  key={d}
                  type="button"
                  className={`btn btn-sm ${selectedDayIdx === idx ? "btn-primary" : ""}`}
                  onClick={() => setSelectedDayIdx(idx)}
                >
                  {WEEKDAY_KO[idx]}요일 ({shortDate(d)})
                </button>
              ))}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="table table-compact" style={{ tableLayout: "fixed", minWidth: 760 }}>
                <thead>
                  <tr>
                    <th style={{ width: 78 }}>시간대</th>
                    {grid.rooms.map((rm) => (
                      <th key={rm.name}>
                        <div>{rm.name}</div>
                        <div style={{ display: "flex", gap: 3, flexWrap: "wrap", marginTop: 2 }}>
                          {rm.managerTeacherName && <span className="badge badge-gray" style={{ fontSize: 10 }}>{rm.managerTeacherName}</span>}
                          {rm.requireApproval && <span className="badge badge-amber" style={{ fontSize: 10 }}>승인필요</span>}
                          {rm.maxConcurrent > 1 && <span className="badge badge-gray" style={{ fontSize: 10 }}>최대 {rm.maxConcurrent}팀</span>}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {PERIOD_SLOTS.map((slot) => (
                    <tr key={slot.id} style={slot.id >= 8 ? { background: "#fafafa" } : undefined}>
                      <td style={{ fontWeight: 700, fontSize: 12, verticalAlign: "top" }}>{slot.label}</td>
                      {grid.rooms.map((rm) => (
                        <td key={rm.name} style={{ verticalAlign: "top" }}>
                          {activeDate ? renderCell(rm.name, activeDate, slot.id) : null}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
              {grid.rooms.map((rm) => (
                <button
                  key={rm.name}
                  type="button"
                  className={`btn btn-sm ${activeRoomName === rm.name ? "btn-primary" : ""}`}
                  onClick={() => setSelectedRoom(rm.name)}
                >
                  {rm.name}{rm.maxConcurrent > 1 ? ` (${rm.maxConcurrent}팀)` : ""}
                </button>
              ))}
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="table table-compact" style={{ tableLayout: "fixed", minWidth: 720 }}>
                <thead>
                  <tr>
                    <th style={{ width: 78 }}>시간대</th>
                    {grid.weekDates.map((d, idx) => (
                      <th key={d}>{WEEKDAY_KO[idx]} ({shortDate(d)})</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {PERIOD_SLOTS.map((slot) => (
                    <tr key={slot.id} style={slot.id >= 8 ? { background: "#fafafa" } : undefined}>
                      <td style={{ fontWeight: 700, fontSize: 12, verticalAlign: "top" }}>{slot.label}</td>
                      {grid.weekDates.map((d) => (
                        <td key={d} style={{ verticalAlign: "top" }}>
                          {activeRoomName ? renderCell(activeRoomName, d, slot.id) : null}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <RoomBookingModal
        open={Boolean(modalTarget)}
        onOpenChange={(open) => { if (!open) setModalTarget(null); }}
        target={modalTarget}
        user={user}
        busy={saving}
        onSubmit={handleCreateBooking}
      />
    </div>
  );
}
