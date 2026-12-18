package modules_test

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/internal_exam"
	"kkomi-timetable/server/internal/modules/timetable"
)

func TestFieldExceptionsFiveScenarios(t *testing.T) {
	store, bus := setupTestEnv(t)
	ttSvc := timetable.NewService(store, bus)
	calSvc := event_calendar.NewService(store, bus)

	// 1. 시간강사(PART_TIME) 정책 검증: 수업 가능·기본 대타 제외·출근 요일에는 교내 시험감독 배정 가능(개별 제외 선택 가능)
	pt := protocol.Teacher{
		ID:            "t-pt-1",
		Username:      "pt_korean",
		Name:          "한강사",
		TeacherType:   protocol.TeacherTypePartTime,
		Subject:       "국어",
		ItinerantDays: []int{1, 3, 5}, // 월·수·금 출근
	}
	protocol.PopulateTeacherDefaults(&pt)
	if !protocol.HasRegularClasses(pt) {
		t.Fatalf("시간강사는 정규 수업을 담당할 수 있어야 합니다")
	}
	if !protocol.IsSubstituteExcluded(pt) {
		t.Fatalf("시간강사는 기본 결보강 대타 후보에서 제외되어야 합니다")
	}
	if pt.InternalExamExempt {
		t.Fatalf("시간강사는 출근 요일 교내 시험감독 배정이 가능하도록 기본 면제가 아니어야 합니다: %+v", pt)
	}

	// 공통 교사 및 정규 시간표 세팅 (1-1반: 월 1교시 국어, 수 1교시 수학)
	kor1 := protocol.Teacher{ID: "t-kor-1", Name: "김국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	kor2 := protocol.Teacher{ID: "t-kor-2", Name: "이국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	math1 := protocol.Teacher{ID: "t-math-1", Name: "박수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{pt, kor1, kor2, math1} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}

	monKor := protocol.TimetableCell{
		ID: "c-mon-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1,
		Subject: "국어", TeacherID: kor1.ID, Room: "1-1",
	}
	wedMath := protocol.TimetableCell{
		ID: "c-wed-1", DayOfWeek: 3, Period: 1, ClassName: "1-1", Grade: 1,
		Subject: "수학", TeacherID: math1.ID, Room: "1-1",
	}
	for _, c := range []protocol.TimetableCell{monKor, wedMath} {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("시간표 셀 저장 실패: %v", err)
		}
	}

	// 2. 같은 교과 대강(시수 인정) vs 타교과 대강(기본 미인정 / 학교 설정 시 인정)
	sameSubReq := protocol.TimetableChangeRequest{
		ID: "req-same-sub", RequestType: "SUBSTITUTE", Status: protocol.StatusApproved,
		RequesterID: kor1.ID, RequesterName: kor1.Name,
		PartnerID: kor2.ID, PartnerName: kor2.Name,
		TargetDate: "2026-10-12", SourceCell: monKor, Reason: "연수",
	}
	diffSubReq := protocol.TimetableChangeRequest{
		ID: "req-diff-sub", RequestType: "SUBSTITUTE", Status: protocol.StatusApproved,
		RequesterID: "admin", RequesterName: "관리자",
		PartnerID: math1.ID, PartnerName: math1.Name,
		TargetDate: "2026-10-19", SourceCell: monKor, Reason: "출장",
	}
	if err := store.SaveRecord("timetable_requests", sameSubReq.ID, sameSubReq); err != nil {
		t.Fatalf("같은 교과 대강 저장 실패: %v", err)
	}
	if err := store.SaveRecord("timetable_requests", diffSubReq.ID, diffSubReq); err != nil {
		t.Fatalf("타교과 대강 저장 실패: %v", err)
	}

	// 기본 학교 설정(CrossSubjectSubCredit = false): 같은 교과 1건 인정, 타교과 1건 미인정(부채 생성)
	repDefault, err := ttSvc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("기본 시수 원장 계산 실패: %v", err)
	}
	if repDefault.Summary["sameSubjectCreditedCount"] != 1 || repDefault.Summary["diffSubjectUncreditedCount"] != 1 {
		t.Fatalf("대강 시수 인정 집계가 예상과 다릅니다: %+v", repDefault.Summary)
	}
	foundDiffDebt := false
	for _, d := range repDefault.Debts {
		if d.ID == "debt-diffsub-req-diff-sub" && strings.Contains(d.Reason, "타교과 대강") && d.TeacherID == kor1.ID && d.TeacherName == kor1.Name {
			foundDiffDebt = true
		}
	}
	if !foundDiffDebt {
		t.Fatalf("타교과 대강 미인정 부채 항목이 생성되지 않았습니다: %+v", repDefault.Debts)
	}
	foundOriginalBalance := false
	for _, balance := range repDefault.TeacherBalances {
		if balance.TeacherID == "admin" {
			t.Fatalf("대리 신청자가 결강으로 집계되었습니다: %+v", balance)
		}
		if balance.TeacherID == kor1.ID && balance.MissedHours == 2 && balance.PendingDebts == 1 {
			foundOriginalBalance = true
		}
	}
	if !foundOriginalBalance {
		t.Fatalf("원수업 교사의 결강·미보충 집계가 올바르지 않습니다: %+v", repDefault.TeacherBalances)
	}

	// 학교 설정 변경(CrossSubjectSubCredit = true): 타교과 대강도 시수 인정
	if err := store.SaveRecord("school_configs", "default", protocol.SchoolConfig{
		ID:                    "default",
		SchoolName:            "테스트고",
		CrossSubjectSubCredit: true,
	}); err != nil {
		t.Fatalf("학교 설정 저장 실패: %v", err)
	}
	repCrossOn, err := ttSvc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("타교과 인정 시수 원장 계산 실패: %v", err)
	}
	if repCrossOn.Summary["diffSubjectUncreditedCount"] != 0 || repCrossOn.Summary["sameSubjectCreditedCount"] != 2 {
		t.Fatalf("CrossSubjectSubCredit=true 시 타교과 대강도 시수 인정되어야 합니다: %+v", repCrossOn.Summary)
	}

	// 3. 요일째 시간표 대체(DAY_SWAP): 2026-10-14(수)에 월요일(1) 시간표 적용
	daySwapEv, err := calSvc.ProposeEvent(protocol.SchoolEvent{
		Title:             "수요일 월요일 시간표 운영",
		Department:        "교무기획부",
		EventDate:         "2026-10-14",
		LinkType:          protocol.EventLinkDaySwap,
		SubstituteWeekday: 1,
		TargetGrades:      []int{1, 2, 3},
		ProposedBy:        "김교무",
	})
	if err != nil {
		t.Fatalf("요일째 시간표 대체 등록 실패: %v", err)
	}
	if _, err := calSvc.CommitEvent(daySwapEv.ID, "김교무", true); err != nil {
		t.Fatalf("요일째 시간표 대체 확정 실패: %v", err)
	}
	weekCells, err := ttSvc.ListWeekCells("2026-10-12")
	if err != nil {
		t.Fatalf("주차 시간표 조회 실패: %v", err)
	}
	swappedWedToKor := false
	for _, c := range weekCells {
		if c.DayOfWeek == 3 && c.Period == 1 && c.ClassName == "1-1" {
			if c.Subject == "국어" && strings.Contains(c.ChangeNote, "요일대체") {
				swappedWedToKor = true
			}
		}
	}
	if !swappedWedToKor {
		t.Fatalf("수요일 1교시가 월요일 국어 시간표로 대체되지 않았습니다: %+v", weekCells)
	}

	// 4. 개별 교사 시수확보 보충(MAKEUP_CLASS): 2026-10-15(목) 6교시 수학 보충
	makeupReq := protocol.TimetableChangeRequest{
		ID: "req-makeup-1", RequestType: "MAKEUP_CLASS", Status: protocol.StatusApproved,
		RequesterID: math1.ID, RequesterName: math1.Name,
		TargetDate: "2026-10-15",
		TargetCell: protocol.TimetableCell{
			DayOfWeek: 4, Period: 6, ClassName: "1-1", Grade: 1,
			Subject: "수학", TeacherID: math1.ID, Room: "1-1",
		},
		Reason: "시수 확보 보충",
	}
	if err := store.SaveRecord("timetable_requests", makeupReq.ID, makeupReq); err != nil {
		t.Fatalf("보충 수업 저장 실패: %v", err)
	}
	weekCellsAfterMakeup, err := ttSvc.ListWeekCells("2026-10-12")
	if err != nil {
		t.Fatalf("보충 후 주차 시간표 조회 실패: %v", err)
	}
	foundMakeupCell := false
	for _, c := range weekCellsAfterMakeup {
		if c.DayOfWeek == 4 && c.Period == 6 && c.ClassName == "1-1" && c.Subject == "수학" && strings.Contains(c.ChangeNote, "시수확보 보충") {
			foundMakeupCell = true
		}
	}
	if !foundMakeupCell {
		t.Fatalf("개별 시수확보 보충 셀이 주차 시간표에 반영되지 않았습니다")
	}

	// 5. 주말(토요일 2026-10-17) 체험학습 + 월요일(2026-10-19) 대체 재량휴업일 자동 연동
	tripEv, err := calSvc.ProposeEvent(protocol.SchoolEvent{
		Title:                    "토요 현장체험학습",
		Department:               "창의체험부",
		EventDate:                "2026-10-17",
		LinkType:                 protocol.EventLinkClassBlock,
		TargetGrades:             []int{1, 2, 3},
		CompensatoryHolidayDates: []string{"2026-10-19"},
		ProposedBy:               "이창체",
	})
	if err != nil {
		t.Fatalf("주말 체험학습 등록 실패: %v", err)
	}
	if _, err := calSvc.CommitEvent(tripEv.ID, "김교무", true); err != nil {
		t.Fatalf("주말 체험학습 확정 실패: %v", err)
	}
	allEvents, err := calSvc.ListEvents()
	if err != nil {
		t.Fatalf("행사 목록 조회 실패: %v", err)
	}
	foundApprovedComp := false
	for _, ev := range allEvents {
		if ev.ParentEventID == tripEv.ID && ev.LinkType == protocol.EventLinkHoliday && ev.EventDate == "2026-10-19" && ev.Status == protocol.StatusApproved {
			foundApprovedComp = true
		}
	}
	if !foundApprovedComp {
		t.Fatalf("주말 체험학습 확정 시 연동 대체 재량휴업일이 자동 확정되지 않았습니다: %+v", allEvents)
	}

	// 최종 시수 원장에 요일대체 + 보충 + 대체 재량휴업일이 모두 반영되었는지 확인
	repFinal, err := ttSvc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("최종 시수 원장 계산 실패: %v", err)
	}
	if repFinal.Summary["daySwapCount"] != 1 {
		t.Fatalf("요일대체 건수가 1이어야 합니다: %+v", repFinal.Summary)
	}
	if repFinal.Summary["holidayDeductedHours"] < 1 {
		t.Fatalf("대체 재량휴업일(월요일 국어) 시수 차감이 반영되지 않았습니다: %+v", repFinal.Summary)
	}
}

