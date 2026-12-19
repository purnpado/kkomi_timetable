package modules_test

import (
	"strings"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestOverlayHoldLedgerAndNEIS는 실제 시간표에 반영되지 못한 승인 일회성 대강·주차 교환이
// 자료는 그대로 둔 채 원장 결강·대강·결손·부채와 나이스 도우미에서 보류로 구분되는지(보강 보류와 별개) 실제 DB로 검증합니다.
func TestOverlayHoldLedgerAndNEIS(t *testing.T) {
	store, bus := setupTestEnv(t)
	svc := timetable.NewService(store, bus)
	kor := protocol.Teacher{ID: "t-oh-kor", Name: "가국어", Subject: "국어", TeacherType: protocol.TeacherTypeSubject}
	sci := protocol.Teacher{ID: "t-oh-sci", Name: "나과학", Subject: "과학", TeacherType: protocol.TeacherTypeSubject}
	mth := protocol.Teacher{ID: "t-oh-mth", Name: "다수학", Subject: "수학", TeacherType: protocol.TeacherTypeSubject}
	for _, tc := range []protocol.Teacher{kor, sci, mth} {
		protocol.PopulateTeacherDefaults(&tc)
		if err := store.SaveRecord("teachers", tc.ID, tc); err != nil {
			t.Fatalf("교사 저장 실패: %v", err)
		}
	}
	cells := []protocol.TimetableCell{
		{ID: "c-oh-m1", DayOfWeek: 1, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-oh-t1", DayOfWeek: 2, Period: 1, ClassName: "9-1", Grade: 9, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-oh-s1", DayOfWeek: 3, Period: 1, ClassName: "9-2", Grade: 9, Subject: "국어", TeacherID: kor.ID},
		{ID: "c-oh-s2", DayOfWeek: 3, Period: 2, ClassName: "9-2", Grade: 9, Subject: "수학", TeacherID: mth.ID},
	}
	for _, c := range cells {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("셀 저장 실패: %v", err)
		}
	}
	mon := futureMonday(2)
	tue := timetable.DateForWeekday(mon, 2)
	wed := timetable.DateForWeekday(mon, 3)
	wedNext := timetable.DateForWeekday(timetable.AddWeeks(mon, 1), 3)
	approve := func(rq protocol.TimetableChangeRequest) {
		t.Helper()
		saved, err := svc.SubmitRequestAs(rq, true)
		if err != nil {
			t.Fatalf("신청(%s) 실패: %v", rq.ID, err)
		}
		if _, err := svc.CommitRequestWithCredit(saved.ID, "t02", "이수업", true, "", true, "구두 합의", nil); err != nil {
			t.Fatalf("승인(%s) 실패: %v", rq.ID, err)
		}
	}
	sub := func(id, date string, cell protocol.TimetableCell) protocol.TimetableChangeRequest {
		return protocol.TimetableChangeRequest{ID: id, RequestType: "SUBSTITUTE", Scope: "DATE_ONLY", TargetDate: date, SourceDate: date,
			RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: sci.ID, PartnerName: sci.Name, PartnerAgreed: true, Reason: "출장", SourceCell: cell}
	}
	// 1. 정상 대강(월 1교시), 원수업 없는 칸의 대강(월 3교시), 승인 뒤 다른 교사 수업으로 바뀔 대강(화 1교시)
	approve(sub("req-oh-ok", mon, cells[0]))
	approve(sub("req-oh-empty", mon, protocol.TimetableCell{ClassName: "9-1", Period: 3, DayOfWeek: 1, Subject: "국어", TeacherID: kor.ID}))
	approve(sub("req-oh-moved", tue, cells[1]))
	// 2. 주차 교환: 이번 주 수 1교시 국어 ↔ 다음 주 수 2교시 수학
	approve(protocol.TimetableChangeRequest{ID: "req-oh-cw", RequestType: "CROSS_WEEK_SWAP", SourceDate: wed, TargetDate: wedNext,
		RequesterID: kor.ID, RequesterName: kor.Name, PartnerID: mth.ID, PartnerName: mth.Name, PartnerAgreed: true, Reason: "주차교환",
		SourceCell: cells[2], TargetCell: cells[3]})
	slotAt := func(week, date, cls string, period int) protocol.TimetableCell {
		t.Helper()
		wc, err := svc.ListWeekCells(week)
		if err != nil {
			t.Fatalf("주차 시간표 조회 실패: %v", err)
		}
		for _, c := range wc {
			if c.LessonDate == date && c.ClassName == cls && c.Period == period {
				return c
			}
		}
		t.Fatalf("%s %s반 %d교시 칸이 없습니다", date, cls, period)
		return protocol.TimetableCell{}
	}
	if c := slotAt(mon, wed, "9-2", 1); c.Subject != "수학" || c.TeacherID != mth.ID {
		t.Fatalf("승인 직후 주차 교환은 반영되어야 합니다: %+v", c)
	}

	// 3. 승인 뒤 정규 시간표 변경: 화 1교시 국어를 수학 교사가 맡고, 수 2교시 수학을 과학 교사가 맡음(동의하지 않은 교사)
	moved := cells[1]
	moved.TeacherID, moved.Subject = mth.ID, "수학"
	swapped := cells[3]
	swapped.TeacherID = sci.ID
	for _, c := range []protocol.TimetableCell{moved, swapped} {
		if err := store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("정규 시간표 변경 실패: %v", err)
		}
	}

	// 4. 시간표: 보류 칸은 바뀌지 않고 미반영 표시, 주차 교환은 양쪽 모두 반영하지 않음
	if c := slotAt(mon, tue, "9-1", 1); c.TeacherID != mth.ID || c.Subject != "수학" || !strings.Contains(c.ChangeNote, "대강 미반영") {
		t.Fatalf("동의하지 않은 교사 수업은 대강으로 바뀌면 안 됩니다: %+v", c)
	}
	if c := slotAt(mon, wed, "9-2", 1); c.Subject != "국어" || c.TeacherID != kor.ID || !strings.Contains(c.ChangeNote, "주차교환 미반영") {
		t.Fatalf("상대 칸 교사가 바뀐 주차 교환은 이번 주 칸도 바꾸면 안 됩니다: %+v", c)
	}
	if c := slotAt(timetable.AddWeeks(mon, 1), wedNext, "9-2", 2); c.Subject != "수학" || c.TeacherID != sci.ID || !strings.Contains(c.ChangeNote, "주차교환 미반영") {
		t.Fatalf("상대 칸 교사가 바뀐 주차 교환은 다음 주 칸도 바꾸면 안 됩니다: %+v", c)
	}

	// 5. 원장: 보류 대강은 결강·대강·결손·부채에서 빠지고 보류로만 표시(보강 보류와 별개)
	rep, err := svc.CalculateSemesterLedger()
	if err != nil {
		t.Fatalf("원장 계산 실패: %v", err)
	}
	s := rep.Summary
	if s["substitutionHeldCount"] != 2 || s["crossWeekSwapHeldCount"] != 1 || s["makeupHeldCount"] != 0 || len(rep.HeldMakeupIDs) != 0 {
		t.Fatalf("보류 건수가 올바르지 않습니다: %+v", s)
	}
	if strings.Join(rep.HeldSubstitutionIDs, ",") != "req-oh-empty,req-oh-moved" || len(rep.OverlayHolds) != 3 {
		t.Fatalf("보류 대강 목록이 올바르지 않습니다: %v / %+v", rep.HeldSubstitutionIDs, rep.OverlayHolds)
	}
	codes := map[string]protocol.OverlayHold{}
	for _, h := range rep.OverlayHolds {
		codes[h.RequestID] = h
	}
	if codes["req-oh-empty"].Code != protocol.OverlayHoldNoSourceLesson || codes["req-oh-moved"].Code != protocol.OverlayHoldParticipantMismatch ||
		codes["req-oh-cw"].Kind != protocol.OverlayHoldKindCrossWeekSwap || codes["req-oh-cw"].Code != protocol.OverlayHoldParticipantMismatch ||
		codes["req-oh-cw"].Date != wedNext || strings.Join(codes["req-oh-moved"].ActualTeacherIDs, ",") != mth.ID {
		t.Fatalf("보류 사유가 올바르지 않습니다: %+v", rep.OverlayHolds)
	}
	if s["diffSubjectUncreditedCount"] != 1 || s["unresolvedDebtCount"] != 1 || findDebt(rep, "debt-diffsub-req-oh-ok") == nil ||
		findDebt(rep, "debt-diffsub-req-oh-empty") != nil || findDebt(rep, "debt-diffsub-req-oh-moved") != nil {
		t.Fatalf("보류 대강은 시수 미인정 결손·부채를 만들면 안 됩니다: %+v / %+v", s, rep.Debts)
	}
	for _, b := range rep.TeacherBalances {
		if (b.TeacherID == kor.ID && b.MissedHours != 1) || (b.TeacherID == sci.ID && b.CoveredHours != 1) {
			t.Fatalf("보류 대강은 결강·대강 시수에 넣으면 안 됩니다: %+v", rep.TeacherBalances)
		}
	}
	for _, r := range rep.Rows {
		if r.ClassName == "9-1" && r.Subject == "국어" && (r.HeldSubstitutionHours != 2 || r.BlockedHours != 1) {
			t.Fatalf("원수업 행에 보류 대강 2건·결손 1건만 있어야 합니다: %+v", r)
		}
	}

	// 6. 나이스 도우미: 목록에 남기되(자료 보존) overlayHold로 구분
	neis, err := svc.NEISHelperList()
	if err != nil {
		t.Fatalf("나이스 도우미 조회 실패: %v", err)
	}
	seen := map[string]*protocol.OverlayHold{}
	for _, it := range neis {
		seen[it.ID] = it.OverlayHold
	}
	if len(seen) != 4 || seen["req-oh-ok"] != nil || seen["req-oh-empty"] == nil || seen["req-oh-moved"] == nil || seen["req-oh-cw"] == nil {
		t.Fatalf("나이스 도우미 보류 표시가 올바르지 않습니다: %+v", seen)
	}

	// 7. 저장된 요청 자료는 바뀌지 않음(상태·원수업 교사·동의 기록)
	for _, id := range []string{"req-oh-empty", "req-oh-moved", "req-oh-cw"} {
		rq, _ := database.LoadRecord[protocol.TimetableChangeRequest](store, "timetable_requests", id)
		if rq == nil || rq.Status != protocol.StatusApproved || rq.SourceCell.TeacherID != kor.ID {
			t.Fatalf("보류 건의 저장 자료는 그대로여야 합니다: %+v", rq)
		}
	}

	// 8. 정규 시간표를 되돌리면 다시 반영되고 보류가 풀림(자동 취소하지 않음)
	for _, c := range []protocol.TimetableCell{cells[1], cells[3]} {
		_ = store.SaveRecord("timetable_cells", c.ID, c)
	}
	rep, _ = svc.CalculateSemesterLedger()
	if rep.Summary["substitutionHeldCount"] != 1 || rep.Summary["crossWeekSwapHeldCount"] != 0 || strings.Join(rep.HeldSubstitutionIDs, ",") != "req-oh-empty" {
		t.Fatalf("원래 수업으로 돌아오면 보류가 풀려야 합니다: %+v %v", rep.Summary, rep.HeldSubstitutionIDs)
	}
	if c := slotAt(mon, wed, "9-2", 1); c.Subject != "수학" || c.TeacherID != mth.ID {
		t.Fatalf("원래 수업으로 돌아오면 주차 교환이 다시 반영되어야 합니다: %+v", c)
	}
}
