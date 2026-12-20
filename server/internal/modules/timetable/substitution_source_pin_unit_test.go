package timetable

import (
	"errors"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// 독립 검토 재현(probe) 기반 단위 회귀 테스트입니다(substitution_source_guard.go·multiweek.go findEffectiveSlotByReq).

const pinMon, pinTue = "2026-12-21", "2026-12-22"

func pinResolver(base []protocol.TimetableCell) *lessonResolver {
	return &lessonResolver{base: base, tMap: map[string]protocol.Teacher{}, weeks: map[string][]protocol.TimetableCell{}}
}

func splitBase(day int) []protocol.TimetableCell {
	return []protocol.TimetableCell{
		{ID: "a", DayOfWeek: day, Period: 6, ClassName: "9-9", Subject: "수학", TeacherID: "t07"},
		{ID: "b", DayOfWeek: day, Period: 6, ClassName: "9-9", Subject: "영어", TeacherID: "t08"},
	}
}

// 분반 칸에서 알 수 없는·빈 원수업 ID는 첫 칸(다른 교사 수업)으로 오인하지 않고 거부합니다.
func TestPinSplitUnknownOrEmptyIDRejected(t *testing.T) {
	for _, id := range []string{"old-b", ""} {
		r := pinResolver(splitBase(2))
		req := protocol.TimetableChangeRequest{RequestType: "ABSENCE_SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: pinTue, RequesterID: "t08", PartnerID: "t11",
			SourceCell: protocol.TimetableCell{ID: id, ClassName: "9-9", DayOfWeek: 2, Period: 6, Subject: "영어", TeacherID: "t08"}}
		if err := r.pinSubstitutionSource(&req); !errors.Is(err, ErrSubstitutionSourceMismatch) {
			t.Fatalf("ID %q 분반 대강이 거부되지 않았습니다: %v", id, err)
		}
	}
	// 정확한 ID는 그 분반 수업으로 고정되고 동의 대상·교사 값도 그 칸 기준
	r := pinResolver(splitBase(2))
	req := protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: pinTue, RequesterID: "t07", PartnerID: "t11",
		SourceCell: protocol.TimetableCell{ID: "b", ClassName: "9-9", DayOfWeek: 2, Period: 6, Subject: "영어", TeacherID: "t07"}}
	if err := r.pinSubstitutionSource(&req); err != nil || req.SourceSlotRule != SourceSlotRuleExactID {
		t.Fatalf("정확한 ID 대강 고정 실패: %v rule=%q", err, req.SourceSlotRule)
	}
	if ids := r.resolve(&req); len(ids) != 1 || ids[0] != "t08" || req.SourceCell.TeacherID != "t08" {
		t.Fatalf("동의 대상은 영어 분반 교사(t08)여야 합니다: %v %s", ids, req.SourceCell.TeacherID)
	}
}

// 빈 칸이어도 월요일 수업 ID·요일 + 화요일 날짜 기록은 거부하고, 같은 요일·ID 없는 빈 칸은 기존처럼 받습니다.
func TestPinEmptySlotWrongRecordRejected(t *testing.T) {
	base := []protocol.TimetableCell{{ID: "m", DayOfWeek: 1, Period: 7, ClassName: "9-9", Subject: "국어", TeacherID: "t06"}}
	for name, src := range map[string]protocol.TimetableCell{
		"월요일 수업 그대로": base[0],
		"요일만 화요일":    {ID: "m", DayOfWeek: 2, Period: 7, ClassName: "9-9", Subject: "국어", TeacherID: "t06"},
	} {
		req := protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: pinTue, RequesterID: "t06", PartnerID: "t11", SourceCell: src}
		if err := pinResolver(base).pinSubstitutionSource(&req); !errors.Is(err, ErrSubstitutionSourceMismatch) {
			t.Fatalf("%s: 빈 칸 잘못된 기록이 거부되지 않았습니다: %v", name, err)
		}
	}
	req := protocol.TimetableChangeRequest{RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: pinTue, RequesterID: "t06", PartnerID: "t11",
		SourceCell: protocol.TimetableCell{ClassName: "9-9", DayOfWeek: 2, Period: 7, Subject: "국어", TeacherID: "t06"}}
	if err := pinResolver(base).pinSubstitutionSource(&req); err != nil || req.SourceSlotRule != SourceSlotRuleExactID {
		t.Fatalf("빈 칸 대강은 기존처럼 받아야 합니다: %v", err)
	}
	bad := req
	bad.TargetDate, bad.SourceSlotRule = "2026-02-30", ""
	if err := pinResolver(base).pinSubstitutionSource(&bad); !errors.Is(err, ErrSubstitutionSourceMismatch) {
		t.Fatalf("날짜 형식 오류가 거부되지 않았습니다: %v", err)
	}
}

// 규칙 값이 없는 기존 승인 분반 대강은 예전처럼 첫 칸에 반영되고(소급 변경 없음), EXACT_ID 기록은 원수업 ID 칸에만 반영됩니다.
func TestApprovedSplitLegacyKeepsFirstSlot(t *testing.T) {
	rq := protocol.TimetableChangeRequest{ID: "old", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: pinMon, RequesterID: "t08", PartnerID: "t11",
		Status: protocol.StatusApproved, CommittedAt: "2026-12-01 09:00:00", VerifiedParticipantIDs: []string{"t07"},
		PartnerAgreements: map[string]bool{"t07": true, "t11": true},
		SourceCell:        protocol.TimetableCell{ID: "b", ClassName: "9-9", DayOfWeek: 1, Period: 6, Subject: "영어", TeacherID: "t07"}}
	teachersAt := func(rq protocol.TimetableChangeRequest) map[string]string {
		week := buildWeeksWith([]string{pinMon}, splitBase(1), map[string]protocol.Teacher{}, []protocol.TimetableChangeRequest{rq}, nil, map[string]protocol.OverlayHold{}, nil)[pinMon]
		got := map[string]string{}
		for _, c := range week {
			if c.Period == 6 && c.LessonDate == pinMon {
				got[c.ID] = c.TeacherID
			}
		}
		return got
	}
	if got := teachersAt(rq); got["a"] != "t11" || got["b"] != "t08" {
		t.Fatalf("기존 승인 기록은 예전 반영(첫 칸)을 유지해야 합니다: %v", got)
	}
	rq.SourceSlotRule = SourceSlotRuleExactID
	rq.VerifiedParticipantIDs, rq.RequesterID = nil, "t08"
	if got := teachersAt(rq); got["a"] != "t07" || got["b"] != "t11" {
		t.Fatalf("EXACT_ID 기록은 원수업 ID 칸에만 반영되어야 합니다: %v", got)
	}
	rq.SourceCell.ID = "gone" // 원수업 ID 칸이 없으면 다른 분반에 반영하지 않음(보류)
	if got := teachersAt(rq); got["a"] != "t07" || got["b"] != "t08" {
		t.Fatalf("원수업 ID가 없으면 반영하지 않아야 합니다: %v", got)
	}
}
