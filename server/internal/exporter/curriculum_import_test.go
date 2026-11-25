package exporter_test

import (
	"testing"

	"kkomi-timetable/server/internal/exporter"
)

func TestParseCurriculumTemplateXLSXAndSchoolAutonomousTime(t *testing.T) {
	raw, err := exporter.BuildCurriculumTemplateXLSX()
	if err != nil || len(raw) == 0 {
		t.Fatalf("표준 편제표 양식 생성 실패: %v", err)
	}
	res1, err := exporter.ParseCurriculumXLSX(raw, 1)
	if err != nil {
		t.Fatalf("1학기 편제표 파싱 실패: %v", err)
	}
	if res1.GradeTotals[1] != 34 {
		t.Fatalf("1학년 1학기 합계는 34시간(578÷17)이어야 합니다: got %d", res1.GradeTotals[1])
	}

	res2, err := exporter.ParseCurriculumXLSX(raw, 2)
	if err != nil {
		t.Fatalf("2학기 편제표 파싱 실패: %v", err)
	}
	foundAuto := false
	for _, s := range res2.Subjects {
		if s.Subject == "인공지능과 미래사회" && s.Group == "학교자율시간" && s.GradeHours[2] == 2 {
			foundAuto = true
		}
	}
	if !foundAuto {
		t.Fatalf("학교자율시간 과목(인공지능과 미래사회 · 2학년 2시간)이 정상 인식되지 않았습니다")
	}
}

func TestParseUlsanMiddleSchoolCSVSample(t *testing.T) {
	sampleCSV := `,2025학년도 1학년 3개년 교육과정 편성,2026학년도 1학년 3개년 교육과정 편성,,,,,,,,,,,
울산중앙중학교,,,,,,,,,,,,,
구분,,,"기준시수",1학년(2026),,2학년(2027),,3학년(2028),,"편성시수",,"기준대비증감","편성학기수"
,,,,"1학기(자유학기)",2학기,1학기,2학기,1학기,2학기,,,,
교과,,과목,,,,,,,,,,,
"교과(군)",국어,국어,442,68,85,68,68,68,68,425,425,-17,6
,사회,사회,510,34,51,,,34,34,153,442,-68,4
,,역사,,,,51,34,34,34,153,,,4
,,도덕,,34,34,34,34,,,136,,,4
,수학,수학,374,51,68,68,68,51,51,357,357,-17,6
,"과학/기술·가정/정보",과학,680,34,51,68,68,51,51,323,646,-34,6
,,기술·가정,,34,34,51,34,51,51,255,,,6
,,정보,,,,,,34,34,68,,,2
,체육,체육,272,51,51,34,34,51,51,306,306,34,6
,,체육대체(학교스포츠클럽),,,,17,17,,,34,,,2
,예술,음악,272,17,17,17,17,34,34,136,272,-,6
,,미술,,17,17,17,17,34,34,136,,,6
,영어,영어,340,51,68,51,51,51,51,323,323,-17,6
,선택(성적산출),한문,170,,,34,34,,,68,203,33,2
,,생활 일본어,,34,34,,,,,68,,,2
,선택(성적미산출),진로와 직업,,,,,,17,17,34,,,2
,,회복적 생활,,,,,33,,,33,,,1
,교과 소계,,3060,425,510,510,509,510,510,2974,,-86,
창의적체험활동,자율·자치활동(봉사),,306,16(6),32(2),32(6),32(2),32(6),32(2),176(24),290(24),-16,-
,동아리활동,학교스포츠클럽,,17,17,17,17,17,17,102,,,6
,창체 소계,,306,35(6),51(2),51(6),51(2),51(6),51(2),290(24),,-16,
자유학기활동,진로 탐색 활동,,102,34,,,,,,34,102,-,1
,주제선택 활동,,,68,,,,,,68,,,1
합계(교과+창체+자유학기활동),,,3366,562,561,561,560,561,561,3366,,-,`

	res1, err := exporter.ParseCurriculumCSV([]byte(sampleCSV), 1)
	if err != nil {
		t.Fatalf("울산중앙중 1학기 CSV 파싱 실패: %v", err)
	}
	if res1.SchoolName != "울산중앙중학교" {
		t.Fatalf("학교명 추출 실패: got %q", res1.SchoolName)
	}
	if res1.GradeTotals[1] != 33 || res1.GradeTotals[2] != 33 || res1.GradeTotals[3] != 33 {
		t.Fatalf("울산중앙중 1학기 1~3학년 시수는 모두 33시간이어야 합니다: got %+v", res1.GradeTotals)
	}

	res2, err := exporter.ParseCurriculumCSV([]byte(sampleCSV), 2)
	if err != nil {
		t.Fatalf("울산중앙중 2학기 CSV 파싱 실패: %v", err)
	}
	foundRecovery := false
	for _, s := range res2.Subjects {
		if s.Subject == "회복적 생활" && s.Group == "학교자율시간" && s.GradeHours[2] == 2 {
			foundRecovery = true
		}
	}
	if !foundRecovery {
		t.Fatalf("울산중앙중 2학기 학교자율시간 과목 '회복적 생활(2학년 33시수 → 주2시간)'이 인식되지 않았습니다")
	}
}
