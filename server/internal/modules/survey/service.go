package survey

import (
	"crypto/rand"
	"encoding/hex"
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

const (
	colSurveys      = "surveys"
	colParticipants = "survey_participants"
	colResponses    = "survey_responses"
)

// Service는 교직원 설문조사 생성·응답·익명 분리 저장·통계 집계를 담당합니다.
type Service struct {
	store *database.Store
	bus   *eventbus.Bus
}

func NewService(store *database.Store, bus *eventbus.Bus) *Service {
	return &Service{store: store, bus: bus}
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func isFacultyEligible(t protocol.Teacher, scope, dept string) bool {
	if strings.EqualFold(strings.TrimSpace(t.Username), "admin") || strings.TrimSpace(t.ID) == "admin" || strings.TrimSpace(t.Subject) == "시스템" {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(scope), "DEPT") && strings.TrimSpace(dept) != "" {
		want := strings.TrimSpace(dept)
		if strings.TrimSpace(t.Department) == want {
			return true
		}
		for _, sd := range t.SubDepartments {
			if strings.TrimSpace(sd) == want {
				return true
			}
		}
		return false
	}
	return true
}

func normalizeDateTimeStr(raw string) string {
	s := strings.TrimSpace(strings.ReplaceAll(raw, "T", " "))
	if len(s) > 16 {
		s = s[:16]
	}
	return s
}

func isSurveyNotStarted(s Survey, now time.Time) bool {
	st := normalizeDateTimeStr(s.StartAt)
	if st == "" {
		return false
	}
	if len(st) == 10 {
		st += " 00:00"
	}
	return now.Format("2006-01-02 15:04") < st
}

func isSurveyClosed(s Survey, now time.Time) bool {
	if strings.EqualFold(strings.TrimSpace(s.Status), "CLOSED") {
		return true
	}
	dl := normalizeDateTimeStr(s.Deadline)
	if dl == "" {
		return false
	}
	if len(dl) == 10 {
		dl += " 23:59"
	}
	return now.Format("2006-01-02 15:04") > dl
}

func normalizeSurveyInput(in Survey) (Survey, error) {
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		return in, errors.New("설문 제목을 입력해 주세요")
	}
	if len(in.Questions) == 0 {
		return in, errors.New("최소 1개 이상의 문항을 추가해 주세요")
	}
	if strings.TrimSpace(in.TargetScope) == "" {
		in.TargetScope = "ALL"
	}
	if strings.TrimSpace(in.Status) == "" {
		in.Status = "OPEN"
	}
	in.StartAt = normalizeDateTimeStr(in.StartAt)
	in.Deadline = normalizeDateTimeStr(in.Deadline)
	if in.StartAt != "" && in.Deadline != "" && in.StartAt > in.Deadline {
		return in, errors.New("설문 시작일시가 마감일시보다 늦을 수 없습니다")
	}
	mode := strings.ToUpper(strings.TrimSpace(in.PublicNameMode))
	if mode != "BOTH" && mode != "DROPDOWN" && mode != "MANUAL" {
		mode = "BOTH"
	}
	in.PublicNameMode = mode
	for i := range in.Questions {
		q := &in.Questions[i]
		if strings.TrimSpace(q.ID) == "" {
			q.ID = fmt.Sprintf("q-%d-%s", i+1, randomHex(3))
		}
		q.Title = strings.TrimSpace(q.Title)
		if q.Title == "" {
			return in, fmt.Errorf("%d번 문항의 제목을 입력해 주세요", i+1)
		}
		q.Type = strings.ToUpper(strings.TrimSpace(q.Type))
		switch q.Type {
		case "SINGLE", "MULTI", "DROPDOWN":
			var clean []string
			for _, o := range q.Options {
				if t := strings.TrimSpace(o); t != "" {
					clean = append(clean, t)
				}
			}
			if len(clean) < 2 {
				return in, fmt.Errorf("%d번 문항은 선택지를 최소 2개 이상 입력해 주세요", i+1)
			}
			q.Options = clean
		case "SCALE":
			if q.ScaleMin <= 0 {
				q.ScaleMin = 1
			}
			if q.ScaleMax < q.ScaleMin {
				q.ScaleMax = 5
			}
		case "GRID":
			var rows, cols []string
			for _, r := range q.GridRows {
				if t := strings.TrimSpace(r); t != "" {
					rows = append(rows, t)
				}
			}
			for _, c := range q.GridCols {
				if t := strings.TrimSpace(c); t != "" {
					cols = append(cols, t)
				}
			}
			if len(rows) == 0 || len(cols) < 2 {
				return in, fmt.Errorf("%d번 표형 문항은 행 항목 1개 이상, 열 척도 2개 이상이 필요합니다", i+1)
			}
			q.GridRows = rows
			q.GridCols = cols
		case "SHORT", "LONG":
			// ok
		default:
			return in, fmt.Errorf("%d번 문항의 유형(%s)이 올바르지 않습니다", i+1, q.Type)
		}
	}
	return in, nil
}

// CreateSurvey는 로그인한 모든 교사(일반교사 포함)가 새 설문을 생성할 수 있도록 저장합니다.
func (s *Service) CreateSurvey(actor protocol.Teacher, in Survey) (Survey, error) {
	norm, err := normalizeSurveyInput(in)
	if err != nil {
		return Survey{}, err
	}
	now := time.Now().Format(time.RFC3339)
	norm.ID = "srv-" + randomHex(6)
	norm.CreatorID = actor.ID
	norm.CreatorName = actor.Name
	if strings.TrimSpace(norm.Department) == "" {
		norm.Department = strings.TrimSpace(actor.Department)
	}
	norm.Status = "OPEN"
	if norm.AllowPublicLink && strings.TrimSpace(norm.ShareToken) == "" {
		norm.ShareToken = randomHex(8)
	}
	norm.CreatedAt = now
	norm.UpdatedAt = now
	if err := s.store.SaveRecord(colSurveys, norm.ID, norm); err != nil {
		return Survey{}, err
	}
	return norm, nil
}

// UpdateSurvey는 작성자 본인 또는 최고관리자가 설문 내용을 수정할 때 사용합니다.
func (s *Service) UpdateSurvey(actor protocol.Teacher, in Survey) (Survey, error) {
	if strings.TrimSpace(in.ID) == "" {
		return Survey{}, errors.New("수정할 설문 ID가 필요합니다")
	}
	existing, err := database.LoadRecord[Survey](s.store, colSurveys, in.ID)
	if err != nil || existing == nil {
		return Survey{}, errors.New("설문을 찾을 수 없습니다")
	}
	if existing.CreatorID != actor.ID && !auth.HasRole(&actor, protocol.RoleMaster) {
		return Survey{}, errors.New("설문 작성자 본인 또는 최고관리자만 수정할 수 있습니다")
	}
	norm, err := normalizeSurveyInput(in)
	if err != nil {
		return Survey{}, err
	}
	norm.ID = existing.ID
	norm.CreatorID = existing.CreatorID
	norm.CreatorName = existing.CreatorName
	norm.CreatedAt = existing.CreatedAt
	if strings.TrimSpace(existing.ShareToken) != "" {
		norm.ShareToken = existing.ShareToken
	} else if norm.AllowPublicLink {
		norm.ShareToken = randomHex(8)
	}
	norm.UpdatedAt = time.Now().Format(time.RFC3339)
	if err := s.store.SaveRecord(colSurveys, norm.ID, norm); err != nil {
		return Survey{}, err
	}
	return norm, nil
}

// SetSurveyStatus는 작성자 또는 최고관리자가 설문을 마감/재개합니다.
func (s *Service) SetSurveyStatus(actor protocol.Teacher, surveyID, status string) (Survey, error) {
	existing, err := database.LoadRecord[Survey](s.store, colSurveys, surveyID)
	if err != nil || existing == nil {
		return Survey{}, errors.New("설문을 찾을 수 없습니다")
	}
	if existing.CreatorID != actor.ID && !auth.HasRole(&actor, protocol.RoleMaster) {
		return Survey{}, errors.New("설문 작성자 본인 또는 최고관리자만 상태를 변경할 수 있습니다")
	}
	st := strings.ToUpper(strings.TrimSpace(status))
	if st != "OPEN" && st != "CLOSED" {
		st = "CLOSED"
	}
	existing.Status = st
	existing.UpdatedAt = time.Now().Format(time.RFC3339)
	if err := s.store.SaveRecord(colSurveys, existing.ID, *existing); err != nil {
		return Survey{}, err
	}
	return *existing, nil
}

// DeleteSurvey는 작성자 또는 최고관리자가 설문과 연관 참여·응답 기록을 함께 삭제합니다.
func (s *Service) DeleteSurvey(actor protocol.Teacher, surveyID string) error {
	existing, err := database.LoadRecord[Survey](s.store, colSurveys, surveyID)
	if err != nil || existing == nil {
		return errors.New("설문을 찾을 수 없습니다")
	}
	if existing.CreatorID != actor.ID && !auth.HasRole(&actor, protocol.RoleMaster) {
		return errors.New("설문 작성자 본인 또는 최고관리자만 삭제할 수 있습니다")
	}
	parts, _ := database.LoadCollection[SurveyParticipant](s.store, colParticipants)
	for _, p := range parts {
		if p.SurveyID == surveyID {
			_ = s.store.DeleteRecord(colParticipants, p.ID)
		}
	}
	resps, _ := database.LoadCollection[SurveyResponse](s.store, colResponses)
	for _, r := range resps {
		if r.SurveyID == surveyID {
			_ = s.store.DeleteRecord(colResponses, r.ID)
		}
	}
	return s.store.DeleteRecord(colSurveys, surveyID)
}

// ListSurveys는 교직원 설문 목록과 응답률·본인 참여 여부·권한을 반환합니다.
func (s *Service) ListSurveys(actor protocol.Teacher, teachers []protocol.Teacher) ([]SurveyListItem, error) {
	surveys, err := database.LoadCollection[Survey](s.store, colSurveys)
	if err != nil {
		return nil, err
	}
	parts, _ := database.LoadCollection[SurveyParticipant](s.store, colParticipants)
	countBySurvey := make(map[string]int)
	myDone := make(map[string]bool)
	for _, p := range parts {
		countBySurvey[p.SurveyID]++
		if p.TeacherID == actor.ID {
			myDone[p.SurveyID] = true
		}
	}
	now := time.Now()
	isMaster := auth.HasRole(&actor, protocol.RoleMaster)
	items := make([]SurveyListItem, 0, len(surveys))
	for _, sv := range surveys {
		targetCnt := 0
		for _, tc := range teachers {
			if isFacultyEligible(tc, sv.TargetScope, sv.TargetDept) {
				targetCnt++
			}
		}
		canManage := sv.CreatorID == actor.ID || isMaster
		closed := isSurveyClosed(sv, now)
		pending := !closed && isSurveyNotStarted(sv, now)
		items = append(items, SurveyListItem{
			Survey:           sv,
			ResponseCount:    countBySurvey[sv.ID],
			TargetCount:      targetCnt,
			RespondedByMe:    myDone[sv.ID],
			EffectivePending: pending,
			EffectiveClosed:  closed,
			CanManage:        canManage,
			CanViewStats:     canManage || sv.ShowResultToAll,
		})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].EffectiveClosed != items[j].EffectiveClosed {
			return !items[i].EffectiveClosed
		}
		return items[i].CreatedAt > items[j].CreatedAt
	})
	return items, nil
}

