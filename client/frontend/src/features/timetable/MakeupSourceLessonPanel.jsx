import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ClipboardCheck, RefreshCw } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { toFriendlyApiError } from "../../utils/friendlyError";
import { AlertBox, HelpTip } from "../../components/ui/SmartVisualKit";
import MakeupSourceLessonModal from "./MakeupSourceLessonModal";
import {
  getSourceLessonStateMeta,
  normalizeSourceLessonResult,
  SLOT_NOT_FOUND_WARNING_TEXT,
  SOURCE_LESSON_HELD,
  SOURCE_LESSON_NOT_HELD,
  summarizeSourceLessonReviews,
} from "./makeupSourceLessonUtils";

const FILTER_TABS = [
  { id: "ALL", label: "전체" },
  { id: "PENDING", label: "확인 필요만" },
  { id: SOURCE_LESSON_HELD, label: "실시 확인" },
  { id: SOURCE_LESSON_NOT_HELD, label: "미실시 확인" },
];

// MakeupSourceLessonPanel은 일과계 전용으로 미실시 정정된 수업 대체 보강의 원수업 실시 확인 대상 목록을
// GET /api/timetable/requests/makeup-source-lesson으로 조회하고 확인·변경·취소 모달을 연결합니다.
export default function MakeupSourceLessonPanel({
  serverUrl,
  user,
  requests = [],
  teachersMap = {},
  reloadKey = 0,
  onChanged,
  onNotify,
}) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("ALL");
  const [selectedId, setSelectedId] = useState("");

  const loadReviews = useCallback(
    async (manual = false) => {
      if (!serverUrl || !user?.id) return;
      setLoading(true);
      setError("");
      try {
        const res = await apiFetch(serverUrl, "/api/timetable/requests/makeup-source-lesson", user.id);
        const list = Array.isArray(res) ? res : [];
        setItems(list);
        if (manual) {
          const s = summarizeSourceLessonReviews(list);
          onNotify?.(
            "원수업 실시 확인 목록 갱신",
            `전체 ${s.total}건 (확인 필요 ${s.pendingCount} · 실시 확인 ${s.heldCount} · 미실시 확인 ${s.notHeldCount})`
          );
        }
      } catch (err) {
        const msg = toFriendlyApiError(err, "원수업 실시 확인 목록을 불러오지 못했습니다.");
        setError(msg);
        if (manual) onNotify?.("원수업 확인 목록 조회 실패", msg, true);
      } finally {
        setLoading(false);
      }
    },
    [serverUrl, user?.id, onNotify]
  );

  useEffect(() => {
    loadReviews(false);
  }, [loadReviews, reloadKey, requests]);

  const summary = useMemo(() => summarizeSourceLessonReviews(items), [items]);
  const reqMap = useMemo(() => {
    const m = new Map();
    for (const r of requests || []) {
      if (r?.id) m.set(r.id, r);
    }
    return m;
  }, [requests]);

  const filteredItems = useMemo(() => {
    if (filter === "PENDING") return items.filter((it) => normalizeSourceLessonResult(it.result) === "");
    if (filter === SOURCE_LESSON_HELD) return items.filter((it) => normalizeSourceLessonResult(it.result) === SOURCE_LESSON_HELD);
    if (filter === SOURCE_LESSON_NOT_HELD) return items.filter((it) => normalizeSourceLessonResult(it.result) === SOURCE_LESSON_NOT_HELD);
    return items;
  }, [items, filter]);

  const selectedReview = useMemo(
    () => items.find((it) => it.requestId === selectedId) || null,
    [items, selectedId]
  );
  const selectedRequest = selectedId ? reqMap.get(selectedId) || null : null;

  if (!loading && !error && items.length === 0) {
    return null;
  }

  const alertItems = [];
  if (summary.pendingCount > 0) {
    alertItems.push({
      badge: `원수업 확인 필요 ${summary.pendingCount}건`,
      tone: "amber",
      message: "수업 대체 보강이 미실시로 정정되어 내어준 원수업의 실제 진행 여부가 확인되지 않았습니다. 확인 후 실시(HELD) 또는 미실시(NOT_HELD)로 기록하세요.",
    });
  }
  if (summary.missingSlotCount > 0) {
    alertItems.push({
      badge: `시간표 칸 미발견 ${summary.missingSlotCount}건`,
      tone: "amber",
      message: SLOT_NOT_FOUND_WARNING_TEXT,
    });
  }

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15, display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ClipboardCheck size={16} color="#3b5bdb" /> 미실시 보강 · 원수업 실시 여부 확인
          </h3>
          <span className="badge badge-gray">일과계 전용</span>
          <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
            확인 필요 {summary.pendingCount}건
          </span>
          <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
            실시 확인 {summary.heldCount}건
          </span>
          <span className="badge badge-red" style={{ fontVariantNumeric: "tabular-nums" }}>
            미실시 확인 {summary.notHeldCount}건
          </span>
          {summary.missingSlotCount > 0 && (
            <span className="badge badge-amber" style={{ fontVariantNumeric: "tabular-nums" }}>
              칸 미발견 {summary.missingSlotCount}건
            </span>
          )}
          <HelpTip
            label="원수업 실시 여부 확인 안내"
            text="미실시 정정된 수업 대체 보강의 내어준 원수업이 실제로 진행됐는지 사실 기록을 남깁니다. 원장 기존 시수 계산(미차감)은 바꾸지 않으며, 시간표·나이스 일괄 자료·교사별 합계·보강 여유 예상과 원장 건수에 반영됩니다."
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <div className="segmented-control" role="tablist" aria-label="원수업 실시 확인 상태 필터">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={`segmented-btn ${filter === tab.id ? "active" : ""}`}
                style={{ padding: "4px 9px", fontSize: 12 }}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-sm" disabled={loading} onClick={() => loadReviews(true)}>
            <RefreshCw size={12} /> {loading ? "조회 중..." : "새로고침"}
          </button>
        </div>
      </div>

      {error && (
        <AlertBox tone="red" title="원수업 확인 목록 조회 오류" items={[{ badge: "조회 실패", tone: "red", message: error }]} />
      )}

      {alertItems.length > 0 && (
        <AlertBox tone="amber" title="원수업 실시 여부 확인 및 시간표 칸 확인 안내" items={alertItems} />
      )}

      {filteredItems.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "#64748b" }}>
          선택한 상태에 해당하는 원수업 실시 확인 대상이 없습니다.
        </div>
      ) : (
        <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10 }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th>일자 · 학급 · 교시</th>
                <th>원수업 (확인 대상)</th>
                <th>미실시 보강</th>
                <th>확인 상태 · 시간표 칸</th>
                <th>최근 확인 시각</th>
                <th style={{ width: 118 }}>처리</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((it) => {
                const meta = getSourceLessonStateMeta(it.result);
                const missingSlot = it.slotFound === false;
                const rowBg =
                  meta.result === SOURCE_LESSON_NOT_HELD
                    ? "#fff5f5"
                    : meta.result === ""
                      ? "#fffbeb"
                      : undefined;
                return (
                  <tr key={it.requestId} style={rowBg ? { background: rowBg } : undefined}>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      <b>{it.date || "-"}</b> · {it.className || "-"}반 {it.period || "-"}교시
                    </td>
                    <td>
                      <b>{it.sourceSubject || "-"}</b>{" "}
                      <span style={{ color: "#475569", fontSize: 12 }}>({it.sourceTeacher || it.sourceTeacherId || "-"})</span>
                    </td>
                    <td style={{ color: "#64748b", textDecoration: "line-through", fontSize: 12 }}>
                      {it.makeupSubject || "-"} ({it.makeupTeacher || it.makeupTeacherId || "-"})
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                        <span className={`badge badge-${meta.tone}`}>
                          {meta.symbol} {meta.shortLabel}
                        </span>
                        {missingSlot && (
                          <span className="badge badge-amber" title={SLOT_NOT_FOUND_WARNING_TEXT}>
                            <AlertTriangle size={10} /> 칸 미발견
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ fontSize: 12, color: "#64748b", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      {it.lastDecidedAt || "-"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`btn btn-sm ${meta.result === "" ? "btn-primary" : ""}`}
                        onClick={() => setSelectedId(it.requestId)}
                      >
                        <ClipboardCheck size={12} /> {meta.result === "" ? "원수업 확인" : "변경 · 취소"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <MakeupSourceLessonModal
        open={Boolean(selectedId)}
        onOpenChange={(open) => { if (!open) setSelectedId(""); }}
        request={selectedRequest}
        reviewItem={selectedReview}
        serverUrl={serverUrl}
        user={user}
        isAdmin
        teachersMap={teachersMap}
        onChanged={() => {
          loadReviews(false);
          onChanged?.();
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
