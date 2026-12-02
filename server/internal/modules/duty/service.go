package duty

import (
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
)

const (
	colDutyConfig      = "duty_configs"
	colDutyAssignments = "duty_assignments"
	colDutySwaps       = "duty_swaps"
	defaultConfigID    = "default"
)

// Service는 급식지도·등하교 정문지도 등 생활·안전지도 당번 자동 순환 편성, 1:1 교대 및 D-1/당일 알림을 제공합니다.
type Service struct {
	store *database.Store
	bus   *eventbus.Bus
}

// NewService는 생활·안전지도 모듈 서비스를 생성합니다.
func NewService(store *database.Store, bus *eventbus.Bus) *Service {
	return &Service{store: store, bus: bus}
}

// DefaultDutyConfig는 학교 현장 표준 생활·안전지도 기본 프리셋을 반환합니다.
func DefaultDutyConfig() protocol.DutyConfig {
	return protocol.DutyConfig{
		ID: defaultConfigID,
		Types: []protocol.DutyTypeConfig{
			{
				ID:        "morning_gate",
				Name:      "등교 정문지도",
				TimeRange: "08:00~08:30",
				Zones:     []string{"정문", "후문"},
				Weekdays:  []int{1, 2, 3, 4, 5},
				Enabled:   true,
			},
			{
				ID:             "lunch_duty",
				Name:           "급식지도",
				TimeRange:      "12:30~13:20",
				Zones:          []string{"급식실 입구", "배식대"},
				Weekdays:       []int{1, 2, 3, 4, 5},
				Enabled:        true,
				ExcludePeriod4: true,
			},
			{
				ID:        "after_school",
				Name:      "하교 생활지도",
				TimeRange: "16:00~16:30",
				Zones:     []string{"정문"},
				Weekdays:  []int{1, 2, 3, 4, 5},
				Enabled:   false,
			},
			{
				ID:        "night_study",
				Name:      "야간자율학습 감독",
				TimeRange: "19:00~21:00",
				Zones:     []string{"자습실 1"},
				Weekdays:  []int{1, 2, 3, 4, 5},
				Enabled:   false,
			},
		},
		AlertDayBefore: true,
	}
}

// GetConfig는 학교 생활·안전지도 설정을 조회합니다.
func (s *Service) GetConfig() (protocol.DutyConfig, error) {
	rec, err := database.LoadRecord[protocol.DutyConfig](s.store, colDutyConfig, defaultConfigID)
	if err != nil || rec == nil || len(rec.Types) == 0 {
		return DefaultDutyConfig(), nil
	}
	return *rec, nil
}

// SaveConfig는 생활·안전지도 유형·구역·면제자 설정을 저장합니다.
func (s *Service) SaveConfig(cfg protocol.DutyConfig) (protocol.DutyConfig, error) {
	cfg.ID = defaultConfigID
	if len(cfg.Types) == 0 {
		return cfg, fmt.Errorf("최소 1개 이상의 지도 유형을 설정해 주세요")
	}
	for i := range cfg.Types {
		cfg.Types[i].ID = strings.TrimSpace(cfg.Types[i].ID)
		cfg.Types[i].Name = strings.TrimSpace(cfg.Types[i].Name)
		if cfg.Types[i].ID == "" {
			cfg.Types[i].ID = fmt.Sprintf("duty-%d-%d", time.Now().UnixNano(), i)
		}
		if cfg.Types[i].Name == "" {
			return cfg, fmt.Errorf("지도 유형 이름을 입력해 주세요")
		}
		cleanZones := make([]string, 0, len(cfg.Types[i].Zones))
		for _, z := range cfg.Types[i].Zones {
			if t := strings.TrimSpace(z); t != "" {
				cleanZones = append(cleanZones, t)
			}
		}
		if len(cleanZones) == 0 {
			cleanZones = []string{"기본 구역"}
		}
		cfg.Types[i].Zones = cleanZones
		if len(cfg.Types[i].Weekdays) == 0 {
			cfg.Types[i].Weekdays = []int{1, 2, 3, 4, 5}
		}
	}
	cfg.UpdatedAt = time.Now().Format(time.RFC3339)
	if err := s.store.SaveRecord(colDutyConfig, defaultConfigID, cfg); err != nil {
		return cfg, err
	}
	return cfg, nil
}

