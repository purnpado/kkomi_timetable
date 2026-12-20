package modules_test

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestAutoTripSyncKeepsApproved는 확정 행사 수정 재발행·삭제 때 자동 출장 대강 대기열 동기화가
// 이미 승인된 출장 대강 기록을 대기 상태로 덮거나 지우지 않는지 검증합니다.
// (예전에는 재발행이 같은 ID의 승인 기록을 STAGING 새 기록으로 무조건 덮어써 승인·처리자·시각이 사라졌음)
func TestAutoTripSyncKeepsApproved(t *testing.T) {
	store, bus := setupTestEnv(t)
	ttSvc := timetable.NewService(store, bus)
	calSvc := event_calendar.NewService(store, bus)
	const prefix = "evt-trip-evt-sync-trip-"

	ev, err := calSvc.ProposeEvent(protocol.SchoolEvent{
		ID: "evt-sync-trip", Title: "체험학습 인솔", Department: "체육부",
		EventDate: "2026-11-16", StartPeriod: 1, EndPeriod: 7,
		LeadTeachers: []string{"t02"}, LinkType: protocol.EventLinkTeacherTrip,
	})
	if err != nil {
		t.Fatalf("출장 행사 등록 실패: %v", err)
	}
	if _, err := calSvc.CommitEvent(ev.ID, "정행사", true); err != nil {
		t.Fatalf("출장 행사 확정 실패: %v", err)
	}
	trips := func() map[string]protocol.TimetableChangeRequest {
		reqs, _ := ttSvc.ListRequests()
		out := map[string]protocol.TimetableChangeRequest{}
		for _, rq := range reqs {
			if strings.HasPrefix(rq.ID, prefix) {
				out[rq.ID] = rq
			}
		}
		return out
	}
	before := trips()
	if len(before) < 2 {
		t.Fatalf("검증에는 출장 대기 2건 이상이 필요합니다: %d건", len(before))
	}
	var approvedID string
	for id := range before {
		if approvedID == "" || id < approvedID {
			approvedID = id
		}
	}
	approved, err := ttSvc.CommitRequestWithOptions(approvedID, "admin", "일과계", true, "", true, "출장 대강 미배정 확정")
	if err != nil || approved.Status != protocol.StatusApproved {
		t.Fatalf("출장 대강 승인 실패: %v", err)
	}

	// 1. 확정 행사 제목 수정 → 재발행. 승인 건은 그대로, 대기 건은 새 제목으로 갱신
	ev.Title = "체험학습 인솔(장소 변경)"
	if _, err := calSvc.UpdateEvent(ev, "정행사", true); err != nil {
		t.Fatalf("확정 행사 수정 실패: %v", err)
	}
	after := trips()
	got := after[approvedID]
	if got.Status != protocol.StatusApproved || got.ReviewedBy != "일과계" || got.CommittedAt != approved.CommittedAt {
		t.Fatalf("행사 수정 재발행이 승인된 출장 대강 기록을 덮었습니다: %+v", got)
	}
	if len(after) != len(before) {
		t.Fatalf("재발행 뒤 출장 대기열 건수가 바뀌었습니다: %d → %d", len(before), len(after))
	}
	for id, rq := range after {
		if id != approvedID && (rq.Status != protocol.StatusStaging || !strings.Contains(rq.Reason, "장소 변경")) {
			t.Fatalf("승인 대기 출장 건은 새 행사 내용으로 갱신돼야 합니다: %+v", rq)
		}
	}

	// 2. 행사 삭제 → 승인 대기 건만 정리, 승인 건은 보존
	if err := calSvc.DeleteEvent(ev.ID, "정행사"); err != nil {
		t.Fatalf("행사 삭제 실패: %v", err)
	}
	left := trips()
	if len(left) != 1 || left[approvedID].Status != protocol.StatusApproved {
		t.Fatalf("행사 삭제 뒤에는 승인된 출장 대강 1건만 남아야 합니다: %+v", left)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", approvedID); rec == nil || rec.ReviewedBy != "일과계" {
		t.Fatalf("승인 기록의 처리자가 보존되지 않았습니다: %+v", rec)
	}
}
