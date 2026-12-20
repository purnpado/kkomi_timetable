package modules_test

import (
	"sort"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 자동 출장 대강 동기화(timetable/auto_trip_sync.go) 회귀 검증용 도우미

type tripEnv struct {
	t     *testing.T
	store *database.Store
	bus   *eventbus.Bus
	tt    *timetable.Service
	cal   *event_calendar.Service
}

func newTripEnv(t *testing.T) *tripEnv {
	store, bus := setupTestEnv(t)
	return &tripEnv{t: t, store: store, bus: bus, tt: timetable.NewService(store, bus), cal: event_calendar.NewService(store, bus)}
}

// tripEvent는 t02 인솔 출장 행사를 등록·확정합니다(2026-11-16·23은 월요일).
func (e *tripEnv) tripEvent(id, date string) protocol.SchoolEvent {
	e.t.Helper()
	ev, err := e.cal.ProposeEvent(protocol.SchoolEvent{ID: id, Title: "인솔 " + id, Department: "체육부",
		EventDate: date, StartPeriod: 1, EndPeriod: 7, LeadTeachers: []string{"t02"}, LinkType: protocol.EventLinkTeacherTrip})
	if err != nil {
		e.t.Fatalf("출장 행사 등록 실패: %v", err)
	}
	if _, err := e.cal.CommitEvent(ev.ID, "정행사", true); err != nil {
		e.t.Fatalf("출장 행사 확정 실패: %v", err)
	}
	return ev
}

func (e *tripEnv) update(ev protocol.SchoolEvent) {
	e.t.Helper()
	if _, err := e.cal.UpdateEvent(ev, "정행사", true); err != nil {
		e.t.Fatalf("확정 행사 수정 실패: %v", err)
	}
}

// trips는 원천 ID가 정확히 sourceID인 자동 출장 건(출처 기록 또는 legacyIDs로 지정한 예전 ID)을 ID순으로 돌려줍니다.
func (e *tripEnv) trips(sourceID string, legacyIDs ...string) []protocol.TimetableChangeRequest {
	reqs, _ := e.tt.ListRequests()
	var out []protocol.TimetableChangeRequest
	for _, rq := range reqs {
		if (rq.AutoTripOrigin != nil && rq.AutoTripOrigin.SourceID == sourceID) || containsStr(legacyIDs, rq.ID) {
			out = append(out, rq)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func containsStr(list []string, v string) bool {
	for _, s := range list {
		if s == v {
			return true
		}
	}
	return false
}

func byStatus(list []protocol.TimetableChangeRequest, st protocol.ApprovalStatus) []protocol.TimetableChangeRequest {
	var out []protocol.TimetableChangeRequest
	for _, rq := range list {
		if rq.Status == st {
			out = append(out, rq)
		}
	}
	return out
}

// assertNoDupStaging은 같은 발생분(날짜·교사·칸)에 승인 대기 건이 2건 이상이거나 처리된 건과 대기 건이 겹치지 않는지 확인합니다.
func assertNoDupStaging(t *testing.T, list []protocol.TimetableChangeRequest) {
	t.Helper()
	seen := map[string]protocol.ApprovalStatus{}
	for _, rq := range list {
		k := rq.SourceDate + "|" + rq.RequesterID + "|" + rq.TargetCell.ID
		if prev, ok := seen[k]; ok && (prev == protocol.StatusStaging || rq.Status == protocol.StatusStaging) {
			t.Fatalf("같은 발생분(%s)에 대기 건이 중복됐습니다: %+v", k, list)
		}
		seen[k] = rq.Status
	}
}

func (e *tripEnv) reviews() map[string]protocol.AutoTripReview {
	list, err := e.tt.ListAutoTripReviews()
	if err != nil {
		e.t.Fatalf("확인 목록 조회 실패: %v", err)
	}
	out := map[string]protocol.AutoTripReview{}
	for _, rv := range list {
		out[rv.RequestID] = rv
	}
	return out
}

func (e *tripEnv) approve(id string) protocol.TimetableChangeRequest {
	e.t.Helper()
	got, err := e.tt.CommitRequestWithOptions(id, "admin", "일과계", true, "", true, "출장 대강 미배정 확정")
	if err != nil || got.Status != protocol.StatusApproved {
		e.t.Fatalf("출장 대강 승인 실패: %v", err)
	}
	return *got
}

// TestAutoTripDateChangeCreatesNewDate는 하루 출장 행사의 날짜를 바꾸면 승인된 옛 날짜 건은 그대로 두고
// 새 날짜의 모든 칸에 대기 건을 만드는지(예전에는 날짜 없는 ID가 승인 건과 같아 새 날짜 건이 누락됨),
// 옛 날짜 승인 건은 확인 목록에 오르고 원래 날짜로 되돌리면 중복 대기 없이 확인 기록이 풀리는지 검증합니다.
func TestAutoTripDateChangeCreatesNewDate(t *testing.T) {
	e := newTripEnv(t)
	ev := e.tripEvent("evt-dc", "2026-11-16")
	before := e.trips("evt-dc")
	if len(before) < 2 {
		t.Fatalf("검증에는 대기 2건 이상이 필요합니다: %d", len(before))
	}
	appr := e.approve(before[0].ID)
	cellOf := func(rq protocol.TimetableChangeRequest) string { return rq.AutoTripOrigin.CellID }

	ev.EventDate, ev.EndDate = "2026-11-23", "2026-11-23"
	e.update(ev)
	after := e.trips("evt-dc")
	assertNoDupStaging(t, after)
	got := after[0]
	for _, rq := range after {
		if rq.ID == appr.ID {
			got = rq
		}
	}
	if got.Status != protocol.StatusApproved || got.SourceDate != "2026-11-16" || got.CommittedAt != appr.CommittedAt || got.ReviewedBy != "일과계" {
		t.Fatalf("날짜 변경이 승인 기록을 바꿨습니다: %+v", got)
	}
	newStaging := byStatus(after, protocol.StatusStaging)
	if len(newStaging) != len(before) {
		t.Fatalf("새 날짜(11-23)의 모든 칸(%d)에 대기 건이 있어야 합니다: %d건 %+v", len(before), len(newStaging), newStaging)
	}
	foundApprovedCell := false
	for _, rq := range newStaging {
		if rq.SourceDate != "2026-11-23" {
			t.Fatalf("옛 날짜 대기 건이 남았습니다: %+v", rq)
		}
		if cellOf(rq) == cellOf(appr) {
			foundApprovedCell = true
		}
	}
	if !foundApprovedCell {
		t.Fatalf("승인된 칸의 새 날짜 대기 건이 누락됐습니다")
	}
	rv, ok := e.reviews()[appr.ID]
	if !ok || rv.Reason != protocol.AutoTripReviewNotTarget || rv.Origin.Date != "2026-11-16" || rv.RequestStatus != protocol.StatusApproved {
		t.Fatalf("대상에서 빠진 승인 건은 확인 목록(NOT_TARGET)에 올라야 합니다: %+v", rv)
	}
	firstDetected := rv.DetectedAt

	// 재발행 반복(제목만 수정)은 결과를 바꾸지 않음(멱등), 확인 기록의 처음 감지 시각 유지
	ev.Title = "인솔 evt-dc(수정)"
	e.update(ev)
	again := e.trips("evt-dc")
	if len(again) != len(after) || e.reviews()[appr.ID].DetectedAt != firstDetected {
		t.Fatalf("재발행 반복이 결과를 바꿨습니다: %d→%d", len(after), len(again))
	}

	// 원래 날짜로 되돌리면 승인된 칸은 중복 대기 없이 승인 건만, 확인 기록 해제
	ev.EventDate, ev.EndDate = "2026-11-16", "2026-11-16"
	e.update(ev)
	back := e.trips("evt-dc")
	assertNoDupStaging(t, back)
	if n := len(byStatus(back, protocol.StatusStaging)); n != len(before)-1 {
		t.Fatalf("되돌린 뒤 대기 건은 승인 칸을 뺀 %d건이어야 합니다: %d", len(before)-1, n)
	}
	for _, rq := range back {
		if rq.SourceDate != "2026-11-16" {
			t.Fatalf("되돌린 뒤 11-23 대기 건이 남았습니다: %+v", rq)
		}
	}
	if _, still := e.reviews()[appr.ID]; still {
		t.Fatalf("다시 대상이 된 승인 건의 확인 기록이 남았습니다")
	}

	// 하루 → 여러 날로 바꿔도 같은 발생분 중복 없음
	ev.EndDate = "2026-11-17"
	e.update(ev)
	multi := e.trips("evt-dc")
	assertNoDupStaging(t, multi)
	if got := byStatus(multi, protocol.StatusApproved); len(got) != 1 || got[0].ID != appr.ID {
		t.Fatalf("여러 날 변경 뒤에도 승인 건 1건이 유지돼야 합니다: %+v", got)
	}
}

// TestAutoTripRecurringPrefixIsolation은 반복 행사 evt-rp와 evt-rp-2처럼 ID 앞부분이 겹쳐도 한쪽 삭제·수정이
// 다른 발생분의 대기 건(새 형식·예전 ID 형식 모두)을 지우지 않는지 검증합니다(예전 접두어 비교 결함).
func TestAutoTripRecurringPrefixIsolation(t *testing.T) {
	e := newTripEnv(t)
	evA := e.tripEvent("evt-rp", "2026-11-16")
	evB := e.tripEvent("evt-rp-2", "2026-11-23")
	bTrips := e.trips("evt-rp-2")
	if len(bTrips) == 0 || len(e.trips("evt-rp")) == 0 {
		t.Fatalf("두 행사 모두 대기 건이 있어야 합니다")
	}
	// evt-rp-2의 예전 ID 형식(출처 기록 없음) 대기 건: 같은 발생분 1칸을 예전 형식으로 바꿔 둠
	legacy := bTrips[0]
	if err := e.store.DeleteRecord("timetable_requests", legacy.ID); err != nil {
		t.Fatal(err)
	}
	legacy.ID = "evt-trip-evt-rp-2-t02-" + legacy.TargetCell.ID
	legacy.AutoTripOrigin = nil
	legacy.PartnerAgreements, legacy.AgreementNote = map[string]bool{"t05": true}, "예전 기록 동의 메모"
	if err := e.store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatal(err)
	}

	// evt-rp 수정·삭제는 evt-rp-2 건을 건드리지 않음
	evA.Title = "인솔 evt-rp(수정)"
	e.update(evA)
	if err := e.cal.DeleteEvent(evA.ID, "정행사"); err != nil {
		t.Fatalf("행사 삭제 실패: %v", err)
	}
	if left := e.trips("evt-rp"); len(left) != 0 {
		t.Fatalf("삭제한 행사의 대기 건이 남았습니다: %+v", left)
	}
	gotB := e.trips("evt-rp-2", legacy.ID)
	if len(gotB) != len(bTrips) {
		t.Fatalf("evt-rp 삭제가 evt-rp-2 대기 건을 지웠습니다: %d→%d", len(bTrips), len(gotB))
	}

	// evt-rp-2 재발행: 예전 ID 건을 같은 발생분으로 인식해 중복을 만들지 않고 동의 기록 보존, 출처 기록 부여
	evB.Title = "인솔 evt-rp-2(수정)"
	e.update(evB)
	gotB = e.trips("evt-rp-2", legacy.ID)
	assertNoDupStaging(t, gotB)
	if len(gotB) != len(bTrips) {
		t.Fatalf("재발행 뒤 건수가 바뀌었습니다: %d→%d %+v", len(bTrips), len(gotB), gotB)
	}
	rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](e.store, "timetable_requests", legacy.ID)
	if rec == nil || rec.AgreementNote != "예전 기록 동의 메모" || !rec.PartnerAgreements["t05"] ||
		rec.AutoTripOrigin == nil || rec.AutoTripOrigin.SourceID != "evt-rp-2" || !strings.Contains(rec.Reason, "(수정)") {
		t.Fatalf("예전 ID 대기 건은 동의 기록을 보존한 채 갱신돼야 합니다: %+v", rec)
	}
}

// TestAutoTripTitleEditKeepsRejectedAndAgreements는 행사 제목만 고쳐 재발행해도 반려 건이 대기로 되살아나지 않고
// 반려 사유가 보존되며, 대기 건의 동의 기록·ID·등록 시각이 유지되는지 검증합니다.
func TestAutoTripTitleEditKeepsRejectedAndAgreements(t *testing.T) {
	e := newTripEnv(t)
	ev := e.tripEvent("evt-rj", "2026-11-16")
	list := e.trips("evt-rj")
	if len(list) < 2 {
		t.Fatalf("검증에는 대기 2건 이상이 필요합니다")
	}
	rej, err := e.tt.CommitRequest(list[0].ID, "일과계", false, "이미 다른 교사가 대강 예정")
	if err != nil || rej.Status != protocol.StatusRejected {
		t.Fatalf("반려 실패: %v", err)
	}
	agreed := list[1]
	agreed.PartnerAgreements, agreed.AgreementNote = map[string]bool{"t05": true}, "사전 합의 메모"
	if err := e.store.SaveRecord("timetable_requests", agreed.ID, agreed); err != nil {
		t.Fatal(err)
	}

	ev.Title = "인솔 evt-rj(장소 변경)"
	e.update(ev)
	after := e.trips("evt-rj")
	assertNoDupStaging(t, after)
	if len(after) != len(list) {
		t.Fatalf("제목 수정이 건수를 바꿨습니다: %d→%d", len(list), len(after))
	}
	for _, rq := range after {
		switch rq.ID {
		case rej.ID:
			if rq.Status != protocol.StatusRejected || rq.RejectReason != "이미 다른 교사가 대강 예정" || rq.ReviewedBy != "일과계" {
				t.Fatalf("반려 건이 되살아나거나 기록이 지워졌습니다: %+v", rq)
			}
		case agreed.ID:
			if rq.AgreementNote != "사전 합의 메모" || !rq.PartnerAgreements["t05"] || rq.CreatedAt != agreed.CreatedAt ||
				!strings.Contains(rq.Reason, "장소 변경") {
				t.Fatalf("대기 건의 동의 기록·등록 시각이 보존되지 않았습니다: %+v", rq)
			}
		}
	}
}

// TestAutoTripOutOfOrderEventKeepsLatest는 늦게 도착한 옛 행사 이벤트(옛 날짜 자료)가 최신 결과를 덮지 않고,
// 아직 있는 행사의 옛 삭제 이벤트가 대기 건을 지우지 않는지 검증합니다(원하는 항목을 트랜잭션 안에서 현재 행사로 계산).
func TestAutoTripOutOfOrderEventKeepsLatest(t *testing.T) {
	e := newTripEnv(t)
	ev := e.tripEvent("evt-oo", "2026-11-16")
	stale := ev
	stale.Status = protocol.StatusApproved
	ev.EventDate, ev.EndDate = "2026-11-23", "2026-11-23"
	e.update(ev)
	latest := e.trips("evt-oo")

	e.bus.Publish(protocol.DomainEvent{Type: protocol.EventSchoolEventPublished, Payload: stale})
	e.bus.Publish(protocol.DomainEvent{Type: protocol.EventSchoolEventDeleted, Payload: stale})
	got := e.trips("evt-oo")
	if len(got) != len(latest) || len(got) == 0 {
		t.Fatalf("옛 이벤트가 최신 결과를 바꿨습니다: %d→%d", len(latest), len(got))
	}
	for _, rq := range got {
		if rq.SourceDate != "2026-11-23" || rq.Status != protocol.StatusStaging {
			t.Fatalf("옛 날짜 이벤트가 최신 대기 건을 덮었습니다: %+v", rq)
		}
	}
}
