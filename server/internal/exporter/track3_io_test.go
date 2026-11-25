package exporter_test

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/exporter"
)

func TestTrack3CalendarAndExamXLSXRoundTrip(t *testing.T) {
	calRaw, err := exporter.BuildCalendarTemplateXLSX()
	if err != nil || len(calRaw) == 0 {
		t.Fatalf("학사일정 엑셀 양식 생성 실패: %v", err)
	}
	events, err := exporter.ParseCalendarEventsXLSX(calRaw, "정행사")
	if err != nil {
		t.Fatalf("학사일정 엑셀 파싱 실패: %v", err)
	}
	if len(events) != 3 {
		t.Fatalf("학사일정 예시 행은 3건이어야 합니다: got %d", len(events))
	}
	if events[0].LinkType != protocol.EventLinkHoliday {
		t.Fatalf("첫 번째 일정은 공휴일(HOLIDAY)이어야 합니다: got %s", events[0].LinkType)
	}

	examRaw, err := exporter.BuildInternalExamTemplateXLSX()
	if err != nil || len(examRaw) == 0 {
		t.Fatalf("시험시간표 엑셀 양식 생성 실패: %v", err)
	}
	specs, err := exporter.ParseInternalExamSpecsXLSX(examRaw)
	if err != nil {
		t.Fatalf("시험시간표 엑셀 파싱 실패: %v", err)
	}
	if len(specs) != 4 {
		t.Fatalf("시험시간표 예시 행은 4건이어야 합니다: got %d", len(specs))
	}
	if specs[0].SessionMode != "SELF_STUDY" {
		t.Fatalf("1학년 자습감독 행은 SELF_STUDY 모드여야 합니다: got %s", specs[0].SessionMode)
	}
	if specs[2].DurationMinutes != 50 {
		t.Fatalf("수학 시험시간은 50분이어야 합니다: got %d", specs[2].DurationMinutes)
	}
}

func TestTrack3ExternalExamAndTeachersHWPXAndPrint(t *testing.T) {
	teachers := []protocol.Teacher{
		{ID: "t01", Username: "admin", Name: "최고관리자"},
		{ID: "t02", Username: "kim", Name: "김국어", Subject: "국어", SubSubjects: []string{"독서"}, HomeroomClass: "1-1", Position: "교무부장"},
	}
	tDoc := exporter.BuildTeachersHWPXData("푸른파도소리중학교", teachers)
	hwpxBytes, err := exporter.BuildHWPXBytes(tDoc)
	if err != nil || len(hwpxBytes) < 100 {
		t.Fatalf("교사 명렬표 HWPX 생성 실패: err=%v len=%d", err, len(hwpxBytes))
	}
	tHTML := exporter.BuildTeachersPrintHTML("푸른파도소리중학교", teachers)
	if !strings.Contains(tHTML, "인쇄 / PDF 저장") || !strings.Contains(tHTML, "김국어") {
		t.Fatalf("교사 명렬표 인쇄/PDF HTML 형식이 올바르지 않습니다")
	}

	notice := protocol.ExternalExamNotice{ID: "ext-1", Title: "수능감독", ExamDate: "2026-11-19", Location: "인근고", RequiredCount: 2}
	cands := []protocol.ExternalExamCandidate{{Rank: 1, Teacher: teachers[1], IsSelected: true, ReasonBadge: "[1순위: 자발적 지원]"}}
	eDoc := exporter.BuildExternalExamHWPXData("푸른파도소리중학교", notice, cands)
	eBytes, err := exporter.BuildHWPXBytes(eDoc)
	if err != nil || len(eBytes) < 100 {
		t.Fatalf("외부감독 파견명단 HWPX 생성 실패: err=%v len=%d", err, len(eBytes))
	}
	eHTML := exporter.BuildExternalExamPrintHTML("푸른파도소리중학교", notice, cands)
	if !strings.Contains(eHTML, "A4 landscape") || !strings.Contains(eHTML, "수능감독") {
		t.Fatalf("외부감독 인쇄/PDF HTML 형식이 올바르지 않습니다")
	}
}

func TestClassAndTeacherTimetableXLSXAndHWPX(t *testing.T) {
	teachers := []protocol.Teacher{
		{ID: "t02", Name: "김국어", Subject: "국어"},
		{ID: "t03", Name: "이수학", Subject: "수학"},
	}
	cells := []protocol.TimetableCell{
		{ID: "c1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t02", Room: "1-1교실"},
		{ID: "c2", DayOfWeek: 2, Period: 3, ClassName: "1-1", Grade: 1, Subject: "수학", TeacherID: "t03", Room: "1-1교실"},
		{ID: "c3", DayOfWeek: 1, Period: 2, ClassName: "1-2", Grade: 1, Subject: "국어", TeacherID: "t02", Room: "1-2교실"},
	}

	clsXlsx, err := exporter.BuildClassTimetableXLSX("푸른파도소리중학교", "정규 시간표", "1-1", cells, teachers)
	if err != nil || len(clsXlsx) < 100 {
		t.Fatalf("학급별 시간표 엑셀 생성 실패: err=%v len=%d", err, len(clsXlsx))
	}
	tchXlsx, err := exporter.BuildTeacherTimetableXLSX("푸른파도소리중학교", "정규 시간표", "t02", cells, teachers)
	if err != nil || len(tchXlsx) < 100 {
		t.Fatalf("교사별 시간표 엑셀 생성 실패: err=%v len=%d", err, len(tchXlsx))
	}
	clsHwpx, err := exporter.BuildHWPXBytes(exporter.BuildClassTimetableHWPXData("푸른파도소리중학교", "정규 시간표", "1-1", cells, teachers))
	if err != nil || len(clsHwpx) < 100 {
		t.Fatalf("학급별 시간표 한글 생성 실패: err=%v len=%d", err, len(clsHwpx))
	}
	tchHwpx, err := exporter.BuildHWPXBytes(exporter.BuildTeacherTimetableHWPXData("푸른파도소리중학교", "정규 시간표", "t02", cells, teachers))
	if err != nil || len(tchHwpx) < 100 {
		t.Fatalf("교사별 시간표 한글 생성 실패: err=%v len=%d", err, len(tchHwpx))
	}
}
