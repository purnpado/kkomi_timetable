import React, { useRef, useState } from "react";
import { Download, FileSpreadsheet, Printer, Upload } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";

// DeptLoadExcelToolbar는 교과협의회 배포용 과목별 시수 배당 양식(.xlsx/인쇄) 출력 및
// 작성된 단일·다중 시트 엑셀 업로드(관리자: 마스터 반영·과목 교체 / 일반교사: 교과 제출)를 통합 제공합니다.
export default function DeptLoadExcelToolbar({
  serverUrl,
  user,
  subjectFilter = "",
  isAdmin = false,
  onUploaded,
  onNotify,
}) {
  const [replaceBySubject, setReplaceBySubject] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef(null);

  const subjQuery = subjectFilter ? `&subject=${encodeURIComponent(subjectFilter)}` : "";
  const tplFileName = subjectFilter ? `${subjectFilter}_시수배당양식.xlsx` : "교과협의회_과목별시수배당양식.xlsx";
  const curFileName = subjectFilter ? `${subjectFilter}_시수표.xlsx` : "교사별시수표.xlsx";

  const handleUpload = async (file) => {
    if (!file) return;
    setUploading(true);
    const form = new FormData();
    form.append("file", file);
    if (isAdmin) {
      form.append("replaceSubject", replaceBySubject ? "1" : "0");
    } else if (subjectFilter) {
      form.append("department", subjectFilter);
    }
    try {
      const res = await apiFetch(serverUrl, "/api/timetable/import-loads-xlsx", user.id, {
        method: "POST",
        body: form,
      });
      if (res.mode === "SUBMITTED") {
        onNotify?.(
          "교과협의회 엑셀 시수표 제출 완료",
          `${res.importedCount}개 행이 일과계 취합 대기열로 제출되었습니다.`
        );
      } else {
        onNotify?.(
          "시수표 엑셀 일괄 반영 완료",
          `총 ${res.importedCount}개 과목 시수 행이 반영되었습니다.${res.replaceSubject ? " (동일 과목 기존 배정 교체)" : ""}`
        );
      }
      onUploaded?.();
    } catch (err) {
      onNotify?.("시수표 엑셀 업로드 실패", err.message, true);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <button
        type="button"
        className="btn btn-sm"
        title="등록된 교사명단과 교육과정 시수를 미리 채운 배포용 과목별 시수 배당 양식을 내려받습니다."
        onClick={() =>
          downloadAuthenticatedFile(serverUrl, `/api/export/xlsx?kind=loads-template${subjQuery}`, tplFileName).catch(
            (err) => onNotify?.("배포 양식 다운로드 실패", err.message, true)
          )
        }
      >
        <FileSpreadsheet size={13} /> {subjectFilter ? `${subjectFilter} 배포용 엑셀 양식` : "과목별 배포용 엑셀 양식"}
      </button>
      <button
        type="button"
        className="btn btn-sm"
        title="교과협의회에 나눠줄 수 있는 서명란 포함 A4 가로 인쇄용 과목별 양식을 엽니다."
        onClick={() =>
          downloadAuthenticatedFile(
            serverUrl,
            `/api/export/print?kind=dept-loads-template${subjQuery}`,
            "교과협의회_시수배당표.html",
            { openInTab: true }
          ).catch((err) => onNotify?.("배포 인쇄양식 열기 실패", err.message, true))
        }
      >
        <Printer size={13} /> 서명란 포함 배포 인쇄
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() =>
          downloadAuthenticatedFile(serverUrl, `/api/export/xlsx?kind=loads${subjQuery}`, curFileName).catch((err) =>
            onNotify?.("시수표 다운로드 실패", err.message, true)
          )
        }
      >
        <Download size={13} /> 현재 시수표 (.xlsx)
      </button>
      <label className="btn btn-sm btn-primary" style={{ cursor: uploading ? "wait" : "pointer" }}>
        <Upload size={13} /> {uploading ? "업로드 중..." : isAdmin ? "작성된 시수표 올리기" : "엑셀로 일과계 제출"}
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx"
          style={{ display: "none" }}
          disabled={uploading}
          onChange={(e) => handleUpload(e.target.files?.[0])}
        />
      </label>
      {isAdmin && (
        <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4, color: "#475569" }} title="수정된 과목 엑셀을 다시 올릴 때 해당 과목의 이전 배정을 깨끗하게 지우고 교체합니다.">
          <input type="checkbox" checked={replaceBySubject} onChange={(e) => setReplaceBySubject(e.target.checked)} />
          동일 과목 기존 배정 교체
        </label>
      )}
    </div>
  );
}
