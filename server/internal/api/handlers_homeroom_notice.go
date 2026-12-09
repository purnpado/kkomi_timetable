package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/auth"
)

const colHomeroomNoticeItems = "homeroom_notice_items"

// HomeroomNoticeItem은 담임 교사가 만료 날짜·시각을 지정해 등록하는 학급 교실보드 전달 항목입니다.
type HomeroomNoticeItem struct {
	ID         string `json:"id"`
	ClassName  string `json:"className"`
	Message    string `json:"message"`
	Important  bool   `json:"important,omitempty"`
	ExpireDate string `json:"expireDate,omitempty"` // 빈 문자열이면 "계속 고정"
	ExpireTime string `json:"expireTime,omitempty"` // "HH:MM", ExpireDate가 있고 비어 있으면 "23:59"
	CreatedBy  string `json:"createdBy"`
	CreatedAt  string `json:"createdAt"`
}

func isValidHHMM(s string) bool {
	if len(s) != 5 || s[2] != ':' {
		return false
	}
	_, err := time.Parse("15:04", s)
	return err == nil
}

// isHomeroomNoticeActive는 담임 전달 항목이 현재 시각(now) 기준으로 만료되지 않았는지 판별합니다.
func isHomeroomNoticeActive(item HomeroomNoticeItem, now time.Time) bool {
	if strings.TrimSpace(item.Message) == "" {
		return false
	}
	expDate := strings.TrimSpace(item.ExpireDate)
	if expDate == "" {
		return true // 계속 고정
	}
	expTime := strings.TrimSpace(item.ExpireTime)
	if !isValidHHMM(expTime) {
		expTime = "23:59"
	}
	nowKey := now.Format("2006-01-02 15:04")
	return nowKey <= expDate+" "+expTime
}

// pruneExpiredHomeroomNotices는 만료일로부터 7일이 지난 담임 전달 항목을 DB에서 자동 삭제합니다.
func pruneExpiredHomeroomNotices(store *database.Store, now time.Time) {
	if store == nil {
		return
	}
	cutoff := now.AddDate(0, 0, -lessonNoticeRetainDays).Format("2006-01-02")
	recs, err := database.LoadCollection[HomeroomNoticeItem](store, colHomeroomNoticeItems)
	if err != nil || len(recs) == 0 {
		return
	}
	for _, r := range recs {
		if r.ExpireDate != "" && r.ExpireDate < cutoff && r.ID != "" {
			_ = store.DeleteRecord(colHomeroomNoticeItems, r.ID)
		}
	}
}

// loadActiveHomeroomNoticeItems는 특정 학급의 만료되지 않은 담임 전달 항목 목록을 중요도·최신순으로 반환합니다.
func loadActiveHomeroomNoticeItems(store *database.Store, className string, now time.Time) []HomeroomNoticeItem {
	cn := strings.TrimSpace(className)
	if store == nil || cn == "" {
		return []HomeroomNoticeItem{}
	}
	all, _ := database.LoadCollection[HomeroomNoticeItem](store, colHomeroomNoticeItems)
	active := make([]HomeroomNoticeItem, 0)
	for _, item := range all {
		if strings.TrimSpace(item.ClassName) != cn {
			continue
		}
		if !isHomeroomNoticeActive(item, now) {
			continue
		}
		active = append(active, item)
	}
	sort.Slice(active, func(i, j int) bool {
		if active[i].Important != active[j].Important {
			return active[i].Important
		}
		return active[i].CreatedAt > active[j].CreatedAt
	})
	return active
}

