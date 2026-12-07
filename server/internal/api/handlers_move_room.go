package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// handleTeacherMoveRoom은 로그인한 교과 교사 본인이 교실보드 이동수업 표시를 직접 켜고 끄는 API입니다.
// 평상시에는 학급 교실 수업이 우선 표시되며, 교사가 스위치를 켠 경우에만 교실보드에 이동수업으로 안내됩니다.
func (a *ServerApp) handleTeacherMoveRoom(w http.ResponseWriter, r *http.Request) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return
	}
	todayStr := time.Now().Format("2006-01-02")

	switch r.Method {
	case http.MethodGet:
		sc, _ := database.LoadRecord[protocol.SchoolConfig](a.Store, "school_configs", "default")
		roomOptions := make([]string, 0)
		seen := make(map[string]bool)
		addOpt := func(name string) {
			n := strings.TrimSpace(name)
			if n != "" && !seen[n] {
				seen[n] = true
				roomOptions = append(roomOptions, n)
			}
		}
		addOpt(actor.MoveRoomName)
		addOpt(actor.DefaultRoom)
		if sc != nil {
			for _, sr := range sc.SpecialRooms {
				addOpt(sr.Name)
			}
		}
		activeRoom := actor.ActiveMoveRoom(todayStr)
		scope := "today"
		if actor.MoveRoomEnabled && strings.TrimSpace(actor.MoveRoomDate) == "" {
			scope = "always"
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"enabled":     activeRoom != "",
			"rawEnabled":  actor.MoveRoomEnabled,
			"roomName":    firstNonEmpty(strings.TrimSpace(actor.MoveRoomName), strings.TrimSpace(actor.DefaultRoom)),
			"activeRoom":  activeRoom,
			"scope":       scope,
			"moveDate":    strings.TrimSpace(actor.MoveRoomDate),
			"todayDate":   todayStr,
			"roomOptions": roomOptions,
		})

	case http.MethodPost:
		var body struct {
			Enabled  bool   `json:"enabled"`
			RoomName string `json:"roomName"`
			Scope    string `json:"scope"` // "today" (기본, 오늘만 적용) | "always" (계속 유지)
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		roomName := strings.TrimSpace(body.RoomName)
		if body.Enabled && roomName == "" {
			writeError(w, http.StatusBadRequest, "이동수업 장소를 입력하거나 선택해 주세요")
			return
		}

		tc, err := database.LoadRecord[protocol.Teacher](a.Store, "teachers", actor.ID)
		if err != nil || tc == nil {
			writeError(w, http.StatusNotFound, "교사 계정을 찾을 수 없습니다")
			return
		}
		tc.MoveRoomEnabled = body.Enabled
		if roomName != "" {
			tc.MoveRoomName = roomName
		}
		if body.Enabled {
			if strings.EqualFold(strings.TrimSpace(body.Scope), "always") {
				tc.MoveRoomDate = ""
			} else {
				tc.MoveRoomDate = todayStr
			}
		} else {
			tc.MoveRoomDate = ""
		}

		if err := a.Store.SaveRecord("teachers", tc.ID, *tc); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		activeRoom := tc.ActiveMoveRoom(todayStr)
		scope := "today"
		if tc.MoveRoomEnabled && strings.TrimSpace(tc.MoveRoomDate) == "" {
			scope = "always"
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"enabled":    activeRoom != "",
			"roomName":   tc.MoveRoomName,
			"activeRoom": activeRoom,
			"scope":      scope,
			"moveDate":   tc.MoveRoomDate,
			"todayDate":  todayStr,
		})

	default:
		writeError(w, http.StatusMethodNotAllowed, "지원하지 않는 메서드입니다")
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