// ListAssignments는 지정된 월(YYYY-MM, 비어있으면 전체)의 생활·안전지도 당번 목록을 날짜순 반환합니다.
func (s *Service) ListAssignments(monthPrefix string) ([]protocol.DutyAssignment, error) {
	all, err := database.LoadCollection[protocol.DutyAssignment](s.store, colDutyAssignments)
	if err != nil {
		return nil, err
	}
	prefix := strings.TrimSpace(monthPrefix)
	out := make([]protocol.DutyAssignment, 0, len(all))
	for _, a := range all {
		if prefix != "" && !strings.HasPrefix(a.Date, prefix) {
			continue
		}
		out = append(out, a)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Date != out[j].Date {
			return out[i].Date < out[j].Date
		}
		if out[i].TimeRange != out[j].TimeRange {
			return out[i].TimeRange < out[j].TimeRange
		}
		if out[i].TypeName != out[j].TypeName {
			return out[i].TypeName < out[j].TypeName
		}
		return out[i].Zone < out[j].Zone
	})
	return out, nil
}

// UpsertAssignment는 개별 당번 배정을 등록하거나 담당 교사를 수정합니다.
func (s *Service) UpsertAssignment(a protocol.DutyAssignment) (protocol.DutyAssignment, error) {
	a.Date = strings.TrimSpace(a.Date)
	if _, err := time.Parse("2006-01-02", a.Date); err != nil {
		return a, fmt.Errorf("날짜(YYYY-MM-DD) 형식이 올바르지 않습니다")
	}
	if strings.TrimSpace(a.TeacherID) == "" {
		return a, fmt.Errorf("배정할 교사를 선택해 주세요")
	}
	if tc, err := database.LoadRecord[protocol.Teacher](s.store, "teachers", a.TeacherID); err == nil && tc != nil {
		a.TeacherName = tc.Name
	}
	if a.ID == "" {
		a.ID = fmt.Sprintf("da-%s-%s-%d", a.Date, a.TypeID, time.Now().UnixNano())
	}
	if err := s.store.SaveRecord(colDutyAssignments, a.ID, a); err != nil {
		return a, err
	}
	s.publishUpdate("생활·안전지도 당번 변경", fmt.Sprintf("%s %s(%s) → %s", a.Date, a.TypeName, a.Zone, a.TeacherName), a)
	return a, nil
}

// DeleteAssignment는 당번 배정 1건을 삭제합니다.
func (s *Service) DeleteAssignment(id string) error {
	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("삭제할 당번 ID가 필요합니다")
	}
	if err := s.store.DeleteRecord(colDutyAssignments, id); err != nil {
		return err
	}
	s.publishUpdate("생활·안전지도 당번 삭제", "당번 배정이 삭제되었습니다.", map[string]string{"deletedId": id})
	return nil
}

