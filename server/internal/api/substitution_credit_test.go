package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"kkomi-timetable/pkg/protocol"
)

// TestSubstitutionCreditAPI는 대강 건별 시수 인정 판정의 승인 입력, 사후 변경 권한·사유 필수, 이력 열람 권한을 API로 검증합니다.
func TestSubstitutionCreditAPI(t *testing.T) {
	_, h := newTestServerApp(t)
	tokAdmin := loginForToken(t, h, "timetable", "1234")
	tokKor := loginForToken(t, h, "t06", "1234")  // 원수업 교사(국어)
	tokMath := loginForToken(t, h, "t07", "1234") // 대강 교사(수학)
	tokEng := loginForToken(t, h, "t08", "1234")  // 무관한 교사

	base := map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "sourceDate": "2026-11-23", "targetDate": "2026-11-23",
		"requesterId": "t02", "requesterName": "이수업", "partnerId": "t07", "partnerName": "조수학",
		"sourceCell": map[string]interface{}{"id": "c-cr-api", "className": "1-2", "dayOfWeek": 1, "period": 2, "subject": "국어", "teacherId": "t06"},
		"reason":     "출장", "autoApprove": true, "forceApproved": true, "forceApproveReason": "긴급 대리 처리",
		"creditMode": "CREDIT",
	}

	// 1. 일반 기준(타교과 미인정)과 다른 인정은 사유 없이 즉시 반영 불가
	code, raw := doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, base)
	if code != http.StatusBadRequest {
		t.Fatalf("사유 없는 예외 인정은 400이어야 합니다: %d %s", code, raw)
	}
	base["creditReason"] = "학습지 자율학습"
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokAdmin, base)
	if code != http.StatusOK {
		t.Fatalf("사유 있는 예외 인정 대리 반영 실패: %d %s", code, raw)
	}
	var created protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &created)
	if created.Status != protocol.StatusApproved || created.CreditDecision == nil || !created.CreditDecision.Credited || created.CreditDecision.Reason != "학습지 자율학습" {
		t.Fatalf("승인 시 건별 판정이 기록되지 않았습니다: %+v", created)
	}

	// 2. 일반 교사는 신청에 판정을 넣어도 저장되지 않음
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests", tokKor, map[string]interface{}{
		"requestType": "SUBSTITUTE", "scope": "DATE_ONLY", "targetDate": "2026-11-30", "partnerId": "t07",
		"sourceCell": map[string]interface{}{"id": "c-cr-api2", "className": "1-2", "dayOfWeek": 1, "period": 2, "subject": "국어", "teacherId": "t06"},
		"reason":     "연수", "sameSubjectSub": true, "creditMode": "CREDIT", "creditReason": "본인 지정",
	})
	var staged protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &staged)
	if code != http.StatusOK || staged.SameSubjectSub != nil || staged.CreditDecision != nil {
		t.Fatalf("일반 교사 신청의 판정 값은 무시되어야 합니다: %d %s", code, raw)
	}

	// 3. 사후 변경은 일과계만, 사유 필수
	change := map[string]interface{}{"requestId": created.ID, "creditMode": "DEFAULT", "creditReason": "학습지 미제공"}
	if code, _ = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokKor, change); code != http.StatusForbidden {
		t.Fatalf("일반 교사의 사후 변경은 403이어야 합니다: %d", code)
	}
	if code, _ = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokAdmin, map[string]interface{}{"requestId": created.ID, "creditMode": "DEFAULT"}); code != http.StatusBadRequest {
		t.Fatalf("사유 없는 사후 변경은 400이어야 합니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokAdmin, change)
	if code != http.StatusOK {
		t.Fatalf("사후 변경 실패: %d %s", code, raw)
	}

	// 4. 이력 열람: 원수업 교사·대강 교사 가능, 무관한 교사 불가
	for _, tok := range []string{tokKor, tokMath, tokAdmin} {
		code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id="+created.ID, tok, nil)
		var view protocol.SubstitutionCreditView
		_ = json.Unmarshal(raw, &view)
		if code != http.StatusOK || len(view.History) != 2 || view.Credited || view.History[1].PrevCredited == nil || !*view.History[1].PrevCredited {
			t.Fatalf("판정 이력 조회 실패: %d %s", code, raw)
		}
	}
	if code, _ = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id="+created.ID, tokEng, nil); code != http.StatusForbidden {
		t.Fatalf("무관한 교사의 이력 조회는 403이어야 합니다: %d", code)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests", tokEng, nil)
	var list []protocol.TimetableChangeRequest
	_ = json.Unmarshal(raw, &list)
	for _, rq := range list {
		if rq.ID == created.ID && (rq.CreditHistory != nil || rq.CreditDecision != nil) {
			t.Fatalf("목록에서 무관한 교사에게 판정 이력이 노출되었습니다")
		}
	}
	if code, _ = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id=nope", tokAdmin, nil); code != http.StatusNotFound {
		t.Fatalf("없는 신청 조회는 404여야 합니다: %d", code)
	}

	// 5. 미인정 결손을 수동 보충완료로 표시한 뒤 인정으로 바꾸려 하면 409로 거부하고 표시를 보존
	debt := map[string]interface{}{"debtId": "debt-diffsub-" + created.ID, "resolved": true}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/ledger/debt", tokAdmin, debt); code != http.StatusOK {
		t.Fatalf("보충완료 표시 실패: %d %s", code, raw)
	}
	raise := map[string]interface{}{"requestId": created.ID, "creditMode": "CREDIT", "creditReason": "재확인"}
	if code, raw = doRecorderReq(t, h, http.MethodPost, "/api/timetable/requests/credit", tokAdmin, raise); code != http.StatusConflict {
		t.Fatalf("보충완료 표시가 있는 미인정→인정 변경은 409여야 합니다: %d %s", code, raw)
	}
	code, raw = doRecorderReq(t, h, http.MethodGet, "/api/timetable/requests/credit?id="+created.ID, tokAdmin, nil)
	var blocked protocol.SubstitutionCreditView
	_ = json.Unmarshal(raw, &blocked)
	if code != http.StatusOK || blocked.Credited || len(blocked.History) != 2 || !blocked.LinkedDebtResolved || !blocked.CreditRaiseBlocked {
		t.Fatalf("거부 후 판정·보충완료 표시가 유지되고 차단 상태가 보여야 합니다: %d %s", code, raw)
	}
}
