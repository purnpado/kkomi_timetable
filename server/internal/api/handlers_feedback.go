package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/ws"
)

const (
	demoFeedbackCollection       = "demo_feedbacks"
	demoFeedbackConfigCollection = "demo_feedback_config"
	demoFeedbackCooldown         = 30 * time.Second
)

// DemoFeedbackItem은 공개 체험 서버에서 접수된 사용자 의견·오류 제보 항목입니다.
type DemoFeedbackItem struct {
	ID            string `json:"id"`
	Category      string `json:"category"`                // BUG | FEATURE | PRAISE | ETC
	SchoolLevel   string `json:"schoolLevel,omitempty"`   // MIDDLE | HIGH | OTHER
	Nickname      string `json:"nickname,omitempty"`      // 작성자 닉네임 또는 직위(선택)
	Contact       string `json:"contact,omitempty"`       // 회신용 연락처/이메일(선택)
	Message       string `json:"message"`                 // 피드백 본문
	PageTab       string `json:"pageTab,omitempty"`       // 작성 당시 화면 키
	PageLabel     string `json:"pageLabel,omitempty"`     // 작성 당시 화면 한글명
	AppVersion    string `json:"appVersion,omitempty"`    // 서버 버전
	ActorName     string `json:"actorName,omitempty"`     // 체험 로그인 계정명
	Status        string `json:"status"`                  // NEW | REVIEWING | DONE
	AdminNote     string `json:"adminNote,omitempty"`     // 절대관리자 처리 메모
	GiteaIssueURL string `json:"giteaIssueUrl,omitempty"` // 자동 등록된 Gitea 이슈 주소
	CreatedAt     string `json:"createdAt"`
	UpdatedAt     string `json:"updatedAt,omitempty"`
}

// DemoFeedbackConfig는 체험 피드백함의 Gitea 이슈 자동 등록 연동 설정입니다.
type DemoFeedbackConfig struct {
	GiteaIssueAutoCreate bool `json:"giteaIssueAutoCreate"`
}

var feedbackRateState struct {
	mu       sync.Mutex
	lastPost map[string]time.Time
}

func resetFeedbackRateLimiterForTest() {
	feedbackRateState.mu.Lock()
	defer feedbackRateState.mu.Unlock()
	feedbackRateState.lastPost = nil
}

func clientIPFromRequest(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		first := strings.TrimSpace(strings.Split(xff, ",")[0])
		if first != "" {
			return first
		}
	}
	if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
		return xri
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

func checkAndMarkFeedbackCooldown(ip string) (bool, int) {
	feedbackRateState.mu.Lock()
	defer feedbackRateState.mu.Unlock()
	if feedbackRateState.lastPost == nil {
		feedbackRateState.lastPost = make(map[string]time.Time)
	}
	now := time.Now()
	if prev, ok := feedbackRateState.lastPost[ip]; ok {
		elapsed := now.Sub(prev)
		if elapsed < demoFeedbackCooldown {
			return false, int((demoFeedbackCooldown - elapsed).Seconds()) + 1
		}
	}
	feedbackRateState.lastPost[ip] = now
	return true, 0
}

func (a *ServerApp) loadDemoFeedbackConfig() DemoFeedbackConfig {
	cfg := DemoFeedbackConfig{}
	if saved, err := database.LoadRecord[DemoFeedbackConfig](a.Store, demoFeedbackConfigCollection, "default"); err == nil && saved != nil {
		cfg = *saved
	}
	return cfg
}

func (a *ServerApp) requireFeedbackAdmin(w http.ResponseWriter, r *http.Request) (*protocol.Teacher, bool) {
	actor, ok := a.requireRole(w, r, protocol.RoleMaster)
	if !ok {
		return nil, false
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		writeError(w, http.StatusForbidden, "체험 피드백함 관리는 시스템 절대관리자 계정만 접근할 수 있습니다")
		return nil, false
	}
	return actor, true
}

func categoryKoreanLabel(cat string) string {
	switch strings.ToUpper(strings.TrimSpace(cat)) {
	case "BUG":
		return "오류 제보"
	case "FEATURE":
		return "기능 제안"
	case "PRAISE":
		return "사용 소감"
	default:
		return "기타 의견"
	}
}

