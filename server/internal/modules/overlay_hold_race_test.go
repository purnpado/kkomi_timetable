package modules_test

import (
	"path/filepath"
	"sync"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/timetable"
)

// 반영 보류 판정 기록의 경합·당일 전환 회귀 테스트(실제 MariaDB, overlay_hold_record.go)
//   - 당일 반영 기록 뒤 보류로 바뀐 대강은 날짜가 지나도 실제 미실시(확정 보류)로 보지 않고 집계 유지 + 확인 필요
//   - 기록 계산과 백업 복원이 겹쳐도 복원된 과거 판정을 오래된 계산이 덮어쓰지 않음
//   - 계산 중 자정이 지나면 어제 기준 판정을 저장하지 않고 오늘 기준으로 다시 계산
//   - 공개 교실보드 조회는 판정 기록을 직접 쓰지 않고 백그라운드 갱신만 예약
//   - 종료 처리 뒤에는 갱신을 예약하지 않고, 연결 보강 취소 알림(TimetableRejected)도 갱신을 부름

type ohhSideRow struct {
	Held           bool   `json:"held"`
	Code           string `json:"code"`
	ObservedOn     string `json:"observedOn"`
	AppliedSameDay bool   `json:"appliedSameDay"`
}

type ohhRecordRow struct {
	ID    string                `json:"id"`
	Sides map[string]ohhSideRow `json:"sides"`
}

func ohhSideOf(t *testing.T, store *database.Store, reqID, date string) (ohhSideRow, bool) {
	t.Helper()
	list, err := database.LoadCollection[ohhRecordRow](store, "overlay_hold_history")
	if err != nil {
		t.Fatalf("판정 기록 조회 실패: %v", err)
	}
	for _, r := range list {
		if r.ID == reqID {
			side, ok := r.Sides[date]
			return side, ok
		}
	}
	return ohhSideRow{}, false
}

func clockAt(t *testing.T, date, hms string) {
	t.Helper()
	at, err := time.ParseInLocation("2006-01-02 15:04:05", date+" "+hms, time.Local)
	if err != nil {
		t.Fatalf("시각 오류: %v", err)
	}
	t.Cleanup(timetable.SetClockForTest(func() time.Time { return at }))
}

// TestOverlayHoldSameDayFlipNeedsReview는 반영 날짜 당일(수업 뒤일 수 있음) 정규 시간표 변경으로 반영→보류가 된 대강은
// 날짜가 지나도 확정 보류가 아니라 집계 유지 + 확인 필요이고, 날짜 전에 보류가 된 대강은 그대로 확정 보류인지 검증합니다.
func TestOverlayHoldSameDayFlipNeedsReview(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	tue, thu := timetable.DateForWeekday(mon, 2), timetable.DateForWeekday(mon, 4)
	f.approve(t, f.sub("req-sd-tue", tue, f.cells[0]))
	f.approve(t, f.sub("req-sd-thu", thu, f.cells[3]))
	f.svc.WaitOverlayHoldRefresh()
	if side, ok := ohhSideOf(t, f.store, "req-sd-tue", tue); !ok || side.Held {
		t.Fatalf("승인 직후 반영으로 기록되어야 합니다: %+v (있음=%v)", side, ok)
	}

	clockAt(t, tue, "15:30:00") // 화요일 수업이 끝난 뒤 정규 시간표 변경
	movedTue, movedThu := f.cells[0], f.cells[3]
	movedTue.TeacherID, movedTue.Subject = f.mth.ID, "수학"
	movedThu.TeacherID, movedThu.Subject = f.mth.ID, "수학"
	f.saveCell(t, movedTue)
	f.saveCell(t, movedThu)
	if rep := f.ledger(t); rep.Summary["substitutionHeldCount"] != 2 {
		t.Fatalf("당일 기준으로는 두 건 모두 보류여야 합니다: %+v", rep.Summary)
	}
	if side, _ := ohhSideOf(t, f.store, "req-sd-tue", tue); !side.Held || !side.AppliedSameDay || side.ObservedOn != tue {
		t.Fatalf("당일 반영→보류 전환은 당일 전환으로 기록되어야 합니다: %+v", side)
	}
	if side, _ := ohhSideOf(t, f.store, "req-sd-thu", thu); !side.Held || side.AppliedSameDay {
		t.Fatalf("날짜 전 보류 전환은 일반 보류 기록이어야 합니다: %+v", side)
	}

	atDate(t, timetable.DateForWeekday(mon, 5))
	rep := f.ledger(t)
	sd, _ := ohhHold(rep, "req-sd-tue")
	fz, _ := ohhHold(rep, "req-sd-thu")
	if !sd.PastReview || !sd.Recorded || fz.PastReview || !fz.Recorded {
		t.Fatalf("당일 전환 건은 확인 필요, 날짜 전 보류 건은 확정 보류여야 합니다: tue=%+v thu=%+v", sd, fz)
	}
	if s := rep.Summary; s["substitutionHeldCount"] != 1 || s["overlayHoldReviewCount"] != 1 || rep.HeldSubstitutionIDs[0] != "req-sd-thu" {
		t.Fatalf("원장 집계가 올바르지 않습니다: %+v %v", s, rep.HeldSubstitutionIDs)
	}
	idx, err := f.svc.RequestHoldIndex()
	if err != nil || idx.Held["req-sd-tue"] != "" || idx.Review["req-sd-tue"] == "" || idx.Held["req-sd-thu"] == "" {
		t.Fatalf("보류 목록 구분이 올바르지 않습니다: %+v err=%v", idx, err)
	}
	// 날짜가 지난 뒤 정규 시간표를 되돌리면 당일 전환 건은 반영(실적)으로, 확정 보류 건은 보류 유지
	f.saveCell(t, f.cells[0])
	f.saveCell(t, f.cells[3])
	rep = f.ledger(t)
	if _, ok := ohhHold(rep, "req-sd-tue"); ok || rep.Summary["substitutionHeldCount"] != 1 {
		t.Fatalf("되돌린 뒤 당일 전환 건은 반영, 확정 보류는 유지되어야 합니다: %+v", rep.Summary)
	}
}

