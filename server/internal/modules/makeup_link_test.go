package modules_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestMakeupLinkOnCreditRaise는 시수 미인정 대강에 보강을 연결하고, 그 대강을 인정으로 바꿀 때
// 실시 전 보강의 유지·취소 선택, 실시한 보강의 기록 유지, 취소 알림, 원장의 예정·실시 구분과 기존 자료 보존을 검증합니다.
func TestMakeupLinkOnCreditRaise(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)

	kor := protocol.Teacher{ID: "t-ml-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-ml-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	kor2 := protocol.Teacher{ID: "t-ml-kor2", Name: "보국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci, kor2} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	classes := []string{"3-1", "3-2", "3-3", "3-4", "3-5"}
	for i, cls := range classes {
		c := protocol.TimetableCell{ID: "c-ml-" + cls, DayOfWeek: 2, Period: i + 1, ClassName: cls, Grade: 3, Subject: "국어", TeacherID: kor.ID}
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	day := func(offset int) string { return time.Now().AddDate(0, 0, offset).Format("2006-01-02") }
	cellOf := func(cls string) protocol.TimetableCell {
		rec, _ := database.LoadRecord[protocol.TimetableCell](store, "timetable_cells", "c-ml-"+cls)
		return *rec
	}
	approveDiff := func(id, cls string) protocol.TimetableChangeRequest {
		t.Helper()
		rq, err := svc.SubmitRequest(protocol.TimetableChangeRequest{
			ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: weekdayOnOrBefore(time.Now().AddDate(0, 0, -20), time.Tuesday), // 원수업(화) 요일
			RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: cellOf(cls), Reason: "연수",
		})
		if err != nil {
			t.Fatalf("대강 신청 실패: %v", err)
		}
		ok, err := svc.CommitRequestWithOptions(rq.ID, "t02", "이수업", true, "", true, "구두 합의")
		if err != nil || ok.CreditDecision == nil || ok.CreditDecision.Credited {
			t.Fatalf("타교과 대강 미인정 승인 실패: %+v, err=%v", ok, err)
		}
		return *ok
	}
	makeup := func(id, cls, subID, date string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", TargetDate: date, RequesterID: kor2.ID, RequesterName: kor2.Name,
			TargetCell:           protocol.TimetableCell{ClassName: cls, Grade: 3, Subject: "국어", TeacherID: kor2.ID, Period: 7},
			LinkedSubstitutionID: subID, Reason: "결손 보강",
		}
	}
	submitApprove := func(mk protocol.TimetableChangeRequest) {
		t.Helper()
		if _, err := svc.SubmitRequest(mk); err != nil {
			t.Fatalf("보강 신청 실패(%s): %v", mk.ID, err)
		}
		if _, err := svc.CommitRequestWithOptions(mk.ID, "t02", "이수업", true, "", false, ""); err != nil {
			t.Fatalf("보강 승인 실패(%s): %v", mk.ID, err)
		}
	}
	load := func(id string) protocol.TimetableChangeRequest {
		rec, err := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if err != nil || rec == nil {
			t.Fatalf("요청(%s)이 보존되어야 합니다: %v", id, err)
		}
		return *rec
	}
	toCredit := func(actions map[string]string) protocol.SubstitutionCreditChangeInput {
		return protocol.SubstitutionCreditChangeInput{
			SubstitutionCreditInput: protocol.SubstitutionCreditInput{Mode: protocol.SubstitutionCreditCredit, Reason: "학습지 자율학습 인정"},
			MakeupActions:           actions,
		}
	}
	var cancelNotices []protocol.DomainEvent
	bus.Subscribe(protocol.EventTimetableRejected, func(evt protocol.DomainEvent) {
		if strings.HasPrefix(evt.Title, "[보강 취소]") {
			cancelNotices = append(cancelNotices, evt)
		}
	})

	subA := approveDiff("req-ml-a", "3-1") // 실시 전 보강 → 유지
	subB := approveDiff("req-ml-b", "3-2") // 실시 전 보강 → 취소
	subC := approveDiff("req-ml-c", "3-3") // 이미 실시한 보강 → 기록 유지
	subD := approveDiff("req-ml-d", "3-4") // 대기 중 보강 → 유지 후 승인

	// 1. 연결 검증: 없는 대강·학급 불일치는 거부
	if _, err := svc.SubmitRequest(makeup("req-ml-bad1", "3-1", "req-none", day(5))); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("없는 대강 연결은 거부되어야 합니다: %v", err)
	}
	if _, err := svc.SubmitRequest(makeup("req-ml-bad2", "3-5", subA.ID, day(5))); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("학급이 다른 보강 연결은 거부되어야 합니다: %v", err)
	}
	submitApprove(makeup("req-ml-mk-a", "3-1", subA.ID, day(7)))
	if _, err := svc.SubmitRequest(makeup("req-ml-dup", "3-1", subA.ID, day(8))); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("한 대강에 연결 보강을 중복 신청하면 거부되어야 합니다: %v", err)
	}
	submitApprove(makeup("req-ml-mk-b", "3-2", subB.ID, day(7)))
	submitApprove(makeup("req-ml-mk-c", "3-3", subC.ID, day(-3)))
	if _, err := svc.SubmitRequest(makeup("req-ml-mk-d", "3-4", subD.ID, day(9))); err != nil {
		t.Fatalf("대기 보강 신청 실패: %v", err)
	}

	// 2. 조회: 연결 보강과 결정 필요 여부, 연결된 보강은 추정 후보(차단 사유)가 아님
	v, err := svc.GetSubstitutionCredit(subA.ID, "t02", true)
	if err != nil || len(v.LinkedMakeups) != 1 || !v.MakeupDecisionRequired || v.CreditRaiseBlocked || len(v.RelatedMakeupIDs) != 0 {
		t.Fatalf("연결 보강 조회가 올바르지 않습니다: %+v, err=%v", v, err)
	}
	if lm := v.LinkedMakeups[0]; lm.Executed || len(lm.AllowedActions) != 2 {
		t.Fatalf("실시 전 보강은 유지·취소를 고를 수 있어야 합니다: %+v", lm)
	}
	if vc, _ := svc.GetSubstitutionCredit(subC.ID, "t02", true); vc.MakeupDecisionRequired || !vc.LinkedMakeups[0].Executed || len(vc.LinkedMakeups[0].AllowedActions) != 1 {
		t.Fatalf("실시한 보강은 유지만 가능해야 합니다: %+v", vc)
	}
	rep, _ := svc.CalculateSemesterLedger()
	if d := findDebt(rep, "debt-diffsub-"+subA.ID); d == nil || len(d.LinkedMakeupIDs) != 1 || d.LinkedMakeupIDs[0] != "req-ml-mk-a" {
		t.Fatalf("원장 결손 항목에 연결 보강이 표시되어야 합니다: %+v", d)
	}
	if rep.Summary["makeupPlannedCount"] < 2 || rep.Summary["makeupDoneCount"] < 1 {
		t.Fatalf("원장 요약에 보강 예정·실시 구분이 있어야 합니다: %+v", rep.Summary)
	}

	// 3. 결정 없이 인정 변경은 거부, 아무것도 저장되지 않음
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(subA.ID, "t02", "이수업", toCredit(nil)); !errors.Is(err, timetable.ErrMakeupDecisionRequired) {
		t.Fatalf("실시 전 연결 보강 결정 없이는 거부되어야 합니다: %v", err)
	}
	if got := load(subA.ID); got.SameSubjectSub != nil || len(got.CreditHistory) != 1 {
		t.Fatalf("거부된 변경이 저장되면 안 됩니다: %+v", got)
	}
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(subA.ID, "t02", "이수업", toCredit(map[string]string{"req-ml-mk-b": "KEEP"})); err == nil {
		t.Fatal("다른 대강의 보강을 처리 대상으로 넘기면 거부되어야 합니다")
	}
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(subC.ID, "t02", "이수업", toCredit(map[string]string{"req-ml-mk-c": "CANCEL"})); err == nil {
		t.Fatal("이미 실시한 보강은 취소할 수 없어야 합니다")
	}
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(subB.ID, "t02", "이수업", protocol.SubstitutionCreditChangeInput{
		SubstitutionCreditInput: protocol.SubstitutionCreditInput{Mode: "NO_CREDIT", Reason: "미인정 확정"},
		MakeupActions:           map[string]string{"req-ml-mk-b": "CANCEL"},
	}); err == nil {
		t.Fatal("인정으로 바꾸지 않을 때 보강 처리를 넘기면 거부되어야 합니다")
	}

	// 4. 유지: 대강은 인정, 보강은 승인 상태 그대로 추가 시수(예정)로 집계
	updated, res, err := svc.ChangeSubstitutionCreditWithMakeups(subA.ID, "t02", "이수업", toCredit(map[string]string{"req-ml-mk-a": "keep"}))
	if err != nil || updated.SameSubjectSub == nil || !*updated.SameSubjectSub || len(res.KeptMakeupIDs) != 1 || len(res.CancelledMakeupIDs) != 0 {
		t.Fatalf("유지 처리 실패: %+v %+v, err=%v", updated, res, err)
	}
	if mk := load("req-ml-mk-a"); mk.Status != protocol.StatusApproved || len(mk.MakeupLinkHistory) != 1 ||
		mk.MakeupLinkHistory[0].Action != "KEEP" || mk.MakeupLinkHistory[0].Executed || mk.MakeupLinkHistory[0].DecidedBy != "이수업" {
		t.Fatalf("유지한 보강의 처리 이력이 남아야 합니다: %+v", mk)
	}

	// 5. 취소: 보강은 CANCELLED로 보존, 관련 교사에게 알림, 원장 추가 시수에서 빠짐
	_, res, err = svc.ChangeSubstitutionCreditWithMakeups(subB.ID, "t02", "이수업", toCredit(map[string]string{"req-ml-mk-b": "CANCEL"}))
	if err != nil || len(res.CancelledMakeupIDs) != 1 {
		t.Fatalf("취소 처리 실패: %+v, err=%v", res, err)
	}
	if mk := load("req-ml-mk-b"); mk.Status != protocol.StatusCancelled || mk.MakeupLinkHistory[0].PrevStatus != protocol.StatusApproved {
		t.Fatalf("취소한 보강은 삭제하지 않고 CANCELLED로 보존해야 합니다: %+v", mk)
	}
	if len(cancelNotices) != 1 || !containsID(cancelNotices[0].TargetIDs, kor2.ID) {
		t.Fatalf("취소 시 보강 관련 교사에게 알림이 가야 합니다: %+v", cancelNotices)
	}

	// 6. 실시한 보강: 입력 없이도 실시 기록 유지(KEEP, executed)
	_, res, err = svc.ChangeSubstitutionCreditWithMakeups(subC.ID, "t02", "이수업", toCredit(nil))
	if err != nil || len(res.KeptMakeupIDs) != 1 {
		t.Fatalf("실시한 보강 유지 실패: %+v, err=%v", res, err)
	}
	if mk := load("req-ml-mk-c"); mk.Status != protocol.StatusApproved || !mk.MakeupLinkHistory[0].Executed {
		t.Fatalf("실시한 보강은 실시 기록으로 유지되어야 합니다: %+v", mk)
	}

	// 7. 대기 보강 유지 → 이후 승인 가능(인정된 대강이라도 유지 처리된 보강은 승인 허용)
	if _, _, err := svc.ChangeSubstitutionCreditWithMakeups(subD.ID, "t02", "이수업", toCredit(map[string]string{"req-ml-mk-d": "KEEP"})); err != nil {
		t.Fatalf("대기 보강 유지 실패: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions("req-ml-mk-d", "t02", "이수업", true, "", false, ""); err != nil {
		t.Fatalf("유지 처리된 대기 보강은 승인할 수 있어야 합니다: %v", err)
	}
	if _, err := svc.SubmitRequest(makeup("req-ml-late", "3-1", subA.ID, day(10))); !errors.Is(err, timetable.ErrMakeupLinkInvalid) {
		t.Fatalf("이미 인정된 대강에는 새 보강을 연결할 수 없어야 합니다: %v", err)
	}

	// 8. 원장: 유지 보강은 추가 시수로 예정·실시 구분, 취소 보강은 집계 제외
	rep, _ = svc.CalculateSemesterLedger()
	rowOf := func(cls string) protocol.SemesterLedgerRow {
		for _, r := range rep.Rows {
			if r.ClassName == cls && r.Subject == "국어" {
				return r
			}
		}
		t.Fatalf("원장 행(%s)이 없습니다", cls)
		return protocol.SemesterLedgerRow{}
	}
	if r := rowOf("3-1"); r.ExtraMakeupPlannedHours != 1 || r.ExtraMakeupDoneHours != 0 || r.AddedHours != 1 || r.BlockedHours != 0 {
		t.Fatalf("유지 보강은 추가 시수(예정)로 집계되어야 합니다: %+v", r)
	}
	if r := rowOf("3-2"); r.AddedHours != 0 || r.ExtraMakeupPlannedHours != 0 || r.BlockedHours != 0 {
		t.Fatalf("취소 보강은 집계되지 않아야 합니다: %+v", r)
	}
	if r := rowOf("3-3"); r.ExtraMakeupDoneHours != 1 || r.AddedHours != 1 {
		t.Fatalf("실시한 보강은 추가 시수(실시)로 집계되어야 합니다: %+v", r)
	}
	if rep.Summary["linkedMakeupExtraPlannedCount"] != 2 || rep.Summary["linkedMakeupExtraDoneCount"] != 1 {
		t.Fatalf("원장 요약에 유지 보강의 예정·실시 건수가 있어야 합니다: %+v", rep.Summary)
	}

	// 9. 일반 교사에게는 처리 사유를 숨김
	list, _ := svc.ListRequests()
	timetable.RedactSubstitutionCredit(list, kor2.ID, false)
	for _, rq := range list {
		for _, h := range rq.MakeupLinkHistory {
			if h.Reason != "" {
				t.Fatalf("일반 교사에게 보강 처리 사유가 노출되면 안 됩니다: %+v", rq)
			}
		}
	}
}

