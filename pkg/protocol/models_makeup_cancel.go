package protocol

// 승인된 실시 전 보강(MAKEUP_CLASS)의 개별 취소
//
// 확정된 운영 기준(docs/협업/수업운영-기획.md):
//   - 보강 날짜가 지나면 자동으로 실시 처리한다. 실시 전 보강만 취소 대상이며, 날짜가 지난 보강은 미실시 정정으로 처리한다.
//   - 보강 취소 시 관련 교사에게 알리며 별도 동의는 필요하지 않다(연결 대강 인정 변경 때의 취소와 같은 관례).
//   - 변경·취소 이력을 보존한다(기록은 삭제하지 않고 CANCELLED 상태로 둔다).
//
// 서버 처리(일과계 전용, POST /api/timetable/requests/makeup-cancel):
//   - 승인(APPROVED)이고 날짜가 오늘 이후(당일 포함, 기존 '당일은 실시 전' 판정과 같음)인 보강만 취소한다.
//     대기(STAGING) 신청은 기존 신청 취소(DELETE /api/timetable/requests)를, 지난 보강은 미실시 정정을 쓴다.
//   - 취소하면 상태가 CANCELLED가 되어 원장 추가 시수·예정·내어준 건수·연결 대강 보충·적용 보류·나이스 도우미·충돌 보호에서
//     빠진다. 연결된 미인정 대강의 결손은 다시 미보충이 되며 새 보강을 연결할 수 있다.
//   - 후속 변경 정합성: 취소하면 보강 칸 밖의 주차 시간표가 달라지거나(보강 칸을 바탕으로 반영된 다른 변경),
//     보류 보강의 칸이 보류 표시 외에 달라지거나, 수업 대체형 보강의 원수업을 되살렸을 때 그 교사가 같은 시각에
//     다른 일회성 수업(그 사이 승인된 보강 등)과 겹치면 409로 거부한다. 중첩 변경의 취소 우선순위는 미결이라
//     서버가 다른 변경을 함께 취소·조정하지 않고, 일과계가 먼저 그 변경을 정리하게 한다.
//   - 당일 보강: 기존 판정대로 실시 전으로 보아 취소 대상이지만, confirmSameDayNotHeld=true(실제 미실시 확인)가
//     없으면 409로 거부한다(실시 여부 판정·동의 불필요 정책은 그대로).
//   - 대강 인정 변경·정책 변경(makeupActions CANCEL)으로 승인 보강을 연동 취소할 때도 위 후속 변경 정합성 검사를
//     같은 트랜잭션에서 적용하며, 하나라도 걸리면 409로 거부하고 인정 변경·정책 변경 전체를 롤백한다.
//   - 같은 칸에 걸린 승인 대기 신청은 취소를 막지 않고 ID와 경고로 알린다(그 신청을 승인할 때 다시 검증됨).
//   - 동시성: 모든 확인과 저장은 한 트랜잭션(서버 저장소 잠금)에서 하며, 화면이 본 상태(expectedStatus)를 보내면
//     현재 상태와 다를 때 409로 거부한다.
//   - 공개 범위: 취소 사유·처리자는 일과계에게만 보인다(일반 교사 목록·알림 본문·알림 자료에서는 비움).
//     연동 취소 알림 자료도 같은 마스킹(처리 사유·미실시 정정·개별 취소 기록·대강 인정 판정 제거)을 적용한다.
//
// 미확정 기준(추측해 확정하지 않음):
//   - 취소한 보강의 복원(재승인) 규칙: 제공하지 않는다. 다시 필요하면 새 보강으로 신청·승인한다.
//   - 중첩 변경의 취소 우선순위: 위와 같이 거부하고 일과계가 순서를 정한다.

// MakeupCancellation은 승인 보강 1건의 개별 취소 기록입니다(서버 관리, 누적 보존).
type MakeupCancellation struct {
	PrevStatus ApprovalStatus `json:"prevStatus"`        // 취소 전 상태(APPROVED)
	NewStatus  ApprovalStatus `json:"newStatus"`         // 취소 후 상태(CANCELLED)
	WasHeld    bool           `json:"wasHeld,omitempty"` // 취소 시점에 실제 시간표 적용 보류였는지
	SameDay    bool           `json:"sameDay,omitempty"` // 보강 당일 취소였는지
	// SameDayNotHeldConfirmed는 당일 취소 때 일과계가 '실제로 실시하지 않았음'을 확인했는지입니다(당일 취소면 항상 true).
	SameDayNotHeldConfirmed bool   `json:"sameDayNotHeldConfirmed,omitempty"`
	LinkedSubstitutionID    string `json:"linkedSubstitutionId,omitempty"` // 취소 시점에 연결된 대강
	RescheduledToID         string `json:"rescheduledToId,omitempty"`      // 일정 재편성 승인으로 취소됐으면 대체한 새 보강 ID
	// 자동 출장 대강(EVENT_TRIP·EXTERNAL_TRIP) 명시 취소·정정 때만 씀(timetable/auto_trip_cancel.go)
	PastNotHeldConfirmed bool   `json:"pastNotHeldConfirmed,omitempty"` // 지난 날짜 건의 '실제 출장·대강 없음' 정정 확인
	AutoTripReviewReason string `json:"autoTripReviewReason,omitempty"` // 취소 시점 확인 사유(SOURCE_REMOVED | NOT_TARGET)
	Reason               string `json:"reason"`                         // 필수 사유
	DecidedByID          string `json:"decidedById"`
	DecidedBy            string `json:"decidedBy"`
	DecidedAt            string `json:"decidedAt"`
}

// MakeupCancelInput은 승인 보강 개별 취소 API 입력입니다.
type MakeupCancelInput struct {
	RequestID string `json:"requestId"`
	Reason    string `json:"reason"`
	// ExpectedStatus는 화면이 조회한 보강 상태입니다(선택). 보내면 현재 상태와 다를 때 409로 거부합니다.
	ExpectedStatus ApprovalStatus `json:"expectedStatus,omitempty"`
	// ConfirmSameDayNotHeld는 보강 당일 취소에서 '이 보강은 실제로 실시하지 않았다(실시하지 않을 것이다)'는 일과계 확인입니다.
	// 당일 보강은 이 값이 true가 아니면 409로 거부합니다(이미 실시한 보강을 실수로 취소하는 것 방지). 다른 날짜에서는 무시합니다.
	ConfirmSameDayNotHeld bool `json:"confirmSameDayNotHeld,omitempty"`
}

// MakeupCancelResult는 승인 보강 개별 취소 결과입니다.
type MakeupCancelResult struct {
	Request      TimetableChangeRequest `json:"request"`
	Cancellation MakeupCancellation     `json:"cancellation"`
	// 연결된 미인정 대강의 원장 결손 ID(취소로 다시 미보충이 됨)
	LinkedDebtID string `json:"linkedDebtId,omitempty"`
	// 같은 날짜·학급·교시(또는 보강 칸)에 걸린 승인 대기 신청 ID(승인 전에 다시 확인 필요)
	PendingRelatedIDs []string `json:"pendingRelatedIds"`
	Warnings          []string `json:"warnings"`
}
