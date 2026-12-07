package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestManualCellsCurriculumSummaryAndSyncLoads는 시수표 없이 수동 작성한 시간표(교과 + 창체)가
// ValidateCurriculum에서 오탐 부족(0) 없이 실제 시수 및 교사별 창체 시수로 집계되고,
// POST /api/timetable/sync-loads-from-cells로 시수표에 정확히 동기화되는지 검증합니다.
func TestManualCellsCurriculumSummaryAndSyncLoads(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "admin", "1234")

	// 기존 시수표 및 시간표 초기화 (수동 편성 전용 시나리오)
	existingLoads, _ := app.Timetable.ListTeachingLoads()
	for _, ld := range existingLoads {
		_ = app.Timetable.DeleteTeachingLoad(ld.ID)
	}
	existingCells, _ := app.Timetable.ListCells()
	for _, c := range existingCells {
		_ = app.Store.DeleteRecord("timetable_cells", c.ID)
	}

	// 수동 시간표 입력: 1-1반 국어(t06) 2교시 + 창체(t06) 1교시 + 동아리(t02) 2교시
	manualCells := []protocol.TimetableCell{
		{ID: "mc-1", DayOfWeek: 1, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06", Room: "1-1교실"},
		{ID: "mc-2", DayOfWeek: 2, Period: 1, ClassName: "1-1", Grade: 1, Subject: "국어", TeacherID: "t06", Room: "1-1교실"},
		{ID: "mc-3", DayOfWeek: 3, Period: 6, ClassName: "1-1", Grade: 1, Subject: "창체(자율·진로)", TeacherID: "t06", Room: "1-1교실"},
		{ID: "mc-4", DayOfWeek: 5, Period: 5, ClassName: "1-1", Grade: 1, Subject: "동아리·스포츠클럽", TeacherID: "t02", Room: "1-1교실"},
		{ID: "mc-5", DayOfWeek: 5, Period: 6, ClassName: "1-1", Grade: 1, Subject: "동아리·스포츠클럽", TeacherID: "t02", Room: "1-1교실"},
	}
	for _, c := range manualCells {
		_ = app.Store.SaveRecord("timetable_cells", c.ID, c)
	}

	// 1) GET /api/timetable/loads 조회 시 시수표가 비어 있어도 수동 시간표 기준으로 5시간 집계 + 교사별 창체 시수 분리
	code, raw := doRecorderReq(t, h, http.MethodGet, "/api/timetable/loads", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("시수표 조회 실패: status=%d, body=%s", code, string(raw))
	}
	var resp struct {
		Summary struct {
			SourceMode            string         `json:"sourceMode"`
			UnsyncedCellCount     int            `json:"unsyncedCellCount"`
			TeacherTotals         map[string]int `json:"teacherTotals"`
			TeacherSubjectTotals  map[string]int `json:"teacherSubjectTotals"`
			TeacherCreativeTotals map[string]int `json:"teacherCreativeTotals"`
			ClassStatuses         []struct {
				ClassName     string `json:"className"`
				AssignedHours int    `json:"assignedHours"`
			} `json:"classStatuses"`
		} `json:"summary"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		t.Fatalf("응답 파싱 실패: %v", err)
	}
	if resp.Summary.SourceMode != "cells" {
		t.Fatalf("수동 시간표만 있을 때 sourceMode는 cells여야 합니다: got=%q", resp.Summary.SourceMode)
	}
	if resp.Summary.TeacherSubjectTotals["t06"] != 2 || resp.Summary.TeacherCreativeTotals["t06"] != 1 || resp.Summary.TeacherTotals["t06"] != 3 {
		t.Fatalf("t06 교사 시수 분리 집계 오류: subj=%d, ca=%d, total=%d",
			resp.Summary.TeacherSubjectTotals["t06"], resp.Summary.TeacherCreativeTotals["t06"], resp.Summary.TeacherTotals["t06"])
	}
	if resp.Summary.TeacherCreativeTotals["t02"] != 2 || resp.Summary.TeacherTotals["t02"] != 2 {
		t.Fatalf("t02 교사 동아리 시수 집계 오류: ca=%d, total=%d",
			resp.Summary.TeacherCreativeTotals["t02"], resp.Summary.TeacherTotals["t02"])
	}
	found11 := false
	for _, cs := range resp.Summary.ClassStatuses {
		if cs.ClassName == "1-1" {
			found11 = true
			if cs.AssignedHours != 5 {
				t.Fatalf("1-1반 배당 시수는 5시간이어야 합니다: got=%d", cs.AssignedHours)
			}
		}
	}
	if !found11 {
		t.Fatal("1-1반 시수 현황이 누락되었습니다")
	}

	// 2) POST /api/timetable/sync-loads-from-cells 호출 시 시수표에 3건(국어, 창체, 동아리) 동기화 및 차이 0건
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/sync-loads-from-cells", tokAdmin, nil)
	if code != http.StatusOK {
		t.Fatalf("시수표 동기화 실패: status=%d, body=%s", code, string(raw))
	}
	var syncResp struct {
		SyncedCount int `json:"syncedCount"`
		Summary     struct {
			SourceMode        string `json:"sourceMode"`
			UnsyncedCellCount int    `json:"unsyncedCellCount"`
		} `json:"summary"`
	}
	if err := json.Unmarshal(raw, &syncResp); err != nil {
		t.Fatalf("동기화 응답 파싱 실패: %v", err)
	}
	if syncResp.SyncedCount != 3 {
		t.Fatalf("동기화된 시수표 행은 3건이어야 합니다: got=%d", syncResp.SyncedCount)
	}
	if syncResp.Summary.SourceMode != "loads" || syncResp.Summary.UnsyncedCellCount != 0 {
		t.Fatalf("동기화 후 sourceMode=loads, unsyncedCellCount=0이어야 합니다: got=%+v", syncResp.Summary)
	}

	// 3) 창체 행사 시수(creativeEventHours) 저장 및 조회 검증
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/creative-activities", tokAdmin, map[string]interface{}{
		"slots":              []protocol.CreativeActivitySlot{},
		"creativeEventHours": 17,
	})
	if code != http.StatusOK {
		t.Fatalf("창체 행사 시수 저장 실패: status=%d, body=%s", code, string(raw))
	}
	cfg, err := app.Timetable.GetSchoolConfig()
	if err != nil || cfg.CreativeEventHours != 17 {
		t.Fatalf("creativeEventHours가 17로 저장되지 않았습니다: got=%d, err=%v", cfg.CreativeEventHours, err)
	}
}
