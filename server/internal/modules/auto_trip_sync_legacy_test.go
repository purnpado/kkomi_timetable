package modules_test

import (
	"encoding/json"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/external_exam"
)

// TestAutoTripLegacyApprovedNoDuplicate는 출처 기록 없는 예전 하루 행사 승인 건(날짜 없는 ID)이 있을 때
// 제목 수정 재발행이 같은 발생분의 대기 건을 새로 만들지 않고 승인 기록을 한 글자도 바꾸지 않으며,
// 날짜를 바꾸면 새 날짜 대기 건을 만들고 옛 승인 건은 확인 목록에 올리는지 검증합니다.
func TestAutoTripLegacyApprovedNoDuplicate(t *testing.T) {
	e := newTripEnv(t)
	ev := e.tripEvent("evt-lg", "2026-11-16")
	list := e.trips("evt-lg")
	if len(list) < 2 {
		t.Fatalf("검증에는 대기 2건 이상이 필요합니다")
	}
	// 예전 기록 흉내: 첫 건을 날짜 없는 예전 ID·출처 없음·승인 상태로 바꿈
	old := list[0]
	if err := e.store.DeleteRecord("timetable_requests", old.ID); err != nil {
		t.Fatal(err)
	}
	old.ID = "evt-trip-evt-lg-t02-" + old.TargetCell.ID
	old.AutoTripOrigin = nil
	old.Status, old.ReviewedBy, old.CommittedAt = protocol.StatusApproved, "일과계", "2026-11-10 09:00:00"
	if err := e.store.SaveRecord("timetable_requests", old.ID, old); err != nil {
		t.Fatal(err)
	}
	rawOf := func(id string) string {
		rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](e.store, "timetable_requests", id)
		b, _ := json.Marshal(rec)
		return string(b)
	}
	oldRaw := rawOf(old.ID)

	ev.Title = "인솔 evt-lg(수정)"
	e.update(ev)
	after := e.trips("evt-lg", old.ID)
	assertNoDupStaging(t, after)
	if len(after) != len(list) {
		t.Fatalf("예전 승인 건이 있는 발생분에 대기 건이 중복 생성됐습니다: %d→%d %+v", len(list), len(after), after)
	}
	if rawOf(old.ID) != oldRaw {
		t.Fatalf("재발행이 예전 승인 기록을 바꿨습니다")
	}

	ev.EventDate, ev.EndDate = "2026-11-23", "2026-11-23"
	e.update(ev)
	moved := e.trips("evt-lg", old.ID)
	assertNoDupStaging(t, moved)
	if n := len(byStatus(moved, protocol.StatusStaging)); n != len(list) {
		t.Fatalf("새 날짜의 모든 칸(%d)에 대기 건이 있어야 합니다: %d", len(list), n)
	}
	if rawOf(old.ID) != oldRaw {
		t.Fatalf("날짜 변경이 예전 승인 기록을 바꿨습니다")
	}
	rv, ok := e.reviews()[old.ID]
	if !ok || rv.Origin.SourceID != "evt-lg" || rv.Origin.Date != "2026-11-16" || rv.Reason != protocol.AutoTripReviewNotTarget {
		t.Fatalf("예전 승인 건은 원천을 찾아 확인 목록에 올라야 합니다: %+v", rv)
	}

	// 행사 삭제: 대기 건은 정리, 승인 건은 보존·확인 사유는 원천 삭제로 바뀜
	if err := e.cal.DeleteEvent(ev.ID, "정행사"); err != nil {
		t.Fatalf("행사 삭제 실패: %v", err)
	}
	left := e.trips("evt-lg", old.ID)
	if len(left) != 1 || left[0].ID != old.ID || rawOf(old.ID) != oldRaw {
		t.Fatalf("행사 삭제 뒤에는 예전 승인 건만 그대로 남아야 합니다: %+v", left)
	}
	if rv := e.reviews()[old.ID]; rv.Reason != protocol.AutoTripReviewSourceRemoved || rv.DetectedAt == "" {
		t.Fatalf("원천 삭제 확인 사유가 기록되지 않았습니다: %+v", rv)
	}
}