func TestInternalExamRoleEligibility(t *testing.T) {
	// 포함 대상: 교과교사, 보건교사, 전문상담, 사서, 시간강사, 순회오심교사
	included := []protocol.Teacher{
		{Name: "교과", TeacherType: protocol.TeacherTypeSubject, Subject: "국어"},
		{Name: "보건", TeacherType: protocol.TeacherTypeHealth, Subject: "보건", Position: "보건교사"},
		{Name: "상담", TeacherType: protocol.TeacherTypeCounselor, Subject: "상담", Position: "전문상담교사"},
		{Name: "사서", TeacherType: protocol.TeacherTypeLibrarian, Subject: "사서", Position: "사서교사"},
		{Name: "강사", TeacherType: protocol.TeacherTypePartTime, Subject: "수학", ItinerantDays: []int{1, 3, 5}},
		{Name: "순회", TeacherType: protocol.TeacherTypeSubject, Subject: "음악", ItinerantType: "INCOMING", ItinerantDays: []int{2, 4}},
	}
	for _, tc := range included {
		if exempt, reason := internal_exam.IsEffectiveExamExempt(tc); exempt {
			t.Fatalf("%s 교원은 기본 교내 시험감독 포함 대상이어야 합니다: reason=%s", tc.Name, reason)
		}
	}

	// 자동 제외 대상: 특수교사, 영양교사, 교장, 교감, 행정실
	excluded := []protocol.Teacher{
		{Name: "특수", TeacherType: protocol.TeacherTypeSpecial, Subject: "특수학급", Position: "특수교사"},
		{Name: "영양", TeacherType: protocol.TeacherTypeNutrition, Subject: "영양", Position: "영양교사"},
		{Name: "교장", TeacherType: protocol.TeacherTypeOther, Subject: "교장", Position: "교장"},
		{Name: "교감", TeacherType: protocol.TeacherTypeOther, Subject: "교감", Position: "교감"},
		{Name: "행정", TeacherType: protocol.TeacherTypeOther, Subject: "행정", Position: "행정실무사"},
	}
	for _, tc := range excluded {
		if exempt, _ := internal_exam.IsEffectiveExamExempt(tc); !exempt {
			t.Fatalf("%s 교원은 기본 교내 시험감독 자동 제외 대상이어야 합니다", tc.Name)
		}
	}
}

