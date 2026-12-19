import React, { useMemo, useState } from "react";
import { AlertTriangle, CalendarCheck2, CalendarX2, History, RotateCcw } from "lucide-react";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import MakeupNotHeldModal from "./MakeupNotHeldModal";
import {
  buildHeldMakeupIdSet,
  formatMakeupReplaceSummary,
  getApprovedMakeupApplicationMeta,
  isMakeupReplaceRequest,
} from "./makeupReplaceUtils";
import {
  canCorrectMakeupNotHeld,
  getLatestNotHeldCorrection,
  getLocalTodayISO,
  isNotHeldMakeupRequest,
} from "./makeupNotHeldUtils";

const DAYS = ["", "월", "화", "수", "목", "금", "토", "일"];

// ApprovedMakeupReplaceListCard는 승인된 수업 대체형 보강의 실제 시간표 적용 상태,
// 적용 보류(미반영), 사후 미실시 정정(NOT_HELD) 상태를 구분해 보여 줍니다.
export default function ApprovedMakeupReplaceListCard({
  serverUrl = "",
  user = null,
  isAdmin = false,
  requests = [],
  heldMakeupIds = [],
  teachersMap = {},
  onRefresh,
  onNotify,
}) {
  const [selectedId, setSelectedId] = useState("");
  const todayISO = useMemo(() => getLocalTodayISO(), []);
  const heldIdSet = useMemo(() => buildHeldMakeupIdSet(heldMakeupIds), [heldMakeupIds]);

  const items = useMemo(() => {
    return (requests || [])
      .filter((r) => {
        if (!isMakeupReplaceRequest(r)) return false;
        const st = String(r.status || "").toUpperCase();
        return st === "APPROVED" || st === "NOT_HELD";
      })
      .map((r) => {
        const notHeld = isNotHeldMakeupRequest(r);
        return {
          req: r,
          notHeld,
          info: formatMakeupReplaceSummary(r, teachersMap),
          meta: notHeld
            ? { state: "NOT_HELD", held: false, label: "미실시 정정 (NOT_HELD)", tone: "red" }
            : getApprovedMakeupApplicationMeta(r, heldIdSet, todayISO),
          elig: canCorrectMakeupNotHeld(r, isAdmin, todayISO),
          latest: getLatestNotHeldCorrection(r),
        };
      })
      .sort((a, b) => {
        if (a.notHeld !== b.notHeld) return a.notHeld ? -1 : 1;
        if (a.meta.held !== b.meta.held) return a.meta.held ? -1 : 1;
        return String(b.info.date || "").localeCompare(String(a.info.date || ""));
      });
  }, [requests, teachersMap, heldIdSet, todayISO, isAdmin]);

  const notHeldCount = items.filter((item) => item.notHeld).length;
  const heldCount = items.filter((item) => !item.notHeld && item.meta.held).length;
  const activeCount = items.length - heldCount - notHeldCount;
  const selectedRequest = useMemo(
    () => (requests || []).find((r) => r.id === selectedId) || null,
    [requests, selectedId]
  );

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}>
            <CalendarCheck2 size={15} color="#3b5bdb" /> 승인된 수업 대체형 보강 적용 현황
          </h3>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            적용 중 {activeCount}건
          </span>
          {heldCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
              적용 보류 {heldCount}건 (미반영)
            </span>
          )}
          {notHeldCount > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
              미실시 정정 {notHeldCount}건
            </span>
          )}
          <HelpTip
            label="적용 보류·미실시 정정 기준"
            text="적용 보류는 정규 시간표 수정·행사로 실제 시간표에 미반영된 건이며, 미실시 정정(NOT_HELD)은 날짜가 지난 뒤 일과계가 실제 미실시를 확인해 정정한 건입니다. 두 경우 모두 원장 보충·예정·실시·내어준 수업 집계와 나이스 입력에서 제외됩니다."
          />
        </div>
      </div>

      {(heldCount > 0 || notHeldCount > 0) && (
        <AlertBox
          tone="amber"
          title="원장 집계·나이스 입력에서 제외된 수업 대체형 보강이 있습니다"
          items={[
            ...(heldCount > 0
              ? [
                  {
                    badge: `적용 보류 ${heldCount}건 · 미반영`,
                    tone: "red",
                    message:
                      "실제 시간표에 반영되지 못한 보류 항목은 학기 원장의 추가 시수·예정·실시 및 내어준 수업 참고 집계에서 제외되었습니다.",
                  },
                ]
              : []),
            ...(notHeldCount > 0
              ? [
                  {
                    badge: `미실시 정정 ${notHeldCount}건 · 원수업 실시 확인 필요`,
                    tone: "amber",
                    message:
                      "날짜 경과 후 일과계가 미실시로 정정한 항목은 원장 시수·나이스 입력에서 제외되며, 내어준 원수업은 실제 진행 여부가 미확정이라 '원수업 실시 확인 필요'로 표시됩니다.",
                  },
                ]
              : []),
          ]}
        />
      )}

      {items.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          아직 승인된 수업 대체형 보강 내역이 없습니다.
        </div>
      ) : (
        <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>일자 · 교시 · 학급</th>
                <th>원수업 → 보강</th>
                <th>실제 적용 상태</th>
                <th>메모 · 정정 사유</th>
                {serverUrl && <th style={{ width: 124 }}>정정 · 이력</th>}
              </tr>
            </thead>
            <tbody>
              {items.map(({ req, notHeld, info, meta, elig, latest }) => {
                const surplusNote = req?.donorSurplus?.note || "";
                const dimmed = meta.held || notHeld;
                return (
                  <tr
                    key={req.id}
                    style={dimmed ? { background: "#fff5f5", color: "#64748b" } : undefined}
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <b>{info.date || "-"}</b> ({DAYS[info.dayOfWeek] || "-"}) {info.period}교시 · {info.className}반
                    </td>
                    <td>
                      <div
                        style={
                          dimmed
                            ? { textDecoration: "line-through", color: "#64748b" }
                            : undefined
                        }
                      >
                        {info.donorSubject}({info.donorTeacherNames}) → <b>{info.makeupSubject}</b>({info.makeupTeacherNames})
                      </div>
                      {meta.held && (
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
                          <AlertTriangle size={11} /> 시간표 미반영 · 원장 집계 제외
                        </div>
                      )}
                      {notHeld && (
                        <div style={{ fontSize: 11, color: "#c92a2a", marginTop: 2, display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          <CalendarX2 size={11} /> 사후 미실시 정정 · 원장·나이스 제외
                          <span className="badge badge-amber" style={{ fontSize: 10 }}>
                            원수업 실시 확인 필요
                          </span>
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <span className={`badge badge-${meta.tone}`}>{meta.label}</span>
                    </td>
                    <td style={{ fontSize: 12, color: "#475569" }}>
                      {latest?.reason
                        ? latest.reason
                        : latest && !isAdmin
                          ? "일과계 전용 비공개"
                          : surplusNote || <span style={{ color: "#94a3b8" }}>-</span>}
                    </td>
                    {serverUrl && (
                      <td>
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            notHeld && elig.canRestore
                              ? "btn-primary"
                              : elig.canMark
                                ? "btn-danger"
                                : ""
                          }`}
                          onClick={() => setSelectedId(req.id)}
                        >
                          {notHeld && elig.canRestore ? (
                            <><RotateCcw size={12} /> 복원</>
                          ) : elig.canMark ? (
                            <><CalendarX2 size={12} /> 미실시</>
                          ) : (
                            <><History size={12} /> 이력</>
                          )}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {serverUrl && (
        <MakeupNotHeldModal
          open={Boolean(selectedId)}
          onOpenChange={(open) => { if (!open) setSelectedId(""); }}
          request={selectedRequest}
          heldMakeupIds={heldMakeupIds}
          serverUrl={serverUrl}
          user={user}
          isAdmin={isAdmin}
          teachersMap={teachersMap}
          onChanged={onRefresh}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
