package modules_test

import (
	"errors"
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

func ledgerRow(rep protocol.SemesterLedgerReport, cls, subj string) (protocol.SemesterLedgerRow, bool) {
	for _, r := range rep.Rows {
		if r.ClassName == cls && r.Subject == subj {
			return r, true
		}
	}
	return protocol.SemesterLedgerRow{}, false
}

// TestMakeupReplaceLessonFlow는 수업 대체형 보강(makeupMode=REPLACE_LESSON)이
// 실제 원수업·보강 교사 공강을 검증하고, 수업교환과 같은 동의·일과계 승인 흐름(+여유 확인 메모)을 거쳐
// 그 날짜 주차 시간표에서만 원수업을 보강 과목으로 바꾸며, 정규 시간표와 기존 원장 계산은 바꾸지 않는지 검증합니다.
func TestMakeupReplaceLessonFlow(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-mr-kor", Name: "문국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-mr-mth", Name: "수수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-mr-sci", Name: "도과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	eng := protocol.Teacher{ID: "t-mr-eng", Name: "윤영어", Subject: "영어", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, mth, sci, eng} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	base := []protocol.TimetableCell{
		{ID: "c-mr-1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: kor.ID, Room: "9-1교실"},
		{ID: "c-mr-2", DayOfWeek: 1, Period: 1, ClassName: "9-2", Grade: 9, Subject: "수학", TeacherID: mth.ID, Room: "9-2교실"},
		{ID: "c-mr-3", DayOfWeek: 1, Period: 2, ClassName: "9-1", Grade: 9, Subject: "과학", TeacherID: sci.ID, Room: "과학실"},
		{ID: "c-mr-4", DayOfWeek: 1, Period: 3, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: kor.ID, Room: "9-1교실"},
		{ID: "c-mr-5", DayOfWeek: 1, Period: 4, ClassName: "9-1", Grade: 9, Subject: "수학", TeacherID: mth.ID, Room: "9-1교실"},
	}
	for _, c := range base {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	mon := futureMonday(2)
	replace := func(id string, period int, teacher protocol.Teacher, subject string) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{
			ID: id, RequestType: "MAKEUP_CLASS", MakeupMode: "replace_lesson", TargetDate: mon,
			RequesterID: teacher.ID, RequesterName: teacher.Name, Reason: "수학 시수 확보",
			TargetCell: protocol.TimetableCell{ClassName: "9-1", Period: period, Subject: subject, TeacherID: teacher.ID},
		}
	}

	// 1. 실제 수업 충돌·미지원 조건은 신청 단계에서 거부되고 저장되지 않음
	bad := map[string]protocol.TimetableChangeRequest{
		"보강 교사 수업 중":    replace("req-mr-bad", 1, mth, "수학"),
		"원수업 없음(빈 교시)":  replace("req-mr-bad", 6, mth, "수학"),
		"같은 과목":         replace("req-mr-bad", 4, eng, "수학"),
		"보강 교사가 원수업 담당": replace("req-mr-bad", 1, kor, "독서"),
	}
	for name, rq := range bad {
		if _, err := svc.SubmitRequestAs(rq, false); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
			t.Fatalf("%s: 수업 대체형 보강은 거부되어야 합니다: %v", name, err)
		}
	}
	unknownMode := replace("req-mr-bad", 2, mth, "수학")
	unknownMode.MakeupMode = "SOMETHING"
	if _, err := svc.SubmitRequestAs(unknownMode, false); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("알 수 없는 보강 방식은 거부되어야 합니다: %v", err)
	}
	stale := replace("req-mr-bad", 2, mth, "수학")
	stale.SourceCell = protocol.TimetableCell{Subject: "국어", TeacherID: kor.ID}
	if _, err := svc.SubmitRequestAs(stale, false); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("화면의 원수업과 실제 수업이 다르면 거부되어야 합니다: %v", err)
	}
	outsider := replace("req-mr-bad", 2, mth, "수학")
	outsider.RequesterID, outsider.RequesterName = eng.ID, eng.Name
	if _, err := svc.SubmitRequestAs(outsider, false); !errors.Is(err, timetable.ErrMakeupRequesterForbidden) {
		t.Fatalf("보강·원수업 교사가 아닌 일반 교사의 신청은 거부되어야 합니다: %v", err)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", "req-mr-bad"); rec != nil {
		t.Fatalf("거부된 신청이 저장되면 안 됩니다: %+v", rec)
	}

	// 2. 후보 조회: 보강 교사 공강 × 실제 원수업만(교사 수업 중·같은 과목 제외), 여유 추정값 없음
	cands, err := svc.FindMakeupReplaceCandidates(mth.ID, "9-1", "수학", mon, timetable.DateForWeekday(mon, 5))
	if err != nil {
		t.Fatalf("후보 조회 실패: %v", err)
	}
	periods := map[int]bool{}
	for _, c := range cands {
		if c.Date == mon {
			periods[c.Period] = true
		}
		if c.SurplusBasis != protocol.MakeupSurplusBasisManual {
			t.Fatalf("여유 시수는 산정하지 않아야 합니다: %+v", c)
		}
	}
	if len(periods) != 2 || !periods[2] || !periods[3] {
		t.Fatalf("월요일 후보는 2·3교시여야 합니다(1교시 교사 수업 중, 4교시 같은 과목): %+v", cands)
	}

	// 3. 일반 교사(보강 교사) 신청: 원수업·내어주는 교사는 서버가 정하고, 신청자가 보낸 동의 값은 무시
	rq := replace("req-mr-ok", 2, mth, "수학")
	rq.PartnerAgreed, rq.PartnerAgreements = true, map[string]bool{sci.ID: true}
	rq.PartnerID, rq.SourceCell = "엉뚱한교사", protocol.TimetableCell{}
	saved, err := svc.SubmitRequestAs(rq, false)
	if err != nil {
		t.Fatalf("수업 대체형 보강 신청 실패: %v", err)
	}
	if saved.MakeupMode != protocol.MakeupModeReplaceLesson || saved.Scope != "DATE_ONLY" || saved.SourceCell.ID != "c-mr-3" ||
		saved.PartnerID != sci.ID || saved.PartnerName != sci.Name || saved.PartnerAgreed || saved.PartnerAgreements[sci.ID] {
		t.Fatalf("원수업·내어주는 교사·미동의 상태가 서버 기준이어야 합니다: %+v", saved)
	}
	if got := timetable.CollectParticipantTeacherIDs(saved); len(got) != 1 || got[0] != sci.ID {
		t.Fatalf("보강 교사 본인 신청이면 동의 대상은 내어주는 교사뿐이어야 합니다: %v", got)
	}
	if _, err := svc.CommitRequestFull(saved.ID, "t02", "이수업", true, "", false, "", nil, &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "과학 여유 2시간"}); err == nil {
		t.Fatalf("상대 교사 동의 전에는 예외 사유 없이 승인되면 안 됩니다")
	}
	if _, err := svc.RespondAgreement(saved.ID, eng.ID, eng.Name, true, false, "", false); err == nil {
		t.Fatalf("참여하지 않은 교사는 동의할 수 없어야 합니다")
	}
	agreed, err := svc.RespondAgreement(saved.ID, sci.ID, sci.Name, true, false, "과학 진도 여유", false)
	if err != nil || !agreed.PartnerAgreed {
		t.Fatalf("내어주는 교사 동의 실패: %+v, err=%v", agreed, err)
	}
	before, _ := svc.CalculateSemesterLedger()
	sciBefore, _ := ledgerRow(before, "9-1", "과학")

	// 4. 일과계 승인: 여유 확인 메모가 없으면 409 대상 오류로 거부(대기 유지), 있으면 기록 후 반영
	for _, in := range []*protocol.MakeupDonorSurplusInput{nil, {DonorSurplusConfirmed: true}, {DonorSurplusNote: "확인"}} {
		if _, err := svc.CommitRequestFull(saved.ID, "t02", "이수업", true, "", false, "", nil, in); !errors.Is(err, timetable.ErrMakeupSurplusConfirmRequired) {
			t.Fatalf("여유 확인 없는 승인은 거부되어야 합니다(%+v): %v", in, err)
		}
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", saved.ID); rec == nil || rec.Status != protocol.StatusStaging {
		t.Fatalf("거부된 승인은 대기 상태를 유지해야 합니다: %+v", rec)
	}
	ok, err := svc.CommitRequestFull(saved.ID, "t02", "이수업", true, "", false, "", nil, &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: " 과학 학기 말 예상 2시간 여유 "})
	if err != nil || ok.Status != protocol.StatusApproved || ok.DonorSurplus == nil || ok.DonorSurplus.Basis != protocol.MakeupSurplusBasisManual ||
		ok.DonorSurplus.Note != "과학 학기 말 예상 2시간 여유" || ok.DonorSurplus.DonorSubject != "과학" || ok.DonorSurplus.ConfirmedBy != "이수업" {
		t.Fatalf("수업 대체형 보강 승인 실패: %+v, err=%v", ok, err)
	}
	if got, _ := database.LoadRecord[protocol.TimetableCell](store, "timetable_cells", "c-mr-3"); got == nil || got.Subject != "과학" || got.TeacherID != sci.ID {
		t.Fatalf("정규 시간표는 바뀌면 안 됩니다: %+v", got)
	}
	week, _ := svc.ListWeekCells(mon)
	p2 := cellsAt(week, mon, "9-1", 2)
	if len(p2) != 1 || p2[0].Subject != "수학" || p2[0].TeacherID != mth.ID || p2[0].Room != "과학실" || !strings.Contains(p2[0].ChangeNote, "수업대체 보강") {
		t.Fatalf("주차 시간표에서 원수업 자리가 보강 수업 1건으로 바뀌어야 합니다: %+v", p2)
	}
	if next, _ := svc.ListWeekCells(futureMonday(3)); len(cellsAt(next, futureMonday(3), "9-1", 2)) != 1 || cellsAt(next, futureMonday(3), "9-1", 2)[0].Subject != "과학" {
		t.Fatalf("다른 주차는 원수업 그대로여야 합니다")
	}

	// 5. 원장: 보강 과목은 기존 보강처럼 추가, 내어준 과목은 기존 계산 불변 + 참고 건수만 표시
	after, _ := svc.CalculateSemesterLedger()
	sciAfter, okRow := ledgerRow(after, "9-1", "과학")
	if !okRow || sciAfter.ActualHours != sciBefore.ActualHours || sciAfter.BlockedHours != sciBefore.BlockedHours ||
		sciAfter.AddedHours != sciBefore.AddedHours || sciAfter.DonatedPlannedHours != 1 || sciAfter.DonatedDoneHours != 0 {
		t.Fatalf("내어준 과목은 기존 계산을 바꾸지 않고 참고 건수만 표시해야 합니다: before=%+v after=%+v", sciBefore, sciAfter)
	}
	if after.Summary["replaceMakeupDonatedPlannedCount"] != 1 {
		t.Fatalf("내어준 원수업 예정 건수 요약이 필요합니다: %+v", after.Summary)
	}
	mthBefore, _ := ledgerRow(before, "9-1", "수학")
	if mthAfter, _ := ledgerRow(after, "9-1", "수학"); mthAfter.AddedHours != mthBefore.AddedHours+1 {
		t.Fatalf("보강 과목은 추가 시수로 집계되어야 합니다: before=%+v after=%+v", mthBefore, mthAfter)
	}

	// 6. 이미 보강으로 바뀐 자리는 다시 대체할 수 없고, 후보에서도 빠짐
	again := replace("req-mr-again", 2, eng, "영어")
	if _, err := svc.SubmitRequestAs(again, false); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("이미 보강으로 바뀐 수업의 재대체는 거부되어야 합니다: %v", err)
	}
	cands, _ = svc.FindMakeupReplaceCandidates(mth.ID, "9-1", "수학", mon, mon)
	for _, c := range cands {
		if c.Period == 2 {
			t.Fatalf("보강 교사가 이미 들어간 교시는 후보가 아니어야 합니다: %+v", c)
		}
	}

	// 7. 일과계 대리 신청: 보강 교사와 내어주는 교사 모두 동의 대상, 승인 전 원수업이 바뀌면 승인 거부
	proxy := replace("req-mr-proxy", 3, eng, "영어")
	proxy.RequesterID, proxy.RequesterName = "t02", "이수업"
	pSaved, err := svc.SubmitRequestAs(proxy, true)
	if err != nil {
		t.Fatalf("대리 신청 실패: %v", err)
	}
	if got := timetable.CollectParticipantTeacherIDs(pSaved); len(got) != 2 {
		t.Fatalf("대리 신청은 보강 교사·내어주는 교사 모두 동의 대상이어야 합니다: %v", got)
	}
	changed := base[3]
	changed.TeacherID = sci.ID
	if err := store.SaveRecord("timetable_cells", changed.ID, changed); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
	if _, err := svc.CommitRequestFull(pSaved.ID, "t02", "이수업", true, "", true, "구두 합의", nil, &protocol.MakeupDonorSurplusInput{DonorSurplusConfirmed: true, DonorSurplusNote: "국어 여유"}); !errors.Is(err, timetable.ErrMakeupSlotConflict) {
		t.Fatalf("신청 뒤 원수업이 바뀌면 승인은 거부되어야 합니다: %v", err)
	}

	// 8. 승인 뒤 정규 시간표가 바뀌어 원수업이 달라지면 엉뚱한 수업을 바꾸지 않고 보류 표시, 자료 보존
	moved := base[2]
	moved.Subject = "기술"
	if err := store.SaveRecord("timetable_cells", moved.ID, moved); err != nil {
		t.Fatalf("셀 저장 실패: %v", err)
	}
	week, _ = svc.ListWeekCells(mon)
	if p2 = cellsAt(week, mon, "9-1", 2); len(p2) != 1 || p2[0].Subject != "기술" || !strings.Contains(p2[0].ChangeNote, "보강 표시 보류") {
		t.Fatalf("원수업이 바뀐 승인 보강은 보류 표시만 남아야 합니다: %+v", p2)
	}
	if rec, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", saved.ID); rec == nil || rec.Status != protocol.StatusApproved {
		t.Fatalf("승인된 보강 자료는 보존되어야 합니다: %+v", rec)
	}
}
