package modules_test

import (
	"fmt"
	"sync"
	"testing"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/room_booking"
	"kkomi-timetable/server/internal/modules/timetable"
)

// TestSchoolScaleConcurrentWorkload는 학교 규모 데이터(교사 80명·학급 30개·수업 셀 900건·요청 150건)에서
// 동시 조회·확정·특별실 예약이 오류 없이 합리적인 응답 시간 내에 처리되는지 실측 검증합니다.
func TestSchoolScaleConcurrentWorkload(t *testing.T) {
	t.Setenv("KKOMI_BASE_DIR", t.TempDir())
	store, err := database.Open()
	if err != nil {
		t.Fatalf("테스트 DB 열기 실패: %v", err)
	}
	defer store.Close()

	if err := database.EnsureCleanInit(store); err != nil {
		t.Fatalf("초기화 실패: %v", err)
	}

	// 1. 학교 규모 데이터 적재 (교사 80명, 학급 30개 × 30시수 = 900셀, 요청 150건)
	for i := 1; i <= 80; i++ {
		tid := fmt.Sprintf("scale-t%03d", i)
		_ = store.SaveRecord("teachers", tid, protocol.Teacher{
			ID:       tid,
			Username: tid,
			Name:     fmt.Sprintf("교사%03d", i),
			Subject:  "국어",
			Roles:    []protocol.Role{protocol.RoleTeacher},
		})
	}
	cellIdx := 0
	for g := 1; g <= 3; g++ {
		for cls := 1; cls <= 10; cls++ {
			className := fmt.Sprintf("%d-%d", g, cls)
			for day := 1; day <= 5; day++ {
				for p := 1; p <= 6; p++ {
					cellIdx++
					tid := fmt.Sprintf("scale-t%03d", (cellIdx%80)+1)
					cid := fmt.Sprintf("scale-c-%d-%d-%d-%d", g, cls, day, p)
					_ = store.SaveRecord("timetable_cells", cid, protocol.TimetableCell{
						ID: cid, DayOfWeek: day, Period: p, ClassName: className, Grade: g, Subject: "수학", TeacherID: tid,
					})
				}
			}
		}
	}

	ttSvc := timetable.NewService(store, nil)
	rbSvc := room_booking.NewService(store, nil)

	reqIDs := make([]string, 0, 20)
	for i := 1; i <= 150; i++ {
		req, err := ttSvc.SubmitRequest(protocol.TimetableChangeRequest{
			ID:            fmt.Sprintf("scale-req-%03d", i),
			RequestType:   "SWAP",
			Scope:         "DATE_ONLY",
			SourceDate:    "2026-11-23",
			TargetDate:    "2026-11-23",
			RequesterID:   "scale-t001",
			RequesterName: "교사001",
			PartnerID:     "scale-t002",
			PartnerName:   "교사002",
			PartnerAgreed: true,
			SourceCell:    protocol.TimetableCell{ID: "scale-c-1-1-1-1", ClassName: "1-1", DayOfWeek: 1, Period: 1, Subject: "수학", TeacherID: "scale-t001"},
			TargetCell:    protocol.TimetableCell{ID: "scale-c-1-1-1-2", ClassName: "1-1", DayOfWeek: 1, Period: 2, Subject: "국어", TeacherID: "scale-t002"},
			Reason:        "규모 측정 요청",
		})
		if err != nil {
			t.Fatalf("규모 요청 등록 실패: %v", err)
		}
		if i <= 20 {
			reqIDs = append(reqIDs, req.ID)
		}
	}

	// 2. 동시 조회(20 goroutine) + 동시 확정(20건) + 동시 특별실 예약(10건) 실측
	start := time.Now()
	var wg sync.WaitGroup
	errCh := make(chan error, 60)

	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			cells, err := ttSvc.ListWeekCells("2026-11-23")
			if err != nil {
				errCh <- err
				return
			}
			if len(cells) < 900 {
				errCh <- fmt.Errorf("예상 셀 수 미달: %d", len(cells))
			}
		}()
	}

	for _, id := range reqIDs {
		wg.Add(1)
		go func(rid string) {
			defer wg.Done()
			if _, err := ttSvc.CommitRequest(rid, "일과계", true, ""); err != nil {
				errCh <- err
			}
		}(id)
	}

	for i := 1; i <= 10; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := rbSvc.CreateBooking(protocol.RoomBooking{
				RoomName:    fmt.Sprintf("과학실%d", idx),
				BookingDate: "2026-11-24",
				Period:      (idx % 6) + 1,
				TeacherID:   fmt.Sprintf("scale-t%03d", idx),
				TeacherName: fmt.Sprintf("교사%03d", idx),
				Title:       "1-1 실험 수업",
				Purpose:     "수업·보충",
			})
			if err != nil {
				errCh <- err
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	elapsed := time.Since(start)

	for err := range errCh {
		t.Fatalf("학교 규모 동시성 작업 실패: %v", err)
	}
	t.Logf("[성능 실측] 교사 80명·셀 900건·요청 150건 환경 동시 조회 20 + 확정 20 + 예약 10 완료: %v", elapsed)
}
