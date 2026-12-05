import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, ArrowRight, CalendarRange, CheckCircle2, ShieldCheck, Sparkles, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// NewYearRolloverModal은 현재 학년도 자료를 암호화 백업한 뒤 새 학년도 1학기 운영 상태로 안전 전환하는 마법사입니다.
export default function NewYearRolloverModal({ open, onOpenChange, serverUrl, user, schoolConfig, onCompleted, onNotify }) {
  const curYear = Number(schoolConfig?.academicYear) || new Date().getFullYear();
  const [targetYear, setTargetYear] = useState(curYear + 1);
  const [fillStandardDates, setFillStandardDates] = useState(true);
  const [busy, setBusy] = useState(false);

  const handleRun = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // 1. 기존 운영 데이터 정리 (교사 명렬·학교 설정·교외 감독 이력 유지 + 직전 자동 암호화 백업 생성)
      const resetRes = await apiFetch(serverUrl, "/api/system/reset", user.id, {
        method: "POST",
        body: JSON.stringify({ mode: "operational" }),
      });

      // 2. 학교 설정을 새 학년도 1학기(+표준 학사 기간)로 갱신
      const yr = Number(targetYear) || curYear + 1;
      const nextCfg = {
        ...(schoolConfig || {}),
        academicYear: yr,
        semester: 1,
        ...(fillStandardDates
          ? {
              semester1Start: `${yr}-03-02`,
              semester1End: `${yr}-07-17`,
              semester2Start: `${yr}-08-24`,
              semester2End: `${yr + 1}-02-05`,
              winterBreakStart: `${yr + 1}-01-01`,
              winterBreakEnd: `${yr + 1}-01-31`,
            }
          : {}),
      };
      await apiFetch(serverUrl, "/api/school/config", user.id, {
        method: "POST",
        body: JSON.stringify(nextCfg),
      });

      onOpenChange(false);
      onNotify?.(
        `${yr}학년도 1학기 전환 완료`,
        `기존 자료 백업(${resetRes?.backupFile || "자동 저장"}) 후 ${yr}학년도 1학기 준비 상태로 전환되었습니다. 이제 2~4단계에서 새 편제표·교사·학사일정을 반영하세요.`
      );
      onCompleted?.();
    } catch (err) {
      onNotify?.("새 학년도 전환 실패", err?.message || "전환 중 오류가 발생했습니다.", true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 540, width: "92vw" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={16} color="#3b5bdb" /> 새 학년도(1학기) 전환 마법사
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" aria-label="닫기" disabled={busy}><X size={14} /></button>
            </Dialog.Close>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "10px 12px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: 12 }}>
            <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>현재 {curYear}학년도</span>
            <ArrowRight size={14} color="#64748b" />
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 800 }}>
              <span>새 학년도</span>
              <input
                className="input"
                type="number"
                min={2020}
                max={2040}
                style={{ width: 88, padding: "4px 8px", fontWeight: 800, fontVariantNumeric: "tabular-nums" }}
                value={targetYear}
                onChange={(e) => setTargetYear(Number(e.target.value) || curYear + 1)}
              />
            </label>
            <span className="badge badge-blue">1학기 자동 설정</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 7, marginBottom: 12, fontSize: 12.5 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "7px 10px", borderRadius: 8, background: "#f0fdf4", border: "1px solid #bbf7d0", color: "#166534" }}>
              <ShieldCheck size={15} style={{ flexShrink: 0 }} />
              <span><b>1단계 자동 백업:</b> 실행 직전 현재 학년도 전체 데이터를 AES-256 암호화 백업으로 자동 보관합니다.</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "7px 10px", borderRadius: 8, background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1e40af" }}>
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              <span><b>2단계 유지 항목:</b> 교사 명렬표 · 학교 기본설정 · 교외 시험감독 이력은 그대로 유지됩니다.</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 7, padding: "7px 10px", borderRadius: 8, background: "#fff1f2", border: "1px solid #fecdd3", color: "#9f1239" }}>
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <span><b>3단계 정리 항목:</b> 이전 학년도 시간표 · 시수 배정 · 교내 시험 · 주중·월중 행사 · 특별실 예약만 비웁니다.</span>
            </div>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, marginBottom: 14, color: "#334155", cursor: "pointer" }}>
            <input type="checkbox" checked={fillStandardDates} onChange={(e) => setFillStandardDates(e.target.checked)} />
            <CalendarRange size={14} color="#3b5bdb" />
            <span>{targetYear}학년도 표준 1·2학기 학사 기간 자동 채우기 (3/2~7/17, 8/24~2/5)</span>
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm" disabled={busy}>취소</button>
            </Dialog.Close>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleRun}>
              <Sparkles size={13} /> {busy ? "전환 실행 중..." : `${targetYear}학년도 1학기 전환 실행`}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