func (a *ServerApp) createGiteaIssueForFeedback(item DemoFeedbackItem) string {
	srcCfg := ws.LoadUpdateSourceConfig(a.Store)
	token, _ := ws.ResolveEffectiveToken(srcCfg)
	if token == "" || srcCfg.GiteaBaseURL == "" || srcCfg.GiteaRepo == "" {
		return ""
	}
	catLabel := categoryKoreanLabel(item.Category)
	titleText := fmt.Sprintf("[체험 피드백·%s] %s", catLabel, strings.TrimSpace(item.PageLabel))
	if strings.TrimSpace(item.PageLabel) == "" {
		titleText = fmt.Sprintf("[체험 피드백·%s] 사용자 의견 접수", catLabel)
	}
	bodyText := fmt.Sprintf(
		"### 체험 사이트 피드백 자동 등록\n- **유형:** %s\n- **화면:** %s (%s)\n- **버전:** %s\n- **학교급:** %s\n- **작성자:** %s\n- **연락처:** %s\n- **접수 시각:** %s\n\n---\n%s\n",
		catLabel,
		item.PageLabel,
		item.PageTab,
		item.AppVersion,
		item.SchoolLevel,
		item.Nickname,
		item.Contact,
		item.CreatedAt,
		item.Message,
	)
	payload, _ := json.Marshal(map[string]string{
		"title": titleText,
		"body":  bodyText,
	})
	endpoint := fmt.Sprintf("%s/api/v1/repos/%s/issues", strings.TrimRight(srcCfg.GiteaBaseURL, "/"), strings.Trim(srcCfg.GiteaRepo, "/"))
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return ""
	}
	req.Header.Set("Authorization", "token "+token)
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return ""
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusOK {
		return ""
	}
	var res struct {
		HTMLURL string `json:"html_url"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err == nil {
		return strings.TrimSpace(res.HTMLURL)
	}
	return ""
}

func (a *ServerApp) handleDemoFeedback(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPost:
		ip := clientIPFromRequest(r)
		if ok, waitSec := checkAndMarkFeedbackCooldown(ip); !ok {
			writeError(w, http.StatusTooManyRequests, fmt.Sprintf("잠시 후 다시 제출해 주세요 (%d초 뒤 가능)", waitSec))
			return
		}
		var req struct {
			Category    string `json:"category"`
			SchoolLevel string `json:"schoolLevel"`
			Nickname    string `json:"nickname"`
			Contact     string `json:"contact"`
			Message     string `json:"message"`
			PageTab     string `json:"pageTab"`
			PageLabel   string `json:"pageLabel"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, "요청 형식이 올바르지 않습니다")
			return
		}
		msg := strings.TrimSpace(req.Message)
		msgRunes := len([]rune(msg))
		if msgRunes < 5 {
			writeError(w, http.StatusBadRequest, "의견 내용을 5자 이상 입력해 주세요")
			return
		}
		if msgRunes > 2000 {
			writeError(w, http.StatusBadRequest, "의견 내용은 2,000자 이하로 입력해 주세요")
			return
		}
		cat := strings.ToUpper(strings.TrimSpace(req.Category))
		if cat != "BUG" && cat != "FEATURE" && cat != "PRAISE" && cat != "ETC" {
			cat = "FEATURE"
		}
		actorName := ""
		if actor := a.currentActor(r); actor != nil {
			actorName = actor.Name
		}
		nowStr := time.Now().Format("2006-01-02 15:04:05")
		item := DemoFeedbackItem{
			ID:          fmt.Sprintf("fb-%d", time.Now().UnixNano()),
			Category:    cat,
			SchoolLevel: strings.TrimSpace(req.SchoolLevel),
			Nickname:    strings.TrimSpace(req.Nickname),
			Contact:     strings.TrimSpace(req.Contact),
			Message:     msg,
			PageTab:     strings.TrimSpace(req.PageTab),
			PageLabel:   strings.TrimSpace(req.PageLabel),
			AppVersion:  ws.ServerVersion,
			ActorName:   actorName,
			Status:      "NEW",
			CreatedAt:   nowStr,
		}
		fbCfg := a.loadDemoFeedbackConfig()
		if fbCfg.GiteaIssueAutoCreate {
			if issueURL := a.createGiteaIssueForFeedback(item); issueURL != "" {
				item.GiteaIssueURL = issueURL
			}
		}
		if err := a.Store.SaveRecord(demoFeedbackCollection, item.ID, item); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, item)

	case http.MethodGet:
		if _, ok := a.requireFeedbackAdmin(w, r); !ok {
			return
		}
		items, err := database.LoadCollection[DemoFeedbackItem](a.Store, demoFeedbackCollection)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		sort.Slice(items, func(i, j int) bool {
			return items[i].CreatedAt > items[j].CreatedAt
		})
		counts := map[string]int{"TOTAL": len(items), "NEW": 0, "REVIEWING": 0, "DONE": 0}
		for _, it := range items {
			counts[it.Status]++
		}
		srcCfg := ws.LoadUpdateSourceConfig(a.Store)
		tok, src := ws.ResolveEffectiveToken(srcCfg)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"items":         items,
			"counts":        counts,
			"config":        a.loadDemoFeedbackConfig(),
			"hasGiteaToken": tok != "",
			"tokenSource":   src,
			"giteaRepo":     srcCfg.GiteaRepo,
		})

	case http.MethodPatch:
		if _, ok := a.requireFeedbackAdmin(w, r); !ok {
			return
		}
		var body struct {
			ID        string `json:"id"`
			Status    string `json:"status"`
			AdminNote string `json:"adminNote"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		item, err := database.LoadRecord[DemoFeedbackItem](a.Store, demoFeedbackCollection, strings.TrimSpace(body.ID))
		if err != nil || item == nil {
			writeError(w, http.StatusNotFound, "해당 피드백 항목을 찾을 수 없습니다")
			return
		}
		st := strings.ToUpper(strings.TrimSpace(body.Status))
		if st == "NEW" || st == "REVIEWING" || st == "DONE" {
			item.Status = st
		}
		item.AdminNote = strings.TrimSpace(body.AdminNote)
		item.UpdatedAt = time.Now().Format("2006-01-02 15:04:05")
		if err := a.Store.SaveRecord(demoFeedbackCollection, item.ID, *item); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, item)

	case http.MethodDelete:
		if _, ok := a.requireFeedbackAdmin(w, r); !ok {
			return
		}
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeError(w, http.StatusBadRequest, "삭제할 피드백 ID가 필요합니다")
			return
		}
		if err := a.Store.DeleteRecord(demoFeedbackCollection, id); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"deletedId": id})

	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func (a *ServerApp) handleDemoFeedbackConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireFeedbackAdmin(w, r); !ok {
		return
	}
	var cfg DemoFeedbackConfig
	if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := a.Store.SaveRecord(demoFeedbackConfigCollection, "default", cfg); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}
