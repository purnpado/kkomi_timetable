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
