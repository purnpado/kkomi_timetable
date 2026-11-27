package exporter

import (
	"archive/zip"
	"bytes"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

func buildTestCalendarHWPX(t *testing.T, sectionXML string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	f, err := zw.Create("Contents/section0.xml")
	if err != nil {
		t.Fatalf("HWPX 섹션 생성 실패: %v", err)
	}
	if _, err := f.Write([]byte(sectionXML)); err != nil {
		t.Fatalf("HWPX 섹션 기록 실패: %v", err)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("HWPX ZIP 종료 실패: %v", err)
	}
	return buf.Bytes()
}

func TestParseCalendarEventsHWPX(t *testing.T) {
	xmlDoc := `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p><hp:run><hp:t>2026학년도 한빛중학교 학사일정표</hp:t></hp:run></hp:p>
  <hp:tbl>
    <hp:tr>
      <hp:tc><hp:p><hp:run><hp:t>월</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>일자</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>행사명</hp:t></hp:run></hp:p></hp:tc>
    </hp:tr>
    <hp:tr>
      <hp:tc><hp:p><hp:run><hp:t>3월</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>2</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>입학식 및 시업식</hp:t></hp:run></hp:p></hp:tc>
    </hp:tr>
    <hp:tr>
      <hp:tc><hp:p><hp:run><hp:t>4월</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>27~29</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>1학기 1회고사</hp:t></hp:run></hp:p></hp:tc>
    </hp:tr>
    <hp:tr>
      <hp:tc><hp:p><hp:run><hp:t>5월</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>4</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>재량휴업일</hp:t></hp:run></hp:p></hp:tc>
    </hp:tr>
    <hp:tr>
      <hp:tc><hp:p><hp:run><hp:t>2월</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>5</hp:t></hp:run></hp:p></hp:tc>
      <hp:tc><hp:p><hp:run><hp:t>졸업식 및 종업식</hp:t></hp:run></hp:p></hp:tc>
    </hp:tr>
  </hp:tbl>
  <hp:p><hp:run><hp:t>2026.06.10 학부모 공개수업</hp:t></hp:run></hp:p>
</hs:sec>`

	res, err := ParseCalendarEventsHWPX(buildTestCalendarHWPX(t, xmlDoc), 2026, "정행사")
	if err != nil {
		t.Fatalf("HWPX 학사일정 파싱 실패: %v", err)
	}
	if res.AcademicYear != 2026 {
		t.Fatalf("학년도 추출 오류: got=%d, want=2026", res.AcademicYear)
	}
	if len(res.Events) != 5 {
		t.Fatalf("추출된 일정 건수 오류: got=%d, want=5 (%+v)", len(res.Events), res.Events)
	}

	byDate := map[string]protocol.SchoolEvent{}
	for _, ev := range res.Events {
		byDate[ev.EventDate] = ev
	}
	if ev, ok := byDate["2026-04-27"]; !ok || ev.EndDate != "2026-04-29" || ev.LinkType != protocol.EventLinkClassBlock {
		t.Fatalf("다일 지필고사 파싱 오류: %+v", ev)
	}
	if ev, ok := byDate["2026-05-04"]; !ok || ev.LinkType != protocol.EventLinkHoliday {
		t.Fatalf("재량휴업일 속성 분류 오류: %+v", ev)
	}
	if ev, ok := byDate["2027-02-05"]; !ok || ev.Title != "졸업식 및 종업식" {
		t.Fatalf("익년 2월 학년도 연도 롤오버 오류: %+v", ev)
	}
	if ev, ok := byDate["2026-06-10"]; !ok || ev.Title != "학부모 공개수업" {
		t.Fatalf("문단 날짜+행사명 파싱 오류: %+v", ev)
	}
}