// TestMakeupLinkOnPolicyApply는 학교 설정(타교과 인정) 소급 적용으로 미인정 대강이 인정될 때도
// 연결 보강의 유지·취소를 함께 정해야 하는지 검증합니다.
func TestMakeupLinkOnPolicyApply(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-mp-kor", Name: "가국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-mp-sci", Name: "나과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci} {
		protocol.PopulateTeacherDefaults(&tc)
		_ = store.SaveRecord("teachers", tc.ID, tc)
	}
	cell := protocol.TimetableCell{ID: "c-mp-1", DayOfWeek: 3, Period: 2, ClassName: "1-9", Grade: 1, Subject: "국어", TeacherID: kor.ID}
	_ = store.SaveRecord("timetable_cells", cell.ID, cell)
	sub, _ := svc.SubmitRequest(protocol.TimetableChangeRequest{ID: "req-mp-sub", RequestType: "SUBSTITUTE", Scope: "DATE_ONLY",
		TargetDate: weekdayOnOrBefore(time.Now().AddDate(0, 0, -10), time.Wednesday), RequesterID: kor.ID, RequesterName: kor.Name, // 원수업(수) 요일
		PartnerID: sci.ID, PartnerName: sci.Name, SourceCell: cell, Reason: "병가"})
	if _, err := svc.CommitRequestWithOptions(sub.ID, "t02", "이수업", true, "", true, "긴급"); err != nil {
		t.Fatalf("대강 승인 실패: %v", err)
	}
	mk := protocol.TimetableChangeRequest{ID: "req-mp-mk", RequestType: "MAKEUP_CLASS", TargetDate: time.Now().AddDate(0, 0, 6).Format("2006-01-02"),
		RequesterID: kor.ID, RequesterName: kor.Name, LinkedSubstitutionID: sub.ID,
		TargetCell: protocol.TimetableCell{ClassName: "1-9", Subject: "국어", TeacherID: kor.ID, Period: 7}}
	if _, err := svc.SubmitRequest(mk); err != nil {
		t.Fatalf("보강 신청 실패: %v", err)
	}
	if _, err := svc.CommitRequestWithOptions(mk.ID, "t02", "이수업", true, "", false, ""); err != nil {
		t.Fatalf("보강 승인 실패: %v", err)
	}

	imp, err := svc.PreviewCreditPolicyChange(true)
	if err != nil || imp.AffectedCount != 1 || imp.ApplyBlockedCount != 0 || len(imp.Items[0].LinkedMakeups) != 1 {
		t.Fatalf("영향 미리보기에 연결 보강이 표시되어야 하며 APPLY를 막지 않아야 합니다: %+v, err=%v", imp, err)
	}
	in := protocol.SubstitutionCreditPolicyChangeInput{CrossSubjectSubCredit: true, DefaultAction: "APPLY", Reason: "내규 변경", ImpactToken: imp.ImpactToken}
	if _, err := svc.ChangeCreditPolicy(in, "t02", "이수업"); !errors.Is(err, timetable.ErrMakeupDecisionRequired) {
		t.Fatalf("APPLY에 연결 보강 결정이 없으면 거부되어야 합니다: %v", err)
	}
	in.MakeupActions = map[string]string{"req-none": "KEEP"}
	if _, err := svc.ChangeCreditPolicy(in, "t02", "이수업"); err == nil {
		t.Fatal("대상이 아닌 보강 처리는 거부되어야 합니다")
	}
	if cfg, _ := svc.GetSchoolConfig(); cfg.CrossSubjectSubCredit {
		t.Fatal("거부된 변경으로 학교 설정이 바뀌면 안 됩니다")
	}
	in.MakeupActions = map[string]string{mk.ID: "CANCEL"}
	res, err := svc.ChangeCreditPolicy(in, "t02", "이수업")
	if err != nil || len(res.AppliedIDs) != 1 || len(res.CancelledMakeupIDs) != 1 {
		t.Fatalf("APPLY와 연결 보강 취소가 함께 반영되어야 합니다: %+v, err=%v", res, err)
	}
	got, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", mk.ID)
	if got == nil || got.Status != protocol.StatusCancelled || got.MakeupLinkHistory[0].Origin != protocol.MakeupLinkOriginPolicyApply {
		t.Fatalf("취소된 보강이 보존되고 처리 경로가 남아야 합니다: %+v", got)
	}
}

func containsID(ids []string, id string) bool {
	for _, v := range ids {
		if v == id {
			return true
		}
	}
	return false
}
