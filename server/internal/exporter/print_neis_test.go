package exporter

import (
	"bytes"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

func TestPhase2PrintPackAndNEISExport(t *testing.T) {
	teachers := []protocol.Teacher{
		{ID: "t1", Name: "김국어", Subject: "국어", Position: "교사"},
		{ID: "t2", Name: "이과학", Subject: "과학", Position: "교사"},
	}
	cells := []protocol.TimetableCell{
		{ID: "c-1-1-1-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", SubjectCode: "KOR101", TeacherID: "t1", Room: "1-1교실"},
		{ID: "c-1-2-1-1", DayOfWeek: 1, Period: 2, ClassName: "1-1", Grade: 1, Subject: "과학", SubjectCode: "SCI101", TeacherID: "t2", Room: "과학실1"},
	}
	reqs := []protocol.TimetableChangeRequest{
		{ID: "rq-1", TargetDate: "2026-11-25", RequesterName: "김국어", SourceCell: cells[0], Reason: "연수 출장", Status: "APPROVED"},
	}

	for _, kind := range []string{"all-classes", "by-class", "by-teacher", "by-room", "daily-changes"} {
		out := BuildTimetablePrintPackHTML(kind, "푸른파도소리중학교", "2026-11-23 주간", cells, teachers, reqs)
		if !strings.Contains(out, "푸른파도소리중학교") || !strings.Contains(out, "<table") {
			t.Fatalf("인쇄 종류(%s) HTML 생성 결과에 필수 요소가 누락되었습니다", kind)
		}
	}

	raw, err := BuildNEISPackXLSX("푸른파도소리중학교", cells, teachers)
	if err != nil {
		t.Fatalf("나이스 일괄 엑셀 생성 실패: %v", err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("나이스 엑셀 파싱 실패: %v", err)
	}
	defer func() { _ = f.Close() }()
	sheets := f.GetSheetList()
	if len(sheets) != 3 {
		t.Fatalf("나이스 일괄 엑셀은 3개 시트여야 합니다: got=%v", sheets)
	}
}

// TestNEISPackUncertainLessonAndStatusLabels는 실시 여부 미확정 수업을 나이스 자료에 비고로 남기되 시수에서 빼는지와
// 미실시 정정·취소 상태가 한국어로 출력되는지 확인합니다.
func TestNEISPackUncertainLessonAndStatusLabels(t *testing.T) {
	if StatusLabel(protocol.StatusNotHeld) != "미실시 정정" || StatusLabel(protocol.StatusCancelled) != "취소됨" {
		t.Fatalf("상태 한글 표시가 이상합니다: %q %q", StatusLabel(protocol.StatusNotHeld), StatusLabel(protocol.StatusCancelled))
	}
	teachers := []protocol.Teacher{{ID: "t1", Name: "김과학", Subject: "과학", Position: "교사"}}
	cells := []protocol.TimetableCell{
		{ID: "a", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "과학", TeacherID: "t1"},
		{ID: "b", DayOfWeek: 1, Period: 2, ClassName: "1-1", Grade: 1, Subject: "과학", TeacherID: "t1", LessonUncertain: true},
	}
	raw, err := BuildNEISPackXLSX("학교", cells, teachers)
	if err != nil {
		t.Fatalf("나이스 엑셀 생성 실패: %v", err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("나이스 엑셀 파싱 실패: %v", err)
	}
	defer func() { _ = f.Close() }()
	if v, _ := f.GetCellValue("나이스_학급별시간표", "J3"); !strings.Contains(v, "실시 확인 필요") {
		t.Fatalf("미확정 수업은 비고에 표시되어야 합니다: %q", v)
	}
	if v, _ := f.GetCellValue("나이스_교사별시수", "D2"); v != "1" {
		t.Fatalf("미확정 수업은 교사 시수에서 빠져야 합니다: %q", v)
	}
	if v, _ := f.GetCellValue("나이스_과목코드일람", "D2"); v != "1" {
		t.Fatalf("미확정 수업은 과목 배정 교시에서 빠져야 합니다: %q", v)
	}
	out := BuildTimetablePrintPackHTML("by-teacher", "학교", "주간", cells, teachers, nil)
	if !strings.Contains(out, "주 1시간") || !strings.Contains(out, "실시 확인 필요") {
		t.Fatalf("교사별 인쇄는 미확정 수업을 표시하되 합계에서 빼야 합니다")
	}
}

// TestNEISExportSourceLessonNotHeld는 원수업 미실시 확인 칸(LessonNotHeld)을 나이스 일괄 자료에 남기되 교사 시수·과목 배정 합계에서
// 빼고 비고에 표시하는지, 시간표 인쇄의 교사 합계에서도 빠지는지 확인합니다.
func TestNEISExportSourceLessonNotHeld(t *testing.T) {
	teachers := []protocol.Teacher{{ID: "t2", Name: "이과학", Subject: "과학", Position: "교사"}}
	cells := []protocol.TimetableCell{
		{ID: "c1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "과학", SubjectCode: "SCI", TeacherID: "t2", LessonNotHeld: true},
		{ID: "c2", DayOfWeek: 1, Period: 2, ClassName: "1-1", Grade: 1, Subject: "과학", SubjectCode: "SCI", TeacherID: "t2"},
	}
	raw, err := BuildNEISPackXLSX("학교", cells, teachers)
	if err != nil {
		t.Fatalf("나이스 엑셀 생성 실패: %v", err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("나이스 엑셀 파싱 실패: %v", err)
	}
	if v, _ := f.GetCellValue("나이스_학급별시간표", "J2"); !strings.Contains(v, "원수업 미실시 확인") {
		t.Fatalf("미실시 확인 칸 비고가 있어야 합니다: %q", v)
	}
	if v, _ := f.GetCellValue("나이스_학급별시간표", "L1"); !strings.Contains(v, "원수업 미실시 확인 1건") {
		t.Fatalf("제외 안내가 있어야 합니다: %q", v)
	}
	if v, _ := f.GetCellValue("나이스_교사별시수", "D2"); v != "1" {
		t.Fatalf("교사 시수는 미실시 확인 칸을 빼고 1이어야 합니다: %q", v)
	}
	if v, _ := f.GetCellValue("나이스_과목코드일람", "D2"); v != "1" {
		t.Fatalf("과목 배정 교시는 미실시 확인 칸을 빼고 1이어야 합니다: %q", v)
	}
	if out := BuildTimetablePrintPackHTML("by-teacher", "학교", "주간", cells, teachers, nil); !strings.Contains(out, "미실시 확인") {
		t.Fatal("교사별 인쇄에 미실시 확인 꼬리표가 있어야 합니다")
	}
}
