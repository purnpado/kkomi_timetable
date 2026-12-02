package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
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

// TelegramAPIBase는 테스트에서 모의 서버로 교체할 수 있는 텔레그램 Bot API 기본 주소입니다.
var TelegramAPIBase = "https://api.telegram.org"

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
	TelegramSent  bool   `json:"telegramSent,omitempty"`  // 텔레그램 실시간 전달 성공 여부
	TelegramError string `json:"telegramError,omitempty"` // 텔레그램 전달 실패 사유(선택)
	CreatedAt     string `json:"createdAt"`
	UpdatedAt     string `json:"updatedAt,omitempty"`
}

// DemoFeedbackConfig는 체험 피드백함의 텔레그램 봇 실시간 알림 연동 설정입니다.
type DemoFeedbackConfig struct {
	TelegramEnabled  bool   `json:"telegramEnabled"`
	TelegramBotToken string `json:"telegramBotToken,omitempty"`
	TelegramChatID   string `json:"telegramChatId,omitempty"`
}

// DemoFeedbackConfigView는 봇 토큰 원문을 외부에 노출하지 않는 안전한 응답 구조체입니다.
type DemoFeedbackConfigView struct {
	TelegramEnabled  bool   `json:"telegramEnabled"`
	TelegramChatID   string `json:"telegramChatId"`
	HasTelegramToken bool   `json:"hasTelegramToken"`
	TokenSource      string `json:"tokenSource"` // "saved" | "env" | ""
}

var feedbackRateState struct {
	mu       sync.Mutex
	lastPost map[string]time.Time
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
	if saved, err := database.LoadRecord[DemoFeedbackConfig](a.Store, demoFeedbackConfigCollection, "default"); err == nil && saved != nil {
		return *saved
	}
	// 저장된 설정이 없을 때 환경변수(KKOMI_TELEGRAM_BOT_TOKEN, KKOMI_TELEGRAM_CHAT_ID)가 모두 있으면 자동 활성화
	envTok := strings.TrimSpace(os.Getenv("KKOMI_TELEGRAM_BOT_TOKEN"))
	envChat := strings.TrimSpace(os.Getenv("KKOMI_TELEGRAM_CHAT_ID"))
	return DemoFeedbackConfig{
		TelegramEnabled: envTok != "" && envChat != "",
	}
}

func resolveEffectiveTelegram(cfg DemoFeedbackConfig) (token string, chatID string, source string) {
	token = strings.TrimSpace(cfg.TelegramBotToken)
	if token != "" {
		source = "saved"
	} else if envTok := strings.TrimSpace(os.Getenv("KKOMI_TELEGRAM_BOT_TOKEN")); envTok != "" {
		token = envTok
		source = "env"
	}
	chatID = strings.TrimSpace(cfg.TelegramChatID)
	if chatID == "" {
		chatID = strings.TrimSpace(os.Getenv("KKOMI_TELEGRAM_CHAT_ID"))
	}
	return token, chatID, source
}

