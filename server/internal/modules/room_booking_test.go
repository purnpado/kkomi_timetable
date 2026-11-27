package modules_test

import (
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/modules/room_booking"
)

// TestRoomBookingFourWayConflictAndConcurrency는 특별실 예약 시스템이
// ① 정규 시간표, ② 학사 행사, ③ 교내 시험감독, ④ 기존 예약의 4중 점유를 감지해 충돌을 차단하고,
// 체육관(MaxConcurrent=2) 동시 수용 및 점심시간(8)·방과후(9) 예약과 본인/관리자 취소 권한을 정확히 처리하는지 검증합니다.
func TestRoomBookingFourWayConflictAndConcurrency(t *testing.T) {
	store, bus := setupTestEnv(t)
	if err := store.ClearCollections("school_configs", "timetable_cells", "school_events", "exam_slots", "room_bookings"); err != nil {
		t.Fatalf("컬렉션 초기화 실패: %v", err)
	}

	cfg := protocol.SchoolConfig{
		ID:         "cfg-rb",
		SchoolName: "한빛중학교",
		SpecialRooms: []protocol.SpecialRoom{
			{ID: "r1", Name: "컴퓨터실", Subject: "정보", Capacity: 30, MaxConcurrent: 1},
			{ID: "r2", Name: "시청각실", Subject: "공용", Capacity: 120, MaxConcurrent: 1},
			{ID: "r3", Name: "체육관", Subject: "체육", Capacity: 80, MaxConcurrent: 2},
		},
	}
	_ = store.SaveRecord("school_configs", cfg.ID, cfg)
	// 월요일(2026-11-23) 2교시 컴퓨터실 정규 수업
	_ = store.SaveRecord("timetable_cells", "c1", protocol.TimetableCell{
		ID: "c1", DayOfWeek: 1, Period: 2, ClassName: "2-1", Subject: "정보", TeacherID: "t1", Room: "컴퓨터실",
	})
	// 화요일(2026-11-24) 3~4교시 시청각실 학사 행사
	_ = store.SaveRecord("school_events", "ev1", protocol.SchoolEvent{
		ID: "ev1", Title: "학교폭력 예방교육", Department: "생활안전부", EventDate: "2026-11-24", StartPeriod: 3, EndPeriod: 4, Location: "시청각실", Status: protocol.StatusApproved,
	})
	// 수요일(2026-11-25) 1교시 시청각실 시험감독(공강자습)
	_ = store.SaveRecord("exam_slots", "es1", protocol.ExamSlot{
		ID: "es1", ExamDate: "2026-11-25", Period: 1, Grade: 2, Subject: "수학", RoomName: "시청각실(공강자습)", TeacherID: "t2", TeacherName: "이수학",
	})

	svc := room_booking.NewService(store, bus)

	// 1. 정규 수업과 겹치는 컴퓨터실 월 2교시 예약 → 차단되어야 함
	if _, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "컴퓨터실", BookingDate: "2026-11-23", Period: 2, Purpose: "협의회", Title: "정보과 회의", TeacherID: "t1", TeacherName: "박정보",
	}); err == nil {
		t.Fatalf("정규 수업 중인 컴퓨터실 중복 예약이 차단되지 않았습니다")
	}

	// 2. 학사 행사와 겹치는 시청각실 화 3교시 예약 → 차단되어야 함
	if _, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "시청각실", BookingDate: "2026-11-24", Period: 3, Purpose: "행사", Title: "동아리 발표", TeacherID: "t1", TeacherName: "박정보",
	}); err == nil {
		t.Fatalf("학사 행사 중인 시청각실 중복 예약이 차단되지 않았습니다")
	}

	// 3. 시험감독과 겹치는 시청각실 수 1교시 예약 → 차단되어야 함
	if _, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "시청각실", BookingDate: "2026-11-25", Period: 1, Purpose: "협의회", Title: "평가협의회", TeacherID: "t1", TeacherName: "박정보",
	}); err == nil {
		t.Fatalf("시험감독 배정 중인 시청각실 중복 예약이 차단되지 않았습니다")
	}

	// 4. 점심시간(8) 및 방과후(9) 예약 성공 + 동일 시간대 중복 차단
	lunchBk, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "시청각실", BookingDate: "2026-11-23", Period: 8, Purpose: "협의회", Title: "점심 교과협의회", TeacherID: "t1", TeacherName: "박정보",
	})
	if err != nil {
		t.Fatalf("점심시간(8) 예약 실패: %v", err)
	}
	if _, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "시청각실", BookingDate: "2026-11-23", Period: 8, Purpose: "동아리", Title: "중복 시도", TeacherID: "t2", TeacherName: "이수학",
	}); err == nil {
		t.Fatalf("동일 시간대 기존 예약 중복이 차단되지 않았습니다")
	}

	// 5. 체육관(MaxConcurrent=2)은 2팀까지 동시 예약 허용, 3팀째 차단
	for i := 1; i <= 2; i++ {
		if _, err := svc.CreateBooking(protocol.RoomBooking{
			RoomName: "체육관", BookingDate: "2026-11-23", Period: 9, Purpose: "동아리", Title: "방과후 배드민턴", TeacherID: "t1", TeacherName: "박정보",
		}); err != nil {
			t.Fatalf("체육관 %d번째 동시 예약 실패: %v", i, err)
		}
	}
	if _, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "체육관", BookingDate: "2026-11-23", Period: 9, Purpose: "동아리", Title: "3번째 초과 시도", TeacherID: "t2", TeacherName: "이수학",
	}); err == nil {
		t.Fatalf("체육관 동시 수용 한도(2) 초과 예약이 차단되지 않았습니다")
	}

	// 6. 타 일반 교사는 본인 예약이 아니므로 취소 불가, 본인은 취소 가능
	otherTeacher := &protocol.Teacher{ID: "t2", Name: "이수학", Roles: []protocol.Role{protocol.RoleTeacher}}
	if err := svc.CancelBooking(lunchBk.ID, otherTeacher); err == nil {
		t.Fatalf("타 일반 교사가 남의 예약을 취소할 수 없어야 합니다")
	}
	ownerTeacher := &protocol.Teacher{ID: "t1", Name: "박정보", Roles: []protocol.Role{protocol.RoleTeacher}}
	if err := svc.CancelBooking(lunchBk.ID, ownerTeacher); err != nil {
		t.Fatalf("예약자 본인 취소 실패: %v", err)
	}

	// 7. 주간 그리드 조회 검증 (4중 소스 포함 확인)
	grid, err := svc.GetWeeklyGrid("2026-11-23")
	if err != nil {
		t.Fatalf("주간 그리드 조회 실패: %v", err)
	}
	if len(grid.Rooms) != 3 || len(grid.WeekDates) != 5 {
		t.Fatalf("주간 그리드 기본 구조 오류: rooms=%d, dates=%d", len(grid.Rooms), len(grid.WeekDates))
	}
	sources := map[string]int{}
	for _, o := range grid.Occupancy {
		sources[o.Source]++
	}
	if sources["TIMETABLE"] == 0 || sources["EVENT"] == 0 || sources["EXAM"] == 0 || sources["BOOKING"] == 0 {
		t.Fatalf("4중 연동 점유 소스 누락: %+v", sources)
	}

	// 8. 담당교사 승인 필요 특별실(과학실1) 흐름 검증: 타 교사 신청 → PENDING → 중복 차단 → 거절 시 슬롯 해제 → 재신청 후 승인 → APPROVED
	cfg.SpecialRooms = append(cfg.SpecialRooms, protocol.SpecialRoom{
		ID: "r4", Name: "과학실1", Subject: "과학", Capacity: 30, MaxConcurrent: 1,
		ManagerTeacherID: "t_sci", ManagerTeacherName: "김과학", RequireApproval: true,
	})
	_ = store.SaveRecord("school_configs", cfg.ID, cfg)

	pendingBk, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "과학실1", BookingDate: "2026-11-26", Period: 5, Purpose: "수업·보충", Title: "동아리 실험", TeacherID: "t2", TeacherName: "이수학",
	})
	if err != nil || pendingBk.Status != "PENDING" {
		t.Fatalf("승인 필요 특별실 신청 시 PENDING이어야 합니다: status=%s, err=%v", pendingBk.Status, err)
	}
	// 승인 대기 중에도 중복 예약 차단
	if _, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "과학실1", BookingDate: "2026-11-26", Period: 5, Purpose: "협의회", Title: "중복 신청", TeacherID: "t1", TeacherName: "박정보",
	}); err == nil {
		t.Fatalf("승인 대기 중인 시간대에 중복 예약이 차단되지 않았습니다")
	}
	// 담당교사가 거절하면 슬롯이 다시 열려야 함
	sciMgr := &protocol.Teacher{ID: "t_sci", Name: "김과학", Roles: []protocol.Role{protocol.RoleTeacher}}
	if _, err := svc.ReviewBooking(pendingBk.ID, false, "실험 준비 중", sciMgr); err != nil {
		t.Fatalf("담당교사 거절 실패: %v", err)
	}
	reBk, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "과학실1", BookingDate: "2026-11-26", Period: 5, Purpose: "협의회", Title: "재신청", TeacherID: "t1", TeacherName: "박정보",
	})
	if err != nil || reBk.Status != "PENDING" {
		t.Fatalf("거절 후 재신청 실패: status=%s, err=%v", reBk.Status, err)
	}
	approvedBk, err := svc.ReviewBooking(reBk.ID, true, "사용 가능합니다", sciMgr)
	if err != nil || approvedBk.Status != "APPROVED" {
		t.Fatalf("담당교사 승인 실패: status=%s, err=%v", approvedBk.Status, err)
	}
	// 담당교사 본인 예약은 대기 없이 즉시 APPROVED
	selfBk, err := svc.CreateBooking(protocol.RoomBooking{
		RoomName: "과학실1", BookingDate: "2026-11-26", Period: 6, Purpose: "수업·보충", Title: "실험 준비", TeacherID: "t_sci", TeacherName: "김과학",
	})
	if err != nil || selfBk.Status != "APPROVED" {
		t.Fatalf("담당교사 본인 예약은 즉시 APPROVED여야 합니다: status=%s, err=%v", selfBk.Status, err)
	}
}
