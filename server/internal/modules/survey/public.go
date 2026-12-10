package survey

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// PublicTeacherOption은 기명 공개 설문에서 교사 명단 드롭다운에 노출할 최소 정보입니다.
type PublicTeacherOption struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Subject    string `json:"subject,omitempty"`
	Department string `json:"department,omitempty"`
}

// PublicSurveyView는 교육메신저 등 외부 링크로 접속한 교사에게 내려주는 설문 응답 화면 데이터입니다.
type PublicSurveyView struct {
	Survey     Survey                `json:"survey"`
	SchoolName string                `json:"schoolName,omitempty"`
	NotStarted bool                  `json:"notStarted"`
	Closed     bool                  `json:"closed"`
	Teachers   []PublicTeacherOption `json:"teachers,omitempty"`
}

// PublicRespondInput은 무로그인 외부 링크 설문 응답 요청 구조입니다.
type PublicRespondInput struct {
	Token      string                  `json:"token"`
	ClientKey  string                  `json:"clientKey"`
	TeacherID  string                  `json:"teacherId,omitempty"`
	ManualName string                  `json:"manualName,omitempty"`
	ManualDept string                  `json:"manualDept,omitempty"`
	Answers    map[string]SurveyAnswer `json:"answers"`
}

func (s *Service) findSurveyByShareToken(token string) (*Survey, error) {
	clean := strings.TrimSpace(token)
	if clean == "" {
		return nil, errors.New("유효한 설문 링크 토큰이 필요합니다")
	}
	all, err := database.LoadCollection[Survey](s.store, colSurveys)
	if err != nil {
		return nil, err
	}
	for i := range all {
		if all[i].AllowPublicLink && strings.TrimSpace(all[i].ShareToken) == clean {
			cp := all[i]
			return &cp, nil
		}
	}
	return nil, errors.New("설문 링크가 유효하지 않거나 외부 링크 응답이 비활성화되었습니다")
}

// GetPublicSurveyByToken은 보안 공유 토큰으로 공개 설문과 기명 드롭다운 교사 목록을 조회합니다.
func (s *Service) GetPublicSurveyByToken(token, schoolName string, teachers []protocol.Teacher) (PublicSurveyView, error) {
	sv, err := s.findSurveyByShareToken(token)
	if err != nil {
		return PublicSurveyView{}, err
	}
	now := time.Now()
	closed := isSurveyClosed(*sv, now)
	notStarted := !closed && isSurveyNotStarted(*sv, now)

	var opts []PublicTeacherOption
	if !sv.Anonymous && strings.ToUpper(strings.TrimSpace(sv.PublicNameMode)) != "MANUAL" {
		for _, t := range teachers {
			if t.Inactive || !isFacultyEligible(t, sv.TargetScope, sv.TargetDept) {
				continue
			}
			opts = append(opts, PublicTeacherOption{
				ID:         t.ID,
				Name:       t.Name,
				Subject:    t.Subject,
				Department: t.Department,
			})
		}
		sort.Slice(opts, func(i, j int) bool {
			return opts[i].Name < opts[j].Name
		})
	}
	return PublicSurveyView{
		Survey:     *sv,
		SchoolName: schoolName,
		NotStarted: notStarted,
		Closed:     closed,
		Teachers:   opts,
	}, nil
}

// SubmitPublicResponse는 로그인 없이 외부 링크로 제출된 응답을 검증·저장합니다.
func (s *Service) SubmitPublicResponse(in PublicRespondInput, teachers []protocol.Teacher) error {
	sv, err := s.findSurveyByShareToken(in.Token)
	if err != nil {
		return err
	}
	now := time.Now()
	if isSurveyNotStarted(*sv, now) {
		return fmt.Errorf("설문 시작 전입니다 (시작: %s)", sv.StartAt)
	}
	if isSurveyClosed(*sv, now) {
		return errors.New("이미 마감된 설문입니다")
	}
	if in.Answers == nil {
		in.Answers = map[string]SurveyAnswer{}
	}
	for idx, q := range sv.Questions {
		if err := validateAnswer(idx+1, q, in.Answers[q.ID]); err != nil {
			return err
		}
	}

	nowStr := now.Format(time.RFC3339)
	clientKey := strings.TrimSpace(in.ClientKey)
	if clientKey == "" {
		clientKey = randomHex(8)
	}

	if sv.Anonymous {
		partID := fmt.Sprintf("%s|pub-%s", sv.ID, clientKey)
		if prev, _ := database.LoadRecord[SurveyParticipant](s.store, colParticipants, partID); prev != nil {
			return errors.New("이 기기에서 이미 참여한 설문입니다")
		}
		partRec := SurveyParticipant{
			ID:          partID,
			SurveyID:    sv.ID,
			TeacherID:   "pub-" + clientKey,
			TeacherName: "외부링크(익명)",
			SubmittedAt: nowStr,
		}
		respRec := SurveyResponse{
			ID:          fmt.Sprintf("anon-%s-%s", sv.ID, randomHex(8)),
			SurveyID:    sv.ID,
			Answers:     in.Answers,
			SubmittedAt: nowStr,
		}
		return s.store.WithTx(func(tx *database.TxStore) error {
			if err := tx.SaveRecord(colParticipants, partRec.ID, partRec); err != nil {
				return err
			}
			return tx.SaveRecord(colResponses, respRec.ID, respRec)
		})
	}

	// 기명 설문: 교사 드롭다운 선택 또는 성명 수기 입력
	var respID, respName, respDept, partKey string
	tid := strings.TrimSpace(in.TeacherID)
	mode := strings.ToUpper(strings.TrimSpace(sv.PublicNameMode))
	if tid != "" && mode != "MANUAL" {
		for _, t := range teachers {
			if t.ID == tid && !t.Inactive {
				respID = t.ID
				respName = t.Name
				respDept = t.Department
				partKey = t.ID
				break
			}
		}
		if respID == "" {
			return errors.New("선택한 교사 정보를 찾을 수 없습니다")
		}
	} else {
		if mode == "DROPDOWN" {
			return errors.New("교사 명단에서 성명을 선택해 주세요")
		}
		respName = strings.TrimSpace(in.ManualName)
		respDept = strings.TrimSpace(in.ManualDept)
		if respName == "" {
			return errors.New("응답자 성명을 입력해 주세요")
		}
		respID = "pubname-" + respName
		partKey = respID
	}

	partID := fmt.Sprintf("%s|%s", sv.ID, partKey)
	if prev, _ := database.LoadRecord[SurveyParticipant](s.store, colParticipants, partID); prev != nil {
		if !sv.AllowEdit {
			return errors.New("이미 참여한 설문입니다")
		}
	}

	partRec := SurveyParticipant{
		ID:          partID,
		SurveyID:    sv.ID,
		TeacherID:   respID,
		TeacherName: respName,
		SubmittedAt: nowStr,
	}
	respRec := SurveyResponse{
		ID:             partID,
		SurveyID:       sv.ID,
		RespondentID:   respID,
		RespondentName: respName,
		RespondentDept: respDept,
		Answers:        in.Answers,
		SubmittedAt:    nowStr,
	}
	return s.store.WithTx(func(tx *database.TxStore) error {
		if err := tx.SaveRecord(colParticipants, partRec.ID, partRec); err != nil {
			return err
		}
		return tx.SaveRecord(colResponses, respRec.ID, respRec)
	})
}