func buildFeedbackConfigView(cfg DemoFeedbackConfig) DemoFeedbackConfigView {
	tok, chatID, src := resolveEffectiveTelegram(cfg)
	return DemoFeedbackConfigView{
		TelegramEnabled:  cfg.TelegramEnabled,
		TelegramChatID:   chatID,
		HasTelegramToken: tok != "",
		TokenSource:      src,
	}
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

func schoolLevelKoreanLabel(lv string) string {
	switch strings.ToUpper(strings.TrimSpace(lv)) {
	case "MIDDLE":
		return "중학교"
	case "HIGH":
		return "고등학교"
	case "OTHER":
		return "기타"
	default:
		return "미지정"
	}
}

func sendTelegramText(token, chatID, text string) error {
	if token == "" || chatID == "" {
		return fmt.Errorf("텔레그램 봇 토큰 또는 채팅 ID가 설정되지 않았습니다")
	}
	payload, _ := json.Marshal(map[string]interface{}{
		"chat_id":                  chatID,
		"text":                     text,
		"disable_web_page_preview": true,
	})
	endpoint := fmt.Sprintf("%s/bot%s/sendMessage", strings.TrimRight(TelegramAPIBase, "/"), token)
	req, err := http.NewRequest(http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 8 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	var apiResp struct {
		OK          bool   `json:"ok"`
		Description string `json:"description"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&apiResp)
	if resp.StatusCode != http.StatusOK || !apiResp.OK {
		if apiResp.Description != "" {
			return fmt.Errorf("텔레그램 응답 오류(%d): %s", resp.StatusCode, apiResp.Description)
		}
		return fmt.Errorf("텔레그램 전송 실패(HTTP %d)", resp.StatusCode)
	}
	return nil
}

func (a *ServerApp) sendTelegramFeedback(cfg DemoFeedbackConfig, item DemoFeedbackItem) (bool, string) {
	if !cfg.TelegramEnabled {
		return false, ""
	}
	tok, chatID, _ := resolveEffectiveTelegram(cfg)
	if tok == "" || chatID == "" {
		return false, "텔레그램 봇 토큰 또는 채팅 ID 미설정"
	}
	catLabel := categoryKoreanLabel(item.Category)
	writer := strings.TrimSpace(item.Nickname)
	if writer == "" {
		writer = strings.TrimSpace(item.ActorName)
	}
	if writer == "" {
		writer = "익명 체험자"
	}
	contactPart := ""
	if strings.TrimSpace(item.Contact) != "" {
		contactPart = fmt.Sprintf(" / 연락처: %s", strings.TrimSpace(item.Contact))
	}
	pageInfo := strings.TrimSpace(item.PageLabel)
	if pageInfo == "" {
		pageInfo = strings.TrimSpace(item.PageTab)
	}
	if pageInfo == "" {
		pageInfo = "일반 화면"
	}
	text := fmt.Sprintf(
		"[꼬미시간 체험 피드백 · %s]\n• 화면: %s\n• 버전: v%s | 학교급: %s\n• 작성자: %s%s\n• 시각: %s\n\n%s",
		catLabel,
		pageInfo,
		item.AppVersion,
		schoolLevelKoreanLabel(item.SchoolLevel),
		writer,
		contactPart,
		item.CreatedAt,
		item.Message,
	)
	if err := sendTelegramText(tok, chatID, text); err != nil {
		return false, err.Error()
	}
	return true, ""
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
		if sent, errMsg := a.sendTelegramFeedback(fbCfg, item); sent {
			item.TelegramSent = true
		} else if errMsg != "" {
			item.TelegramError = errMsg
		}
		// 일반 학교 운영 서버에서 접수된 의견·제보는 개발팀 중앙 피드백함(time.gguk.link)으로 비동기 전달합니다.
		if !isPublicDemoMode() && os.Getenv("KKOMI_DISABLE_FEEDBACK_RELAY") != "1" && !strings.HasSuffix(os.Args[0], ".test") {
			relayURL := strings.TrimSpace(os.Getenv("KKOMI_FEEDBACK_RELAY_URL"))
			if relayURL == "" {
				relayURL = "https://time.gguk.link/api/demo-feedback"
			}
			go func(u string, it DemoFeedbackItem) {
				payload, _ := json.Marshal(map[string]string{
					"category":    it.Category,
					"schoolLevel": it.SchoolLevel,
					"nickname":    it.Nickname,
					"contact":     it.Contact,
					"message":     fmt.Sprintf("[학교 현장 v%s] %s", it.AppVersion, it.Message),
					"pageTab":     it.PageTab,
					"pageLabel":   it.PageLabel,
				})
				cli := &http.Client{Timeout: 6 * time.Second}
				resp, err := cli.Post(u, "application/json", bytes.NewReader(payload))
				if err == nil && resp != nil {
					_ = resp.Body.Close()
				}
			}(relayURL, item)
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
		cfgView := buildFeedbackConfigView(a.loadDemoFeedbackConfig())
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"items":  items,
			"counts": counts,
			"config": cfgView,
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
	var req struct {
		TelegramEnabled  bool   `json:"telegramEnabled"`
		TelegramBotToken string `json:"telegramBotToken"`
		TelegramChatID   string `json:"telegramChatId"`
		ClearBotToken    bool   `json:"clearBotToken"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	cur := a.loadDemoFeedbackConfig()
	cur.TelegramEnabled = req.TelegramEnabled
	cur.TelegramChatID = strings.TrimSpace(req.TelegramChatID)
	if req.ClearBotToken {
		cur.TelegramBotToken = ""
	} else if tok := strings.TrimSpace(req.TelegramBotToken); tok != "" {
		cur.TelegramBotToken = tok
	}
	if err := a.Store.SaveRecord(demoFeedbackConfigCollection, "default", cur); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, buildFeedbackConfigView(cur))
}

func (a *ServerApp) handleDemoFeedbackTelegramTest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	if _, ok := a.requireFeedbackAdmin(w, r); !ok {
		return
	}
	cfg := a.loadDemoFeedbackConfig()
	tok, chatID, _ := resolveEffectiveTelegram(cfg)
	msg := fmt.Sprintf("[꼬미시간] 텔레그램 피드백 알림 연동 테스트 메시지입니다.\n• 서버 버전: v%s\n• 발송 시각: %s", ws.ServerVersion, time.Now().Format("2006-01-02 15:04:05"))
	if err := sendTelegramText(tok, chatID, msg); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"ok": true, "message": "텔레그램 테스트 메시지를 발송했습니다."})
}
