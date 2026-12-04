package exporter

import (
	"bytes"
	"reflect"
	"testing"

	"github.com/xuri/excelize/v2"
)

// 두광중 창체 운영계획과 같은 모양(월 병합·학년별 자/동/봉/진 칸)의 작은 엑셀로 확인한다.
func TestParseActivityPlanXLSX(t *testing.T) {
	f := excelize.NewFile()
	sh := "1학기"
	f.SetSheetName("Sheet1", sh)
	rows := [][]interface{}{
		{"2026학년도 OO중 창의적 체험활동 운영 계획"},
		{"[1학기]"},
		{"월", "날짜", "요일", "교시", "내용", "창의적 영역별 배당 시간"},
		{"", "", "", "", "", "1학년", "", "", "", "", "2학년", "", "", "", "", "3학년"},
		{"", "", "", "", "", "봉사: 자율/동아리/진로 연계", "", "", "", "", "봉사: 자율/동아리/진로 연계"},
		{"", "", "", "", "", "자", "동(스)", "봉", "진", "소계", "자", "동(스)", "봉", "진", "소계", "자", "동(스)", "봉", "진", "소계"},
		{"3월", 3, "화", "1교시", "입학식(1학년)", 1, "", "", "", 1},
		{"", "", "", "1교시", "개학식(2, 3학년)", "", "", "", "", "", 1, "", "", "", 1, 1, "", "", "", 1},
		{"", 26, "목", "7교시", "스포츠클럽 동아리(4/17)", "", 1, "", "", 1, "", 1, "", "", 1, "", 1, "", "", 1},
		{"", 2, "목", "6~7교시", "학생자치활동2, 3", 2, "", "", "", 2, 2, "", "", "", 2, 2, "", "", "", 2},
		{"4월", 16, "목", "1-6교시", "과학의 날 행사", "", "", "", 6, 6, "", "", "", 6, 6, "", "", "", 6, 6},
		{"", "1학기 계", "", "", "", 9, 1, 0, 6, 16},
	}
	for r, row := range rows {
		for c, v := range row {
			cell, _ := excelize.CoordinatesToCellName(c+1, r+1)
			_ = f.SetCellValue(sh, cell, v)
		}
	}
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatal(err)
	}
	res, err := ParseActivityPlanXLSX(buf.Bytes(), 2025, "tester")
	if err != nil {
		t.Fatal(err)
	}
	if res.AcademicYear != 2026 {
		t.Fatalf("학년도 = %d", res.AcademicYear)
	}
	type got struct {
		Date   string
		SP, EP int
		Grades []int
		Title  string
	}
	var list []got
	for _, e := range res.Events {
		list = append(list, got{e.EventDate, e.StartPeriod, e.EndPeriod, e.TargetGrades, e.Title})
		if e.Department != activityDepartment {
			t.Fatalf("부서 = %q", e.Department)
		}
	}
	want := []got{
		{"2026-03-03", 1, 1, []int{1}, "입학식(1학년)"},
		{"2026-03-03", 1, 1, []int{2, 3}, "개학식(2, 3학년)"},
		{"2026-03-26", 7, 7, []int{1, 2, 3}, "스포츠클럽 동아리(4/17)"},
		{"2026-04-02", 6, 7, []int{1, 2, 3}, "학생자치활동2, 3"},
		{"2026-04-16", 1, 6, []int{1, 2, 3}, "과학의 날 행사"},
	}
	if !reflect.DeepEqual(list, want) {
		t.Fatalf("창체 운영계획 인식이 다릅니다\n got=%v\nwant=%v", list, want)
	}
	if d := res.Events[2].Description; d != "창체 운영계획에서 불러옴 · 동아리" {
		t.Fatalf("영역 설명 = %q", d)
	}
}

func TestParseActivityPlanXLSXNotPlan(t *testing.T) {
	f := excelize.NewFile()
	_ = f.SetCellValue("Sheet1", "A1", "아무 표")
	var buf bytes.Buffer
	_ = f.Write(&buf)
	if _, err := ParseActivityPlanXLSX(buf.Bytes(), 2026, "x"); err == nil {
		t.Fatal("창체 표가 아닌데 오류가 없습니다")
	}
}
