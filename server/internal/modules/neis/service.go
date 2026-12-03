package neis

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const defaultBaseURL = "https://open.neis.go.kr/hub"

var (
	allergyParenRe = regexp.MustCompile(`\s*\([0-9.\s]+\)\s*`)
	brTagRe        = regexp.MustCompile(`(?i)<br\s*/?>`)
)

// SchoolSummary는 나이스 학교기본정보(schoolInfo) 검색 결과 1건입니다.
type SchoolSummary struct {
	OfficeCode  string `json:"officeCode"`  // ATPT_OFCDC_SC_CODE
	OfficeName  string `json:"officeName"`  // ATPT_OFCDC_SC_NM
	SchoolCode  string `json:"schoolCode"`  // SD_SCHUL_CODE
	SchoolName  string `json:"schoolName"`  // SCHUL_NM
	SchoolKind  string `json:"schoolKind"`  // SCHUL_KND_SC_NM (중학교/고등학교 등)
	SchoolLevel string `json:"schoolLevel"` // MIDDLE | HIGH
	Address     string `json:"address"`     // ORG_RDNMA
}

// MealItem은 나이스 급식식단정보(mealServiceDietInfo) 1끼(조식/중식/석식) 데이터입니다.
type MealItem struct {
	Date     string   `json:"date"`     // YYYY-MM-DD
	MealType string   `json:"mealType"` // 조식 | 중식 | 석식
	Dishes   []string `json:"dishes"`   // 알레르기 번호를 정리한 깔끔한 메뉴 목록
	RawMenus []string `json:"rawMenus"` // 원문 메뉴(알레르기 번호 포함)
	Calories string   `json:"calories"` // 예: "720.5 Kcal"
}

type mealCacheEntry struct {
	fetchedAt time.Time
	items     []MealItem
}

// Service는 나이스(NEIS) 교육정보 개방 포털 학교 검색 및 일일 급식 식단 캐싱 조회를 제공합니다.
type Service struct {
	baseURL string
	client  *http.Client
	mu      sync.Mutex
	cache   map[string]mealCacheEntry
}

// NewService는 기본 나이스 Open API 서비스를 생성합니다.
func NewService() *Service {
	return &Service{
		baseURL: defaultBaseURL,
		client:  &http.Client{Timeout: 8 * time.Second},
		cache:   make(map[string]mealCacheEntry),
	}
}

func keyQueryPrefix(apiKey string) string {
	k := strings.TrimSpace(apiKey)
	if k == "" {
		return ""
	}
	return "KEY=" + url.QueryEscape(k) + "&"
}

// SearchSchools는 학교명 키워드로 나이스 학교기본정보(최대 5건, 인증키 입력 시 최대 15건)를 검색합니다.
func (s *Service) SearchSchools(query, apiKey string) ([]SchoolSummary, error) {
	q := strings.TrimSpace(query)
	if len([]rune(q)) < 2 {
		return nil, fmt.Errorf("학교명을 2글자 이상 입력해 주세요")
	}
	keyPart := keyQueryPrefix(apiKey)
	pSize := "5"
	if keyPart != "" {
		pSize = "15"
	}
	u := fmt.Sprintf("%s/schoolInfo?%sType=json&pIndex=1&pSize=%s&SCHUL_NM=%s",
		s.baseURL, keyPart, pSize, url.QueryEscape(q))

	raw, err := s.getJSON(u)
	if err != nil {
		return nil, err
	}
	rows, err := extractNeisRows(raw, "schoolInfo")
	if err != nil {
		return nil, err
	}
	out := make([]SchoolSummary, 0, len(rows))
	for _, r := range rows {
		kind := strField(r, "SCHUL_KND_SC_NM")
		level := "HIGH"
		if strings.Contains(kind, "중학교") {
			level = "MIDDLE"
		}
		out = append(out, SchoolSummary{
			OfficeCode:  strField(r, "ATPT_OFCDC_SC_CODE"),
			OfficeName:  strField(r, "ATPT_OFCDC_SC_NM"),
			SchoolCode:  strField(r, "SD_SCHUL_CODE"),
			SchoolName:  strField(r, "SCHUL_NM"),
			SchoolKind:  kind,
			SchoolLevel: level,
			Address:     strField(r, "ORG_RDNMA"),
		})
	}
	return out, nil
}