// SubmitResponse는 교사 응답을 검증하고, 익명 설문일 경우 참여자 테이블과 응답 테이블을 완전 분리 저장합니다.
func (s *Service) SubmitResponse(actor protocol.Teacher, surveyID string, answers map[string]SurveyAnswer) error {
	sv, err := database.LoadRecord[Survey](s.store, colSurveys, surveyID)
	if err != nil || sv == nil {
		return errors.New("설문을 찾을 수 없습니다")
	}
	now := time.Now()
	if isSurveyNotStarted(*sv, now) {
		return fmt.Errorf("설문 시작 전입니다 (시작: %s)", sv.StartAt)
	}
	if isSurveyClosed(*sv, now) {
		return errors.New("이미 마감된 설문입니다")
	}
	partID := fmt.Sprintf("%s|%s", sv.ID, actor.ID)
	prevPart, _ := database.LoadRecord[SurveyParticipant](s.store, colParticipants, partID)
	if prevPart != nil {
		if sv.Anonymous || !sv.AllowEdit {
			return errors.New("이미 참여한 설문입니다")
		}
	}
	if answers == nil {
		answers = map[string]SurveyAnswer{}
	}
	for idx, q := range sv.Questions {
		ans := answers[q.ID]
		if err := validateAnswer(idx+1, q, ans); err != nil {
			return err
		}
	}

	nowStr := now.Format(time.RFC3339)
	partRec := SurveyParticipant{
		ID:          partID,
		SurveyID:    sv.ID,
		TeacherID:   actor.ID,
		TeacherName: actor.Name,
		SubmittedAt: nowStr,
	}
	var respRec SurveyResponse
	if sv.Anonymous {
		// 익명 모드: 랜덤 응답 ID 사용 및 응답자 정보 완전 미기록 (역추적 불가)
		respRec = SurveyResponse{
			ID:          fmt.Sprintf("anon-%s-%s", sv.ID, randomHex(8)),
			SurveyID:    sv.ID,
			Answers:     answers,
			SubmittedAt: nowStr,
		}
	} else {
		respRec = SurveyResponse{
			ID:             partID,
			SurveyID:       sv.ID,
			RespondentID:   actor.ID,
			RespondentName: actor.Name,
			RespondentDept: actor.Department,
			Answers:        answers,
			SubmittedAt:    nowStr,
		}
	}
	return s.store.WithTx(func(tx *database.TxStore) error {
		if err := tx.SaveRecord(colParticipants, partRec.ID, partRec); err != nil {
			return err
		}
		return tx.SaveRecord(colResponses, respRec.ID, respRec)
	})
}

