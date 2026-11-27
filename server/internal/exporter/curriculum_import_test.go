package exporter_test

import (
	"archive/zip"
	"bytes"
	"strings"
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

func TestParseDukwangMiddleSchoolReconstructedTableRows(t *testing.T) {
	rows := [][]string{
		{"두광중학교"},
		{"교과(군)", "과목", "1학년 1학기", "1학년 2학기", "2학년 1학기", "2학년 2학기", "3학년 1학기", "3학년 2학기"},
		{"국어", "국어", "68", "85", "68", "68", "68", "68"},
		{"사회/역사/도덕", "사회", "51", "51", "", "", "51", "51"},
		{"", "역사", "", "", "51", "51", "34", "34"},
		{"", "도덕", "34", "34", "34", "34", "", ""},
		{"수학", "수학", "51", "68", "51", "51", "68", "68"},
		{"과학", "과학", "51", "68", "68", "68", "68", "68"},
		{"", "/ 기술·가정", "34", "34", "34", "51", "51", "51"},
		{"정보", "정보", "", "", "34", "34", "", ""},
		{"", "문제 해결과 프로그래밍", "", "", "", "", "34", "34"},
		{"체육", "체육", "34", "51", "51", "51", "51", "51"},
		{"체육", "체육대체(학교스포츠클럽)", "17", "", "", "", "", ""},
		{"예술", "음악", "17", "34", "34", "17", "17", "17"},
		{"", "미술", "34", "17", "17", "34", "17", "17"},
		{"영어", "영어", "51", "68", "51", "34", "51", "51"},
		{"선택", "생활 중국어", "", "", "34", "34", "", ""},
		{"", "진로와 직업", "17", "17", "", "", "17", "17"},
		{"자치활동", "자치활동", "17", "17", "17", "17", "17", "17"},
		{"동아리활동", "스포츠클럽", "", "17", "17", "17", "17", "17"},
		{"진로활동", "진로활동", "", "17", "17", "17", "17", "17"},
		{"창체 소계", "창체 소계", "17", "51", "51", "51", "51", "51"},
		{"", "진로탐색 활동", "34", "", "", "", "", ""},
		{"", "주제선택 활동", "68", "", "", "", "", ""},
	}

	res1, err := exporter.ParseCurriculumTableRows(rows, 1)
	if err != nil {
		t.Fatalf("두광중 1학기 편제표 행 파싱 실패: %v", err)
	}
	if res1.SchoolName != "두광중학교" {
		t.Fatalf("학교명 추출 오류: got %q", res1.SchoolName)
	}
	if res1.GradeTotals[1] != 34 || res1.GradeTotals[2] != 34 || res1.GradeTotals[3] != 34 {
		t.Fatalf("두광중 1학기 학년별 시수는 모두 34시간(578÷17)이어야 합니다: got %+v", res1.GradeTotals)
	}

	res2, err := exporter.ParseCurriculumTableRows(rows, 2)
	if err != nil {
		t.Fatalf("두광중 2학기 편제표 행 파싱 실패: %v", err)
	}
	if res2.GradeTotals[1] != 34 || res2.GradeTotals[2] != 34 || res2.GradeTotals[3] != 34 {
		t.Fatalf("두광중 2학기 학년별 시수는 모두 34시간(578÷17)이어야 합니다: got %+v", res2.GradeTotals)
	}
	foundProg := false
	for _, s := range res2.Subjects {
		if s.Subject == "문제 해결과 프로그래밍" && s.Group == "학교자율시간" && s.IsNonGraded && s.GradeHours[3] == 2 {
			foundProg = true
		}
		if s.Subject == "/ 기술·가정" {
			t.Fatalf("과목명 앞 슬래시('/')가 제거되지 않았습니다: %+v", s)
		}
	}
	if !foundProg {
		t.Fatalf("'문제 해결과 프로그래밍'이 학교자율시간(미산출, 3학년 주2시간)으로 분류되지 않았습니다")
	}
}

func buildSampleCurriculumHWPX(t *testing.T) []byte {
	t.Helper()
	// 결재란 소형 표 + '구분(colSpan=3, rowSpan=2)' 병합 헤더 + '교과(군)(rowSpan=15)' 세로 병합이 포함된 실제 교육청 HWPX 구조
	secXML := `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p><hp:run><hp:t>[두광중학교] 2026학년도 전학년 교육과정 편성 현황</hp:t></hp:run></hp:p>
  <hp:p><hp:run>
    <hp:tbl rowCnt="2" colCnt="3">
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>담당</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>부장</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>교장</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
    </hp:tbl>
  </hp:run></hp:p>
  <hp:p><hp:run>
    <hp:tbl rowCnt="22" colCnt="11">
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>구분</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="3" rowSpan="2"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>기준시수</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="3" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="2"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>1학년(2026)</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="0"/><hp:cellSpan colSpan="2" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>2학년(2027)</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="0"/><hp:cellSpan colSpan="2" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>3학년(2028)</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="0"/><hp:cellSpan colSpan="2" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>편성시수</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="10" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="2"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>1학기</hp:t></hp:run></hp:p><hp:p><hp:run><hp:t>(자유학기)</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>2학기</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>1학기</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>2학기</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>1학기</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>2학기</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>교과(군)</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="15"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>국어</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>국어</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>442</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="3" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>85</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>사회/역사/도덕</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="3"/><hp:cellSpan colSpan="1" rowSpan="3"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>사회</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="3"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="3"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="3"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="3"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="3"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>역사</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="4"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="4"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="4"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="4"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="4"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>도덕</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="5"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="5"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="5"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="5"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="5"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>과학/기술·가정/정보</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="2"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>과학</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="6"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>문제 해결과 프로그래밍</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="7"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="7"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="7"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>창의적체험활동</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="3"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>동아리활동</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>학교스포츠클럽</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="2" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>17</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>17</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>17</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>17</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>17</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="17"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>창체 소계</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="19"/><hp:cellSpan colSpan="2" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>17</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="19"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="5" rowAddr="19"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="6" rowAddr="19"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="7" rowAddr="19"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="8" rowAddr="19"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>51</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="9" rowAddr="19"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>자유학기활동</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="20"/><hp:cellSpan colSpan="1" rowSpan="2"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>진로탐색 활동</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="20"/><hp:cellSpan colSpan="2" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>34</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="20"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
      <hp:tr>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>주제선택 활동</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="21"/><hp:cellSpan colSpan="2" rowSpan="1"/></hp:tc>
        <hp:tc><hp:subList><hp:p><hp:run><hp:t>68</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="4" rowAddr="21"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>
      </hp:tr>
    </hp:tbl>
  </hp:run></hp:p>
</hs:sec>`

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("Contents/section0.xml")
	if err != nil {
		t.Fatalf("zip 엔트리 생성 실패: %v", err)
	}
	if _, err := w.Write([]byte(secXML)); err != nil {
		t.Fatalf("zip 엔트리 기록 실패: %v", err)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip 마감 실패: %v", err)
	}
	return buf.Bytes()
}

func TestParseCurriculumHWPXWithMergedCellsAndMultiTables(t *testing.T) {
	hwpxBytes := buildSampleCurriculumHWPX(t)

	res1, err := exporter.ParseCurriculumHWPX(hwpxBytes, 1)
	if err != nil {
		t.Fatalf("HWPX 1학기 편제표 파싱 실패: %v", err)
	}
	if res1.SchoolName != "두광중학교" {
		t.Fatalf("HWPX 본문 문단 학교명 추출 오류: got %q", res1.SchoolName)
	}
	foundKor, foundHis, foundFree := false, false, false
	for _, s := range res1.Subjects {
		if s.Subject == "국어" && s.GradeHours[1] == 4 {
			foundKor = true
		}
		if s.Subject == "역사" && s.GradeHours[2] == 3 && s.GradeHours[3] == 2 {
			foundHis = true
		}
		if s.Subject == "주제선택 활동" && s.Group == "자유학기" && s.GradeHours[1] == 4 && s.IsNonGraded {
			foundFree = true
		}
	}
	if !foundKor || !foundHis || !foundFree {
		t.Fatalf("HWPX 병합 셀 과목 매핑 누락: kor=%v his=%v free=%v (%+v)", foundKor, foundHis, foundFree, res1.Subjects)
	}

	res2, err := exporter.ParseCurriculumHWPX(hwpxBytes, 2)
	if err != nil {
		t.Fatalf("HWPX 2학기 편제표 파싱 실패: %v", err)
	}
	foundProg, foundCre := false, false
	for _, s := range res2.Subjects {
		if s.Subject == "문제 해결과 프로그래밍" && s.Group == "학교자율시간" && s.IsNonGraded && s.GradeHours[3] == 2 {
			foundProg = true
		}
		if s.Subject == "창체(자율·동아리·진로)" && s.GradeHours[1] == 2 && s.GradeHours[2] == 2 {
			foundCre = true
		}
	}
	if !foundProg || !foundCre {
		t.Fatalf("HWPX 2학기 학교자율시간/창체 분리 오류: prog=%v cre=%v (%+v)", foundProg, foundCre, res2.Subjects)
	}

	// 구형 .hwp 바이너리(OLE 헤더) 업로드 시 친절한 변환 안내 확인
	_, oleErr := exporter.ParseCurriculumHWPX([]byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1}, 1)
	if oleErr == nil || !strings.Contains(oleErr.Error(), "구형 한글(.hwp)") {
		t.Fatalf("구형 .hwp 바이너리 안내 메시지 누락: %v", oleErr)
	}
}
