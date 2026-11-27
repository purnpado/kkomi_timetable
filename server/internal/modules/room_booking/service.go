package room_booking

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
	"kkomi-timetable/server/internal/modules/auth"
)

const bookingCollection = "room_bookings"

// RoomMeta는 예약 가능한 특별실·공용공간 기본 정보입니다.
type RoomMeta struct {
	Name               string `json:"name"`
	Subject            string `json:"subject,omitempty"`
	Capacity           int    `json:"capacity,omitempty"`
	MaxConcurrent      int    `json:"maxConcurrent"`
	ManagerTeacherID   string `json:"managerTeacherId,omitempty"`
	ManagerTeacherName string `json:"managerTeacherName,omitempty"`
	RequireApproval    bool   `json:"requireApproval,omitempty"`
}

// RoomOccupancy는 특정 특별실·날짜·교시의 점유 항목(시간표·행사·시험감독·일반예약 통합)입니다.
type RoomOccupancy struct {
	Source      string `json:"source"` // TIMETABLE | EVENT | EXAM | BOOKING
	Status      string `json:"status,omitempty"` // APPROVED | PENDING
	RoomName    string `json:"roomName"`
	Date        string `json:"date"`
	Period      int    `json:"period"` // 1~7 정규교시, 8 점심시간, 9 방과후
	Title       string `json:"title"`
	SubLabel    string `json:"subLabel,omitempty"`
	Purpose     string `json:"purpose,omitempty"`
	BookingID   string `json:"bookingId,omitempty"`
	TeacherID   string `json:"teacherId,omitempty"`
	TeacherName string `json:"teacherName,omitempty"`
	ManagerID   string `json:"managerId,omitempty"`
	ManagerName string `json:"managerName,omitempty"`
	ReviewNote  string `json:"reviewNote,omitempty"`
	Note        string `json:"note,omitempty"`
}

// WeeklyRoomGrid는 1주일(월~금) 기준 전체 특별실 4중 연동 점유 현황입니다.
type WeeklyRoomGrid struct {
	WeekStart string          `json:"weekStart"`
	WeekDates []string        `json:"weekDates"`
	Rooms     []RoomMeta      `json:"rooms"`
	Occupancy []RoomOccupancy `json:"occupancy"`
}

// Service는 특별실 통합 예약 및 시간표·행사·시험감독 4중 충돌 차단 로직을 담당합니다.
type Service struct {
	store *database.Store
	bus   *eventbus.Bus
}

// NewService는 특별실 예약 서비스를 생성합니다.
func NewService(store *database.Store, bus *eventbus.Bus) *Service {
	return &Service{store: store, bus: bus}
}

func mondayOf(dateStr string) time.Time {
	t, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(dateStr), time.Local)
	if err != nil {
		t = time.Now()
	}
	wd := int(t.Weekday())
	if wd == 0 {
		wd = 7
	}
	return time.Date(t.Year(), t.Month(), t.Day()-(wd-1), 0, 0, 0, 0, time.Local)
}

func (s *Service) loadRooms() ([]RoomMeta, map[string]RoomMeta) {
	cfgs, _ := database.LoadCollection[protocol.SchoolConfig](s.store, "school_configs")
	roomMap := map[string]RoomMeta{}
	var rooms []RoomMeta
	for _, sc := range cfgs {
		for _, rm := range sc.SpecialRooms {
			name := strings.TrimSpace(rm.Name)
			if name == "" {
				continue
			}
			mc := rm.MaxConcurrent
			if mc <= 0 {
				mc = 1
			}
			if _, exists := roomMap[name]; !exists {
				meta := RoomMeta{
					Name:               name,
					Subject:            rm.Subject,
					Capacity:           rm.Capacity,
					MaxConcurrent:      mc,
					ManagerTeacherID:   strings.TrimSpace(rm.ManagerTeacherID),
					ManagerTeacherName: strings.TrimSpace(rm.ManagerTeacherName),
					RequireApproval:    rm.RequireApproval,
				}
				roomMap[name] = meta
				rooms = append(rooms, meta)
			}
		}
	}
	if len(rooms) == 0 {
		for _, nm := range []string{"시청각실", "컴퓨터실", "과학실1", "도서실", "회의실"} {
			meta := RoomMeta{Name: nm, MaxConcurrent: 1}
			roomMap[nm] = meta
			rooms = append(rooms, meta)
		}
	}
	sort.Slice(rooms, func(i, j int) bool { return rooms[i].Name < rooms[j].Name })
	return rooms, roomMap
}