func validateAnswer(num int, q SurveyQuestion, ans SurveyAnswer) error {
	switch q.Type {
	case "SINGLE", "DROPDOWN":
		if q.Required && strings.TrimSpace(ans.Choice) == "" {
			return fmt.Errorf("%d번 문항('%s')에 응답해 주세요", num, q.Title)
		}
	case "MULTI":
		if q.Required && len(ans.Choices) == 0 {
			return fmt.Errorf("%d번 문항('%s')에서 1개 이상 선택해 주세요", num, q.Title)
		}
		if q.MaxSelect > 0 && len(ans.Choices) > q.MaxSelect {
			return fmt.Errorf("%d번 문항('%s')은 최대 %d개까지 선택할 수 있습니다", num, q.Title, q.MaxSelect)
		}
	case "SCALE":
		if q.Required && (ans.Scale < q.ScaleMin || ans.Scale > q.ScaleMax) {
			return fmt.Errorf("%d번 문항('%s')의 점수를 선택해 주세요", num, q.Title)
		}
	case "SHORT", "LONG":
		if q.Required && strings.TrimSpace(ans.Text) == "" {
			return fmt.Errorf("%d번 문항('%s')의 답변을 입력해 주세요", num, q.Title)
		}
	case "GRID":
		if q.Required {
			for _, row := range q.GridRows {
				if strings.TrimSpace(ans.Grid[row]) == "" {
					return fmt.Errorf("%d번 표형 문항의 '%s' 항목을 선택해 주세요", num, row)
				}
			}
		}
	}
	return nil
}