// handleHomeroomNoticeItems는 담임 교사가 만료 날짜·시각을 지정해 교실보드 전달 항목을 조회·추가·삭제하는 API입니다.
func (a *ServerApp) handleHomeroomNoticeItems(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	now := time.Now()
	todayStr := now.Format("2006-01-02")
	nextDate, _, nextLabel := nextSchoolDayInfo(now)

	switch r.Method {
	case http.MethodGet:
		cn := strings.TrimSpace(r.URL.Query().Get("class"))
		if cn == "" {
			cn = strings.TrimSpace(actor.HomeroomClass)
		}
		items := loadActiveHomeroomNoticeItems(a.Store, cn, now)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"className":     cn,
			"todayDate":     todayStr,
			"tomorrowDate":  nextDate,
			"tomorrowLabel": nextLabel,
			"items":         items,
		})

	case http.MethodPost:
		var body struct {
			ClassName  string `json:"className"`
			Message    string `json:"message"`
			Important  bool   `json:"important"`
			ExpireDate string `json:"expireDate"` // ""이면 계속 고정
			ExpireTime string `json:"expireTime"` // "HH:MM"
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		cn := strings.TrimSpace(body.ClassName)
		if cn == "" {
			cn = strings.TrimSpace(actor.HomeroomClass)
		}
		if cn == "" {
			writeError(w, http.StatusBadRequest, "대상 학급이 지정되지 않았습니다")
			return
		}
		if strings.TrimSpace(actor.HomeroomClass) != cn && !auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			writeError(w, http.StatusForbidden, "해당 학급의 담임 교사 또는 관리자만 전달 사항을 등록할 수 있습니다")
			return
		}
		msg := strings.TrimSpace(body.Message)
		if msg == "" {
			writeError(w, http.StatusBadRequest, "전달할 내용을 입력해 주세요")
			return
		}
		if utf8.RuneCountInString(msg) > 150 {
			writeError(w, http.StatusBadRequest, "담임 전달 항목은 최대 150자까지 입력할 수 있습니다")
			return
		}
		expDate := strings.TrimSpace(body.ExpireDate)
		expTime := strings.TrimSpace(body.ExpireTime)
		if expDate != "" {
			if _, err := time.Parse("2006-01-02", expDate); err != nil {
				writeError(w, http.StatusBadRequest, "만료 날짜 형식은 YYYY-MM-DD여야 합니다")
				return
			}
			if expDate < todayStr {
				writeError(w, http.StatusBadRequest, "이미 지난 날짜로 만료 시각을 설정할 수 없습니다")
				return
			}
			maxDate := now.AddDate(0, 0, lessonNoticeMaxAhead).Format("2006-01-02")
			if expDate > maxDate {
				writeError(w, http.StatusBadRequest, fmt.Sprintf("만료 날짜는 오늘부터 최대 %d일 뒤(%s)까지만 지정할 수 있습니다", lessonNoticeMaxAhead, maxDate))
				return
			}
			if expTime == "" {
				expTime = "23:59"
			} else if !isValidHHMM(expTime) {
				writeError(w, http.StatusBadRequest, "만료 시각 형식은 HH:MM(예: 16:30)이어야 합니다")
				return
			}
			if expDate == todayStr && expTime <= now.Format("15:04") {
				writeError(w, http.StatusBadRequest, "이미 지난 시각입니다. 현재 시각 이후로 지정해 주세요")
				return
			}
		} else {
			expTime = ""
		}

		id := fmt.Sprintf("hn-%s-%d", cn, now.UnixNano())
		item := HomeroomNoticeItem{
			ID:         id,
			ClassName:  cn,
			Message:    msg,
			Important:  body.Important,
			ExpireDate: expDate,
			ExpireTime: expTime,
			CreatedBy:  actor.Name,
			CreatedAt:  now.Format(time.RFC3339),
		}
		if err := a.Store.SaveRecord(colHomeroomNoticeItems, id, item); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		pruneExpiredHomeroomNotices(a.Store, now)
		writeJSON(w, http.StatusOK, item)

	case http.MethodDelete:
		id := strings.TrimSpace(r.URL.Query().Get("id"))
		if id == "" {
			writeError(w, http.StatusBadRequest, "삭제할 전달 항목 ID가 필요합니다")
			return
		}
		rec, err := database.LoadRecord[HomeroomNoticeItem](a.Store, colHomeroomNoticeItems, id)
		if err != nil || rec == nil {
			writeError(w, http.StatusNotFound, "해당 전달 항목을 찾을 수 없습니다")
			return
		}
		if strings.TrimSpace(actor.HomeroomClass) != strings.TrimSpace(rec.ClassName) && !auth.HasRole(actor, protocol.RoleTimetableAdmin) {
			writeError(w, http.StatusForbidden, "해당 학급의 담임 교사 또는 관리자만 삭제할 수 있습니다")
			return
		}
		if err := a.Store.DeleteRecord(colHomeroomNoticeItems, id); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"deleted": true, "id": id})

	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}
