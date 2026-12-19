package api_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/api"
)

// 실제 원수업 참여 교사 확인 회귀 테스트입니다(request_participants.go).
// 일반 교사가 다른 교사의 수업을 교환·대강 신청하면 서버가 실제 시간표의 원수업 교사(협력 교사 포함)를 동의 대상으로 넣어야 하며,
// 신청 자료의 교사 값 위조·동의 값 위조로 이를 피할 수 없어야 합니다. 일과계 대리 확인·즉시 반영·사유 있는 예외 확정은 유지됩니다.

const (
	partDate = "2026-12-22" // 화요일
	partDay  = 2
)

// seedParticipantCells는 다른 테스트 자료와 겹치지 않는 학급(9-9)에 원수업(한과학+협력 오역사)과 상대 수업(조수학)을 넣습니다.
func seedParticipantCells(t *testing.T, app *api.ServerApp) {
	t.Helper()
	cells := []protocol.TimetableCell{
		{ID: "pc-src", DayOfWeek: partDay, Period: 1, ClassName: "9-9", Grade: 3, Subject: "과학", TeacherID: "t09", CoTeacherID: "t10"},
		{ID: "pc-tgt", DayOfWeek: partDay, Period: 2, ClassName: "9-9", Grade: 3, Subject: "수학", TeacherID: "t07"},
		{ID: "pc-third", DayOfWeek: partDay, Period: 3, ClassName: "9-9", Grade: 3, Subject: "영어", TeacherID: "t08"},
		{ID: "pc-own", DayOfWeek: partDay, Period: 4, ClassName: "9-9", Grade: 3, Subject: "국어", TeacherID: "t06"},
	}
	for _, c := range cells {
		if err := app.Store.SaveRecord("timetable_cells", c.ID, c); err != nil {
			t.Fatalf("테스트 수업 저장 실패: %v", err)
		}
	}
}

func partCell(id string, period int, subject, teacher string) map[string]interface{} {
	return map[string]interface{}{"id": id, "className": "9-9", "dayOfWeek": partDay, "period": period, "subject": subject, "teacherId": teacher}
}

func partSwapBody(src, tgt map[string]interface{}, partner string, extra map[string]interface{}) map[string]interface{} {
	body := map[string]interface{}{
		"requestType": "SWAP", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
		"partnerId": partner, "partnerName": "상대", "sourceCell": src, "targetCell": tgt, "reason": "원수업 참여자 회귀",
	}
	for k, v := range extra {
		body[k] = v
	}
	return body
}

func agreeAs(t *testing.T, h http.Handler, tok, id string) int {
	t.Helper()
	code, _ := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tok, map[string]interface{}{"requestId": id, "agreed": true})
	return code
}

func assertParticipants(t *testing.T, label string, got protocol.TimetableChangeRequest, want map[string]bool) {
	t.Helper()
	if len(got.PartnerAgreements) != len(want) {
		t.Fatalf("%s: 동의 대상이 다릅니다: got=%v want=%v", label, got.PartnerAgreements, want)
	}
	for id, agreed := range want {
		v, ok := got.PartnerAgreements[id]
		if !ok || v != agreed {
			t.Fatalf("%s: %s 동의 상태가 다릅니다: got=%v want=%v", label, id, got.PartnerAgreements, want)
		}
	}
}

