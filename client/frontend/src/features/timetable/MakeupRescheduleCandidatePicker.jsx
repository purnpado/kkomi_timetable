import React from "react";
import { AlertTriangle, CheckCircle2, RefreshCw, Search } from "lucide-react";
import { canSubmitMakeupReplaceCandidate, formatTeacherNames } from "./makeupReplaceUtils";

const DAYS = ["일", "월", "화", "수", "목", "금", "토"];

// MakeupRescheduleCandidatePicker는 보강 일정 재편성 모달에서
// 수업 대체형(REPLACE_LESSON) 새 보강 후보 조회·선택 영역을 담당합니다.
export default function MakeupRescheduleCandidatePicker({
  todayISO,
  teacherOptions = [],
  teachersMap = {},
  makeupTeacherId,
  onChangeTeacher,
  fromDate,
  toDate,
  onChangeFromDate,
  onChangeToDate,
  loading,
  searched,
  error,
  candidates = [],
  selectedKey,
  onSelectKey,
  onSearch,
  userId,
  isAdmin,
}) {
  const candKey = (c) => `${c.date}|${c.className}|${c.period}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 12px", borderRadius: 10, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
      <div className="grid-3" style={{ gap: 8 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
          보강 담당 교사
          <select className="select" value={makeupTeacherId} onChange={(e) => onChangeTeacher(e.target.value)}>
            {teacherOptions.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.subject || "-"})</option>
            ))}
          </select>
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, fontWeight: 700, color: "#475569" }}>
          조회 기간 (최대 62일)
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input className="input" type="date" min={todayISO} value={fromDate} onChange={(e) => onChangeFromDate(e.target.value)} style={{ minWidth: 0 }} />
            <span>~</span>
            <input className="input" type="date" min={todayISO} value={toDate} onChange={(e) => onChangeToDate(e.target.value)} style={{ minWidth: 0 }} />
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "flex-end", gap: 6 }}>
          <button type="button" className="btn btn-primary btn-sm" disabled={loading} onClick={onSearch} style={{ width: "100%" }}>
            {loading ? <RefreshCw size={13} /> : <Search size={13} />} {loading ? "조회 중..." : "대체 후보 조회"}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ fontSize: 12, color: "#c92a2a", display: "flex", alignItems: "center", gap: 4 }}>
          <AlertTriangle size={12} /> {error}
        </div>
      )}

      {searched && (
        candidates.length === 0 ? (
          <div style={{ fontSize: 12, color: "#64748b" }}>선택 기간에 대체 가능한 원수업 후보가 없습니다.</div>
        ) : (
          <div style={{ maxHeight: 160, overflowY: "auto", border: "1px solid #cbd5e1", borderRadius: 8, background: "#fff" }}>
            <table className="table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th>일자 · 교시</th>
                  <th>원수업</th>
                  <th>내어주는 교사</th>
                  <th>여유 시수</th>
                  <th>선택</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => {
                  const k = candKey(c);
                  const active = k === selectedKey;
                  const eligible = canSubmitMakeupReplaceCandidate({ candidate: c, makeupTeacherId, userId, isAdmin });
                  const noSurplus = c.surplusBasis === "PROJECTED" && Number.isInteger(c.surplusHours) && c.surplusHours <= 0;
                  return (
                    <tr key={k} style={active ? { background: "#edf2ff" } : undefined}>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        <b>{c.date}</b> ({DAYS[c.dayOfWeek] || "-"}) {c.period}교시
                      </td>
                      <td><b>{c.lesson?.subject || "-"}</b></td>
                      <td>{formatTeacherNames(c.donorTeacherIds, teachersMap)}</td>
                      <td>
                        {c.surplusBasis === "PROJECTED" && Number.isInteger(c.surplusHours) ? (
                          <span className={`badge ${c.surplusHours > 0 ? "badge-green" : "badge-amber"}`}>
                            {c.surplusHours > 0 ? `여유 +${c.surplusHours}` : `부족 ${c.surplusHours}`}
                          </span>
                        ) : (
                          <span className="badge badge-amber">수동 확인</span>
                        )}
                      </td>
                      <td>
                        {eligible && !noSurplus ? (
                          <button type="button" className={`btn btn-sm ${active ? "btn-primary" : ""}`} onClick={() => onSelectKey(k)}>
                            {active ? <><CheckCircle2 size={11} /> 선택됨</> : "선택"}
                          </button>
                        ) : (
                          <span className="badge badge-gray">{noSurplus ? "여유 부족" : "권한 없음"}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}
