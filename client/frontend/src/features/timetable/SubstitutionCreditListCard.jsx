import React, { useMemo, useState } from "react";
import { CheckCircle2, History, Scale, XCircle } from "lucide-react";
import { HelpTip } from "../../components/ui/SmartVisualKit";
import SubstitutionCreditModal from "./SubstitutionCreditModal";
import {
  canViewSubstitutionCredit,
  formatCreditedLabel,
  formatCreditModeLabel,
  formatSubRequestTypeLabel,
  getDefaultSubstitutionCredit,
  getEffectiveSubstitutionCredit,
  getOriginalTeacherId,
  getSubstitutionCreditMode,
  getViewerRoleLabel,
  isSubstitutionCreditTarget,
} from "./substitutionCreditUtils";
import {
  buildOverlayHoldMap,
  formatActualTeachersLabel,
  getOverlayHoldCodeMeta,
  getOverlayHoldForRequest,
  getOverlayHoldStatusMeta,
  isOverlayHoldExcluded,
  isOverlayHoldPastReview,
} from "./overlayHoldUtils";

const FILTER_OPTIONS = [
  { id: "ALL", label: "전체" },
  { id: "APPROVED", label: "승인 완료" },
  { id: "UNCREDITED", label: "시수 미인정" },
  { id: "OVERRIDDEN", label: "예외 · 변경 이력" },
  { id: "HELD", label: "반영 보류" },
  { id: "REVIEW", label: "확인 필요" },
];

