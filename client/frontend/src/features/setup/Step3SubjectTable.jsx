import React from "react";
import { Copy, Trash2 } from "lucide-react";
import { isNonGradedSubjectRow } from "../../constants/curriculumPresets2022";

// Step3SubjectTable은 3-2 교과목 편제표 상세 편집 테이블로, 선택한 학기(1학기·2학기)의 과목만 분리 편집합니다.
export default function Step3SubjectTable({
  activeSem,
  onChangeSem,
  sem1Count,
  sem2Count,
  subjects,
  config,
  onUpdateRow,
  onDeleteRow,
  onCopyFromOtherSem,
  onClearSemester,
}) {
  const otherSem = activeSem === 1 ? 2 : 1;

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            3-2. {activeSem}학기 교과목 편제표 상세 편집 ({subjects.length}과목)
          </h3>
          <div className="segmented-control" role="group" aria-label="편제표 학기 선택">
            {[
              { sem: 1, cnt: sem1Count },
              { sem: 2, cnt: sem2Count },
            ].map(({ sem, cnt }) => (
              <button
                key={sem}
                type="button"
                className={`segmented-btn ${activeSem === sem ? "active" : ""}`}
                onClick={() => onChangeSem(sem)}
              >
                {sem}학기 ({cnt})
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{ fontSize: 11.5, padding: "3px 8px" }}
            onClick={onCopyFromOtherSem}
            title={`${otherSem}학기 편제표를 ${activeSem}학기로 복사해 온 뒤 자유학기·집중이수 과목만 수정할 수 있습니다`}
          >
            <Copy size={12} /> {otherSem}학기 편제 복사해 오기
          </button>
          {subjects.length > 0 && onClearSemester && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              style={{ fontSize: 11.5, padding: "3px 8px" }}
              onClick={onClearSemester}
            >
              <Trash2 size={12} /> {activeSem}학기 비우기
            </button>
          )}
        </div>
        <span className="badge badge-gray">1·2학기 편제표가 각각 저장되며 자유학기·지필 설정도 학기별로 분리됩니다</span>
      </div>

      <div style={{ maxHeight: 380, overflowY: "auto", marginBottom: 12 }}>
        <table className="table">
          <thead>
            <tr>
              <th>교과군</th>
              <th>과목명 (단축)</th>
              <th style={{ width: 64 }}>1학년</th>
              <th style={{ width: 64 }}>2학년</th>
              <th style={{ width: 64 }}>3학년</th>
              <th>총 시수</th>
              <th>성적</th>
              <th>평가 방식 (클릭 전환)</th>
              <th>특별실 / 연강</th>
              <th>삭제</th>
            </tr>
          </thead>
          <tbody>
            {subjects.length === 0 ? (
              <tr>
                <td colSpan={10} style={{ textAlign: "center", color: "#64748b", padding: 20 }}>
                  {activeSem}학기에 등록된 편제 과목이 없습니다. 상단의 [편제표·나이스 보고서 업로드], [2022 표준 편제 불러오기] 또는 [{otherSem}학기 편제 복사해 오기]를 이용해 주세요.
                </td>
              </tr>
            ) : (
              subjects.map((row, idx) => {
                const totalSchoolHrs = [1, 2, 3].reduce(
                  (acc, g) => acc + Number(row.gradeHours?.[g] || 0) * Number(config?.gradeClassCounts?.[g] || 0),
                  0
                );
                const nonGraded = isNonGradedSubjectRow(row);
                return (
                  <tr key={row.id || `${activeSem}-${row.subject}-${idx}`}>
                    <td style={{ fontSize: 12, color: "#475569" }}>{row.group || "-"}</td>
                    <td>
                      <b>{row.subject}</b>{" "}
                      <span style={{ fontSize: 11, color: "#64748b" }}>({row.shortSubject || row.subject.slice(0, 2)})</span>
                    </td>
                    {[1, 2, 3].map((g) => (
                      <td key={g}>
                        <input
                          className="input"
                          type="number"
                          min={0}
                          max={12}
                          style={{ width: 52, padding: "3px 5px", fontSize: 12, fontVariantNumeric: "tabular-nums" }}
                          value={row.gradeHours?.[g] ?? 0}
                          onChange={(e) =>
                            onUpdateRow(idx, (r) => ({
                              ...r,
                              gradeHours: { ...(r.gradeHours || {}), [g]: Math.max(0, Number(e.target.value) || 0) },
                            }))
                          }
                        />
                      </td>
                    ))}
                    <td style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{totalSchoolHrs}h</td>
                    <td>
                      <button
                        type="button"
                        className={`badge ${nonGraded ? "badge-gray" : "badge-blue"}`}
                        style={{ cursor: "pointer", border: 0, fontSize: 11 }}
                        title="성적산출 / 미산출 전환 (창체·자유학기·학교자율시간 등)"
                        onClick={() =>
                          onUpdateRow(idx, (r) => {
                            const nextNon = !isNonGradedSubjectRow(r);
                            return {
                              ...r,
                              isNonGraded: nextNon,
                              gradeHasExam: nextNon ? { 1: false, 2: false, 3: false } : (r.gradeHasExam || {}),
                            };
                          })
                        }
                      >
                        {nonGraded ? "미산출" : "산출"}
                      </button>
                    </td>
                    <td>
                      {nonGraded ? (
                        <span style={{ fontSize: 11, color: "#94a3b8" }}>지필 제외 (미산출)</span>
                      ) : (
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                          {[1, 2, 3].map((g) => {
                            if (!(row.gradeHours?.[g] > 0)) return null;
                            if (row.isFreeSemester?.[g]) {
                              return <span key={g} className="badge badge-gray" style={{ fontSize: 10.5 }}>{g}학 자유학기</span>;
                            }
                            const hasExam = Boolean(row.gradeHasExam?.[g]);
                            return (
                              <button
                                key={g}
                                type="button"
                                className={`badge ${hasExam ? "badge-blue" : "badge-green"}`}
                                style={{ cursor: "pointer", border: 0, fontSize: 10.5 }}
                                title={hasExam ? "클릭하여 수행100%(지필 미실시)로 전환" : "클릭하여 지필+수행으로 전환"}
                                onClick={() =>
                                  onUpdateRow(idx, (r) => ({
                                    ...r,
                                    gradeHasExam: { ...(r.gradeHasExam || {}), [g]: !hasExam },
                                  }))
                                }
                              >
                                {g}학 {hasExam ? "지필" : "수행100%"}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <select
                          className="select"
                          style={{ width: 96, padding: "3px 5px", fontSize: 11.5 }}
                          value={row.dedicatedRoom || ""}
                          onChange={(e) => onUpdateRow(idx, (r) => ({ ...r, dedicatedRoom: e.target.value }))}
                        >
                          <option value="">일반교실</option>
                          {(config?.specialRooms || []).map((rm) => (
                            <option key={rm.id} value={rm.name}>{rm.name}</option>
                          ))}
                        </select>
                        <input
                          className="input"
                          type="number"
                          min={1}
                          max={4}
                          title="연속 시수"
                          style={{ width: 42, padding: "3px 4px", fontSize: 11.5 }}
                          value={row.blockHours || 1}
                          onChange={(e) => onUpdateRow(idx, (r) => ({ ...r, blockHours: Math.max(1, Number(e.target.value) || 1) }))}
                        />
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        style={{ padding: "3px 7px" }}
                        onClick={() => onDeleteRow(idx)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