// TestAutoTripBulkClearCleansStaging은 행사 일괄 초기화(행사 ID 없는 삭제 이벤트) 뒤 삭제된 행사의 대기 건이 정리되고
// 승인 건은 남아 확인 목록에 오르며, 남은 행사의 대기 건은 그대로인지 검증합니다(예전에는 아무것도 정리되지 않음).
func TestAutoTripBulkClearCleansStaging(t *testing.T) {
	e := newTripEnv(t)
	e.tripEvent("evt-bc", "2026-11-16")
	list := e.trips("evt-bc")
	appr := e.approve(list[0].ID)
	if _, _, err := e.cal.ClearEvents(event_calendar.ClearEventsOptions{Scope: "all", IncludeTrips: true}, "정행사"); err != nil {
		t.Fatalf("일괄 초기화 실패: %v", err)
	}
	left := e.trips("evt-bc")
	if len(left) != 1 || left[0].ID != appr.ID || left[0].Status != protocol.StatusApproved {
		t.Fatalf("일괄 초기화 뒤에는 승인 건만 남아야 합니다: %+v", left)
	}
	if rv, ok := e.reviews()[appr.ID]; !ok || rv.Reason != protocol.AutoTripReviewSourceRemoved {
		t.Fatalf("삭제된 행사의 승인 건은 확인 목록에 올라야 합니다: %+v", rv)
	}
}

// TestAutoTripExternalExamDateChangeAndDelete는 외부 감독 파견 확정 뒤 공고 시험일 수정이 대기 건을 새 날짜로 옮기고
// (예전에는 수정이 반영되지 않음), 공고 삭제가 대기 건만 지우고 승인 건은 보존·확인 목록에 올리는지 검증합니다.
func TestAutoTripExternalExamDateChangeAndDelete(t *testing.T) {
	e := newTripEnv(t)
	ext := external_exam.NewService(e.store, e.bus)
	n, err := ext.CreateNotice(protocol.ExternalExamNotice{ID: "ext-dc", Title: "모의평가 감독", ExamDate: "2026-11-16", RequiredCount: 1})
	if err != nil {
		t.Fatalf("공고 등록 실패: %v", err)
	}
	if _, err := ext.ConfirmDispatch(n.ID, []string{"t02"}, "외부감독"); err != nil {
		t.Fatalf("파견 확정 실패: %v", err)
	}
	list := e.trips("ext-dc")
	if len(list) < 2 {
		t.Fatalf("검증에는 파견 대기 2건 이상이 필요합니다: %d", len(list))
	}
	appr := e.approve(list[0].ID)

	n.ExamDate = "2026-11-23"
	if _, err := ext.UpdateNotice(n); err != nil {
		t.Fatalf("공고 수정 실패: %v", err)
	}
	moved := e.trips("ext-dc")
	assertNoDupStaging(t, moved)
	staging := byStatus(moved, protocol.StatusStaging)
	if len(staging) != len(list) {
		t.Fatalf("새 시험일의 모든 칸(%d)에 대기 건이 있어야 합니다: %d", len(list), len(staging))
	}
	for _, rq := range staging {
		if rq.SourceDate != "2026-11-23" || rq.RequestType != "EXTERNAL_TRIP" {
			t.Fatalf("시험일 수정이 대기 건에 반영되지 않았습니다: %+v", rq)
		}
	}
	if err := ext.DeleteNotice(n.ID, "외부감독"); err != nil {
		t.Fatalf("공고 삭제 실패: %v", err)
	}
	left := e.trips("ext-dc")
	if len(left) != 1 || left[0].ID != appr.ID || left[0].Status != protocol.StatusApproved {
		t.Fatalf("공고 삭제 뒤에는 승인 건만 남아야 합니다: %+v", left)
	}
	if rv := e.reviews()[appr.ID]; rv.Reason != protocol.AutoTripReviewSourceRemoved || rv.Origin.Kind != protocol.AutoTripKindExternalExam {
		t.Fatalf("공고 삭제 확인 기록이 없습니다: %+v", rv)
	}
}
