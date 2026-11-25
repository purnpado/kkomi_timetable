import { FileSpreadsheet, FileText, Printer } from "lucide-react";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";

// buildTimetableExportMenuItems는 학급별·교사 개인별(.hwpx/.xlsx/인쇄) 및 전체 일괄 출력 메뉴 항목을 생성합니다.
export function buildTimetableExportMenuItems({ serverUrl, user, filterClass, selectedWeekStart, onNotify }) {
  const weekQs = selectedWeekStart ? `&weekStart=${encodeURIComponent(selectedWeekStart)}` : "";
  const activeClass = filterClass && filterClass !== "ALL" ? filterClass : user?.homeroomClass || "";
  const clsQs = activeClass ? `&className=${encodeURIComponent(activeClass)}` : "";
  const myIdQs = user?.id ? `&teacherId=${encodeURIComponent(user.id)}` : "";
  const dl = (path, fileName, opts) =>
    downloadAuthenticatedFile(serverUrl, path, fileName, opts).catch((err) => onNotify("출력 실패", err.message, true));

  const items = [];
  if (activeClass) {
    items.push(
      { label: `[${activeClass}반] 학급 시간표 인쇄 / PDF`, icon: Printer, onSelect: () => dl(`/api/export/print?kind=by-class${clsQs}${weekQs}`, `${activeClass}반_시간표.html`, { openInTab: true }) },
      { label: `[${activeClass}반] 학급 시간표 (.hwpx)`, icon: FileText, onSelect: () => dl(`/api/export/hwpx?kind=class-timetable${clsQs}${weekQs}`, `${activeClass}반_시간표.hwpx`) },
      { label: `[${activeClass}반] 학급 시간표 (.xlsx)`, icon: FileSpreadsheet, onSelect: () => dl(`/api/export/xlsx?kind=class-timetable${clsQs}${weekQs}`, `${activeClass}반_시간표.xlsx`) },
      { separator: true }
    );
  }
  if (user?.id) {
    items.push(
      { label: `[내 시간표] 개인 시간표 인쇄 / PDF`, icon: Printer, onSelect: () => dl(`/api/export/print?kind=by-teacher${myIdQs}${weekQs}`, `${user.name || "내"}_시간표.html`, { openInTab: true }) },
      { label: `[내 시간표] 개인 시간표 (.hwpx)`, icon: FileText, onSelect: () => dl(`/api/export/hwpx?kind=teacher-timetable${myIdQs}${weekQs}`, `${user.name || "내"}_시간표.hwpx`) },
      { label: `[내 시간표] 개인 시간표 (.xlsx)`, icon: FileSpreadsheet, onSelect: () => dl(`/api/export/xlsx?kind=teacher-timetable${myIdQs}${weekQs}`, `${user.name || "내"}_시간표.xlsx`) },
      { separator: true }
    );
  }
  items.push(
    { label: "전 학급 시트별 시간표 (.xlsx)", icon: FileSpreadsheet, onSelect: () => dl(`/api/export/xlsx?kind=class-timetable${weekQs}`, "학급별_전체시간표.xlsx") },
    { label: "전 교사 시트별 시간표 (.xlsx)", icon: FileSpreadsheet, onSelect: () => dl(`/api/export/xlsx?kind=teacher-timetable${weekQs}`, "교사별_전체시간표.xlsx") },
    { label: "나이스 전체 시간표 일괄 (.xlsx)", icon: FileSpreadsheet, onSelect: () => dl(`/api/export/xlsx?kind=neis-pack${weekQs}`, "나이스_일괄시간표.xlsx") },
    { label: "결보강·수업교환 대장 (.hwpx / .xlsx)", icon: FileText, onSelect: () => dl("/api/export/hwpx?kind=timetable", "결보강_수업교환_대장.hwpx") },
    { label: "나이스 결보강 업로드 (.xlsx)", icon: FileSpreadsheet, onSelect: () => dl("/api/export/xlsx?kind=timetable", "나이스_결보강대장.xlsx") },
    { separator: true },
    { label: "인쇄 1 · 전체 학급 장판지", icon: Printer, onSelect: () => dl(`/api/export/print?kind=all-classes${weekQs}`, "전체학급_장판지.html", { openInTab: true }) },
    { label: "인쇄 2 · 학급별 일괄 인쇄", icon: Printer, onSelect: () => dl(`/api/export/print?kind=by-class${weekQs}`, "학급별_시간표.html", { openInTab: true }) },
    { label: "인쇄 3 · 교사별 일괄 인쇄", icon: Printer, onSelect: () => dl(`/api/export/print?kind=by-teacher${weekQs}`, "교사별_시간표.html", { openInTab: true }) },
    { label: "인쇄 4 · 특별실별 일괄 인쇄", icon: Printer, onSelect: () => dl(`/api/export/print?kind=by-room${weekQs}`, "특별실별_시간표.html", { openInTab: true }) },
    { label: "인쇄 5 · 일일 변동 현황판", icon: Printer, onSelect: () => dl(`/api/export/print?kind=daily-changes${weekQs}`, "일일변동_현황판.html", { openInTab: true }) }
  );
  return items;
}
