package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// 상대 교사 동의 위조 방지 회귀 테스트입니다.
// 일반 교사가 신청 때 partnerAgreed·partnerAgreements·partnerAgreedAt을 보내도 서버는 믿지 않고
// 참여 교사 전원 미동의로 시작해야 하며, 일과계의 즉시 반영·대리 확인과 사유 있는 예외 확정은 그대로여야 합니다.

func submitForgeReq(t *testing.T, h http.Handler, tok string, body map[string]interface{}) protocol.TimetableChangeRequest {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tok, body)
	if code != http.StatusOK {
		t.Fatalf("신청 등록 실패: status=%d, body=%s", code, string(raw))
	}
	var out protocol.TimetableChangeRequest
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("신청 응답 해석 실패: %v", err)
	}
	return out
}

func commitForgeReq(t *testing.T, h http.Handler, tok, id string, force bool, reason string) (int, protocol.TimetableChangeRequest) {
	t.Helper()
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/commit", tok, map[string]interface{}{
		"requestId": id, "approve": true, "forceApprove": force, "forceApproveReason": reason,
	})
	var out protocol.TimetableChangeRequest
	if code == http.StatusOK {
		_ = json.Unmarshal(raw, &out)
	}
	return code, out
}

func forgeSwapBody(date, partnerID, cellPrefix string, extra map[string]interface{}) map[string]interface{} {
	body := map[string]interface{}{
		"requestType": "SWAP", "scope": "DATE_ONLY", "sourceDate": date, "targetDate": date,
		"partnerId": partnerID, "partnerName": "상대",
		"sourceCell": map[string]interface{}{"id": cellPrefix + "-1", "className": "2-1", "dayOfWeek": 2, "period": 1, "subject": "국어", "teacherId": "t06"},
		"targetCell": map[string]interface{}{"id": cellPrefix + "-2", "className": "2-1", "dayOfWeek": 2, "period": 2, "subject": "수학", "teacherId": partnerID},
		"reason":     "동의 위조 회귀 테스트",
	}
	for k, v := range extra {
		body[k] = v
	}
	return body
}