// TestTeacherSwapOfOthersLessonRequiresSourceTeachers는 일반 교사가 다른 교사의 원수업을 교환 신청할 때
// 교사 값·동의 값을 위조해도 실제 원수업 교사(협력 교사 포함) 전원의 동의를 받아야 일반 승인되는지 검증합니다.
func TestTeacherSwapOfOthersLessonRequiresSourceTeachers(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT07 := loginForToken(t, h, "t07", "1234")
	tokT09 := loginForToken(t, h, "t09", "1234")
	tokT10 := loginForToken(t, h, "t10", "1234")
	tokT11 := loginForToken(t, h, "t11", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 원수업(한과학·오역사 수업)을 본인(t06) 수업인 것처럼 위조하고 전원 동의도 위조
	got := submitForgeReq(t, h, tokT06, partSwapBody(partCell("pc-src", 1, "과학", "t06"), partCell("pc-tgt", 2, "수학", "t07"), "t07",
		map[string]interface{}{"partnerAgreed": true, "partnerAgreements": map[string]bool{"t07": true}, "verifiedParticipantIds": []string{}}))
	if got.SourceCell.TeacherID != "t09" || got.SourceCell.CoTeacherID != "t10" {
		t.Fatalf("원수업 교사 값은 서버가 실제 시간표 값으로 고쳐야 합니다: %+v", got.SourceCell)
	}
	for _, id := range []string{"t07", "t09", "t10"} {
		if !slices.Contains(got.VerifiedParticipantIDs, id) {
			t.Fatalf("확인된 참여 교사에 %s가 없습니다: %v", id, got.VerifiedParticipantIDs)
		}
	}
	assertParticipants(t, "교환 신청", got, map[string]bool{"t07": false, "t09": false, "t10": false})
	if got.PartnerAgreed {
		t.Fatalf("위조 동의가 반영되었습니다: %+v", got)
	}

	if code := agreeAs(t, h, tokT11, got.ID); code == http.StatusOK {
		t.Fatalf("참여하지 않은 교사의 동의는 거부되어야 합니다")
	}
	if code := agreeAs(t, h, tokT07, got.ID); code != http.StatusOK {
		t.Fatalf("상대 교사 동의 실패: %d", code)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, got.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("원수업 교사 미동의 상태의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	if code := agreeAs(t, h, tokT09, got.ID); code != http.StatusOK {
		t.Fatalf("원수업 교사 동의 실패: %d", code)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, got.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("협력 교사 미동의 상태의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	if code := agreeAs(t, h, tokT10, got.ID); code != http.StatusOK {
		t.Fatalf("협력 교사 동의 실패: %d", code)
	}
	code, approved := commitForgeReq(t, h, tokAdmin, got.ID, false, "")
	if code != http.StatusOK || approved.ForceApproved || approved.Status != protocol.StatusApproved {
		t.Fatalf("참여 교사 전원 동의 후 일반 승인되어야 합니다: code=%d %+v", code, approved)
	}

	// 본인 수업 교환은 기존처럼 상대 교사만 동의 대상
	own := submitForgeReq(t, h, tokT06, partSwapBody(partCell("pc-own", 4, "국어", "t06"), partCell("pc-third", 3, "영어", "t08"), "t08", nil))
	assertParticipants(t, "본인 수업 교환", own, map[string]bool{"t08": false})
}

// TestTeacherSubstituteAndChainVerifyRealParticipants는 대강(대리 신청)·결근 대책·연쇄 교환에서
// 실제 원수업 교사가 동의 대상이 되고, 본인 수업 대강은 기존처럼 대강 교사만 동의하는지 검증합니다.
func TestTeacherSubstituteAndChainVerifyRealParticipants(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT09 := loginForToken(t, h, "t09", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	subBody := func(src map[string]interface{}) map[string]interface{} {
		return map[string]interface{}{
			"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
			"partnerId": "t07", "partnerName": "조수학", "sourceCell": src, "targetCell": src, "reason": "대강 대리 신청",
		}
	}
	// 1. 다른 교사(한과학) 수업의 대강을 일반 교사가 신청: 원수업 교사·협력 교사·대강 교사 모두 동의 대상
	proxySub := submitForgeReq(t, h, tokT06, subBody(partCell("pc-src", 1, "과학", "t06")))
	if proxySub.SourceCell.TeacherID != "t09" {
		t.Fatalf("대강 원수업 교사 값을 실제 값으로 고쳐야 합니다: %+v", proxySub.SourceCell)
	}
	assertParticipants(t, "대리 대강", proxySub, map[string]bool{"t07": false, "t09": false, "t10": false})

	// 2. 본인 수업 대강(협력 수업 포함)은 기존처럼 대강 교사만 동의
	selfSub := submitForgeReq(t, h, tokT09, subBody(partCell("pc-src", 1, "과학", "t09")))
	assertParticipants(t, "본인 대강", selfSub, map[string]bool{"t07": false})

	// 3. 결근 대책 일괄 등록도 같은 확인을 거침
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/absence-apply", tokT06, map[string]interface{}{
		"items": []interface{}{map[string]interface{}{
			"mode": "SUBSTITUTE", "sourceDate": partDate, "targetDate": partDate, "partnerId": "t08", "partnerName": "윤영어",
			"sourceCell": partCell("pc-tgt", 2, "수학", "t06"), "targetCell": partCell("pc-tgt", 2, "수학", "t06"), "reason": "결근 대책",
		}},
	})
	var absRes struct {
		Requests []protocol.TimetableChangeRequest `json:"requests"`
	}
	if code != http.StatusOK || json.Unmarshal(raw, &absRes) != nil || len(absRes.Requests) != 1 {
		t.Fatalf("결근 대책 등록 실패: %d %s", code, string(raw))
	}
	assertParticipants(t, "결근 대책", absRes.Requests[0], map[string]bool{"t08": false, "t07": false})

	// 4. 연쇄 교환: 단계 교사 값을 위조해도 실제 수업 교사(협력 교사 포함)로 고치고 전원 동의 대상
	chain := submitForgeReq(t, h, tokT06, map[string]interface{}{
		"requestType": "TRIANGLE", "scope": "DATE_ONLY", "sourceDate": partDate, "targetDate": partDate,
		"partnerId": "t08", "partnerName": "윤영어", "partnerAgreed": true,
		"sourceCell": partCell("pc-own", 4, "국어", "t06"), "targetCell": partCell("pc-third", 3, "영어", "t08"),
		"chainSteps": []map[string]interface{}{
			{"step": 1, "cellId": "pc-own", "className": "9-9", "teacherId": "t06", "fromDay": partDay, "fromPeriod": 4, "toDay": partDay, "toPeriod": 1},
			{"step": 2, "cellId": "pc-src", "className": "9-9", "teacherId": "t06", "fromDay": partDay, "fromPeriod": 1, "toDay": partDay, "toPeriod": 3},
			{"step": 3, "cellId": "pc-third", "className": "9-9", "teacherId": "t08", "fromDay": partDay, "fromPeriod": 3, "toDay": partDay, "toPeriod": 4},
		},
		"reason": "연쇄 교사 위조",
	})
	if chain.ChainSteps[1].TeacherID != "t09" {
		t.Fatalf("연쇄 단계 교사 값을 실제 값으로 고쳐야 합니다: %+v", chain.ChainSteps[1])
	}
	assertParticipants(t, "연쇄 교환", chain, map[string]bool{"t08": false, "t09": false, "t10": false})
	if code, _ := commitForgeReq(t, h, tokAdmin, chain.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("연쇄 교환 미동의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	if code, res := commitForgeReq(t, h, tokAdmin, chain.ID, true, "교무실 대면 합의"); code != http.StatusOK || !res.ForceApproved {
		t.Fatalf("사유 있는 예외 확정은 유지되어야 합니다: code=%d %+v", code, res)
	}
}

// TestAdminProxyAndLegacyParticipantPolicy는 일과계 대리 확인·즉시 반영이 확인된 원수업 교사까지 포함하고,
// 원수업 교사가 빠진 기존 대기 자료는 원수업 교사 동의(또는 예외 확정)를 받아야 하는지 검증합니다.
func TestAdminProxyAndLegacyParticipantPolicy(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT09 := loginForToken(t, h, "t09", "1234")
	tokT10 := loginForToken(t, h, "t10", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 1. 일과계 대리 신청 + 사전 합의 확인(일부 교사만 적힌 맵): 확인된 원수업 교사도 대리 확인으로 동의 완료
	proxy := submitForgeReq(t, h, tokAdmin, partSwapBody(partCell("pc-src", 1, "과학", "t06"), partCell("pc-tgt", 2, "수학", "t07"), "t07",
		map[string]interface{}{"requesterId": "t06", "requesterName": "강국어", "partnerAgreed": true, "partnerAgreements": map[string]bool{"t07": true}}))
	assertParticipants(t, "일과계 대리 확인", proxy, map[string]bool{"t07": true, "t09": true, "t10": true})
	if code, res := commitForgeReq(t, h, tokAdmin, proxy.ID, false, ""); code != http.StatusOK || res.ForceApproved {
		t.Fatalf("일과계 대리 확인 신청은 일반 승인되어야 합니다: code=%d %+v", code, res)
	}

	// 2. 일과계 대리 신청 + 사전 합의 미확인: 원수업 교사 동의 필요, 사유 있는 예외 확정 가능
	pending := submitForgeReq(t, h, tokAdmin, partSwapBody(partCell("pc-third", 3, "영어", "t08"), partCell("pc-own", 4, "국어", "t06"), "t06",
		map[string]interface{}{"requesterId": "t07", "requesterName": "조수학"}))
	assertParticipants(t, "일과계 미확인", pending, map[string]bool{"t06": false, "t08": false})
	if code, res := commitForgeReq(t, h, tokAdmin, pending.ID, true, "전화 합의 확인"); code != http.StatusOK || !res.ForceApproved {
		t.Fatalf("일과계 예외 확정이 유지되어야 합니다: code=%d %+v", code, res)
	}

	// 3. 일과계 즉시 반영(autoApprove)은 그대로 동작
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-12-29", "targetDate": "2026-12-29",
		"requesterId": "t06", "partnerId": "t08", "partnerName": "윤영어", "partnerAgreed": true, "autoApprove": true,
		"sourceCell": partCell("pc-src", 1, "과학", "t09"), "targetCell": partCell("pc-src", 1, "과학", "t09"), "reason": "즉시 반영",
	})
	var inst protocol.TimetableChangeRequest
	if code != http.StatusOK || json.Unmarshal(raw, &inst) != nil || inst.Status != protocol.StatusApproved || inst.ForceApproved {
		t.Fatalf("일과계 즉시 반영이 유지되어야 합니다: code=%d body=%s", code, string(raw))
	}

	// 3-1. 일과계가 등록한 대강(사전 합의 미확인, 신청자=일과계): 원수업 교사 확인은 일과계 등록으로 갈음, 대강 교사 동의는 필요
	adminSub := submitForgeReq(t, h, tokAdmin, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2027-01-12", "targetDate": "2027-01-12",
		"partnerId": "t08", "partnerName": "윤영어",
		"sourceCell": partCell("pc-src", 1, "과학", "t09"), "targetCell": partCell("pc-src", 1, "과학", "t08"), "reason": "출장 대강",
	})
	assertParticipants(t, "일과계 등록 대강", adminSub, map[string]bool{"t08": false, "t09": true, "t10": true})
	if code, _ := commitForgeReq(t, h, tokAdmin, adminSub.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("대강 교사 미동의 일반 승인이 차단되지 않았습니다: %d", code)
	}

	// 4. 기존 대기 자료: 상대 교사만 동의 기록된 다른 교사 수업 교환 → 원수업 교사 동의 전에는 일반 승인 불가
	legacy := protocol.TimetableChangeRequest{
		ID: "treq-legacy-src", RequestType: "SWAP", Scope: "DATE_ONLY", SourceDate: "2027-01-05", TargetDate: "2027-01-05",
		RequesterID: "t06", RequesterName: "강국어", PartnerID: "t07", PartnerName: "조수학",
		PartnerAgreed: true, PartnerAgreements: map[string]bool{"t07": true},
		SourceCell: protocol.TimetableCell{ID: "pc-src", ClassName: "9-9", DayOfWeek: partDay, Period: 1, Subject: "과학", TeacherID: "t09", CoTeacherID: "t10"},
		TargetCell: protocol.TimetableCell{ID: "pc-tgt", ClassName: "9-9", DayOfWeek: partDay, Period: 2, Subject: "수학", TeacherID: "t07"},
		Status:     protocol.StatusStaging, CreatedAt: "2026-12-01 08:00:00", Reason: "기존 자료",
	}
	if err := app.Store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 자료 저장 실패: %v", err)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, legacy.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("원수업 교사가 빠진 기존 자료의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	if agreeAs(t, h, tokT09, legacy.ID) != http.StatusOK || agreeAs(t, h, tokT10, legacy.ID) != http.StatusOK {
		t.Fatalf("기존 자료에도 원수업 교사가 직접 동의할 수 있어야 합니다")
	}
	if code, res := commitForgeReq(t, h, tokAdmin, legacy.ID, false, ""); code != http.StatusOK || res.ForceApproved {
		t.Fatalf("원수업 교사 동의 후 기존 자료는 일반 승인되어야 합니다: code=%d %+v", code, res)
	}
}

// TestCommitRechecksSourceTeacherChange는 신청 뒤 원수업 교사가 바뀌면 승인 때 새 교사를 미동의로 보고
// 일반 승인을 막으며, 사유 있는 예외 확정은 새 교사 미동의 기록과 함께 허용하는지 검증합니다.
func TestCommitRechecksSourceTeacherChange(t *testing.T) {
	app, h := newTestServerApp(t)
	seedParticipantCells(t, app)
	tokT06 := loginForToken(t, h, "t06", "1234")
	tokT08 := loginForToken(t, h, "t08", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	got := submitForgeReq(t, h, tokT06, partSwapBody(partCell("pc-own", 4, "국어", "t06"), partCell("pc-third", 3, "영어", "t08"), "t08", nil))
	if agreeAs(t, h, tokT08, got.ID) != http.StatusOK {
		t.Fatalf("상대 교사 동의 실패")
	}
	// 신청 뒤 원수업(pc-own) 담당이 한과학으로 바뀜
	changed := protocol.TimetableCell{ID: "pc-own", DayOfWeek: partDay, Period: 4, ClassName: "9-9", Grade: 3, Subject: "국어", TeacherID: "t09"}
	if err := app.Store.SaveRecord("timetable_cells", changed.ID, changed); err != nil {
		t.Fatalf("수업 변경 실패: %v", err)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, got.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("원수업 교사가 바뀐 신청의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	code, res := commitForgeReq(t, h, tokAdmin, got.ID, true, "담당 변경 확인 후 예외 확정")
	if code != http.StatusOK || !res.ForceApproved {
		t.Fatalf("사유 있는 예외 확정은 허용되어야 합니다: code=%d %+v", code, res)
	}
	if v, ok := res.PartnerAgreements["t09"]; !ok || v || !res.PartnerAgreements["t08"] {
		t.Fatalf("새 원수업 교사는 미동의, 기존 동의는 유지로 기록되어야 합니다: %v", res.PartnerAgreements)
	}
}
