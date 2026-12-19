package modules_test

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestMakeupRescheduleReview는 보강 일정 재편성 독립 검토에서 나온 서버 문제의 회귀 테스트입니다.
//  1. 동시 신청에도 서버가 정한 요청 ID가 겹치지 않고, 기존 ID를 지정한 신청은 덮어쓰지 않고 거부합니다.
//  2. 일반 교사 재편성(빈 교시 포함)은 보낸 동의 값을 무시하고 기존·새 보강 교사(협력 교사 포함) 전원의 동의를 받아야 승인됩니다.
//  3. 인정된 대강에 유지(KEEP)된 연결 보강을 여러 번 이어서 재편성해도 유지 결정이 승계됩니다.
//  4. 같은 칸에서 교사만 바꾼 수업 대체형 재편성은 원수업 복원 안내를 하지 않고, 빈 교시 협력 교사에게도 알립니다.
func TestMakeupRescheduleReview(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-rv-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-rv-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-rv-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-rv-eng", Name: "윤영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-rv-1", DayOfWeek: 1, Period: 1, ClassName: "8-1", Grade: 8, Subject: "수학", TeacherID: mth.ID},
		{ID: "c-rv-2", DayOfWeek: 1, Period: 2, ClassName: "8-1", Grade: 8, Subject: "과학", TeacherID: sci.ID},
		{ID: "c-rv-3", DayOfWeek: 1, Period: 1, ClassName: "8-2", Grade: 8, Subject: "수학", TeacherID: mth.ID},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	future := futureMonday(3)
	var events []protocol.DomainEvent
	var evMu sync.Mutex
	bus.Subscribe(protocol.EventMakeupRescheduled, func(e protocol.DomainEvent) {
		evMu.Lock()
		events = append(events, e)
		evMu.Unlock()
	})
	lastEvent := func() protocol.DomainEvent {
		t.Helper()
		evMu.Lock()
		defer evMu.Unlock()
		if len(events) == 0 {
			t.Fatalf("재편성 알림이 없습니다")
		}
		return events[len(events)-1]
	}
	load := func(id string) protocol.TimetableChangeRequest {
		t.Helper()
		rq, err := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if err != nil || rq == nil {
			t.Fatalf("요청(%s) 조회 실패: %v", id, err)
		}
		return *rq
	}
	save := func(rq protocol.TimetableChangeRequest) {
		t.Helper()
		rq.Status, rq.Scope, rq.CommittedAt = protocol.StatusApproved, "DATE_ONLY", "2026-01-01 09:00:00"
		if err := store.SaveRecord("timetable_requests", rq.ID, rq); err != nil {
			t.Fatalf("보강 저장 실패: %v", err)
		}
	}
	cls := "8-1" // 3번(인정 대강 연결)은 다른 학급의 연결 없는 보충과 섞이지 않게 8-2를 씁니다
	blank := func(id, orig string, period int, subj, tid, co string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", TargetDate: future, RequesterID: tid, RequesterName: "보강교사", Reason: "보강",
			ReschedulesMakeupID: orig,
			TargetCell:          protocol.TimetableCell{ClassName: cls, Grade: 8, Period: period, Subject: subj, TeacherID: tid, CoTeacherID: co},
		}
	}

	// 1. 동시 신청 ID 충돌 방지 + 기존 ID 덮어쓰기 거부
	const n = 16
	ids := make([]string, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			saved, err := svc.SubmitRequestAs(protocol.TimetableChangeRequest{
				ID: "req-rv-forged", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: future,
				RequesterID: mth.ID, RequesterName: mth.Name, SourceCell: base[0], Reason: "연수",
			}, false)
			if err != nil {
				t.Errorf("동시 신청 실패: %v", err)
				return
			}
			ids[i] = saved.ID
		}(i)
	}
	wg.Wait()
	uniq := map[string]bool{}
	for _, id := range ids {
		if id == "" || id == "req-rv-forged" || !strings.HasPrefix(id, "treq-") || uniq[id] {
			t.Fatalf("동시 신청 ID는 서버가 정한 서로 다른 값이어야 합니다: %v", ids)
		}
		uniq[id] = true
	}
	if _, err := svc.SubmitRequestAs(protocol.TimetableChangeRequest{ID: ids[0], RequestType: "SUBSTITUTE", TargetDate: future,
		RequesterID: kor.ID, SourceCell: base[0], Reason: "덮어쓰기"}, true); !errors.Is(err, timetable.ErrRequestIDConflict) {
		t.Fatalf("기존 ID 신청은 ErrRequestIDConflict여야 합니다: %v", err)
	}
	if load(ids[0]).RequesterID != mth.ID {
		t.Fatalf("기존 신청이 덮어써졌습니다")
	}

	// 2. 일반 교사 빈 교시 재편성: 동의 위조 초기화, 기존 협력 교사·새 보강 교사(협력 포함) 전원 동의 필요
	save(blank("req-rv-x", "", 6, "수학", mth.ID, sci.ID))
	forged := blank("", "req-rv-x", 7, "수학", kor.ID, eng.ID)
	forged.RequesterID, forged.RequesterName = mth.ID, mth.Name
	forged.PartnerAgreed, forged.PartnerAgreedAt = true, "2026-01-01 09:00:00"
	forged.PartnerAgreements = map[string]bool{kor.ID: true, eng.ID: true, sci.ID: true}
	rx, err := svc.SubmitRequestAs(forged, false)
	if err != nil {
		t.Fatalf("빈 교시 재편성 신청 실패: %v", err)
	}
	parts := timetable.CollectParticipantTeacherIDs(rx)
	for _, id := range []string{kor.ID, eng.ID, sci.ID} {
		if !slices.Contains(parts, id) || rx.PartnerAgreements[id] {
			t.Fatalf("교사 %s는 미동의 상태의 동의 대상이어야 합니다: 참여 %v, 동의 %v", id, parts, rx.PartnerAgreements)
		}
	}
	if rx.PartnerAgreed || slices.Contains(parts, mth.ID) {
		t.Fatalf("위조한 동의 값은 무시되고 신청자는 동의 대상이 아니어야 합니다: %+v", rx)
	}
	for _, who := range []protocol.Teacher{kor, eng} {
		if _, err := svc.CommitRequestWithOptions(rx.ID, "t02", "이수업", true, "", false, ""); err == nil {
			t.Fatalf("동의가 다 모이기 전 승인은 거부되어야 합니다(%s 동의 전)", who.Name)
		}
		if _, err := svc.AgreeRequest(rx.ID, who.ID, who.Name, true, "", false); err != nil {
			t.Fatalf("%s 동의 실패: %v", who.Name, err)
		}
	}
	if load("req-rv-x").Status != protocol.StatusApproved {
		t.Fatalf("승인 실패 동안 기존 보강은 그대로여야 합니다")
	}
	if _, err := svc.AgreeRequest(rx.ID, sci.ID, sci.Name, true, "", false); err != nil {
		t.Fatalf("기존 협력 교사 동의 실패: %v", err)
	}
	if ok, err := svc.CommitRequestWithOptions(rx.ID, "t02", "이수업", true, "", false, ""); err != nil || ok.ForceApproved {
		t.Fatalf("전원 동의한 재편성은 예외 없이 승인되어야 합니다: %+v, err=%v", ok, err)
	}
	if ev := lastEvent(); !slices.Contains(ev.TargetIDs, sci.ID) || !slices.Contains(ev.TargetIDs, eng.ID) {
		t.Fatalf("빈 교시 기존·새 협력 교사에게도 재편성을 알려야 합니다: %v", ev.TargetIDs)
	}
	// 일반 교사 단독(기존·새 보강 교사 = 신청자) 빈 교시 재편성은 동의 대상이 없어 바로 승인 대기 완료
	save(blank("req-rv-solo", "", 5, "수학", mth.ID, ""))
	solo := blank("", "req-rv-solo", 4, "수학", mth.ID, "")
	if rs, err := svc.SubmitRequestAs(solo, false); err != nil || !rs.PartnerAgreed || len(timetable.CollectParticipantTeacherIDs(rs)) != 0 {
		t.Fatalf("신청자 단독 재편성은 동의 대상이 없어야 합니다: %+v, err=%v", rs, err)
	}

	// 3. 인정된 대강에 유지(KEEP)된 연결 보강을 두 번 이어서 재편성
	cls = "8-2"
	sub, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
		ID: "req-rv-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: future,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[2], Reason: "연수",
	})
	if err != nil {
		t.Fatalf("대강 신청 실패: %v", err)
	}
	if ok, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "구두 합의"); err != nil || ok.CreditDecision.Credited {
		t.Fatalf("타교과 미인정 대강 승인 실패: %+v, err=%v", ok, err)
	}
	keepA := blank("req-rv-a", "", 8, "수학", mth.ID, "")
	keepA.LinkedSubstitutionID = sub.ID
	save(keepA)
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(sub.ID, "t02", "이수업", protocol.SubstitutionCreditChangeInput{
		SubstitutionCreditInput: protocol.SubstitutionCreditInput{Mode: protocol.SubstitutionCreditCredit, Reason: "실제 수업 진행 확인"},
		MakeupActions:           map[string]string{"req-rv-a": protocol.MakeupLinkActionKeep},
	}); err != nil {
		t.Fatalf("대강 인정 변경(보강 유지) 실패: %v", err)
	}
	prev := "req-rv-a"
	for i, period := range []int{9, 10} {
		rq := blank("", prev, period, "수학", mth.ID, "")
		next, err := svc.SubmitRequestAs(rq, false)
		if err != nil || next.LinkedSubstitutionID != sub.ID {
			t.Fatalf("%d번째 유지 보강 재편성 신청 실패: %+v, err=%v", i+1, next, err)
		}
		ok, err := svc.CommitRequestWithOptions(next.ID, "t02", "이수업", true, "", false, "")
		if err != nil || ok.Status != protocol.StatusApproved {
			t.Fatalf("%d번째 유지 보강 재편성 승인 실패: %+v, err=%v", i+1, ok, err)
		}
		h := ok.MakeupLinkHistory
		if len(h) == 0 || h[len(h)-1].Action != protocol.MakeupLinkActionKeep || h[len(h)-1].Origin != protocol.MakeupLinkOriginReschedule ||
			h[len(h)-1].InheritedFromID != prev || h[len(h)-1].SubstitutionID != sub.ID {
			t.Fatalf("%d번째 재편성 보강은 유지 결정을 승계해야 합니다: %+v", i+1, h)
		}
		if load(prev).Status != protocol.StatusCancelled {
			t.Fatalf("대체된 보강(%s)은 취소되어야 합니다", prev)
		}
		prev = ok.ID
	}
	// 유지 결정이 없는(새) 보강을 같은 인정 대강에 연결하는 것은 여전히 거부
	fresh := blank("", "", 11, "수학", mth.ID, "")
	fresh.LinkedSubstitutionID = sub.ID
	if _, err := svc.SubmitRequestAs(fresh, true); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("인정된 대강에 새 보강 연결은 거부되어야 합니다: %v", err)
	}

	// 4. 같은 칸에서 교사만 바꾼 수업 대체형 재편성: 원수업 복원 안내 없음
	save(protocol.TimetableChangeRequest{
		ID: "req-rv-r", RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future,
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: base[1], SourceDate: future,
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 2, Subject: "수학", TeacherID: mth.ID}, Reason: "수학 시수",
	})
	same, err := svc.SubmitRequestAs(protocol.TimetableChangeRequest{
		RequestType: "MAKEUP_CLASS", MakeupMode: protocol.MakeupModeReplaceLesson, TargetDate: future, ReschedulesMakeupID: "req-rv-r",
		RequesterID: mth.ID, RequesterName: mth.Name, PartnerAgreed: true, Reason: "담당 교사 변경",
		TargetCell: protocol.TimetableCell{ClassName: "8-1", Grade: 8, Period: 2, Subject: "수학", TeacherID: kor.ID},
	}, true)
	if err != nil {
		t.Fatalf("같은 칸 교사 변경 재편성 신청 실패: %v", err)
	}
	surplus := &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "과학 여유 확인"}
	if _, err := svc.CommitRequestFull(same.ID, "t02", "이수업", true, "", false, "", nil, surplus); err != nil {
		t.Fatalf("같은 칸 교사 변경 재편성 승인 실패: %v", err)
	}
	ev := lastEvent()
	if strings.Contains(ev.Message, "원래대로") || !strings.Contains(ev.Message, "담당 교사") {
		t.Fatalf("같은 칸을 다시 대체하면 원수업 복원 안내를 하면 안 됩니다: %s", ev.Message)
	}
	for _, id := range []string{mth.ID, kor.ID, sci.ID} {
		if !slices.Contains(ev.TargetIDs, id) {
			t.Fatalf("기존·새 보강 교사와 내어주는 교사에게 알려야 합니다: %v", ev.TargetIDs)
		}
	}
}