func matchRoomName(candidate string, rooms []RoomMeta) string {
	c := strings.TrimSpace(candidate)
	if c == "" {
		return ""
	}
	for _, rm := range rooms {
		if c == rm.Name {
			return rm.Name
		}
	}
	for _, rm := range rooms {
		if strings.Contains(c, rm.Name) || (strings.HasPrefix(c, rm.Name+"(")) {
			return rm.Name
		}
	}
	return ""
}

// GetWeeklyGrid는 지정 주차(월~금)의 특별실 목록과 4중 연동(시간표·행사·시험·예약) 점유 현황을 반환합니다.
func (s *Service) GetWeeklyGrid(weekStart string) (WeeklyRoomGrid, error) {
	mon := mondayOf(weekStart)
	weekDates := make([]string, 5)
	dateSet := map[string]int{} // YYYY-MM-DD -> weekday(1..5)
	for i := 0; i < 5; i++ {
		d := mon.AddDate(0, 0, i).Format("2006-01-02")
		weekDates[i] = d
		dateSet[d] = i + 1
	}

	rooms, _ := s.loadRooms()
	occ := s.collectOccupancyForDates(rooms, weekDates, dateSet)

	return WeeklyRoomGrid{
		WeekStart: weekDates[0],
		WeekDates: weekDates,
		Rooms:     rooms,
		Occupancy: occ,
	}, nil
}