func TestCreativeHomeroomBalancedReassign(t *testing.T) {
	store, bus := setupTestEnv(t)
	ttSvc := timetable.NewService(store, bus)

	// 1학년 2학급, 교사 3명: t-hr1(1-1 담임, 기배정 22h > 평균), t-hr2(1-2 담임, 기배정 10h <= 평균), t-free(비담임, 기배정 8h)
	_ = store.ClearCollections("teachers", "teaching_loads", "timetable_cells")
	_ = store.SaveRecord("school_configs", "default", protocol.SchoolConfig{
		ID:               "default",
		SchoolName:       "시수균형중",
		GradeClassCounts: map[int]int{1: 2, 2: 0, 3: 0},
	})
	teachers := []protocol.Teacher{
		{ID: "t-hr1", Name: "과다담임", Subject: "국어", HomeroomClass: "1-1", TeacherType: protocol.TeacherTypeSubject},
		{ID: "t-hr2", Name: "보통담임", Subject: "수학", HomeroomClass: "1-2", TeacherType: protocol.TeacherTypeSubject},
		{ID: "t-free", Name: "여유비담임", Subject: "영어", HomeroomClass: "", TeacherType: protocol.TeacherTypeSubject},
	}
	for _, tc := range teachers {
		protocol.PopulateTeacherDefaults(&tc)
		_ = store.SaveRecord("teachers", tc.ID, tc)
	}
	_ = store.SaveRecord("teaching_loads", "ld-1", protocol.TeachingLoad{ID: "ld-1", TeacherID: "t-hr1", Subject: "국어", Grade: 1, TotalHours: 22})
	_ = store.SaveRecord("teaching_loads", "ld-2", protocol.TeachingLoad{ID: "ld-2", TeacherID: "t-hr2", Subject: "수학", Grade: 1, TotalHours: 10})
	_ = store.SaveRecord("teaching_loads", "ld-3", protocol.TeachingLoad{ID: "ld-3", TeacherID: "t-free", Subject: "영어", Grade: 1, TotalHours: 8})

	// 학교 평균 = (22+10+8+2)/3 = 14h -> 1-1 담임(22h > 14h)은 t-free(8h)로 자동 이관, 1-2 담임(10h <= 14h)은 담임 유지
	cells, err := ttSvc.ApplyCreativeActivities([]protocol.CreativeActivitySlot{
		{ID: "ca-bal-1", Title: "자율·진로", Grade: 1, DayOfWeek: 5, Period: 6, Locked: true, Simultaneous: true, AssignMode: "HOMEROOM_BALANCED"},
	}, "일과계")
	if err != nil {
		t.Fatalf("HOMEROOM_BALANCED 창체 편성 실패: %v", err)
	}
	byClass := map[string]string{}
	for _, c := range cells {
		byClass[c.ClassName] = c.TeacherID
	}
	if byClass["1-1"] != "t-free" {
		t.Fatalf("학교 평균 초과 담임(1-1, 22h)의 창체는 여유 교사(t-free)로 이관되어야 합니다: got=%s", byClass["1-1"])
	}
	if byClass["1-2"] != "t-hr2" {
		t.Fatalf("학교 평균 이하 담임(1-2, 10h)의 창체는 본인 담임(t-hr2)에게 배정되어야 합니다: got=%s", byClass["1-2"])
	}
}