// TestOverlayHoldRecordRestoreRace는 기록 계산 도중 백업 복원이 끝나도 오래된 계산이 복원된 과거 판정을 덮어쓰지 않는지 검증합니다.
func TestOverlayHoldRecordRestoreRace(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	wed, wedN := timetable.DateForWeekday(mon, 3), timetable.DateForWeekday(timetable.AddWeeks(mon, 1), 3)
	f.approve(t, f.swap("req-rr-cw", wed, wedN, f.cells[1], f.cells[2]))
	f.svc.WaitOverlayHoldRefresh()
	changed := f.cells[2]
	changed.TeacherID = f.sci.ID
	f.saveCell(t, changed)
	if rep := f.ledger(t); rep.Summary["crossWeekSwapHeldCount"] != 1 {
		t.Fatalf("날짜 전 보류여야 합니다: %+v", rep.Summary)
	}
	backupPath, err := f.store.ExportEncryptedBackup("ohh_race")
	if err != nil {
		t.Fatalf("백업 실패: %v", err)
	}
	f.saveCell(t, f.cells[2]) // 되돌림 → 두 날짜 모두 반영으로 기록(복원 전 운영 이력)
	if rep := f.ledger(t); rep.Summary["crossWeekSwapHeldCount"] != 0 {
		t.Fatalf("되돌린 뒤 반영이어야 합니다: %+v", rep.Summary)
	}

	atDate(t, timetable.DateForWeekday(mon, 5)) // 이번 주 수요일만 지남
	f.saveCell(t, changed)                       // 다시 바뀜 → 다음 주 쪽 판정 기록 필요
	var once sync.Once
	t.Cleanup(timetable.SetOverlayHoldRecordHooksForTest(func() {
		once.Do(func() { // 오래된 계산(복원 전 이력 기준)이 저장 직전일 때 백업 복원이 끝남
			if _, _, rErr := f.store.RestoreEncryptedBackup(filepath.Base(backupPath)); rErr != nil {
				t.Errorf("복원 실패: %v", rErr)
			}
		})
	}, nil))
	f.ledger(t)
	if side, _ := ohhSideOf(t, f.store, "req-rr-cw", wed); !side.Held {
		t.Fatalf("복원된 지난 날짜 보류 판정이 오래된 계산으로 덮어써지면 안 됩니다: %+v", side)
	}
	rep := f.ledger(t)
	if h, ok := ohhHold(rep, "req-rr-cw"); !ok || !h.Recorded || h.PastReview || h.PartialPast {
		t.Fatalf("복원 기준 확정 보류여야 합니다: %+v (있음=%v)", h, ok)
	}
}

