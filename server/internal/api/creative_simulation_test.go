package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
)

// TestCreativeAndManualTimetableSimulations는 학교 현장의 6가지 창체·수동편성 복합 시나리오를 시뮬레이션합니다.
func TestCreativeAndManualTimetableSimulations(t *testing.T) {
	t.Run("시나리오2_프리셋3_주2시간_행사17시간_및_교사시수합산", func(t *testing.T) {
		app, h := newTestServerApp(t)
		tokAdmin := loginForToken(t, h, "admin", "1234")

		// 주 2시간 창체(자율·진로 1h + 동아리 1h) + 행사 17시간 = 51시간
		slots := []protocol.CreativeActivitySlot{
			{ID: "sim-ca-1", Title: "창체(자율·진로)", Grade: 0, DayOfWeek: 3, Period: 6, Locked: true, Simultaneous: true, AssignMode: "HOMEROOM_BALANCED", SyncToLoads: protocol.BoolPtr(true)},
			{ID: "sim-ca-2", Title: "동아리·스포츠클럽", Grade: 0, DayOfWeek: 5, Period: 6, Locked: true, Simultaneous: true, AssignMode: "LOW_LOAD", SyncToLoads: protocol.BoolPtr(true)},
		}
		code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{
			"slots":              slots,
			"creativeEventHours": 17,
		})
		if code != http.StatusOK {
			t.Fatalf("프리셋 일괄 반영 실패: status=%d, body=%s", code, string(raw))
		}
		cfg, _ := app.Timetable.GetSchoolConfig()
		if cfg.CreativeEventHours != 17 || len(cfg.CreativeActivities) != 2 {
			t.Fatalf("창체 설정 저장 누락: eventHours=%d, slots=%d", cfg.CreativeEventHours, len(cfg.CreativeActivities))
		}
		summary, err := app.Timetable.ValidateCurriculum()
		if err != nil {
			t.Fatalf("시수 검증 오류: %v", err)
		}
		totalCA := 0
		for _, h := range summary.TeacherCreativeTotals {
			totalCA += h
		}
		if totalCA == 0 {
			t.Fatal("일괄 창체 반영 후 교사별 창체 시수(TeacherCreativeTotals)가 0입니다")
		}
	})

	t.Run("시나리오3_1단계_창체시수_존재시_FROM_LOADS_이중합산방지", func(t *testing.T) {
		app, h := newTestServerApp(t)
		tokAdmin := loginForToken(t, h, "admin", "1234")

		// 기존 시수표 비우고 1-1반 창체 1h(t06) 등록
		for _, ld := range mustListLoads(t, app) {
			_ = app.Timetable.DeleteTeachingLoad(ld.ID)
		}
		_, err := app.Timetable.SaveTeachingLoad(protocol.TeachingLoad{
			ID: "ld-step1-cre", TeacherID: "t06", TeacherName: "정국어", Subject: "창의적 체험활동", Grade: 1,
			ClassHours: map[string]int{"1-1": 1}, TotalHours: 1, BlockHours: 1,
		})
		if err != nil {
			t.Fatalf("1단계 창체 시수 저장 실패: %v", err)
		}

		// 2단계에서 1학년 창체 1슬롯을 FROM_LOADS로 반영
		slots := []protocol.CreativeActivitySlot{
			{ID: "sim-from-loads", Title: "창체(자율·진로)", Grade: 1, DayOfWeek: 5, Period: 6, Locked: true, Simultaneous: true, AssignMode: "FROM_LOADS", SyncToLoads: protocol.BoolPtr(true)},
		}
		code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{"slots": slots})
		if code != http.StatusOK {
			t.Fatalf("FROM_LOADS 반영 실패: status=%d, body=%s", code, string(raw))
		}
		summary, _ := app.Timetable.ValidateCurriculum()
		// 1-1반에 배정된 t06의 창체 시수는 이중 합산(2h)되지 않고 1h만 유지되어야 함
		if summary.TeacherCreativeTotals["t06"] != 1 {
			t.Fatalf("1단계 창체 시수가 이중 합산되었습니다: got=%d, want=1", summary.TeacherCreativeTotals["t06"])
		}
	})

	t.Run("시나리오4_2단계_일괄창체_플러스_4단계_수동창체_혼합보존", func(t *testing.T) {
		app, h := newTestServerApp(t)
		tokAdmin := loginForToken(t, h, "admin", "1234")

		for _, ld := range mustListLoads(t, app) {
			_ = app.Timetable.DeleteTeachingLoad(ld.ID)
		}
		for _, c := range mustListCells(t, app) {
			_ = app.Store.DeleteRecord("timetable_cells", c.ID)
		}

		// 4단계 수동 편성: 1-1반 수요일 6교시 자율·진로(t06) 수동 배치
		_ = app.Store.SaveRecord("timetable_cells", "manual-ca-1-1", protocol.TimetableCell{
			ID: "manual-ca-1-1", DayOfWeek: 3, Period: 6, ClassName: "1-1", Grade: 1, Subject: "창체(자율·진로)", TeacherID: "t06", Room: "1-1교실",
		})
		// 수동 시간표를 시수표에 동기화 (ld-sync-* 로 저장)
		if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/sync-loads-from-cells", tokAdmin, nil); code != http.StatusOK {
			t.Fatalf("수동 시수 동기화 실패: status=%d, body=%s", code, string(raw))
		}

		// 이어서 2단계에서 금요일 5·6교시 동아리 2연강 일괄 편성 (t02 직접 지정)
		slots := []protocol.CreativeActivitySlot{
			{ID: "mix-club-1", Title: "동아리활동", Grade: 1, DayOfWeek: 5, Period: 5, Locked: true, Simultaneous: true, AssignMode: "CUSTOM", ClassTeachers: map[string]string{"1-1": "t02"}, SyncToLoads: protocol.BoolPtr(true)},
			{ID: "mix-club-2", Title: "동아리활동", Grade: 1, DayOfWeek: 5, Period: 6, Locked: true, Simultaneous: true, AssignMode: "CUSTOM", ClassTeachers: map[string]string{"1-1": "t02"}, SyncToLoads: protocol.BoolPtr(true)},
		}
		if code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{"slots": slots}); code != http.StatusOK {
			t.Fatalf("혼합 창체 일괄 반영 실패: status=%d, body=%s", code, string(raw))
		}

		// 검증: 수동 배치한 수요일 6교시(t06, 1h)와 일괄 배치한 금요일 5·6교시(t02, 2h)가 모두 보존되고 시수 합산됨
		summary, _ := app.Timetable.ValidateCurriculum()
		if summary.TeacherCreativeTotals["t06"] != 1 {
			t.Fatalf("2단계 일괄 반영 후 수동 창체 교사(t06) 시수가 유실되었습니다: got=%d, want=1", summary.TeacherCreativeTotals["t06"])
		}
		if summary.TeacherCreativeTotals["t02"] < 2 {
			t.Fatalf("일괄 동아리 교사(t02) 시수가 2시간 미만입니다: got=%d", summary.TeacherCreativeTotals["t02"])
		}
		cells := mustListCells(t, app)
		foundManual := false
		for _, c := range cells {
			if c.ID == "manual-ca-1-1" {
				foundManual = true
			}
		}
		if !foundManual {
			t.Fatal("2단계 일괄 창체 반영 시 4단계 수동 창체 셀이 삭제되었습니다")
		}
	})

	t.Run("시나리오5_창체슬롯_삭제_후_재반영시_옛날시수_정리", func(t *testing.T) {
		app, h := newTestServerApp(t)
		tokAdmin := loginForToken(t, h, "admin", "1234")

		for _, ld := range mustListLoads(t, app) {
			_ = app.Timetable.DeleteTeachingLoad(ld.ID)
		}
		slots2 := []protocol.CreativeActivitySlot{
			{ID: "del-ca-1", Title: "창체(자율)", Grade: 1, DayOfWeek: 1, Period: 6, Locked: true, Simultaneous: true, AssignMode: "CUSTOM", ClassTeachers: map[string]string{"1-1": "t06", "1-2": "t02"}, SyncToLoads: protocol.BoolPtr(true)},
			{ID: "del-ca-2", Title: "동아리", Grade: 1, DayOfWeek: 5, Period: 6, Locked: true, Simultaneous: true, AssignMode: "CUSTOM", ClassTeachers: map[string]string{"1-1": "t06", "1-2": "t02"}, SyncToLoads: protocol.BoolPtr(true)},
		}
		doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{"slots": slots2})
		// 1개 슬롯만 남기고 재반영
		code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{"slots": slots2[:1]})
		if code != http.StatusOK {
			t.Fatalf("슬롯 축소 재반영 실패: status=%d, body=%s", code, string(raw))
		}
		code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/loads", tokAdmin, nil)
		var out struct {
			Summary struct {
				TeacherCreativeTotals map[string]int `json:"teacherCreativeTotals"`
			} `json:"summary"`
		}
		_ = json.Unmarshal(raw, &out)
		if out.Summary.TeacherCreativeTotals["t06"] != 1 {
			t.Fatalf("슬롯 1개 삭제 후 t06 창체 시수가 1시간으로 줄어들지 않았습니다: got=%d", out.Summary.TeacherCreativeTotals["t06"])
		}
	})
}

func mustListLoads(t *testing.T, app *api.ServerApp) []protocol.TeachingLoad {
	t.Helper()
	list, err := app.Timetable.ListTeachingLoads()
	if err != nil {
		t.Fatalf("시수표 조회 실패: %v", err)
	}
	return list
}

func mustListCells(t *testing.T, app *api.ServerApp) []protocol.TimetableCell {
	t.Helper()
	list, err := app.Timetable.ListCells()
	if err != nil {
		t.Fatalf("시간표 조회 실패: %v", err)
	}
	return list
}