func (s *Service) collectOccupancyForDates(rooms []RoomMeta, weekDates []string, dateSet map[string]int) []RoomOccupancy {
	var occ []RoomOccupancy

	// 1. 정규·변동 시간표 점유 수집
	teacherNames := map[string]string{}
	teachers, _ := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	for _, t := range teachers {
		teacherNames[t.ID] = t.Name
	}
	cells, _ := database.LoadCollection[protocol.TimetableCell](s.store, "timetable_cells")
	for _, c := range cells {
		if c.Period < 1 || c.Period > 7 {
			continue
		}
		matchedRoom := matchRoomName(c.Room, rooms)
		if matchedRoom == "" {
			continue
		}
		tName := teacherNames[c.TeacherID]
		if tName == "" {
			tName = c.TeacherID
		}
		if c.LessonDate != "" {
			if _, ok := dateSet[c.LessonDate]; ok {
				occ = append(occ, RoomOccupancy{
					Source:      "TIMETABLE",
					RoomName:    matchedRoom,
					Date:        c.LessonDate,
					Period:      c.Period,
					Title:       fmt.Sprintf("%s %s", c.ClassName, c.Subject),
					SubLabel:    tName,
					TeacherID:   c.TeacherID,
					TeacherName: tName,
				})
			}
			continue
		}
		if c.DayOfWeek >= 1 && c.DayOfWeek <= 5 {
			occ = append(occ, RoomOccupancy{
				Source:      "TIMETABLE",
				RoomName:    matchedRoom,
				Date:        weekDates[c.DayOfWeek-1],
				Period:      c.Period,
				Title:       fmt.Sprintf("%s %s", c.ClassName, c.Subject),
				SubLabel:    tName,
				TeacherID:   c.TeacherID,
				TeacherName: tName,
			})
		}
	}

	// 2. 주중·월중 학사 행사 점유 수집
	events, _ := database.LoadCollection[protocol.SchoolEvent](s.store, "school_events")
	for _, ev := range events {
		if ev.Status == protocol.StatusRejected {
			continue
		}
		matchedRoom := matchRoomName(ev.Location, rooms)
		if matchedRoom == "" {
			continue
		}
		endD := ev.EndDate
		if endD == "" {
			endD = ev.EventDate
		}
		pStart, pEnd := ev.StartPeriod, ev.EndPeriod
		if pStart <= 0 {
			pStart, pEnd = 1, 7
		} else if pEnd < pStart {
			pEnd = pStart
		}
		for _, d := range weekDates {
			if d >= ev.EventDate && d <= endD {
				for p := pStart; p <= pEnd && p <= 9; p++ {
					occ = append(occ, RoomOccupancy{
						Source:   "EVENT",
						RoomName: matchedRoom,
						Date:     d,
						Period:   p,
						Title:    ev.Title,
						SubLabel: ev.Department,
					})
				}
			}
		}
	}

	// 3. 교내 시험감독(고사실·공강자습실·분리고사실) 점유 수집
	examSlots, _ := database.LoadCollection[protocol.ExamSlot](s.store, "exam_slots")
	examSeen := map[string]bool{}
	for _, sl := range examSlots {
		if _, ok := dateSet[sl.ExamDate]; !ok || sl.Period < 1 || sl.Period > 7 {
			continue
		}
		matchedRoom := matchRoomName(sl.RoomName, rooms)
		if matchedRoom == "" {
			continue
		}
		key := fmt.Sprintf("%s|%s|%d", matchedRoom, sl.ExamDate, sl.Period)
		if examSeen[key] {
			continue
		}
		examSeen[key] = true
		occ = append(occ, RoomOccupancy{
			Source:      "EXAM",
			RoomName:    matchedRoom,
			Date:        sl.ExamDate,
			Period:      sl.Period,
			Title:       fmt.Sprintf("[시험] %d학년 %s", sl.Grade, sl.Subject),
			SubLabel:    sl.RoomName,
			TeacherID:   sl.TeacherID,
			TeacherName: sl.TeacherName,
		})
	}

	// 4. 일반 특별실 예약 수집 (거절된 예약은 제외, 승인대기·확정만 점유 표시)
	bookings, _ := database.LoadCollection[protocol.RoomBooking](s.store, bookingCollection)
	for _, bk := range bookings {
		if bk.Status == "REJECTED" {
			continue
		}
		if _, ok := dateSet[bk.BookingDate]; !ok {
			continue
		}
		st := bk.Status
		if st == "" {
			st = "APPROVED"
		}
		occ = append(occ, RoomOccupancy{
			Source:      "BOOKING",
			Status:      st,
			RoomName:    bk.RoomName,
			Date:        bk.BookingDate,
			Period:      bk.Period,
			Title:       bk.Title,
			SubLabel:    bk.TeacherName,
			Purpose:     bk.Purpose,
			BookingID:   bk.ID,
			TeacherID:   bk.TeacherID,
			TeacherName: bk.TeacherName,
			ManagerID:   bk.ManagerID,
			ManagerName: bk.ManagerName,
			ReviewNote:  bk.ReviewNote,
			Note:        bk.Note,
		})
	}
	return occ
}

// PeriodLabel은 교시 번호(1~7 정규, 8 점심시간, 9 방과후)를 한국어 라벨로 반환합니다.
func PeriodLabel(p int) string {
	switch p {
	case 8:
		return "점심시간"
	case 9:
		return "방과후"
	default:
		return fmt.Sprintf("%d교시", p)
	}
}

