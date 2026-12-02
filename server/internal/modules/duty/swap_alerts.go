package duty

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ListSwapRequests는 당번 1:1 교대 요청 목록을 최신순으로 반환합니다.
func (s *Service) ListSwapRequests() ([]protocol.DutySwapRequest, error) {
	list, err := database.LoadCollection[protocol.DutySwapRequest](s.store, colDutySwaps)
	if err != nil {
		return nil, err
	}
	sort.Slice(list, func(i, j int) bool { return list[i].CreatedAt > list[j].CreatedAt })
	return list, nil
}

// SwapRequestInput은 당번 교대(승인 요청 또는 구두 확인 후 즉시 교체, 단방향 또는 1:1 맞교대) 입력입니다.
type SwapRequestInput struct {
	AssignmentID       string
	TargetAssignmentID string // 비어있으면 단방향 교대, 값이 있으면 두 날짜 당번을 서로 맞바꿈
	FromTeacherID      string
	ToTeacherID        string
	Reason             string
	VerbalConfirmed    bool // 구두 합의 완료 시 승인 대기 없이 즉시 반영 + 상대·담당자 알림
}

// CreateSwapRequest는 교사의 당번 교대 요청(또는 구두 확인 즉시 교체)을 처리합니다.
func (s *Service) CreateSwapRequest(assignmentID, fromTeacherID, toTeacherID, reason string) (protocol.DutySwapRequest, error) {
	return s.CreateSwapWithOptions(SwapRequestInput{
		AssignmentID:  assignmentID,
		FromTeacherID: fromTeacherID,
		ToTeacherID:   toTeacherID,
		Reason:        reason,
	})
}

// CreateSwapWithOptions는 1:1 맞교대 및 구두 확인 즉시 교체를 지원하는 확장 교대 생성 함수입니다.
func (s *Service) CreateSwapWithOptions(in SwapRequestInput) (protocol.DutySwapRequest, error) {
	a, err := database.LoadRecord[protocol.DutyAssignment](s.store, colDutyAssignments, in.AssignmentID)
	if err != nil || a == nil {
		return protocol.DutySwapRequest{}, fmt.Errorf("교대할 당번 배정을 찾을 수 없습니다")
	}
	if a.TeacherID != in.FromTeacherID {
		return protocol.DutySwapRequest{}, fmt.Errorf("본인에게 배정된 당번만 교대 요청할 수 있습니다")
	}
	var targetRec *protocol.DutyAssignment
	toTeacherID := strings.TrimSpace(in.ToTeacherID)
	if tid := strings.TrimSpace(in.TargetAssignmentID); tid != "" {
		loaded, tErr := database.LoadRecord[protocol.DutyAssignment](s.store, colDutyAssignments, tid)
		if tErr != nil || loaded == nil {
			return protocol.DutySwapRequest{}, fmt.Errorf("맞교대할 상대방 당번 배정을 찾을 수 없습니다")
		}
		targetRec = loaded
		toTeacherID = loaded.TeacherID
	}
	if toTeacherID == "" || toTeacherID == in.FromTeacherID {
		return protocol.DutySwapRequest{}, fmt.Errorf("교대할 상대 교사를 올바르게 선택해 주세요")
	}
	toTc, err := database.LoadRecord[protocol.Teacher](s.store, "teachers", toTeacherID)
	if err != nil || toTc == nil {
		return protocol.DutySwapRequest{}, fmt.Errorf("상대 교사 정보를 찾을 수 없습니다")
	}
	req := protocol.DutySwapRequest{
		ID:              fmt.Sprintf("dswap-%d", time.Now().UnixNano()),
		AssignmentID:    a.ID,
		Date:            a.Date,
		TypeName:        a.TypeName,
		Zone:            a.Zone,
		FromTeacherID:   a.TeacherID,
		FromTeacherName: a.TeacherName,
		ToTeacherID:     toTc.ID,
		ToTeacherName:   toTc.Name,
		Reason:          strings.TrimSpace(in.Reason),
		VerbalConfirmed: in.VerbalConfirmed,
		Status:          "PENDING",
		CreatedAt:       time.Now().Format(time.RFC3339),
	}
	if targetRec != nil {
		req.TargetAssignmentID = targetRec.ID
		req.TargetDate = targetRec.Date
		req.TargetZone = targetRec.Zone
	}
	if in.VerbalConfirmed {
		if err := s.applySwapRecords(a, targetRec, req); err != nil {
			return req, err
		}
		req.Status = "APPROVED"
		if err := s.store.SaveRecord(colDutySwaps, req.ID, req); err != nil {
			return req, err
		}
		msg := fmt.Sprintf("[구두 확인 즉시 교체] %s %s(%s) %s → %s", req.Date, req.TypeName, req.Zone, req.FromTeacherName, req.ToTeacherName)
		if targetRec != nil {
			msg = fmt.Sprintf("[구두 확인 1:1 맞교대] %s(%s) ↔ %s(%s)", req.Date, req.FromTeacherName, req.TargetDate, req.ToTeacherName)
		}
		s.publishUpdate("생활·안전지도 구두 합의 즉시 교체", msg, req)
		return req, nil
	}
	if err := s.store.SaveRecord(colDutySwaps, req.ID, req); err != nil {
		return req, err
	}
	s.publishUpdate("생활·안전지도 교대 요청", fmt.Sprintf("%s님이 %s %s(%s) 당번 교대를 %s님에게 요청했습니다.", req.FromTeacherName, req.Date, req.TypeName, req.Zone, req.ToTeacherName), req)
	return req, nil
}