// SubstitutionCreditListCard는 권한이 있는 사용자(일과계 담당자, 원수업 교사, 대강 교사)에게만
// 대강 시수 인정 판정 현황과 사후 변경·이력 조회 진입점을 제공합니다.
export default function SubstitutionCreditListCard({
  serverUrl,
  user,
  isAdmin = false,
  requests = [],
  heldSubstitutionIds = [],
  overlayHolds = [],
  teachersMap = {},
  schoolConfig = null,
  onRefresh,
  onNotify,
}) {
  const [filter, setFilter] = useState("ALL");
  const [selectedRequestId, setSelectedRequestId] = useState("");
  const crossSubjectSubCredit = Boolean(schoolConfig?.crossSubjectSubCredit);
  const overlayHoldMap = useMemo(
    () => buildOverlayHoldMap(overlayHolds, heldSubstitutionIds),
    [overlayHolds, heldSubstitutionIds]
  );

  const visibleItems = useMemo(() => {
    return (requests || [])
      .filter((r) => isSubstitutionCreditTarget(r) && canViewSubstitutionCredit(r, user, isAdmin))
      .map((r) => {
        const defaultCredited = getDefaultSubstitutionCredit(r, teachersMap, crossSubjectSubCredit);
        const credited = getEffectiveSubstitutionCredit(r, teachersMap, crossSubjectSubCredit);
        const mode = getSubstitutionCreditMode(r);
        const overridden = Boolean(r.creditDecision?.overridden) || credited !== defaultCredited;
        const historyCount = Array.isArray(r.creditHistory) ? r.creditHistory.length : 0;
        const changeCount = (r.creditHistory || []).filter((h) => h.stage === "CHANGE").length;
        const overlayHold = getOverlayHoldForRequest(r, overlayHoldMap);
        const isExcludedHold = isOverlayHoldExcluded(overlayHold);
        const isPastReview = isOverlayHoldPastReview(overlayHold);
        return {
          req: r,
          defaultCredited,
          credited,
          mode,
          overridden,
          historyCount,
          changeCount,
          overlayHold,
          isExcludedHold,
          isPastReview,
        };
      })
      .sort((a, b) => String(b.req.createdAt || b.req.targetDate || "").localeCompare(String(a.req.createdAt || a.req.targetDate || "")));
  }, [requests, user, isAdmin, teachersMap, crossSubjectSubCredit, overlayHoldMap]);

  const counts = useMemo(() => {
    const approved = visibleItems.filter((i) => i.req.status === "APPROVED");
    const activeApproved = approved.filter((i) => !i.isExcludedHold);
    return {
      total: visibleItems.length,
      credited: activeApproved.filter((i) => i.credited).length,
      uncredited: activeApproved.filter((i) => !i.credited).length,
      overriddenOrChanged: visibleItems.filter((i) => i.overridden || i.changeCount > 0).length,
      held: approved.filter((i) => i.isExcludedHold).length,
      review: approved.filter((i) => i.isPastReview).length,
    };
  }, [visibleItems]);

  const filteredItems = useMemo(() => {
    switch (filter) {
      case "APPROVED":
        return visibleItems.filter((i) => i.req.status === "APPROVED");
      case "UNCREDITED":
        return visibleItems.filter((i) => !i.credited && !i.isExcludedHold);
      case "OVERRIDDEN":
        return visibleItems.filter((i) => i.overridden || i.changeCount > 0);
      case "HELD":
        return visibleItems.filter((i) => i.isExcludedHold);
      case "REVIEW":
        return visibleItems.filter((i) => i.isPastReview);
      case "ALL":
      default:
        return visibleItems;
    }
  }, [visibleItems, filter]);

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 14.5, display: "flex", alignItems: "center", gap: 6 }}>
            <Scale size={15} color="#3b5bdb" /> 대강 시수 인정 현황 · 변경 이력
          </h3>
          <HelpTip
            label="열람 및 변경 권한"
            text="대강 시수 인정 여부와 사유·변경 이력은 일과계 담당자, 원수업 교사, 대강 교사만 볼 수 있습니다. 승인 후 사후 변경은 일과계 담당자만 가능합니다."
          />
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>전체 {counts.total}건</span>
          <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>인정 {counts.credited}건</span>
          <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>미인정 {counts.uncredited}건</span>
          {counts.overriddenOrChanged > 0 && (
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>예외·변경 {counts.overriddenOrChanged}건</span>
          )}
          {counts.held > 0 && (
            <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>반영 보류 {counts.held}건</span>
          )}
          {counts.review > 0 && (
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>실시 확인 필요 {counts.review}건</span>
          )}
        </div>

        <div className="segmented-control" role="tablist" aria-label="대강 시수 인정 필터">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={filter === opt.id}
              className={`segmented-btn ${filter === opt.id ? "active" : ""}`}
              style={{ padding: "4px 10px", fontSize: 12 }}
              onClick={() => setFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          {visibleItems.length === 0
            ? isAdmin
              ? "대강 교사가 지정된 대강 신청 내역이 없습니다."
              : "본인이 원수업 교사 또는 대강 교사로 참여한 대강 내역이 없습니다."
            : "선택한 조건에 해당하는 대강 내역이 없습니다."}
        </div>
      ) : (
        <div style={{ maxHeight: 300, overflowY: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>일자 · 학급</th>
                <th>유형 · 원수업 → 대강</th>
                <th>상태</th>
                <th>시수 판정</th>
                <th>판정 사유</th>
                <th style={{ width: 120 }}>이력 · 변경</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map(({ req, credited, mode, overridden, changeCount, overlayHold, isExcludedHold, isPastReview }) => {
                const origId = getOriginalTeacherId(req);
                const origName = teachersMap[origId]?.name || req.requesterName || origId;
                const roleLabel = getViewerRoleLabel(req, user, isAdmin);
                const holdMeta = overlayHold ? getOverlayHoldCodeMeta(overlayHold.code) : null;
                const holdStatusMeta = overlayHold ? getOverlayHoldStatusMeta(overlayHold) : null;
                const actualTeachers = overlayHold ? formatActualTeachersLabel(overlayHold, teachersMap) : "";
                const statusBadge =
                  req.status === "APPROVED"
                    ? { label: "승인 완료", cls: "badge-green" }
                    : req.status === "REJECTED"
                      ? { label: "반려", cls: "badge-red" }
                      : { label: "승인 대기", cls: "badge-amber" };
                return (
                  <tr
                    key={req.id}
                    style={
                      isExcludedHold
                        ? { background: "#fff5f5" }
                        : isPastReview
                          ? { background: "#fffbeb" }
                          : undefined
                    }
                  >
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>
                      <b>{req.targetDate || "정규"}</b>
                      <div style={{ fontSize: 11.5, color: "#64748b" }}>
                        {req.sourceCell?.className || "-"}반 {req.sourceCell?.period || "-"}교시 · {req.sourceCell?.subject || "-"}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                        <span className="badge badge-blue">{formatSubRequestTypeLabel(req.requestType)}</span>
                        <span style={isExcludedHold ? { textDecoration: "line-through", color: "#64748b" } : undefined}>
                          <b>{origName}</b> → <b>{req.partnerName || req.partnerId}</b>
                        </span>
                        {!isAdmin && roleLabel && <span className="badge badge-gray">{roleLabel}</span>}
                      </div>
                      {overlayHold && (
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                          <span className={`badge badge-${isPastReview ? "amber" : holdMeta.tone}`}>{holdMeta.label}</span>
                          {actualTeachers && <span className="badge badge-gray">실제 칸: {actualTeachers}</span>}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-start" }}>
                        <span className={`badge ${statusBadge.cls}`}>{statusBadge.label}</span>
                        {overlayHold && (
                          <span className={`badge badge-${holdStatusMeta?.tone || (isPastReview ? "amber" : "red")}`}>
                            {holdStatusMeta?.badge || (isPastReview ? "실시 확인 필요 (집계 유지)" : "반영 보류 (미반영)")}
                          </span>
                        )}
                        {(holdStatusMeta?.subBadges || []).map((sb, idx) => (
                          <span key={`${req.id}-hsb-${idx}`} className={`badge badge-${sb.tone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                            {sb.label}
                          </span>
                        ))}
                        {isExcludedHold && <span className="badge badge-amber">{holdMeta.recheckHint}</span>}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                        <span className={`badge ${credited ? "badge-green" : "badge-red"}`}>
                          {credited ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                          {" "}{formatCreditedLabel(credited)}
                        </span>
                        {overridden && <span className="badge badge-amber">예외</span>}
                        {changeCount > 0 && (
                          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
                            변경 {changeCount}회
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: isExcludedHold ? "#c92a2a" : isPastReview ? "#92400e" : "#64748b", marginTop: 2 }}>
                        {isExcludedHold
                          ? "시간표 미반영 · 원장 시수/부채 집계 제외"
                          : isPastReview
                            ? `${formatCreditModeLabel(mode)} · 지난 날짜 확인 필요`
                            : formatCreditModeLabel(mode)}
                      </div>
                    </td>
                    <td style={{ fontSize: 12, maxWidth: 220 }}>
                      {overlayHold && (
                        <div style={{ color: isPastReview ? "#92400e" : "#b91c1c", fontWeight: 600, marginBottom: 3 }}>
                          {overlayHold.reason ||
                            (isPastReview
                              ? "날짜가 지난 건이라 현재 시간표 기준 판정입니다. 실제 실시 여부를 확인하세요."
                              : "실제 주차 시간표에 반영되지 않았습니다(재확인 필요).")}
                        </div>
                      )}
                      {req.creditDecision?.reason ? (
                        req.creditDecision.reason
                      ) : (
                        <span style={{ color: "#94a3b8" }}>{req.status === "APPROVED" ? "기본 기준 적용" : "승인 시 판정"}</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`btn btn-sm ${isAdmin && req.status === "APPROVED" ? "btn-primary" : ""}`}
                        onClick={() => setSelectedRequestId(req.id)}
                      >
                        <History size={12} /> {isAdmin && req.status === "APPROVED" ? "변경 · 이력" : "이력 보기"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <SubstitutionCreditModal
        open={Boolean(selectedRequestId)}
        onOpenChange={(open) => { if (!open) setSelectedRequestId(""); }}
        requestId={selectedRequestId}
        serverUrl={serverUrl}
        user={user}
        isAdmin={isAdmin}
        teachersMap={teachersMap}
        schoolConfig={schoolConfig}
        onChanged={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}