// CreateBooking은 4중 점유(시간표·행사·시험·기존예약)와 특별실 동시 수용 한도를 검증한 뒤 안전하게 예약을 생성합니다.
func (s *Service) CreateBooking(bk protocol.RoomBooking) (protocol.RoomBooking, error) {
	bk.RoomName = strings.TrimSpace(bk.RoomName)
	bk.BookingDate = strings.TrimSpace(bk.BookingDate)
	bk.Title = strings.TrimSpace(bk.Title)
	bk.Purpose = strings.TrimSpace(bk.Purpose)
	if bk.RoomName == "" || bk.BookingDate == "" {
		return bk, errors.New("특별실과 예약 일자는 필수입니다")
	}
	if bk.Period < 1 || bk.Period > 9 {
		return bk, errors.New("예약 시간대는 1~7교시, 점심시간(8), 방과후(9) 중 선택해야 합니다")
	}
	if bk.Title == "" {
		return bk, errors.New("예약 목적/제목을 입력해 주세요")
	}
	if bk.Purpose == "" {
		bk.Purpose = "협의회"
	}
	if _, err := time.ParseInLocation("2006-01-02", bk.BookingDate, time.Local); err != nil {
		return bk, errors.New("예약 일자 형식이 올바르지 않습니다 (YYYY-MM-DD)")
	}

	rooms, roomMap := s.loadRooms()
	meta, exists := roomMap[bk.RoomName]
	maxConc := 1
	if exists && meta.MaxConcurrent > 0 {
		maxConc = meta.MaxConcurrent
	}

	mon := mondayOf(bk.BookingDate)
	weekDates := make([]string, 5)
	dateSet := map[string]int{}
	for i := 0; i < 5; i++ {
		d := mon.AddDate(0, 0, i).Format("2006-01-02")
		weekDates[i] = d
		dateSet[d] = i + 1
	}
	if _, ok := dateSet[bk.BookingDate]; !ok {
		// 주말 예약 시에도 해당 날짜 단건 검증
		dateSet[bk.BookingDate] = 0
		weekDates = append(weekDates, bk.BookingDate)
	}

	bk.ID = fmt.Sprintf("rb-%d", time.Now().UnixNano())
	bk.CreatedAt = time.Now().Format("2006-01-02 15:04:05")
	bk.ManagerID = meta.ManagerTeacherID
	bk.ManagerName = meta.ManagerTeacherName
	if meta.RequireApproval && meta.ManagerTeacherID != "" && bk.TeacherID != meta.ManagerTeacherID {
		bk.Status = "PENDING"
	} else {
		bk.Status = "APPROVED"
	}

	// 트랜잭션 진입 전 시간표·행사·시험 점유 현황 수집 (Store 뮤텍스 중첩 잠금 방지)
	nonBookingOcc := s.collectOccupancyForDates(rooms, weekDates, dateSet)

	err := s.store.WithTx(func(tx *database.TxStore) error {
		used := 0
		var reasons []string
		for _, item := range nonBookingOcc {
			if item.Source == "BOOKING" {
				continue
			}
			if item.RoomName == bk.RoomName && item.Date == bk.BookingDate && item.Period == bk.Period {
				used++
				reasons = append(reasons, fmt.Sprintf("%s(%s)", item.Title, item.SubLabel))
			}
		}
		// 2) 트랜잭션 내 기존 예약 재조회(동시 예약 레이스 컨디션 차단 — 거절 건 제외)
		existing, lErr := database.LoadCollectionTx[protocol.RoomBooking](tx, bookingCollection)
		if lErr != nil {
			return lErr
		}
		for _, ex := range existing {
			if ex.Status == "REJECTED" {
				continue
			}
			if ex.RoomName == bk.RoomName && ex.BookingDate == bk.BookingDate && ex.Period == bk.Period {
				used++
				reasons = append(reasons, fmt.Sprintf("%s(%s)", ex.Title, ex.TeacherName))
			}
		}
		if used >= maxConc {
			return fmt.Errorf("%s %s %s은(는) 이미 사용 중입니다: %s",
				bk.BookingDate, PeriodLabel(bk.Period), bk.RoomName, strings.Join(reasons, ", "))
		}
		return tx.SaveRecord(bookingCollection, bk.ID, bk)
	})
	if err != nil {
		return bk, err
	}

	if s.bus != nil {
		if bk.Status == "PENDING" {
			s.bus.Publish(protocol.DomainEvent{
				Type:      protocol.EventRoomBookingUpdated,
				Title:     fmt.Sprintf("특별실 승인 요청: %s", bk.RoomName),
				Message:   fmt.Sprintf("%s 선생님이 %s %s %s(%s) 사용 승인을 요청했습니다.", bk.TeacherName, bk.BookingDate, PeriodLabel(bk.Period), bk.RoomName, bk.Title),
				Urgent:    true,
				TargetIDs: []string{bk.ManagerID},
				ActorID:   bk.TeacherID,
				ActorName: bk.TeacherName,
				Payload:   bk,
			})
		} else {
			s.bus.Publish(protocol.DomainEvent{
				Type:      protocol.EventRoomBookingUpdated,
				Title:     fmt.Sprintf("특별실 예약: %s", bk.RoomName),
				Message:   fmt.Sprintf("%s %s · %s (%s)", bk.BookingDate, PeriodLabel(bk.Period), bk.Title, bk.TeacherName),
				ActorID:   bk.TeacherID,
				ActorName: bk.TeacherName,
				Payload:   bk,
			})
		}
	}
	return bk, nil
}

