package protocol

// 행사·외부 감독 연동 자동 출장 대강(EVENT_TRIP·EXTERNAL_TRIP)의 출처와 확인 기록입니다(server/.../timetable/auto_trip_sync.go).

const (
	AutoTripKindSchoolEvent  = "SCHOOL_EVENT"  // 학교 행사(인솔 출장)
	AutoTripKindExternalExam = "EXTERNAL_EXAM" // 외부 시험감독 파견

	AutoTripReviewSourceRemoved = "SOURCE_REMOVED" // 원천 행사·공고가 삭제·취소됐거나 더는 출장 연동 대상이 아님
	AutoTripReviewNotTarget     = "NOT_TARGET"     // 원천은 남아 있으나 날짜·인솔 교사·교시가 바뀌어 이 수업이 더는 대상이 아님
)

// AutoTripOrigin은 서버가 자동 생성한 출장 대강 건이 어느 행사·공고의 어느 발생분(날짜·교사·칸)인지 나타냅니다(서버 관리).
// 원천 ID는 정확히 같을 때만 같은 원천으로 봅니다(반복 행사 evt-X와 evt-X-2를 구분). 신청 자료로 보낸 값은 지웁니다.
type AutoTripOrigin struct {
	Kind      string `json:"kind"`      // SCHOOL_EVENT | EXTERNAL_EXAM
	SourceID  string `json:"sourceId"`  // 행사 ID 또는 외부 시험 공고 ID
	Date      string `json:"date"`      // 출장 날짜(YYYY-MM-DD)
	TeacherID string `json:"teacherId"` // 출장 교사 ID
	CellID    string `json:"cellId"`    // 자동 생성 때의 정규 시간표 칸 ID(승인 때 원수업 고정으로 sourceCell이 바뀌어도 유지)
}

// AutoTripReview는 승인된 자동 출장 대강의 원천이 바뀌어 더는 대상이 아닐 때 일과계 확인을 위해 남기는 기록입니다.
// 승인 기록 자체는 바꾸거나 지우지 않으며(원장·시간표 반영 그대로), 다시 대상이 되면 이 기록만 지웁니다.
type AutoTripReview struct {
	RequestID     string         `json:"requestId"`
	Origin        AutoTripOrigin `json:"origin"`
	Reason        string         `json:"reason"`                // SOURCE_REMOVED | NOT_TARGET
	SourceTitle   string         `json:"sourceTitle,omitempty"` // 확인 시점 원천 제목(삭제됐으면 빈 값)
	RequestStatus ApprovalStatus `json:"requestStatus"`         // 확인 시점 요청 상태
	DetectedAt    string         `json:"detectedAt"`            // 처음 감지한 시각
}

// AutoTripReview 조회 응답에 붙는 계산 값(저장하지 않음, ListAutoTripReviews가 조회 시점 자료로 채움)
const (
	AutoTripExecFuture  = "FUTURE"   // 출장 대강 날짜가 오늘 뒤: 사유만으로 취소 가능
	AutoTripExecSameDay = "SAME_DAY" // 오늘: confirmSameDayNotHeld 필요
	AutoTripExecPast    = "PAST"     // 지남: 실제 대강 미실시 정정(confirmPastNotHeld) 필요, 원장이 소급해 바뀜
)

// AutoTripReplacement는 확인 대상 승인 건과 같은 원천·같은 출장 교사의 다른 날짜(새 날짜) 자동 출장 대강입니다.
// 상태가 APPROVED이면 옛 날짜와 새 날짜가 모두 원장·주차 시간표에 반영되고 있으므로(자동 취소 없음) 옛 건 정리가 필요합니다.
type AutoTripReplacement struct {
	RequestID string         `json:"requestId"`
	Date      string         `json:"date"`
	CellID    string         `json:"cellId"`
	Status    ApprovalStatus `json:"status"`
}

// AutoTripReviewView는 확인 기록에 조회 시점 계산 값을 더한 응답입니다(GET /api/timetable/auto-trip-reviews).
type AutoTripReviewView struct {
	AutoTripReview
	ExecutionState string                `json:"executionState"`          // FUTURE | SAME_DAY | PAST
	Replacements   []AutoTripReplacement `json:"replacements"`            // 같은 원천·교사의 다른 날짜 대기·승인 건
	DoubleApplied  bool                  `json:"doubleApplied,omitempty"` // 새 날짜 건도 승인돼 두 날짜가 함께 반영 중
	LinkedMakeups  []string              `json:"linkedMakeups,omitempty"` // 이 대강에 연결된 진행 중 보강(있으면 취소 불가)
}