// ClearAssignments는 특정 월(선택적으로 특정 지도 유형)의 당번 배정을 일괄 초기화합니다.
func (s *Service) ClearAssignments(monthPrefix, typeID string) (int, error) {
	month := strings.TrimSpace(monthPrefix)
	if month == "" {
		return 0, fmt.Errorf("초기화할 대상 월(YYYY-MM)을 지정해 주세요")
	}
	all, err := database.LoadCollection[protocol.DutyAssignment](s.store, colDutyAssignments)
	if err != nil {
		return 0, err
	}
	tID := strings.TrimSpace(typeID)
	targets := make([]string, 0)
	for _, a := range all {
		if !strings.HasPrefix(a.Date, month) {
			continue
		}
		if tID != "" && tID != "ALL" && a.TypeID != tID {
			continue
		}
		targets = append(targets, a.ID)
	}
	if err := s.store.WithTx(func(tx *database.TxStore) error {
		for _, id := range targets {
			if err := tx.DeleteRecord(colDutyAssignments, id); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return 0, err
	}
	s.publishUpdate("생활·안전지도 당번표 초기화", fmt.Sprintf("%s 당번 배정 %d건이 초기화되었습니다.", month, len(targets)), map[string]interface{}{"month": month, "count": len(targets)})
	return len(targets), nil
}

// ResetConfig는 생활·안전지도 유형·구역 설정을 기본 프리셋으로 복원합니다.
func (s *Service) ResetConfig() (protocol.DutyConfig, error) {
	def := DefaultDutyConfig()
	return s.SaveConfig(def)
}

// isHolidayOrExamDate는 학사일정상 공휴일·재량휴업일·휴업일·시험기간 여부를 판별합니다.
func isHolidayOrExamDate(dateStr string, events []protocol.SchoolEvent) bool {
	for _, ev := range events {
		start := strings.TrimSpace(ev.EventDate)
		end := strings.TrimSpace(ev.EndDate)
		if end == "" {
			end = start
		}
		if start == "" || dateStr < start || dateStr > end {
			continue
		}
		if ev.LinkType == protocol.EventLinkHoliday {
			return true
		}
		title := ev.Title
		if strings.Contains(title, "휴업") || strings.Contains(title, "공휴일") || strings.Contains(title, "방학") || strings.Contains(title, "고사") {
			return true
		}
	}
	return false
}

// isEligibleForDuty는 교사의 생활·안전지도 자동 배정 대상 여부와 출근 요일 적합성을 판별합니다.
func isEligibleForDuty(t protocol.Teacher, weekday int, exemptIDs []string) bool {
	if protocol.IsSystemAdminAccount(t) || t.IsParentHonorary {
		return false
	}
	if slices.Contains(exemptIDs, t.ID) {
		return false
	}
	pos := t.Position
	if strings.Contains(pos, "교장") || strings.Contains(pos, "교감") || strings.Contains(pos, "행정") || strings.Contains(pos, "영양") {
		return false
	}
	if t.TeacherType == protocol.TeacherTypeNutrition || t.TeacherType == protocol.TeacherTypeOther {
		return false
	}
	// 순회(오심) 또는 시간강사는 출근 요일이 지정된 경우 해당 요일에만 배정
	itType := strings.ToUpper(strings.TrimSpace(t.ItinerantType))
	if itType == "INCOMING" || t.TeacherType == protocol.TeacherTypePartTime {
		if len(t.ItinerantDays) > 0 && !slices.Contains(t.ItinerantDays, weekday) {
			return false
		}
	}
	if itType == "OUTGOING" && len(t.ItinerantOutDays) > 0 && slices.Contains(t.ItinerantOutDays, weekday) {
		return false
	}
	return true
}

// AutoAssign은 지정된 기간(startDate~endDate)에 대해 공휴일·휴업일·시험기간을 제외하고
// 교사별 누적 횟수를 균등하게 맞춰 생활·안전지도 당번을 자동 순환 편성합니다.
func (s *Service) AutoAssign(startDate, endDate string, typeIDs []string, overwrite bool) ([]protocol.DutyAssignment, error) {
	st, err := time.Parse("2006-01-02", strings.TrimSpace(startDate))
	if err != nil {
		return nil, fmt.Errorf("시작일(YYYY-MM-DD) 형식이 올바르지 않습니다")
	}
	ed, err := time.Parse("2006-01-02", strings.TrimSpace(endDate))
	if err != nil || ed.Before(st) {
		return nil, fmt.Errorf("종료일은 시작일과 같거나 이후여야 합니다")
	}
	if ed.Sub(st) > 190*24*time.Hour {
		return nil, fmt.Errorf("한 번에 최대 6개월(190일) 이내 기간만 자동 편성할 수 있습니다")
	}

	cfg, _ := s.GetConfig()
	teachers, err := database.LoadCollection[protocol.Teacher](s.store, "teachers")
	if err != nil {
		return nil, err
	}
	events, _ := database.LoadCollection[protocol.SchoolEvent](s.store, "school_events")
	existing, _ := database.LoadCollection[protocol.DutyAssignment](s.store, colDutyAssignments)

	targetTypes := make([]protocol.DutyTypeConfig, 0, len(cfg.Types))
	for _, tp := range cfg.Types {
		if !tp.Enabled {
			continue
		}
		if len(typeIDs) > 0 && !slices.Contains(typeIDs, tp.ID) {
			continue
		}
		targetTypes = append(targetTypes, tp)
	}
	if len(targetTypes) == 0 {
		return nil, fmt.Errorf("자동 편성할 활성화된 지도 유형이 없습니다")
	}

	// 기존 누적 횟수·최근 배정일 집계 (덮어쓰기 대상 기간은 제외하고 집계)
	totalCount := make(map[string]int)
	lastDate := make(map[string]string)
	existingBySlot := make(map[string]protocol.DutyAssignment)
	deleteIDs := make([]string, 0)

	for _, a := range existing {
		inRange := a.Date >= startDate && a.Date <= endDate && (len(typeIDs) == 0 || slices.Contains(typeIDs, a.TypeID))
		if overwrite && inRange {
			deleteIDs = append(deleteIDs, a.ID)
			continue
		}
		totalCount[a.TeacherID]++
		if a.Date > lastDate[a.TeacherID] {
			lastDate[a.TeacherID] = a.Date
		}
		existingBySlot[a.Date+"|"+a.TypeID+"|"+a.Zone] = a
	}

	created := make([]protocol.DutyAssignment, 0)
	for cur := st; !cur.After(ed); cur = cur.AddDate(0, 0, 1) {
		wd := int(cur.Weekday())
		if wd == 0 || wd == 6 {
			continue
		}
		dStr := cur.Format("2006-01-02")
		if isHolidayOrExamDate(dStr, events) {
			continue
		}
		assignedToday := make(map[string]bool)
		for _, a := range existing {
			if a.Date == dStr && !slices.Contains(deleteIDs, a.ID) {
				assignedToday[a.TeacherID] = true
			}
		}

		for _, tp := range targetTypes {
			if !slices.Contains(tp.Weekdays, wd) {
				continue
			}
			for _, zone := range tp.Zones {
				slotKey := dStr + "|" + tp.ID + "|" + zone
				if _, ok := existingBySlot[slotKey]; ok {
					continue
				}
				cands := make([]protocol.Teacher, 0, len(teachers))
				for _, tc := range teachers {
					if !isEligibleForDuty(tc, wd, cfg.ExemptTeacherIDs) {
						continue
					}
					if assignedToday[tc.ID] {
						continue
					}
					cands = append(cands, tc)
				}
				if len(cands) == 0 {
					continue
				}
				sort.Slice(cands, func(i, j int) bool {
					ci, cj := totalCount[cands[i].ID], totalCount[cands[j].ID]
					if ci != cj {
						return ci < cj
					}
					li, lj := lastDate[cands[i].ID], lastDate[cands[j].ID]
					if li != lj {
						return li < lj
					}
					return cands[i].Name < cands[j].Name
				})
				pick := cands[0]
				rec := protocol.DutyAssignment{
					ID:          fmt.Sprintf("da-%s-%s-%s", dStr, tp.ID, zone),
					Date:        dStr,
					TypeID:      tp.ID,
					TypeName:    tp.Name,
					TimeRange:   tp.TimeRange,
					Zone:        zone,
					TeacherID:   pick.ID,
					TeacherName: pick.Name,
				}
				created = append(created, rec)
				assignedToday[pick.ID] = true
				totalCount[pick.ID]++
				lastDate[pick.ID] = dStr
			}
		}
	}

	if err := s.store.WithTx(func(tx *database.TxStore) error {
		for _, id := range deleteIDs {
			if err := tx.DeleteRecord(colDutyAssignments, id); err != nil {
				return err
			}
		}
		for _, rec := range created {
			if err := tx.SaveRecord(colDutyAssignments, rec.ID, rec); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}

	s.publishUpdate("생활·안전지도 자동 순환 편성 완료", fmt.Sprintf("%s ~ %s 기간 총 %d건 자동 배정 완료", startDate, endDate, len(created)), map[string]interface{}{"count": len(created)})
	return created, nil
}

func (s *Service) publishUpdate(title, msg string, payload interface{}) {
	if s.bus != nil {
		s.bus.Publish(protocol.DomainEvent{
			Type:    protocol.EventDutyUpdated,
			Title:   title,
			Message: msg,
			Payload: payload,
		})
	}
}
