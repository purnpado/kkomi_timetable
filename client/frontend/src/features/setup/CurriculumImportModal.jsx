import React, { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, FileSpreadsheet, Trash2, X } from "lucide-react";

// CurriculumImportModal은 업로드된 학교 교육과정 편제표(.xlsx/.hwpx/.pdf/.csv)의 파싱 결과를
// 미리보기·수정하고 1학기/2학기 전환 후 초기설정 편제표에 안전하게 반영하는 모달입니다.
export default function CurriculumImportModal({
  open,
  onOpenChange,
  importResult,
  semester,
  onReparseSemester,
  onApply,
}) {
  const [rows, setRows] = useState([]);
  const [applySchoolName, setApplySchoolName] = useState(true);

  useEffect(() => {
    setRows((importResult?.subjects || []).map((s) => ({ ...s, gradeHours: { ...(s.gradeHours || {}) } })));
    setApplySchoolName(Boolean(importResult?.schoolName));
  }, [importResult]);

  const gradeTotals = useMemo(() => {
    const t = { 1: 0, 2: 0, 3: 0 };
    rows.forEach((r) => {
      t[1] += Number(r.gradeHours?.[1] || 0);
      t[2] += Number(r.gradeHours?.[2] || 0);
      t[3] += Number(r.gradeHours?.[3] || 0);
    });
    return t;
  }, [rows]);

  const updateRow = (idx, field, val) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  };

  const updateHour = (idx, grade, val) => {
    const num = Math.max(0, Math.min(20, Number(val) || 0));
    setRows((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, gradeHours: { ...(r.gradeHours || {}), [grade]: num } } : r))
    );
  };

  if (!importResult) return null;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ maxWidth: 820, width: "94vw", maxHeight: "88vh", display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, display: "flex", alignItems: "center", gap: 6 }}>
              <FileSpreadsheet size={18} color="#3b5bdb" /> 교육과정 편제표 파싱 미리보기 ({rows.length}개 과목)
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기"><X size={14} /></button>
            </Dialog.Close>
          </div>
          <Dialog.Description style={{ margin: "0 0 10px", fontSize: 12.5, color: "#475569" }}>
            {importResult.detectedFormat || "교육과정 편제표"} · 학기 총시수(17주 기준)는 자동으로 주당 시수로 환산되었습니다. 필요 시 아래 표에서 수정 후 반영하세요.
          </Dialog.Description>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, padding: "8px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: 10 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>적용 학기:</span>
              {[1, 2].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`btn btn-sm ${semester === s ? "btn-primary" : ""}`}
                  onClick={() => onReparseSemester?.(s)}
                >
                  {s}학기 기준
                </button>
              ))}
              <span className="badge badge-blue">1학년 {gradeTotals[1]}시간</span>
              <span className="badge badge-blue">2학년 {gradeTotals[2]}시간</span>
              <span className="badge badge-blue">3학년 {gradeTotals[3]}시간</span>
            </div>
            {importResult.schoolName && (
              <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
                <input type="checkbox" checked={applySchoolName} onChange={(e) => setApplySchoolName(e.target.checked)} />
                학교명 자동 반영 ({importResult.schoolName})
              </label>
            )}
          </div>

          <div style={{ flex: 1, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>교과(군)</th>
                  <th>과목명</th>
                  <th style={{ width: 68 }}>1학년</th>
                  <th style={{ width: 68 }}>2학년</th>
                  <th style={{ width: 68 }}>3학년</th>
                  <th style={{ width: 52 }}>제외</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => (
                  <tr key={r.id || idx}>
                    <td>
                      <span className={`badge ${r.group === "학교자율시간" ? "badge-amber" : r.group === "자유학기" ? "badge-green" : "badge-gray"}`}>
                        {r.group}
                      </span>
                    </td>
                    <td>
                      <input
                        className="input"
                        style={{ width: "100%", padding: "4px 6px", fontSize: 12.5 }}
                        value={r.subject}
                        onChange={(e) => updateRow(idx, "subject", e.target.value)}
                      />
                    </td>
                    {[1, 2, 3].map((g) => (
                      <td key={g}>
                        <input
                          className="input"
                          type="text"
                          inputMode="numeric"
                          style={{ width: 48, textAlign: "center", padding: "4px 4px" }}
                          value={r.gradeHours?.[g] ?? 0}
                          onChange={(e) => updateHour(idx, g, e.target.value.replace(/\D/g, ""))}
                        />
                      </td>
                    ))}
                    <td>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}>
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm">취소</button>
            </Dialog.Close>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onApply(rows, false, applySchoolName ? importResult.schoolName : "")}
            >
              기존 편제표에 추가
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onApply(rows, true, applySchoolName ? importResult.schoolName : "")}
            >
              <CheckCircle2 size={14} /> 편제표에 교체 반영 ({rows.length}과목)
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
