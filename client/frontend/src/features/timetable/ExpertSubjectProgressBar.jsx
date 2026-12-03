import React, { useMemo } from "react";
import { BookOpenCheck, CheckCircle2, FileSpreadsheet, Printer, Send, Sparkles } from "lucide-react";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";

// ExpertSubjectProgressBar는 관리자에게는 전 교과 진행 칩 바를,
// 일반 교사에게는 본인 담당 교과와 배정된 비교과 시수만 깔끔하게 표시합니다.
export default function ExpertSubjectProgressBar({
  serverUrl,
  isAdmin,
  user,
  subjectCatalog = [],
  mySubjects = [],
  selectedSubject,
  onSelectSubject,
  existingLoads = [],
  myExtraLoads = [],
  blockHours,
  onChangeBlockHours,
  onDistributeToDepts,
  distributing = false,
  onNotify,
}) {
  const assignedHoursBySubject = useMemo(() => {
    const map = {};
    (existingLoads || []).forEach((ld) => {
      const s = String(ld.subject || "").trim();
      if (!s) return;
      const sum = Object.values(ld.classHours || {}).reduce((acc, v) => acc + Number(v || 0), 0);
      map[s] = (map[s] || 0) + sum;
    });
    return map;
  }, [existingLoads]);

  const doneCount = useMemo(
    () => subjectCatalog.filter((s) => (assignedHoursBySubject[s] || 0) > 0).length,
    [subjectCatalog, assignedHoursBySubject]
  );

  const totalAssignedAll = useMemo(
    () => Object.values(assignedHoursBySubject).reduce((a, b) => a + b, 0),
    [assignedHoursBySubject]
  );

  if (!isAdmin) {
    const myExtraSum = myExtraLoads.reduce(
      (acc, ld) => acc + Object.values(ld.classHours || {}).reduce((s, v) => s + Number(v || 0), 0),
      0
    );
    return (
      <div
        className="card no-print"
        style={{
          background: "linear-gradient(125deg, #fff4df 0%, #fff0f4 55%, #eaf6ff 100%)",
          borderColor: "#f7dec4",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <b style={{ fontSize: 16 }}>
              {user?.name || "교사"} 선생님의 교과 시수 편성
            </b>
            {mySubjects.length > 1 ? (
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {mySubjects.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`btn btn-sm ${selectedSubject === s ? "btn-primary" : ""}`}
                    onClick={() => onSelectSubject(s)}
                  >
                    {s}과
                  </button>
                ))}
              </div>
            ) : (
              <span className="badge badge-amber" style={{ background: "#fff0e6", color: "#cc4a1b", borderColor: "#ffd4be" }}>
                내 담당 교과: {selectedSubject}
              </span>
            )}
            {myExtraSum > 0 && (
              <span className="badge badge-amber">
                배정된 비교과: {myExtraSum}시간 ({myExtraLoads.map((l) => l.subject).filter((v, i, a) => a.indexOf(v) === i).join("·")})
              </span>
            )}
          </div>
          <div style={{ fontSize: 12.5, color: "#5c534a", fontWeight: 600 }}>
            타 교과 화면은 숨기고 <b>{selectedSubject}과 시수 배분</b>과 <b>본인에게 배정된 비교과 시수</b>만 한눈에 모아 보여드립니다.
          </div>
        </div>
        <select
          className="select"
          style={{ width: 130, padding: "6px 10px" }}
          title="연속수업(블록타임) 설정"
          value={blockHours}
          onChange={(e) => onChangeBlockHours(Number(e.target.value) || 1)}
        >
          <option value={1}>단시수 수업</option>
          <option value={2}>2연강 블록</option>
          <option value={3}>3연강 블록</option>
        </select>
      </div>
    );
  }

  return (
    <div className="card no-print" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <BookOpenCheck size={16} color="#cc4a1b" />
          <b style={{ fontSize: 15 }}>전 교과 시수 배분 현황</b>
          <span className="badge badge-green" style={{ fontVariantNumeric: "tabular-nums" }}>
            {doneCount} / {subjectCatalog.length} 교과 배정됨
          </span>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>
            누적 등록 {totalAssignedAll}시간
          </span>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={distributing}
            title="전 교사에게 교과별 시수 배정·제출을 시작하도록 온라인 배포(알림)합니다"
            onClick={onDistributeToDepts}
          >
            <Send size={12} /> {distributing ? "배포 중..." : "교과별 시수배정 배포 (알림)"}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            title="전 교과 시트가 담긴 교과협의회 배포용 엑셀 양식을 내려받습니다"
            onClick={() =>
              downloadAuthenticatedFile(serverUrl, "/api/export/xlsx?kind=loads-template", "교과협의회_과목별시수배당양식.xlsx").catch(
                (err) => onNotify?.("배포 양식 받기 실패", err.message, true)
              )
            }
          >
            <FileSpreadsheet size={12} /> 교과별 배포 엑셀
          </button>
          <button
            type="button"
            className="btn btn-sm"
            title="교과협의회에 배부할 서명란 포함 A4 가로 인쇄 양식을 엽니다"
            onClick={() =>
              downloadAuthenticatedFile(serverUrl, "/api/export/print?kind=dept-loads-template", "교과협의회_시수배당표.html", { openInTab: true }).catch(
                (err) => onNotify?.("배포 인쇄 열기 실패", err.message, true)
              )
            }
          >
            <Printer size={12} /> 교과별 배포 인쇄
          </button>
          <select
            className="select"
            style={{ width: 122, padding: "5px 8px", fontSize: 12 }}
            title="연속수업(블록타임) 설정"
            value={blockHours}
            onChange={(e) => onChangeBlockHours(Number(e.target.value) || 1)}
          >
            <option value={1}>단시수 수업</option>
            <option value={2}>2연강 블록</option>
            <option value={3}>3연강 블록</option>
          </select>
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {subjectCatalog.map((subj) => {
          const hrs = assignedHoursBySubject[subj] || 0;
          const isSelected = selectedSubject === subj;
          const isDone = hrs > 0;
          return (
            <button
              key={subj}
              type="button"
              className="btn btn-sm"
              onClick={() => onSelectSubject(subj)}
              style={{
                borderRadius: 13,
                padding: "6px 11px",
                fontWeight: 800,
                background: isSelected ? "#fff0e6" : isDone ? "#f1fcf7" : "var(--surface-alt)",
                borderColor: isSelected ? "#ff7b47" : isDone ? "#b7eed5" : "var(--border)",
                color: isSelected ? "#cc4a1b" : isDone ? "#0c855a" : "var(--muted)",
                boxShadow: isSelected ? "0 3px 0 #ffd4be" : undefined,
              }}
            >
              {isDone && <CheckCircle2 size={12} />}
              {!isDone && isSelected && <Sparkles size={12} />}
              <span>{subj}</span>
              <span style={{ fontSize: 11, opacity: 0.85, fontVariantNumeric: "tabular-nums" }}>
                {isDone ? `${hrs}h` : "미배정"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
