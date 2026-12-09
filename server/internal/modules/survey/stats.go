package survey

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/auth"
)

// GetStats는 문항별 통계 집계 및(기명 설문 시) 응답 원자료 표를 산출합니다.
func (s *Service) GetStats(actor protocol.Teacher, surveyID string, teachers []protocol.Teacher) (SurveyStatsReport, error) {
	sv, err := database.LoadRecord[Survey](s.store, colSurveys, surveyID)
	if err != nil || sv == nil {
		return SurveyStatsReport{}, errors.New("설문을 찾을 수 없습니다")
	}
	canManage := sv.CreatorID == actor.ID || auth.HasRole(&actor, protocol.RoleMaster)
	if !canManage && !sv.ShowResultToAll {
		return SurveyStatsReport{}, errors.New("이 설문의 통계 결과는 작성자 또는 관리자만 열람할 수 있습니다")
	}

	targetCnt := 0
	for _, tc := range teachers {
		if isFacultyEligible(tc, sv.TargetScope, sv.TargetDept) {
			targetCnt++
		}
	}
	allResps, _ := database.LoadCollection[SurveyResponse](s.store, colResponses)
	var resps []SurveyResponse
	for _, r := range allResps {
		if r.SurveyID == sv.ID {
			resps = append(resps, r)
		}
	}
	respCnt := len(resps)
	ratePct := 0.0
	if targetCnt > 0 {
		ratePct = math.Round(float64(respCnt)*1000/float64(targetCnt)) / 10
	}

	qStats := make([]QuestionStat, 0, len(sv.Questions))
	for _, q := range sv.Questions {
		qStats = append(qStats, computeQuestionStat(q, resps))
	}

	var namedRows []NamedResponseRow
	if !sv.Anonymous {
		sort.Slice(resps, func(i, j int) bool { return resps[i].SubmittedAt < resps[j].SubmittedAt })
		for _, r := range resps {
			vals := make(map[string]string, len(sv.Questions))
			for _, q := range sv.Questions {
				vals[q.ID] = formatAnswerDisplay(q, r.Answers[q.ID])
			}
			namedRows = append(namedRows, NamedResponseRow{
				RespondentName: r.RespondentName,
				RespondentDept: r.RespondentDept,
				SubmittedAt:    r.SubmittedAt,
				Values:         vals,
			})
		}
	}

	return SurveyStatsReport{
		Survey:          *sv,
		TargetCount:     targetCnt,
		ResponseCount:   respCnt,
		ResponseRatePct: ratePct,
		Questions:       qStats,
		NamedRows:       namedRows,
	}, nil
}

func computeQuestionStat(q SurveyQuestion, resps []SurveyResponse) QuestionStat {
	st := QuestionStat{QuestionID: q.ID, Type: q.Type, Title: q.Title}
	switch q.Type {
	case "SINGLE", "DROPDOWN":
		counts := make(map[string]int)
		for _, r := range resps {
			if c := strings.TrimSpace(r.Answers[q.ID].Choice); c != "" {
				counts[c]++
				st.Answered++
			}
		}
		for _, opt := range q.Options {
			cnt := counts[opt]
			pct := 0.0
			if st.Answered > 0 {
				pct = math.Round(float64(cnt)*1000/float64(st.Answered)) / 10
			}
			st.Options = append(st.Options, OptionCount{Label: opt, Count: cnt, Pct: pct})
		}
	case "MULTI":
		counts := make(map[string]int)
		for _, r := range resps {
			chs := r.Answers[q.ID].Choices
			if len(chs) > 0 {
				st.Answered++
				for _, c := range chs {
					counts[strings.TrimSpace(c)]++
				}
			}
		}
		for _, opt := range q.Options {
			cnt := counts[opt]
			pct := 0.0
			if st.Answered > 0 {
				pct = math.Round(float64(cnt)*1000/float64(st.Answered)) / 10
			}
			st.Options = append(st.Options, OptionCount{Label: opt, Count: cnt, Pct: pct})
		}
	case "SCALE":
		counts := make(map[int]int)
		sum := 0
		for _, r := range resps {
			v := r.Answers[q.ID].Scale
			if v >= q.ScaleMin && v <= q.ScaleMax {
				counts[v]++
				sum += v
				st.Answered++
			}
		}
		if st.Answered > 0 {
			st.ScaleAvg = math.Round(float64(sum)*100/float64(st.Answered)) / 100
		}
		for v := q.ScaleMin; v <= q.ScaleMax; v++ {
			cnt := counts[v]
			pct := 0.0
			if st.Answered > 0 {
				pct = math.Round(float64(cnt)*1000/float64(st.Answered)) / 10
			}
			st.ScaleDist = append(st.ScaleDist, OptionCount{Label: fmt.Sprintf("%d점", v), Count: cnt, Pct: pct})
		}
	case "SHORT", "LONG":
		for _, r := range resps {
			if txt := strings.TrimSpace(r.Answers[q.ID].Text); txt != "" {
				st.Texts = append(st.Texts, txt)
				st.Answered++
			}
		}
	case "GRID":
		st.GridCols = q.GridCols
		for _, row := range q.GridRows {
			rowStat := GridRowStat{Row: row, Counts: make(map[string]int)}
			for _, r := range resps {
				if col := strings.TrimSpace(r.Answers[q.ID].Grid[row]); col != "" {
					rowStat.Counts[col]++
					rowStat.Total++
				}
			}
			st.GridRows = append(st.GridRows, rowStat)
		}
		for _, r := range resps {
			if len(r.Answers[q.ID].Grid) > 0 {
				st.Answered++
			}
		}
	}
	return st
}

func formatAnswerDisplay(q SurveyQuestion, ans SurveyAnswer) string {
	switch q.Type {
	case "SINGLE", "DROPDOWN":
		return ans.Choice
	case "MULTI":
		return strings.Join(ans.Choices, ", ")
	case "SCALE":
		if ans.Scale > 0 {
			return fmt.Sprintf("%d점", ans.Scale)
		}
	case "SHORT", "LONG":
		return ans.Text
	case "GRID":
		var parts []string
		for _, row := range q.GridRows {
			if v := ans.Grid[row]; v != "" {
				parts = append(parts, fmt.Sprintf("%s:%s", row, v))
			}
		}
		return strings.Join(parts, " / ")
	}
	return ""
}
