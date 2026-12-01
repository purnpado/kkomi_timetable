package exporter

import (
	"os"
	"path/filepath"
	"testing"
)

// TestParseNEISCurriculumReportAndSemesterMerge는 나이스(NEIS) 표준 「학교교육과정 편제 및 시간배당 관리 보고서」의
// 학년·학기 인식, 17주 시수 환산, 성적처리유형/자유학기/학교자율시간 분류 및 다중 파일 학기별 병합을 검증합니다.
func TestParseNEISCurriculumReportAndSemesterMerge(t *testing.T) {
	rowsG1S1 := [][]string{
		{"", "학교교육과정 편제 및 시간배당 관리 보고서"},
		{"", "1학년 1학기"},
		{"", "순번", "편제명", "시수", "과목명", "", "", "성적처리유형", "", "", "", "시수", "자유학기활동구분", "", "학교자율시간구분"},
		{"", "1", ".공통교육과정"},
		{"", "2", "..교과", "408"},
		{"", "3", "...국어", "51", "국어", "", "", "성취도(5단계)", "", "", "", "51"},
		{"", "4", "...사회(역사포함)/도덕", "85", "사회", "", "", "성취도(5단계)", "", "", "", "51"},
		{"", "5", "", "", "도덕", "", "", "성취도(5단계)", "", "", "", "34"},
		{"", "6", "...체육", "51", "체육", "", "", "성취도(3단계)", "", "", "", "51"},
		{"", "7", "...선택", "17", "진로와 직업", "", "", "P", "", "", "", "17"},
		{"", "8", "..창의적체험활동", "51"},
		{"", "9", "...자율·자치활동", "31", "", "", "", "해당없음", "", "", "", "31"},
		{"", "10", "...동아리활동", "17", "", "", "", "해당없음", "", "", "", "17"},
		{"", "11", "...진로활동", "3", "", "", "", "해당없음", "", "", "", "3"},
		{"", "12", "..자유학기활동", "102"},
		{"", "13", "...주제선택활동", "68", "", "", "", "해당없음", "", "", "", "68", "자유학기활동"},
		{"", "14", "...진로탐색활동", "34", "", "", "", "해당없음", "", "", "", "34", "자유학기활동"},
		{"", "", "", "", "", "", "1", "/", "2", "", "", "", "", "신일중학교"},
	}

	rowsG2S1 := [][]string{
		{"", "학교교육과정 편제 및 시간배당 관리 보고서"},
		{"", "2학년 1학기"},
		{"", "순번", "편제명", "시수", "과목명", "", "", "성적처리유형", "", "", "", "시수", "자유학기활동구분", "", "학교자율시간구분"},
		{"", "1", "..교과", "102"},
		{"", "2", "...국어", "68", "국어", "", "", "성취도(5단계)", "", "", "", "68"},
		{"", "3", "...과학/기술·가정/정보", "34", "인공지능과 미래사회(중)", "", "", "성취도(5단계)", "", "", "", "34", "", "", "학교자율시간"},
		{"", "4", "..창의적체험활동", "51"},
		{"", "", "", "", "", "", "1", "/", "1", "", "", "", "", "신일중학교"},
	}

	r1, err := ParseCurriculumTableRows(rowsG1S1, 1)
	if err != nil {
		t.Fatalf("1학년 1학기 나이스 보고서 파싱 실패: %v", err)
	}
	if r1.SchoolName != "신일중학교" || r1.Semester != 1 {
		t.Fatalf("학교명/학기 인식 오류: school=%s sem=%d", r1.SchoolName, r1.Semester)
	}
	// 국3+사3+도2+체3+진로1 + 창체3 + 주제선택4 + 진로탐색2 = 21시간
	if r1.GradeTotals[1] != 21 {
		t.Fatalf("1학년 1학기 주당 시수 합계 오류: got=%d, want=21", r1.GradeTotals[1])
	}

	r2, err := ParseCurriculumTableRows(rowsG2S1, 1)
	if err != nil {
		t.Fatalf("2학년 1학기 나이스 보고서 파싱 실패: %v", err)
	}

	merged := MergeCurriculumImports([]CurriculumImportResult{r1, r2}, 1)
	if merged.GradeTotals[1] != 21 || merged.GradeTotals[2] != 9 {
		t.Fatalf("1학기 병합 합계 오류: %+v", merged.GradeTotals)
	}

	foundAuto := false
	for _, s := range merged.Subjects {
		if s.Subject == "인공지능과 미래사회(중)" && s.Group == "학교자율시간" && s.GradeHours[2] == 2 {
			foundAuto = true
		}
		if s.Subject == "국어" && (s.GradeHours[1] != 3 || s.GradeHours[2] != 4) {
			t.Fatalf("국어 병합 시수 오류: %+v", s.GradeHours)
		}
	}
	if !foundAuto {
		t.Fatalf("학교자율시간 과목(인공지능과 미래사회(중)) 자동 분류 실패: %+v", merged.Subjects)
	}
}

// TestParseRealNEISReportsIfPresent는 로컬 샘플 폴더가 존재할 때 실제 나이스 6개 엑셀 파일의
// 1학기·2학기 병합 결과(1~3학년 모두 주 33시간)를 검증합니다.
func TestParseRealNEISReportsIfPresent(t *testing.T) {
	dir := "/Volumes/Transcend/학교교육과정 편제 및 시간배당 관리 보고서"
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Skip("로컬 나이스 샘플 폴더 없음 — 건너뜀")
	}
	var all []CurriculumImportResult
	for _, ent := range entries {
		if filepath.Ext(ent.Name()) != ".xlsx" {
			continue
		}
		raw, rErr := os.ReadFile(filepath.Join(dir, ent.Name()))
		if rErr != nil {
			t.Fatalf("파일 읽기 실패(%s): %v", ent.Name(), rErr)
		}
		res, pErr := ParseCurriculumXLSX(raw, 1)
		if pErr != nil {
			t.Fatalf("나이스 엑셀 파싱 실패(%s): %v", ent.Name(), pErr)
		}
		all = append(all, res)
	}
	if len(all) < 6 {
		t.Skipf("샘플 파일 수 부족(%d)", len(all))
	}
	sem1 := MergeCurriculumImports(all, 1)
	sem2 := MergeCurriculumImports(all, 2)
	t.Logf("[실제 나이스 1학기] 학교=%s, 과목=%d개, 학년합계=%+v", sem1.SchoolName, len(sem1.Subjects), sem1.GradeTotals)
	t.Logf("[실제 나이스 2학기] 학교=%s, 과목=%d개, 학년합계=%+v", sem2.SchoolName, len(sem2.Subjects), sem2.GradeTotals)
	for _, g := range []int{1, 2, 3} {
		if sem1.GradeTotals[g] != 33 {
			t.Fatalf("실제 나이스 1학기 %d학년 합계 오류: got=%d, want=33", g, sem1.GradeTotals[g])
		}
		if sem2.GradeTotals[g] != 33 {
			t.Fatalf("실제 나이스 2학기 %d학년 합계 오류: got=%d, want=33", g, sem2.GradeTotals[g])
		}
	}
}
