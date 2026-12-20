package modules_test

import (
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestRequestEventSlotLabel은 실시간 알림이 보강(MAKEUP_CLASS: 빈 교시·수업 대체·일정 재편성)을 실제 보강 칸의
// 날짜·학급·교시·과목으로 표시하고(예전에는 빈 원수업 칸 때문에 '반 0교시'), 일과계 즉시 반영·반려·철회 알림도 같은 칸을 쓰며,
// 대강·교환 알림 문구와 알림 대상(관련 교사만)은 예전 그대로인지 확인합니다.
func TestRequestEventSlotLabel(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-ev-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-ev-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-ev-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-ev-eng", Name: "윤영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	oth := protocol.Teacher{ID: "t-ev-oth", Name: "관련없음", Subject: "음악", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng, oth} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-ev-1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-ev-2", DayOfWeek: 1, Period: 2, ClassName: "9-1", Grade: 9, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-ev-3", DayOfWeek: 1, Period: 3, ClassName: "9-1", Grade: 9, Subject: "영어", TeacherID: eng.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	mon := futureMonday(2)

	var mu sync.Mutex
	var events []protocol.DomainEvent
	for _, typ := range []protocol.EventType{protocol.EventTimetableRequested, protocol.EventTimetableApproved, protocol.EventTimetableRejected} {
		bus.Subscribe(typ, func(e protocol.DomainEvent) {
			mu.Lock()
			events = append(events, e)
			mu.Unlock()
		})
	}
	// take는 지금까지 쌓인 알림을 돌려주고 비웁니다(구독 처리기는 Publish 안에서 동기 호출됨).
	take := func() []protocol.DomainEvent {
		mu.Lock()
		defer mu.Unlock()
		out := events
		events = nil
		return out
	}
	only := func(evs []protocol.DomainEvent, typ protocol.EventType) protocol.DomainEvent {
		t.Helper()
		var found []protocol.DomainEvent
		for _, e := range evs {
			if e.Type == typ {
				found = append(found, e)
			}
		}
		if len(found) != 1 {
			t.Fatalf("%s 알림은 1건이어야 합니다: %+v", typ, evs)
		}
		return found[0]
	}
	noZeroSlot := func(evs []protocol.DomainEvent) {
		t.Helper()
		for _, e := range evs {
			if strings.Contains(e.Title+e.Message, "반 0교시") || strings.Contains(e.Title+e.Message, " 반 ") {
				t.Fatalf("알림에 빈 학급·0교시가 나오면 안 됩니다: %q / %q", e.Title, e.Message)
			}
			if slices.Contains(e.TargetIDs, oth.ID) {
				t.Fatalf("관련 없는 교사에게 알림이 가면 안 됩니다: %+v", e.TargetIDs)
			}
		}
	}
	blank := func(period int, reason string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			RequestType: "MAKEUP_CLASS", TargetDate: mon, RequesterID: mth.ID, RequesterName: mth.Name, Reason: reason,
			TargetCell: protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: period, Subject: "수학", TeacherID: mth.ID},
		}
	}

	// 1. 빈 교시 보강 신청(원수업 칸 없음, 현장 보고: 7교시 빈 교시 보강이 '반 0교시'로 표시됨): 실제 날짜·학급·교시·과목·방식으로 표시, 반려 알림도 같은 칸
	a, err := svc.SubmitRequestAs(blank(7, "시수 확보"), false)
	if err != nil {
		t.Fatalf("빈 교시 보강 신청 실패: %v", err)
	}
	evs := take()
	noZeroSlot(evs)
	if got, want := only(evs, protocol.EventTimetableRequested).Message, fmt.Sprintf("%s 9-1반 7교시 수학 [빈 교시 보강] (시수 확보)", mon); got != want {
		t.Fatalf("빈 교시 보강 신청 알림 = %q, 기대 %q", got, want)
	}
	if !slices.Contains(only(evs, protocol.EventTimetableRequested).TargetIDs, mth.ID) {
		t.Fatalf("신청자(보강 교사)는 알림 대상이어야 합니다: %+v", evs)
	}
	if _, err := svc.CommitRequest(a.ID, "이수업", false, "일정 조정"); err != nil {
		t.Fatalf("보강 반려 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	if got := only(evs, protocol.EventTimetableRejected).Message; got != "9-1반 7교시 요청이 반려되었습니다. (사유: 일정 조정)" {
		t.Fatalf("보강 반려 알림 = %q", got)
	}

	// 2. 일과계 즉시 반영(신청+승인 한 트랜잭션): 신청 등록·승인 알림 모두 실제 보강 칸
	b, err := svc.SubmitAndApproveRequest(blank(7, "즉시 반영"), timetable.AutoApproveInput{ReviewerID: "t02", ReviewerName: "이수업", ForceApprove: true, ForceApproveReason: "테스트"})
	if err != nil || b.Status != protocol.StatusApproved {
		t.Fatalf("빈 교시 보강 즉시 반영 실패: %+v, err=%v", b, err)
	}
	evs = take()
	noZeroSlot(evs)
	if got, want := only(evs, protocol.EventTimetableRequested).Message, fmt.Sprintf("%s 9-1반 7교시 수학 [빈 교시 보강] (즉시 반영)", mon); got != want {
		t.Fatalf("즉시 반영 신청 알림 = %q, 기대 %q", got, want)
	}
	if ap := only(evs, protocol.EventTimetableApproved); ap.Title != "[9-1반 7교시] 보강 확정 반영" || !strings.Contains(ap.Message, mon) {
		t.Fatalf("즉시 반영 승인 알림 = %q / %q", ap.Title, ap.Message)
	}

	// 3. 보강 일정 재편성 신청: 새 칸(8교시)과 기존 보강 날짜·교시를 표시, 철회 알림도 새 칸
	rs := blank(8, "")
	rs.ReschedulesMakeupID = b.ID
	r, err := svc.SubmitRequest(rs)
	if err != nil {
		t.Fatalf("보강 일정 재편성 신청 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	if got, want := only(evs, protocol.EventTimetableRequested).Message, fmt.Sprintf("%s 9-1반 8교시 수학 [보강 일정 재편성 · 빈 교시 보강 · 기존 %s 7교시]", mon, mon); got != want {
		t.Fatalf("재편성 신청 알림 = %q, 기대 %q", got, want)
	}
	if _, err := svc.CancelRequest(r.ID, mth.ID, mth.Name, false); err != nil {
		t.Fatalf("재편성 신청 철회 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	if got, want := only(evs, protocol.EventTimetableRejected).Message, fmt.Sprintf("%s 9-1반 8교시 (수학) 신청이 취소되었습니다.", mon); got != want {
		t.Fatalf("재편성 철회 알림 = %q, 기대 %q", got, want)
	}

	// 4. 수업 대체 보강 신청: 실제 칸(2교시)과 원과목→보강과목, 내어주는 교사도 알림 대상
	_, err = svc.SubmitRequest(protocol.TimetableChangeRequest{
		RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: mon,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1],
		TargetCell: protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "진도",
	})
	if err != nil {
		t.Fatalf("수업 대체 보강 신청 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	rq := only(evs, protocol.EventTimetableRequested)
	if want := fmt.Sprintf("%s 9-1반 2교시 과학→수학 [수업 대체 보강] (진도)", mon); rq.Message != want {
		t.Fatalf("수업 대체 보강 신청 알림 = %q, 기대 %q", rq.Message, want)
	}
	if !slices.Contains(rq.TargetIDs, sci.ID) {
		t.Fatalf("내어주는 교사는 알림 대상이어야 합니다: %+v", rq.TargetIDs)
	}
	// 내어주는 교사 동의 알림도 실제 보강 칸
	if _, err := svc.AgreeRequest(rq.Payload.(protocol.TimetableChangeRequest).ID, sci.ID, sci.Name, true, "", false); err != nil {
		t.Fatalf("내어주는 교사 동의 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	if got := only(evs, protocol.EventTimetableRequested).Message; !strings.HasPrefix(got, "9-1반 2교시 (") {
		t.Fatalf("수업 대체 보강 동의 알림 = %q", got)
	}

	// 6. 내어주는 교사 미동의 수업 대체 보강의 예외 확정: 감사 기록 제목도 실제 보강 칸
	fsaved, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: mon,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: eng.ID, PartnerName: eng.Name, SourceCell: base[2],
		TargetCell: protocol.TimetableCell{ClassName: "9-1", Grade: 9, Period: 3, Subject: "수학", TeacherID: mth.ID}, Reason: "진도",
	})
	if err != nil {
		t.Fatalf("미동의 수업 대체 보강 신청 실패: %v", err)
	}
	take()
	fok, err := svc.CommitRequestFull(fsaved.ID, "t02", "이수업", true, "", true, "구두 확인", nil,
		&protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "영어 여유 확인"})
	if err != nil || !fok.ForceApproved {
		t.Fatalf("미동의 예외 확정 승인 실패(예외 확정이어야 함): %+v, err=%v", fok, err)
	}
	evs = take()
	noZeroSlot(evs)
	if ap := only(evs, protocol.EventTimetableApproved); ap.Title != "[9-1반 3교시] 수업 대체 보강 확정 반영" {
		t.Fatalf("수업 대체 보강 승인 알림 = %q", ap.Title)
	}
	logs, err := store.ListAuditLogs(200)
	if err != nil {
		t.Fatalf("감사 기록 조회 실패: %v", err)
	}
	foundAudit := false
	for _, l := range logs {
		if strings.HasPrefix(l.Title, "[예외 확정]") && strings.Contains(l.Message, fsaved.ID) {
			foundAudit = true
			if l.Title != "[예외 확정] 9-1반 3교시 미동의 수업 변경 반영" {
				t.Fatalf("예외 확정 감사 제목 = %q", l.Title)
			}
		}
	}
	if !foundAudit {
		t.Fatalf("예외 확정 감사 기록이 없습니다: %+v", logs)
	}

	// 7. 대강·교환 알림 문구는 예전 그대로(원수업 칸)
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: mon,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: eng.ID, PartnerName: eng.Name, SourceCell: base[0], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	if got, want := only(evs, protocol.EventTimetableRequested).Message, fmt.Sprintf("%s 9-1반 1교시 (연수)", mon); got != want {
		t.Fatalf("대강 신청 알림 = %q, 기대 %q", got, want)
	}
	if _, err := svc.CommitRequest(sub.ID, "이수업", false, "중복"); err != nil {
		t.Fatalf("대강 반려 실패: %v", err)
	}
	if got := only(take(), protocol.EventTimetableRejected).Message; got != "9-1반 1교시 요청이 반려되었습니다. (사유: 중복)" {
		t.Fatalf("대강 반려 알림 = %q", got)
	}
	_, err = svc.SubmitRequest(protocol.TimetableChangeRequest{
		RequestType: "SWAP", Scope: "DATE_ONLY", SourceDate: mon, TargetDate: mon,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: eng.ID, PartnerName: eng.Name, Reason: "교환",
		SourceCell: base[0], TargetCell: base[2],
	})
	if err != nil {
		t.Fatalf("교환 신청 실패: %v", err)
	}
	evs = take()
	noZeroSlot(evs)
	if got, want := only(evs, protocol.EventTimetableRequested).Message, fmt.Sprintf("%s 9-1반 1교시 (교환)", mon); got != want {
		t.Fatalf("교환 신청 알림 = %q, 기대 %q", got, want)
	}
}