// ReviewBooking은 특별실 담당교사 또는 관리자가 승인 대기 예약을 승인(확정)하거나 거절(슬롯 해제)합니다.
func (s *Service) ReviewBooking(id string, approve bool, note string, actor *protocol.Teacher) (protocol.RoomBooking, error) {
	loaded, err := database.LoadRecord[protocol.RoomBooking](s.store, bookingCollection, id)
	if err != nil || loaded == nil {
		return protocol.RoomBooking{}, errors.New("검토할 특별실 예약 내역을 찾을 수 없습니다")
	}
	isAssignedManager := actor != nil && loaded.ManagerID != "" && loaded.ManagerID == actor.ID
	isAdmin := actor != nil && auth.HasRole(actor, protocol.RoleMaster, protocol.RoleEventAdmin, protocol.RoleTimetableAdmin)
	if !isAssignedManager && !isAdmin {
		return *loaded, errors.New("해당 특별실 담당교사 또는 관리자만 승인/거절할 수 있습니다")
	}
	if approve {
		loaded.Status = "APPROVED"
	} else {
		loaded.Status = "REJECTED"
	}
	if actor != nil {
		loaded.ReviewedBy = actor.Name
	}
	loaded.ReviewedAt = time.Now().Format("2006-01-02 15:04:05")
	loaded.ReviewNote = strings.TrimSpace(note)
	if err := s.store.SaveRecord(bookingCollection, loaded.ID, *loaded); err != nil {
		return *loaded, err
	}
	if s.bus != nil {
		statusLabel := "승인 확정"
		if !approve {
			statusLabel = "거절됨"
		}
		reasonSuffix := ""
		if loaded.ReviewNote != "" {
			reasonSuffix = fmt.Sprintf(" (사유: %s)", loaded.ReviewNote)
		}
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventRoomBookingUpdated,
			Title:     fmt.Sprintf("특별실 예약 %s: %s", statusLabel, loaded.RoomName),
			Message:   fmt.Sprintf("%s %s · %s 예약이 %s 처리되었습니다.%s", loaded.BookingDate, PeriodLabel(loaded.Period), loaded.Title, statusLabel, reasonSuffix),
			Urgent:    true,
			TargetIDs: []string{loaded.TeacherID},
			ActorName: loaded.ReviewedBy,
			Payload:   *loaded,
		})
	}
	return *loaded, nil
}

// CancelBooking은 본인 예약 또는 관리자(최고관리자·행사담당·시간표담당) 권한으로 특별실 예약을 취소합니다.
func (s *Service) CancelBooking(id string, actor *protocol.Teacher) error {
	loaded, err := database.LoadRecord[protocol.RoomBooking](s.store, bookingCollection, id)
	if err != nil || loaded == nil {
		return errors.New("취소할 특별실 예약 내역을 찾을 수 없습니다")
	}
	isOwner := actor != nil && loaded.TeacherID == actor.ID
	isManager := actor != nil && auth.HasRole(actor, protocol.RoleMaster, protocol.RoleEventAdmin, protocol.RoleTimetableAdmin)
	if !isOwner && !isManager {
		return errors.New("본인이 등록한 예약만 취소할 수 있습니다 (담당 관리자 제외)")
	}
	if err := s.store.DeleteRecord(bookingCollection, id); err != nil {
		return err
	}
	if s.bus != nil {
		actorName := ""
		if actor != nil {
			actorName = actor.Name
		}
		s.bus.Publish(protocol.DomainEvent{
			Type:      protocol.EventRoomBookingUpdated,
			Title:     fmt.Sprintf("특별실 예약 취소: %s", loaded.RoomName),
			Message:   fmt.Sprintf("%s %s · %s 예약이 취소되었습니다.", loaded.BookingDate, PeriodLabel(loaded.Period), loaded.Title),
			ActorName: actorName,
		})
	}
	return nil
}
