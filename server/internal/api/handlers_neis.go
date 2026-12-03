package api

import (
	"net/http"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/neis"
)

func (a *ServerApp) handleNeisSchools(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	apiKey := ""
	if sc, err := database.LoadRecord[protocol.SchoolConfig](a.Store, "school_configs", "default"); err == nil && sc != nil {
		apiKey = sc.NeisApiKey
	}
	list, err := a.Neis.SearchSchools(q, apiKey)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"schools": list})
}

func (a *ServerApp) handleNeisMeals(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.requireAuth(w, r); !ok {
		return
	}
	sc, _ := database.LoadRecord[protocol.SchoolConfig](a.Store, "school_configs", "default")
	today := strings.TrimSpace(r.URL.Query().Get("date"))
	if today == "" {
		today = time.Now().Format("2006-01-02")
	}
	baseDate, err := time.Parse("2006-01-02", today)
	if err != nil {
		baseDate = time.Now()
		today = baseDate.Format("2006-01-02")
	}
	tomorrow := baseDate.AddDate(0, 0, 1).Format("2006-01-02")

	resp := map[string]interface{}{
		"enabled":       false,
		"configured":    false,
		"schoolName":    "",
		"todayDate":     today,
		"todayMeals":    []neis.MealItem{},
		"tomorrowDate":  tomorrow,
		"tomorrowMeals": []neis.MealItem{},
	}
	if sc == nil || !sc.EnableMealWidget {
		writeJSON(w, http.StatusOK, resp)
		return
	}
	resp["enabled"] = true
	resp["schoolName"] = sc.SchoolName
	if strings.TrimSpace(sc.NeisOfficeCode) == "" || strings.TrimSpace(sc.NeisSchoolCode) == "" {
		writeJSON(w, http.StatusOK, resp)
		return
	}
	resp["configured"] = true

	todayMeals, tErr := a.Neis.GetDailyMeals(sc.NeisOfficeCode, sc.NeisSchoolCode, today, sc.NeisApiKey)
	if tErr != nil {
		resp["error"] = tErr.Error()
		writeJSON(w, http.StatusOK, resp)
		return
	}
	tomorrowMeals, _ := a.Neis.GetDailyMeals(sc.NeisOfficeCode, sc.NeisSchoolCode, tomorrow, sc.NeisApiKey)
	resp["todayMeals"] = todayMeals
	resp["tomorrowMeals"] = tomorrowMeals
	writeJSON(w, http.StatusOK, resp)
}