// AutoTripCancelInput은 대상에서 빠진 승인 자동 출장 대강의 일과계 명시 취소·정정 입력입니다(POST /api/timetable/auto-trip-reviews/cancel).
type AutoTripCancelInput struct {
	RequestID string `json:"requestId"`
	Reason    string `json:"reason"` // 필수
	// ExpectedStatus는 화면이 본 상태입니다(선택). 현재 상태와 다르면 409.
	ExpectedStatus ApprovalStatus `json:"expectedStatus,omitempty"`
	// ConfirmSameDayNotHeld는 오늘 날짜 건에서 '이 출장 대강은 실제로 이뤄지지 않았다(원 교사가 수업한다)'는 확인입니다(오늘 건은 필수).
	ConfirmSameDayNotHeld bool `json:"confirmSameDayNotHeld,omitempty"`
	// ConfirmPastNotHeld는 지난 날짜 건에서 '그날 출장·대강이 실제로 없었다'는 정정 확인입니다(지난 건은 필수, 원장이 소급해 바뀜).
	ConfirmPastNotHeld bool `json:"confirmPastNotHeld,omitempty"`
}

// AutoTripCancelResult는 명시 취소·정정 결과입니다. 취소 기록은 요청의 cancelHistory(MakeupCancellation 형식)에 누적됩니다.
type AutoTripCancelResult struct {
	Request           TimetableChangeRequest `json:"request"`
	Cancellation      MakeupCancellation     `json:"cancellation"`
	PendingRelatedIDs []string               `json:"pendingRelatedIds"` // 같은 날짜·학급·교시에 걸린 승인 대기 신청
	Warnings          []string               `json:"warnings"`
}

// AutoTripWithdrawal은 출장 교사·일과계가 철회한 자동 출장 대기 건의 처리 기록입니다(auto_trip_withdrawals, 서버 관리).
// 같은 발생분(원천·날짜·교사·칸)은 행사 제목 수정 등 재발행으로 다시 만들지 않고, 일과계 재발행(reissue)으로만 새 ID 대기 건을 만듭니다.
type AutoTripWithdrawal struct {
	RequestID     string         `json:"requestId"` // 철회된 요청 ID(재발행 때 이 ID는 다시 쓰지 않음)
	Origin        AutoTripOrigin `json:"origin"`
	WithdrawnByID string         `json:"withdrawnById"`
	WithdrawnBy   string         `json:"withdrawnBy"`
	ByAdmin       bool           `json:"byAdmin,omitempty"`
	WithdrawnAt   string         `json:"withdrawnAt"`
	// 재발행 기록(있으면 더는 재발행을 막지 않음)
	ReissuedAt        string `json:"reissuedAt,omitempty"`
	ReissuedByID      string `json:"reissuedById,omitempty"`
	ReissuedBy        string `json:"reissuedBy,omitempty"`
	ReissueReason     string `json:"reissueReason,omitempty"`
	ReissuedRequestID string `json:"reissuedRequestId,omitempty"`
	// ReissuePastConfirmed는 지난 날짜 발생분을 일과계가 '실제 사후 등록'으로 확인하고 재발행했는지입니다(감사 로그에도 남김).
	ReissuePastConfirmed bool `json:"reissuePastConfirmed,omitempty"`
}

// AutoTripReissueInput은 철회된 자동 출장 발생분의 일과계 재발행 입력입니다(POST /api/timetable/auto-trip-withdrawals/reissue).
type AutoTripReissueInput struct {
	RequestID string `json:"requestId"` // 철회 기록의 요청 ID
	Reason    string `json:"reason"`    // 필수
	// ConfirmPastReissue는 발생분 날짜가 서버 기준 오늘보다 앞일 때 '그날 실제로 출장·대강이 있었고 사후에 등록한다'는
	// 일과계 확인입니다(지난 날짜는 필수, 없으면 409). 오늘·미래 발생분에는 쓰지 않습니다(보내도 기록하지 않음).
	ConfirmPastReissue bool `json:"confirmPastReissue,omitempty"`
}