// GetDailyMeals는 지정 일자(YYYY-MM-DD)의 학교 급식 식단(조·중·석식)을 조회하며 6시간 캐싱합니다.
func (s *Service) GetDailyMeals(officeCode, schoolCode, dateStr, apiKey string) ([]MealItem, error) {
	oc := strings.TrimSpace(officeCode)
	sc := strings.TrimSpace(schoolCode)
	if oc == "" || sc == "" {
		return []MealItem{}, nil
	}
	dStr := strings.TrimSpace(dateStr)
	if dStr == "" {
		dStr = time.Now().Format("2006-01-02")
	}
	ymd := strings.ReplaceAll(dStr, "-", "")
	cacheKey := oc + "|" + sc + "|" + ymd

	s.mu.Lock()
	if ent, ok := s.cache[cacheKey]; ok && time.Since(ent.fetchedAt) < 6*time.Hour {
		copied := append([]MealItem(nil), ent.items...)
		s.mu.Unlock()
		return copied, nil
	}
	s.mu.Unlock()

	keyPart := keyQueryPrefix(apiKey)
	u := fmt.Sprintf("%s/mealServiceDietInfo?%sType=json&pIndex=1&pSize=5&ATPT_OFCDC_SC_CODE=%s&SD_SCHUL_CODE=%s&MLSV_YMD=%s",
		s.baseURL, keyPart, url.QueryEscape(oc), url.QueryEscape(sc), url.QueryEscape(ymd))

	raw, err := s.getJSON(u)
	if err != nil {
		return nil, err
	}
	rows, err := extractNeisRows(raw, "mealServiceDietInfo")
	if err != nil {
		return nil, err
	}
	items := make([]MealItem, 0, len(rows))
	for _, r := range rows {
		rawDish := strField(r, "DDISH_NM")
		parts := brTagRe.Split(rawDish, -1)
		dishes := make([]string, 0, len(parts))
		rawMenus := make([]string, 0, len(parts))
		for _, p := range parts {
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			rawMenus = append(rawMenus, p)
			clean := strings.TrimSpace(allergyParenRe.ReplaceAllString(p, ""))
			clean = strings.TrimRight(clean, "* ")
			if clean != "" {
				dishes = append(dishes, clean)
			}
		}
		items = append(items, MealItem{
			Date:     dStr,
			MealType: strField(r, "MMEAL_SC_NM"),
			Dishes:   dishes,
			RawMenus: rawMenus,
			Calories: strField(r, "CAL_INFO"),
		})
	}

	s.mu.Lock()
	s.cache[cacheKey] = mealCacheEntry{fetchedAt: time.Now(), items: items}
	s.mu.Unlock()
	return items, nil
}

func (s *Service) getJSON(targetURL string) (map[string]json.RawMessage, error) {
	req, err := http.NewRequest(http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "KkomiTimetable-NEIS/1.0")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("나이스(NEIS) API 연결 실패: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("나이스 API 응답 오류 (HTTP %d)", resp.StatusCode)
	}
	var root map[string]json.RawMessage
	if err := json.Unmarshal(body, &root); err != nil {
		return nil, fmt.Errorf("나이스 API JSON 파싱 실패: %w", err)
	}
	return root, nil
}

func extractNeisRows(root map[string]json.RawMessage, section string) ([]map[string]interface{}, error) {
	// 데이터 없음(INFO-200)은 에러가 아니라 빈 목록으로 처리
	if resRaw, ok := root["RESULT"]; ok {
		var res struct {
			Code    string `json:"CODE"`
			Message string `json:"MESSAGE"`
		}
		_ = json.Unmarshal(resRaw, &res)
		if res.Code == "INFO-200" {
			return []map[string]interface{}{}, nil
		}
		if res.Message != "" {
			return nil, fmt.Errorf("나이스 안내: %s (%s)", res.Message, res.Code)
		}
	}
	secRaw, ok := root[section]
	if !ok {
		return []map[string]interface{}{}, nil
	}
	var blocks []map[string]json.RawMessage
	if err := json.Unmarshal(secRaw, &blocks); err != nil {
		return nil, err
	}
	for _, blk := range blocks {
		if rowRaw, hasRow := blk["row"]; hasRow {
			var rows []map[string]interface{}
			if err := json.Unmarshal(rowRaw, &rows); err != nil {
				return nil, err
			}
			return rows, nil
		}
	}
	return []map[string]interface{}{}, nil
}

func strField(m map[string]interface{}, key string) string {
	v, ok := m[key]
	if !ok || v == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprint(v))
}