// TestTeacherCannotForgePartnerAgreement는 일반 교사의 동의 값 위조(단일·연쇄)가 무시되고 실제 동의 후에만 일반 승인되는지 검증합니다.
func TestTeacherCannotForgePartnerAgreement(t *testing.T) {
	_, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")
	tokPartner := loginForToken(t, h, "t07", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 1. 단일 교환: partnerAgreed·partnerAgreements·partnerAgreedAt 위조
	forged := submitForgeReq(t, h, tokTeacher, forgeSwapBody("2026-12-01", "t07", "c-forge", map[string]interface{}{
		"partnerAgreed": true, "partnerAgreements": map[string]bool{"t07": true}, "partnerAgreedAt": "2026-11-30 09:00:00",
	}))
	if forged.PartnerAgreed || forged.PartnerAgreements["t07"] || forged.PartnerAgreedAt != "" {
		t.Fatalf("일반 교사가 보낸 동의 값이 저장되었습니다: agreed=%v map=%v at=%q", forged.PartnerAgreed, forged.PartnerAgreements, forged.PartnerAgreedAt)
	}
	if v, ok := forged.PartnerAgreements["t07"]; !ok || v {
		t.Fatalf("참여 교사 t07은 미동의(false)로 기록되어야 합니다: %v", forged.PartnerAgreements)
	}
	// 미동의 상태 일반 승인은 거부, 사유 없는 예외 확정도 거부
	if code, _ := commitForgeReq(t, h, tokAdmin, forged.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("위조 동의 신청의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, forged.ID, true, "  "); code != http.StatusBadRequest {
		t.Fatalf("사유 없는 예외 확정이 차단되지 않았습니다: %d", code)
	}
	// 실제 상대 교사 동의 후에는 일반 승인 가능(예외 확정 아님)
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokPartner, map[string]interface{}{"requestId": forged.ID, "agreed": true})
	if code != http.StatusOK {
		t.Fatalf("상대 교사 동의 실패: %d %s", code, string(raw))
	}
	code, approved := commitForgeReq(t, h, tokAdmin, forged.ID, false, "")
	if code != http.StatusOK || approved.ForceApproved || approved.Status != protocol.StatusApproved {
		t.Fatalf("실제 동의 후 일반 승인이 되어야 합니다: code=%d %+v", code, approved)
	}

	// 2. 연쇄 교환: 참여 교사 전원 동의 맵 위조
	chain := submitForgeReq(t, h, tokTeacher, map[string]interface{}{
		"requestType": "TRIANGLE", "scope": "DATE_ONLY", "sourceDate": "2026-12-02", "targetDate": "2026-12-02",
		"partnerId": "t08", "partnerName": "윤영어",
		"partnerAgreed": true, "partnerAgreements": map[string]bool{"t07": true, "t08": true},
		"sourceCell": map[string]interface{}{"id": "c-fch-1", "className": "2-2", "dayOfWeek": 3, "period": 1, "subject": "국어", "teacherId": "t06"},
		"targetCell": map[string]interface{}{"id": "c-fch-3", "className": "2-2", "dayOfWeek": 3, "period": 3, "subject": "영어", "teacherId": "t08"},
		"chainSteps": []map[string]interface{}{
			{"step": 1, "cellId": "c-fch-1", "className": "2-2", "subject": "국어", "teacherId": "t06", "fromDay": 3, "fromPeriod": 1, "toDay": 3, "toPeriod": 2},
			{"step": 2, "cellId": "c-fch-2", "className": "2-2", "subject": "수학", "teacherId": "t07", "fromDay": 3, "fromPeriod": 2, "toDay": 3, "toPeriod": 3},
			{"step": 3, "cellId": "c-fch-3", "className": "2-2", "subject": "영어", "teacherId": "t08", "fromDay": 3, "fromPeriod": 3, "toDay": 3, "toPeriod": 1},
		},
		"reason": "연쇄 동의 위조",
	})
	if chain.PartnerAgreed || chain.PartnerAgreements["t07"] || chain.PartnerAgreements["t08"] || len(chain.PartnerAgreements) != 2 {
		t.Fatalf("연쇄 교환 위조 동의가 저장되었습니다: %+v", chain.PartnerAgreements)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, chain.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("연쇄 위조 동의 신청의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	// 일과계 사유 있는 예외 확정은 그대로 허용
	code, forcedRes := commitForgeReq(t, h, tokAdmin, chain.ID, true, "교무실 대면 합의 확인")
	if code != http.StatusOK || !forcedRes.ForceApproved {
		t.Fatalf("사유 있는 예외 확정은 유지되어야 합니다: code=%d %+v", code, forcedRes)
	}

	// 3. 참여 교사가 없는 본인 수업 이동은 기존처럼 동의 완료로 정규화
	self := submitForgeReq(t, h, tokTeacher, map[string]interface{}{
		"requestType": "MOVE", "scope": "DATE_ONLY", "sourceDate": "2026-12-03", "targetDate": "2026-12-03",
		"partnerId": "t06", "partnerName": "빈 교시 이동", "partnerAgreed": true,
		"sourceCell": map[string]interface{}{"id": "c-fself-1", "className": "2-3", "dayOfWeek": 4, "period": 1, "subject": "국어", "teacherId": "t06"},
		"targetCell": map[string]interface{}{"id": "", "className": "2-3", "dayOfWeek": 4, "period": 5, "subject": "국어", "teacherId": "t06"},
		"reason":     "본인 이동",
	})
	if !self.PartnerAgreed {
		t.Fatalf("참여 교사 없는 본인 이동은 동의 완료여야 합니다: %+v", self)
	}
}

// TestAdminAgreementPolicyAndLegacyPreserved는 일과계 대리 확인·즉시 반영과 기존 저장 자료(맵 없는 동의 완료) 승인이 유지되는지 검증합니다.
func TestAdminAgreementPolicyAndLegacyPreserved(t *testing.T) {
	app, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	// 1. 일과계 대리 신청(신청자=t06)의 사전 합의 확인은 전원 동의로 기록되고 일반 승인 가능
	proxy := submitForgeReq(t, h, tokAdmin, forgeSwapBody("2026-12-08", "t07", "c-fadm", map[string]interface{}{
		"requesterId": "t06", "requesterName": "강국어", "partnerAgreed": true,
	}))
	if !proxy.PartnerAgreed || !proxy.PartnerAgreements["t07"] || proxy.RequesterID != "t06" {
		t.Fatalf("일과계 대리 확인 동의가 유지되어야 합니다: %+v", proxy)
	}
	if code, res := commitForgeReq(t, h, tokAdmin, proxy.ID, false, ""); code != http.StatusOK || res.ForceApproved {
		t.Fatalf("일과계 대리 확인 신청은 일반 승인되어야 합니다: code=%d %+v", code, res)
	}

	// 2. 일과계 즉시 반영(autoApprove)
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, forgeSwapBody("2026-12-09", "t07", "c-finst", map[string]interface{}{
		"requesterId": "t06", "partnerAgreed": true, "autoApprove": true,
	}))
	var inst protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &inst)
	if code != http.StatusOK || inst.Status != protocol.StatusApproved || inst.ForceApproved {
		t.Fatalf("일과계 즉시 반영이 유지되어야 합니다: code=%d body=%s", code, string(raw))
	}

	// 3. 기존 자료: 개별 동의 맵 없이 partnerAgreed=true로 저장된 대기 신청은 그대로 일반 승인
	legacy := protocol.TimetableChangeRequest{
		ID: "treq-legacy-agreed", RequestType: "SWAP", Scope: "DATE_ONLY", SourceDate: "2026-12-10", TargetDate: "2026-12-10",
		RequesterID: "t06", RequesterName: "강국어", PartnerID: "t07", PartnerName: "조수학", PartnerAgreed: true,
		SourceCell: protocol.TimetableCell{ID: "c-fleg-1", ClassName: "2-4", DayOfWeek: 5, Period: 1, Subject: "국어", TeacherID: "t06"},
		TargetCell: protocol.TimetableCell{ID: "c-fleg-2", ClassName: "2-4", DayOfWeek: 5, Period: 2, Subject: "수학", TeacherID: "t07"},
		Status:     protocol.StatusStaging, CreatedAt: "2026-12-01 08:00:00", Reason: "기존 자료 호환",
	}
	if err := app.Store.SaveRecord("timetable_requests", legacy.ID, legacy); err != nil {
		t.Fatalf("기존 자료 저장 실패: %v", err)
	}
	if code, res := commitForgeReq(t, h, tokAdmin, legacy.ID, false, ""); code != http.StatusOK || res.ForceApproved {
		t.Fatalf("기존 동의 완료 자료는 일반 승인되어야 합니다: code=%d %+v", code, res)
	}
}

// TestAbsenceApplyRequiresSubstituteAgreement는 결근 대책 일괄 등록에서 일반 교사가 대강 교사 동의를 대신할 수 없고
// 신청자·즉시 확정을 위조할 수 없는지, 일과계 일괄 등록은 기존 대리 확인을 유지하는지 검증합니다.
func TestAbsenceApplyRequiresSubstituteAgreement(t *testing.T) {
	_, h := newTestServerApp(t)
	tokTeacher := loginForToken(t, h, "t06", "1234")
	tokSub := loginForToken(t, h, "t08", "1234")
	tokAdmin := loginForToken(t, h, "timetable", "1234")

	item := func(date, cellID string) map[string]interface{} {
		return map[string]interface{}{
			"mode": "SUBSTITUTE", "sourceDate": date, "targetDate": date, "partnerId": "t08", "partnerName": "윤영어",
			"sourceCell": map[string]interface{}{"id": cellID, "className": "3-1", "dayOfWeek": 2, "period": 4, "subject": "국어", "teacherId": "t06"},
			"targetCell": map[string]interface{}{"id": cellID, "className": "3-1", "dayOfWeek": 2, "period": 4, "subject": "국어", "teacherId": "t06"},
			"reason":     "결근 대강",
		}
	}
	type applyRes struct {
		AutoApproved bool                              `json:"autoApproved"`
		Requests     []protocol.TimetableChangeRequest `json:"requests"`
	}

	// 1. 일반 교사: 다른 교사 명의(t07)·즉시 확정 요청은 무시되고 대강 교사 미동의 대기로 등록
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/absence-apply", tokTeacher, map[string]interface{}{
		"requesterId": "t07", "requesterName": "조수학", "autoApprove": true, "items": []interface{}{item("2026-12-15", "c-fabs-1")},
	})
	if code != http.StatusOK {
		t.Fatalf("일반 교사 결근 대책 등록 실패: %d %s", code, string(raw))
	}
	var res applyRes
	_ = json.Unmarshal(raw, &res)
	if res.AutoApproved || len(res.Requests) != 1 {
		t.Fatalf("일반 교사 결근 대책은 즉시 확정되면 안 됩니다: %s", string(raw))
	}
	got := res.Requests[0]
	if got.RequesterID != "t06" || got.Status != protocol.StatusStaging || got.PartnerAgreed || got.PartnerAgreements["t08"] {
		t.Fatalf("신청자 고정·대강 교사 미동의로 등록되어야 합니다: %+v", got)
	}
	if code, _ := commitForgeReq(t, h, tokAdmin, got.ID, false, ""); code != http.StatusBadRequest {
		t.Fatalf("대강 교사 미동의 결근 대책의 일반 승인이 차단되지 않았습니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/agree", tokSub, map[string]interface{}{"requestId": got.ID, "agreed": true})
	if code != http.StatusOK {
		t.Fatalf("대강 교사 동의 실패: %d %s", code, string(raw))
	}
	if code, r := commitForgeReq(t, h, tokAdmin, got.ID, false, ""); code != http.StatusOK || r.ForceApproved {
		t.Fatalf("대강 교사 동의 후 일반 승인되어야 합니다: code=%d %+v", code, r)
	}

	// 2. 일과계 일괄 등록(대리)은 기존처럼 대강 교사 확인 완료로 등록
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/absence-apply", tokAdmin, map[string]interface{}{
		"requesterId": "t06", "requesterName": "강국어", "autoApprove": false, "items": []interface{}{item("2026-12-22", "c-fabs-2")}, // 원수업 요일(화)과 같은 날짜
	})
	if code != http.StatusOK {
		t.Fatalf("일과계 결근 대책 등록 실패: %d %s", code, string(raw))
	}
	res = applyRes{}
	_ = json.Unmarshal(raw, &res)
	if len(res.Requests) != 1 || !res.Requests[0].PartnerAgreed || res.Requests[0].RequesterID != "t06" {
		t.Fatalf("일과계 대리 결근 대책은 동의 완료·지정 신청자로 등록되어야 합니다: %s", string(raw))
	}
}