// TestOverlayHoldRecordMidnight는 저장 트랜잭션에서 계산하는 동안 자정이 지나면 어제 기준 판정을 저장하지 않고
// 오늘 기준으로 다시 계산해 당일 전환으로 기록하는지 검증합니다.
func TestOverlayHoldRecordMidnight(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	monDay, tue := timetable.DateForWeekday(mon, 1), timetable.DateForWeekday(mon, 2)
	f.approve(t, f.sub("req-mn-tue", tue, f.cells[0]))
	f.svc.WaitOverlayHoldRefresh()

	clockAt(t, monDay, "23:59:59")
	moved := f.cells[0]
	moved.TeacherID, moved.Subject = f.mth.ID, "수학"
	f.saveCell(t, moved)
	var once sync.Once
	t.Cleanup(timetable.SetOverlayHoldRecordHooksForTest(nil, func() {
		once.Do(func() { clockAt(t, tue, "00:00:01") })
	}))
	f.ledger(t)
	side, ok := ohhSideOf(t, f.store, "req-mn-tue", tue)
	if !ok || !side.Held || side.ObservedOn != tue || !side.AppliedSameDay {
		t.Fatalf("자정이 지나면 오늘 기준으로 다시 계산해 기록해야 합니다: %+v (있음=%v)", side, ok)
	}
}

// TestOverlayHoldPublicQueryDoesNotWrite는 공개 교실보드용 보류 목록이 판정 기록을 직접 쓰지 않고(응답을 막지 않음)
// 백그라운드 갱신만 예약하며, 종료 처리 뒤에는 이벤트로도 갱신하지 않고, TimetableRejected 이벤트는 갱신을 부르는지 검증합니다.
func TestOverlayHoldPublicQueryDoesNotWrite(t *testing.T) {
	f := newOHHFixture(t)
	mon := futureMonday(2)
	tue, thu := timetable.DateForWeekday(mon, 2), timetable.DateForWeekday(mon, 4)
	f.approve(t, f.sub("req-pb-tue", tue, f.cells[0]))
	f.approve(t, f.sub("req-pb-thu", thu, f.cells[3]))
	f.svc.WaitOverlayHoldRefresh()
	moved := f.cells[0]
	moved.TeacherID, moved.Subject = f.mth.ID, "수학"
	f.saveCell(t, moved)

	release := make(chan struct{})
	restoreHooks := timetable.SetOverlayHoldRecordHooksForTest(func() { <-release }, nil)
	t.Cleanup(restoreHooks)
	done := make(chan protocol.RequestHoldIndex, 1)
	go func() {
		idx, err := f.svc.PublicRequestHoldIndex()
		if err != nil {
			t.Errorf("공개 보류 목록 실패: %v", err)
		}
		done <- idx
	}()
	select {
	case idx := <-done:
		if idx.Held["req-pb-tue"] == "" {
			t.Fatalf("공개 보류 목록도 같은 기준으로 보류를 빼야 합니다: %+v", idx)
		}
	case <-time.After(10 * time.Second):
		close(release)
		t.Fatal("공개 보류 목록 조회가 판정 기록 저장을 기다리면 안 됩니다")
	}
	if side, _ := ohhSideOf(t, f.store, "req-pb-tue", tue); side.Held {
		t.Fatalf("공개 조회가 판정 기록을 직접 쓰면 안 됩니다: %+v", side)
	}
	close(release)
	f.svc.WaitOverlayHoldRefresh()
	restoreHooks()
	if side, _ := ohhSideOf(t, f.store, "req-pb-tue", tue); !side.Held {
		t.Fatalf("공개 조회가 예약한 백그라운드 갱신으로 기록되어야 합니다: %+v", side)
	}

	// 연결 보강 취소 알림 형식(TimetableRejected)도 판정 기록 갱신을 부름
	movedThu := f.cells[3]
	movedThu.TeacherID, movedThu.Subject = f.mth.ID, "수학"
	f.saveCell(t, movedThu)
	f.bus.Publish(protocol.DomainEvent{Type: protocol.EventTimetableRejected, Title: "시험용 보강 취소"})
	f.svc.WaitOverlayHoldRefresh()
	if side, _ := ohhSideOf(t, f.store, "req-pb-thu", thu); !side.Held {
		t.Fatalf("TimetableRejected 이벤트 뒤 판정이 기록되어야 합니다: %+v", side)
	}

	// 종료 처리 뒤에는 이벤트로 갱신하지 않음
	if !f.svc.StopOverlayHoldRefresh(5 * time.Second) {
		t.Fatal("진행 중 갱신이 없으면 바로 끝나야 합니다")
	}
	f.saveCell(t, f.cells[3])
	f.bus.Publish(protocol.DomainEvent{Type: protocol.EventTimetableCellsUpdated, Title: "종료 중 변경"})
	f.svc.WaitOverlayHoldRefresh()
	if side, _ := ohhSideOf(t, f.store, "req-pb-thu", thu); !side.Held {
		t.Fatalf("종료 처리 뒤에는 판정 기록을 갱신하면 안 됩니다: %+v", side)
	}
}
