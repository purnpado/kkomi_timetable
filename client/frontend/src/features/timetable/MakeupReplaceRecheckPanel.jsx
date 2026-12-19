import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import {
  filterRecheckItems,
  formatRecheckTeacherNames,
  formatRecheckTimestamp,
  normalizeRecheckReport,
  RECHECK_STATUS,
  RECHECK_STATUS_META,
  RECHECK_STATUS_ORDER,
} from "./semesterLedgerUtils";

const FILTER_TONE_STYLE = {
  ALL: { border: "#94a3b8", bg: "#f1f5f9", color: "#0f172a" },
  [RECHECK_STATUS.SHORTAGE]: { border: "#e03131", bg: "#fff5f5", color: "#c92a2a" },
  [RECHECK_STATUS.HELD]: { border: "#f59f00", bg: "#fff9db", color: "#b86e00" },
  [RECHECK_STATUS.MANUAL]: { border: "#3b5bdb", bg: "#edf2ff", color: "#364fc7" },
  [RECHECK_STATUS.OK]: { border: "#2f9e44", bg: "#ebfbee", color: "#2b8a3e" },
};

// MakeupReplaceRecheckPanel은 승인된 수업 대체형 보강 전체를 최신 확정 자료로 재확인한 결과를 상태별로 표시합니다(일과계 전용, 읽기 전용).
export default function MakeupReplaceRecheckPanel({
  serverUrl,
  user,
  teachersMap = {},
  requests = null,
  reloadKey = 0,
  onNotify,
}) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");

  const loadRecheck = useCallback(async (manual = false) => {
    if (!serverUrl || !user?.id) return;
    setLoading(true);
    setError("");
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/makeup-replace-recheck", user.id);
      const normalized = normalizeRecheckReport(res);
      setReport(normalized);
      if (manual) {
        onNotify?.(
          "보강 여유 재확인 완료",
          `총 ${normalized.summary.total}건 확인 (여유 부족 ${normalized.summary.SHORTAGE} · 적용 보류 ${normalized.summary.HELD} · 수동 확인 ${normalized.summary.MANUAL} · 충족 ${normalized.summary.OK})`
        );
      }
    } catch (err) {
      const msg = err?.message || "보강 재확인 조회에 실패했습니다.";
      setError(msg);
      if (manual) onNotify?.("보강 재확인 실패", msg, true);
    } finally {
      setLoading(false);
    }
  }, [serverUrl, user?.id, onNotify]);

  useEffect(() => {
    loadRecheck(false);
  }, [loadRecheck, reloadKey, requests]);

  const normalized = useMemo(() => normalizeRecheckReport(report), [report]);
  const { summary, items, checkedAt } = normalized;
  const filteredItems = useMemo(
    () => filterRecheckItems(items, statusFilter),
    [items, statusFilter]
  );

  // 주의가 필요한 상태만 AlertBox로 모으고, HELD(미반영)와 SHORTAGE(시수 부족)를 별도 항목으로 명확히 구분
  const alertItems = useMemo(() => {
    const list = [];
    if (summary.SHORTAGE > 0) {
      list.push({
        badge: `! 시수 여유 부족 ${summary.SHORTAGE}건`,
        tone: "red",
        message: RECHECK_STATUS_META.SHORTAGE.summaryDesc,
      });
    }
    if (summary.HELD > 0) {
      list.push({
        badge: `⊘ 적용 보류(미반영) ${summary.HELD}건`,
        tone: "amber",
        message: RECHECK_STATUS_META.HELD.summaryDesc,
      });
    }
    if (summary.MANUAL > 0) {
      list.push({
        badge: `? 수동 확인 ${summary.MANUAL}건`,
        tone: "blue",
        message: RECHECK_STATUS_META.MANUAL.summaryDesc,
      });
    }
    return list;
  }, [summary]);

  const alertTone = summary.SHORTAGE > 0 ? "red" : summary.HELD > 0 ? "amber" : "blue";

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ShieldAlert size={16} color="#3b5bdb" />
            승인된 수업 대체형 보강 여유 재확인
          </h3>
          <span className="badge badge-gray">일과계 전용 · 읽기 전용</span>
          <HelpTip
            label="보강 여유 재확인 기준"
            text="승인 이후 변경된 학사일정·시간표·학기별 기준 주수로 내어준 과목의 학기 말 예상 시수를 다시 확인합니다. 시수 여유 부족(적용 중·기준 미달)과 적용 보류(일정 충돌로 미반영·집계 제외)는 서로 다른 상태이며, 이 화면은 승인 상태나 시간표를 바꾸지 않습니다."
          />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {checkedAt && (
            <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>
              확인 시각: {formatRecheckTimestamp(checkedAt)}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm"
            disabled={loading}
            onClick={() => loadRecheck(true)}
          >
            <RefreshCw size={12} /> {loading ? "확인 중..." : "다시 확인"}
          </button>
        </div>
      </div>

      {/* 상태별 필터 칩(숫자 중복 방지를 위해 요약 카운트는 이 줄에만 표시) */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        {[
          { key: "ALL", label: "전체", count: summary.total },
          ...RECHECK_STATUS_ORDER.map((st) => ({
            key: st,
            label: `${RECHECK_STATUS_META[st].symbol} ${RECHECK_STATUS_META[st].label}`,
            count: summary[st],
          })),
        ].map((tab) => {
          const active = statusFilter === tab.key;
          const styleTone = FILTER_TONE_STYLE[tab.key];
          return (
            <button
              key={tab.key}
              type="button"
              className="btn btn-sm"
              onClick={() => setStatusFilter(tab.key)}
              style={{
                fontVariantNumeric: "tabular-nums",
                fontWeight: active ? 700 : 500,
                borderColor: active ? styleTone.border : "#cbd5e1",
                background: active ? styleTone.bg : "#ffffff",
                color: active ? styleTone.color : "#334155",
              }}
            >
              <span>{tab.label}</span>
              <span style={{ marginLeft: 4, fontWeight: 800 }}>{tab.count}건</span>
            </button>
          );
        })}
      </div>

      {error && (
        <AlertBox
          tone="red"
          title="보강 재확인 조회 오류"
          items={[{ badge: "조회 실패", tone: "red", message: error }]}
        />
      )}

      {!error && alertItems.length > 0 && (
        <AlertBox
          tone={alertTone}
          title="재확인 주의 항목 안내 (읽기 전용 · 기존 시간표·일정 화면에서 조치 검토)"
          items={alertItems}
        />
      )}

      {!error && summary.total === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b", padding: "6px 2px" }}>
          승인된 수업 대체형 보강이 없습니다.
        </div>
      ) : !error && filteredItems.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b", padding: "6px 2px" }}>
          선택한 상태에 해당하는 보강 건이 없습니다.
        </div>
      ) : !error ? (
        <div style={{ maxHeight: 320, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>상태 · 시점</th>
                <th>일자 · 교시 · 학급</th>
                <th>내어준 수업 → 보강 수업</th>
                <th>예상 / 기준 (여유)</th>
                <th>판정 근거</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((item) => {
                const meta = RECHECK_STATUS_META[item.status] || RECHECK_STATUS_META.MANUAL;
                const donorTeachers = formatRecheckTeacherNames(item.donorTeacherIds, teachersMap);
                const makeupTeachers = formatRecheckTeacherNames(item.makeupTeacherIds, teachersMap);
                const hasProjection =
                  typeof item.projectedHours === "number" && typeof item.targetHours === "number";
                const surplus = typeof item.surplusHours === "number" ? item.surplusHours : null;
                const isHeld = item.status === RECHECK_STATUS.HELD;
                const isShortage = item.status === RECHECK_STATUS.SHORTAGE;
                const rowBg = isShortage ? "#fff5f5" : isHeld ? "#fffdf0" : undefined;

                return (
                  <tr key={item.requestId} style={rowBg ? { background: rowBg } : undefined}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                        <span className={`badge ${meta.badgeClass}`}>
                          {meta.symbol} {meta.label}
                        </span>
                        <span className={`badge ${item.past ? "badge-gray" : "badge-blue"}`} style={{ fontSize: 10.5 }}>
                          {item.past ? "실시됨" : "예정"}
                        </span>
                      </div>
                    </td>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <div>
                        <b>{item.targetDate || "-"}</b> · {item.period || "-"}교시 ·{" "}
                        {item.className ? `${item.className}반` : "-"}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 3, flexWrap: "wrap" }}>
                        {item.semester > 0 && (
                          <span className="badge badge-gray" style={{ fontSize: 10.5 }}>
                            {item.semester}학기 · 기준 {item.weeks}주
                          </span>
                        )}
                        <span style={{ fontSize: 10.5, color: "#64748b" }}>ID: {item.requestId}</span>
                      </div>
                    </td>
                    <td>
                      <div style={isHeld ? { textDecoration: "line-through", color: "#64748b" } : undefined}>
                        <b>{item.donorSubject || "-"}</b> ({donorTeachers}) →{" "}
                        <b>{item.makeupSubject || "-"}</b> ({makeupTeachers})
                      </div>
                      {isHeld && (
                        <div style={{ fontSize: 11, color: "#b86e00", marginTop: 2 }}>
                          시간표 미반영 · 원장 집계 제외
                        </div>
                      )}
                    </td>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      {hasProjection ? (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 3 }}>
                          <span>
                            <b>{item.projectedHours}</b> / {item.targetHours}시간
                          </span>
                          {surplus !== null && (
                            <span
                              className={`badge ${surplus >= 0 ? "badge-green" : "badge-red"}`}
                              style={{ fontSize: 10.5 }}
                            >
                              여유 {surplus >= 0 ? `+${surplus}` : surplus}시간
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="badge badge-gray">자동 계산 불가</span>
                      )}
                    </td>
                    <td style={{ fontSize: 12, color: "#334155" }}>
                      {Array.isArray(item.reasons) && item.reasons.length > 0 ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          {item.reasons.map((reason, idx) => (
                            <div key={idx}>{reason}</div>
                          ))}
                        </div>
                      ) : (
                        <span style={{ color: "#2b8a3e" }}>기준 시수 이상 충족</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
