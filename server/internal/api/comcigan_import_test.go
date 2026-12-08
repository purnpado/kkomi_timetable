package api_test

import (
	"bytes"
	"testing"

	"github.com/xuri/excelize/v2"

	"kkomi-timetable/pkg/protocol"
)

// TestImportComciganMatrixTimetableXLSX는 컴시간 전체시간표.xlsx(2단 병합 헤더: 학년|반|월~금 + 교시 1~7,
// 셀 내부 "단축과목\n성명앞2글자") 업로드 시 교사 2글자 스마트 매칭, 단축과목 복원,
// 정규 시간표 교체 및 1단계 시수표 자동 동기화를 검증합니다.
func TestImportComciganMatrixTimetableXLSX(t *testing.T) {
	app, _ := newTestServerApp(t)

	// 앞 2글자가 같은 교사 2명('김철수(수학)', '김철민(사회)') 포함 명단 등록
	teachers := []protocol.Teacher{
		{ID: "t-bae", Username: "bae", Name: "배민지", Subject: "국어", ShortSubject: "국어"},
		{ID: "t-hwang", Username: "hwang", Name: "황지훈", Subject: "기술·가정", ShortSubject: "기술"},
		{ID: "t-kim-mat", Username: "kimmat", Name: "김철수", Subject: "수학", ShortSubject: "수학"},
		{ID: "t-kim-soc", Username: "kimsoc", Name: "김철민", Subject: "사회", ShortSubject: "사회"},
		{ID: "t-jeon", Username: "jeon", Name: "전유진", Subject: "과학", ShortSubject: "과학"},
	}
	for _, tc := range teachers {
		_ = app.Store.SaveRecord("teachers", tc.ID, tc)
	}

	// 컴시간 전체시간표.xlsx 구조와 동일한 2단 병합 헤더 엑셀 생성
	f := excelize.NewFile()
	sh := "전체시간표"
	f.SetSheetName("Sheet1", sh)
	_ = f.SetCellValue(sh, "A1", "전체시간표")
	_ = f.MergeCell(sh, "A1", "N1")
	_ = f.SetCellValue(sh, "A2", "학년")
	_ = f.SetCellValue(sh, "B2", "반")
	_ = f.MergeCell(sh, "A2", "A3")
	_ = f.MergeCell(sh, "B2", "B3")

	dayRanges := []struct {
		label string
		start string
		end   string
		cols  []string
	}{
		{"월", "C2", "E2", []string{"C", "D", "E"}},
		{"화", "F2", "H2", []string{"F", "G", "H"}},
		{"수", "I2", "K2", []string{"I", "J", "K"}},
		{"목", "L2", "N2", []string{"L", "M", "N"}},
	}
	for _, dr := range dayRanges {
		_ = f.SetCellValue(sh, dr.start, dr.label)
		_ = f.MergeCell(sh, dr.start, dr.end)
		for idx, col := range dr.cols {
			_ = f.SetCellValue(sh, col+"3", idx+1)
		}
	}

	// 소규모학교(각 학년 1반): 1-1, 2-1
	_ = f.SetCellValue(sh, "A4", 1)
	_ = f.SetCellValue(sh, "B4", 1)
	_ = f.SetCellValue(sh, "C4", "기술\n황지")
	_ = f.SetCellValue(sh, "D4", "국어\n배민")
	_ = f.SetCellValue(sh, "E4", "수학\n김철")
	_ = f.SetCellValue(sh, "F4", "사회\n김철")
	_ = f.SetCellValue(sh, "I4", "과학\n전유")

	_ = f.SetCellValue(sh, "A5", 2)
	_ = f.SetCellValue(sh, "B5", 1)
	_ = f.SetCellValue(sh, "C5", "국어\n배민")
	_ = f.SetCellValue(sh, "F5", "수학\n김철")

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatalf("엑셀 버퍼 생성 실패: %v", err)
	}

	cnt, err := app.Timetable.ImportTimetableXLSX(bytes.NewReader(buf.Bytes()))
	if err != nil {
		t.Fatalf("컴시간 전체시간표 업로드 실패: %v", err)
	}
	if cnt != 7 {
		t.Fatalf("반영된 교시 수가 7이어야 합니다: got=%d", cnt)
	}

	cells, _ := app.Timetable.ListCells()
	byID := make(map[string]protocol.TimetableCell, len(cells))
	for _, c := range cells {
		byID[c.ID] = c
	}
	if c := byID["c-1-1-1-1"]; c.Subject != "기술·가정" || c.TeacherID != "t-hwang" {
		t.Fatalf("1-1 월1 매칭 오류: subject=%q, teacherId=%q, all=%+v", c.Subject, c.TeacherID, cells)
	}
	if c := byID["c-1-3-1-1"]; c.TeacherID != "t-kim-mat" {
		t.Fatalf("1-1 월3 수학 교사 매칭 오류: got=%q, want=t-kim-mat", c.TeacherID)
	}
	if c := byID["c-2-1-1-1"]; c.TeacherID != "t-kim-soc" {
		t.Fatalf("1-1 화1 사회 교사 매칭 오류: got=%q, want=t-kim-soc", c.TeacherID)
	}

	loads, _ := app.Timetable.ListTeachingLoads()
	if len(loads) == 0 {
		t.Fatal("컴시간 전체시간표 업로드 후 시수표가 자동 동기화되지 않았습니다")
	}
}
