import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, FileText, X } from "lucide-react";

// CalendarHwpxImportModal은 한글(.hwpx) 학사일정표·창체 운영계획 엑셀 파싱 결과를 검수·편집 후 일괄 등록하는 미리보기 모달입니다.
// 교시·대상 학년은 이름표로 보여 준다(창체 운영계획은 "7교시 · 1·2학년"처럼 행사마다 다름).
function periodLabel(r) {
  if (!r.startPeriod) return "종일";
  return r.endPeriod && r.endPeriod !== r.startPeriod ? `${r.startPeriod}~${r.endPeriod}교시` : `${r.startPeriod}교시`;
}

function gradeLabel(grades) {
  const list = Array.isArray(grades) ? grades : [];
  if (list.length === 0 || list.length >= 3) return "전 학년";
  return `${list.join("·")}학년`;
}

export default function CalendarHwpxImportModal({ open, onOpenChange, parseResult, onApply, busy }) {
  const [rows, setRows] = useState([]);
  const [autoApprove, setAutoApprove] = useState(true);

  useEffect(() => {
    const list = (parseResult?.events || []).map((ev, idx) => ({
      ...ev,
      _key: `${ev.eventDate}-${idx}`,
      _checked: true,
    }));
    setRows(list);
  }, [parseResult]);

  const checkedRows = rows.filter((r) => r._checked && r.title?.trim() && r.eventDate?.trim());

  const updateRow = (idx, patch) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const toggleAll = (checked) => {
    setRows((prev) => prev.map((r) => ({ ...r, _checked: checked })));
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 940, width: "94vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
              <FileText size={16} color="#3b5bdb" /> {parseResult?.sourceLabel || "한글(.hwpx) 학사일정"} 미리보기 및 일괄 등록
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기"><X size={14} /></button>
            </Dialog.Close>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
            <span className="badge badge-blue">{parseResult?.academicYear || new Date().getFullYear()}학년도</span>
            <span className="badge badge-gray">추출 {rows.length}건</span>
            <span className="badge badge-green">등록 선택 {checkedRows.length}건</span>
            <label style={{ marginLeft: "auto", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
              <input type="checkbox" checked={autoApprove} onChange={(e) => setAutoApprove(e.target.checked)} />
              등록 즉시 확정(APPROVED) 반영
            </label>
          </div>

          {(parseResult?.warnings || []).length > 0 && (
            <div style={{ padding: "8px 10px", borderRadius: 8, background: "#fffbeb", border: "1px solid #fde68a", fontSize: 12, color: "#92400e", marginBottom: 10 }}>
              {parseResult.warnings.join(" / ")}
            </div>
          )}

          <div style={{ maxHeight: 380, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
            <table className="table table-compact">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      type="checkbox"
                      checked={rows.length > 0 && checkedRows.length === rows.length}
                      onChange={(e) => toggleAll(e.target.checked)}
                    />
                  </th>
                  <th style={{ width: 128 }}>시작일</th>
                  <th style={{ width: 128 }}>종료일(선택)</th>
                  <th>행사명</th>
                  <th style={{ width: 118 }}>교시·학년</th>
                  <th style={{ width: 112 }}>속성</th>
                  <th style={{ width: 88 }}>부서</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: "center", color: "#64748b", padding: 20 }}>
                      추출된 학사일정이 없습니다.
                    </td>
                  </tr>
                ) : (
                  rows.map((r, idx) => (
                    <tr key={r._key} style={{ opacity: r._checked ? 1 : 0.45 }}>
                      <td>
                        <input
                          type="checkbox"
                          checked={r._checked}
                          onChange={(e) => updateRow(idx, { _checked: e.target.checked })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          type="date"
                          style={{ padding: "3px 5px", fontSize: 11.5 }}
                          value={r.eventDate || ""}
                          onChange={(e) => updateRow(idx, { eventDate: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          type="date"
                          style={{ padding: "3px 5px", fontSize: 11.5 }}
                          value={r.endDate || ""}
                          onChange={(e) => updateRow(idx, { endDate: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ padding: "3px 6px", fontSize: 12 }}
                          value={r.title || ""}
                          onChange={(e) => updateRow(idx, { title: e.target.value })}
                        />
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", gap: 3, flexWrap: "wrap" }}>
                          <span className={`badge ${r.startPeriod ? "badge-blue" : "badge-gray"}`}>{periodLabel(r)}</span>
                          <span className="badge badge-gray">{gradeLabel(r.targetGrades)}</span>
                        </span>
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ padding: "3px 4px", fontSize: 11.5 }}
                          value={r.linkType || "SIMPLE_NOTICE"}
                          onChange={(e) => updateRow(idx, { linkType: e.target.value })}
                        >
                          <option value="SIMPLE_NOTICE">단순안내</option>
                          <option value="CLASS_BLOCK">수업블록</option>
                          <option value="HOLIDAY">휴업·공휴일</option>
                          <option value="BELL_CHANGE">시종변경</option>
                        </select>
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ padding: "3px 5px", fontSize: 11.5 }}
                          value={r.department || "교무부"}
                          onChange={(e) => updateRow(idx, { department: e.target.value })}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm">취소</button>
            </Dialog.Close>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy || checkedRows.length === 0}
              onClick={() => onApply(checkedRows.map(({ _key, _checked, ...ev }) => ev), autoApprove)}
            >
              <CheckCircle2 size={13} /> {busy ? "등록 중..." : `선택 ${checkedRows.length}건 일괄 등록`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