func (s *Service) applySwapRecords(a, targetRec *protocol.DutyAssignment, req protocol.DutySwapRequest) error {
	return s.store.WithTx(func(tx *database.TxStore) error {
		a.TeacherID = req.ToTeacherID
		a.TeacherName = req.ToTeacherName
		a.IsSwapped = true
		if err := tx.SaveRecord(colDutyAssignments, a.ID, *a); err != nil {
			return err
		}
		if targetRec != nil {
			targetRec.TeacherID = req.FromTeacherID
			targetRec.TeacherName = req.FromTeacherName
			targetRec.IsSwapped = true
			if err := tx.SaveRecord(colDutyAssignments, targetRec.ID, *targetRec); err != nil {
				return err
			}
		}
		return nil
	})
}

// ResolveSwapRequest는 당번 교대 요청을 승인 또는 반려합니다. 승인 시 당번 담당자가 즉시 교체(또는 1:1 맞교대)됩니다.
func (s *Service) ResolveSwapRequest(swapID string, approve bool) (*protocol.DutySwapRequest, error) {
	req, err := database.LoadRecord[protocol.DutySwapRequest](s.store, colDutySwaps, swapID)
	if err != nil || req == nil {
		return nil, fmt.Errorf("교대 요청을 찾을 수 없습니다")
	}
	if req.Status != "PENDING" {
		return req, nil
	}
	if approve {
		a, aErr := database.LoadRecord[protocol.DutyAssignment](s.store, colDutyAssignments, req.AssignmentID)
		if aErr != nil || a == nil {
			return nil, fmt.Errorf("원본 당번 배정을 찾을 수 없습니다")
		}
		var targetRec *protocol.DutyAssignment
		if req.TargetAssignmentID != "" {
			if loaded, tErr := database.LoadRecord[protocol.DutyAssignment](s.store, colDutyAssignments, req.TargetAssignmentID); tErr == nil && loaded != nil {
				targetRec = loaded
			}
		}
		if err := s.applySwapRecords(a, targetRec, *req); err != nil {
			return nil, err
		}
		req.Status = "APPROVED"
	} else {
		req.Status = "REJECTED"
	}
	if err := s.store.SaveRecord(colDutySwaps, req.ID, *req); err != nil {
		return nil, err
	}
	action := "반려"
	if approve {
		action = "승인"
	}
	s.publishUpdate("생활·안전지도 교대 "+action, fmt.Sprintf("%s %s(%s) 교대 요청이 %s되었습니다.", req.Date, req.TypeName, req.Zone, action), req)
	return req, nil
}

// MyAlerts는 로그인 교사의 당일(D-Day) 및 하루 전·다음 등교일(D-1) 당번 알림을 계산해 반환합니다.
func (s *Service) MyAlerts(teacherID, todayStr string) (protocol.DutyAlertSummary, error) {
	if strings.TrimSpace(todayStr) == "" {
		todayStr = time.Now().Format("2006-01-02")
	}
	summary := protocol.DutyAlertSummary{
		TodayDate:     todayStr,
		Today:         []protocol.DutyAssignment{},
		NextSchoolDay: []protocol.DutyAssignment{},
		PendingSwaps:  []protocol.DutySwapRequest{},
	}
	if sc, err := database.LoadRecord[protocol.SchoolConfig](s.store, "school_configs", "default"); err == nil && sc != nil {
		summary.Enabled = sc.EnableDutyModule
	}
	if !summary.Enabled {
		return summary, nil
	}

	events, _ := database.LoadCollection[protocol.SchoolEvent](s.store, "school_events")
	baseDate, err := time.Parse("2006-01-02", todayStr)
	if err != nil {
		baseDate = time.Now()
	}
	// 다음 등교일(주말·휴업일 건너뜀, 최대 14일 탐색) 계산 -> 금요일 오후에 월요일 아침 등교지도까지 미리 알림!
	nextDate := ""
	for d := 1; d <= 14; d++ {
		cand := baseDate.AddDate(0, 0, d)
		wd := int(cand.Weekday())
		if wd == 0 || wd == 6 {
			continue
		}
		cStr := cand.Format("2006-01-02")
		if isHolidayOrExamDate(cStr, events) {
			continue
		}
		nextDate = cStr
		break
	}
	summary.NextSchoolDayDate = nextDate

	all, _ := s.ListAssignments("")
	for _, a := range all {
		if a.TeacherID != teacherID {
			continue
		}
		if a.Date == todayStr {
			summary.Today = append(summary.Today, a)
		} else if nextDate != "" && a.Date == nextDate {
			summary.NextSchoolDay = append(summary.NextSchoolDay, a)
		}
	}

	swaps, _ := s.ListSwapRequests()
	for _, sw := range swaps {
		if sw.Status == "PENDING" && (sw.ToTeacherID == teacherID || sw.FromTeacherID == teacherID) {
			summary.PendingSwaps = append(summary.PendingSwaps, sw)
		}
	}
	return summary, nil
}
