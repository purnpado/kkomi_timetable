package protocol

// 보강(MAKEUP_CLASS)과 시수 미인정 대강의 연결 및 대강 인정 변경 시 연결 보강 처리
//
// 확정된 운영 기준(docs/협업/수업운영-기획.md):
//   - 미인정 대강을 인정으로 바꾸면 연결된 보강을 보여 주고 일과계가 그 자리에서 처리 여부를 정한다.
//   - 실시 전 보강은 유지(KEEP) 또는 취소(CANCEL), 이미 실시한 보강은 실제 실시 기록을 유지한다.
//   - 취소 시 관련 교사에게 알림을 보내며 별도 동의는 필요하지 않다.
//   - 유지하거나 이미 실시한 보강은 해당 과목의 추가 시수로 처리하며 예정과 실시를 구분한다.
//   - 보강 날짜가 지나면 자동으로 실시 처리한다.

// 연결 보강 처리 방식
const (
	MakeupLinkActionKeep   = "KEEP"   // 보강을 유지(추가 시수로 처리)
	MakeupLinkActionCancel = "CANCEL" // 실시 전 보강을 취소(기록은 CANCELLED 상태로 보존)
)

// 연결 보강 처리가 생긴 경로
const (
	MakeupLinkOriginCreditChange = "CREDIT_CHANGE" // 대강 1건의 시수 인정 사후 변경
	MakeupLinkOriginPolicyApply  = "POLICY_APPLY"  // 학교 설정 변경의 소급 적용(APPLY) 선택
	MakeupLinkOriginReschedule   = "RESCHEDULE"    // 보강 일정 재편성 승인 때 기존 보강의 유지(KEEP) 결정을 새 보강이 이어받음
)

// MakeupLinkDecision은 연결 대강의 인정 변경 때 보강 1건에 내린 처리 기록입니다.
type MakeupLinkDecision struct {
	Action         string         `json:"action"`         // KEEP, CANCEL
	Executed       bool           `json:"executed"`       // 처리 시점에 이미 실시(날짜 경과)된 보강이었는지 여부
	SubstitutionID string         `json:"substitutionId"` // 인정으로 바뀐 대강 요청 ID
	Origin         string         `json:"origin"`         // CREDIT_CHANGE, POLICY_APPLY
	PrevStatus     ApprovalStatus `json:"prevStatus"`     // 처리 전 보강 상태
	// SameDay는 승인 보강을 보강 당일에 취소(CANCEL)했는지입니다. 당일 취소는 실제 미실시 확인이 필수라 이때 SameDayNotHeldConfirmed도 항상 true입니다.
	SameDay                 bool   `json:"sameDay,omitempty"`
	SameDayNotHeldConfirmed bool   `json:"sameDayNotHeldConfirmed,omitempty"`
	Reason                  string `json:"reason,omitempty"`
	DecidedByID             string `json:"decidedById,omitempty"`
	DecidedBy               string `json:"decidedBy,omitempty"`
	DecidedAt               string `json:"decidedAt"`
	// InheritedFromID는 Origin=RESCHEDULE일 때 유지 결정을 물려준 기존 보강 ID입니다.
	InheritedFromID string `json:"inheritedFromId,omitempty"`
}

// SubstitutionLinkedMakeup은 대강에 연결된 보강 1건의 조회 정보입니다.
type SubstitutionLinkedMakeup struct {
	RequestID   string         `json:"requestId"`
	Status      ApprovalStatus `json:"status"`
	TargetDate  string         `json:"targetDate"`
	Period      int            `json:"period"`
	ClassName   string         `json:"className"`
	Subject     string         `json:"subject"`
	TeacherID   string         `json:"teacherId,omitempty"`
	RequesterID string         `json:"requesterId,omitempty"`
	// 승인되었고 보강 날짜가 지나 실시된 것으로 보는지 여부(날짜 경과 시 자동 실시)
	Executed bool `json:"executed"`
	// 대강을 인정으로 바꿀 때 고를 수 있는 처리(실시 전: KEEP·CANCEL, 실시 후: KEEP만, 취소·반려된 보강: 없음)
	AllowedActions []string `json:"allowedActions"`
	// 승인 보강이고 날짜가 오늘(서버 현지 날짜)인지 여부
	SameDay bool `json:"sameDay"`
	// CANCEL을 고르면 confirmSameDayNotHeldMakeupIds에 이 보강 ID를 넣어 실제 미실시를 확인해야 하는지 여부(승인·당일 보강)
	SameDayConfirmRequired bool `json:"sameDayConfirmRequired"`
	// 이 보강에 마지막으로 내린 처리(없으면 nil)
	LastDecision *MakeupLinkDecision `json:"lastDecision,omitempty"`
}

// MakeupLinkResult는 대강 인정 변경과 함께 처리된 연결 보강 결과입니다.
type MakeupLinkResult struct {
	KeptMakeupIDs      []string `json:"keptMakeupIds"`
	CancelledMakeupIDs []string `json:"cancelledMakeupIds"`
}
