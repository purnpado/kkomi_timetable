package protocol

// 대강 건별 시수 인정 판정 방식
const (
	SubstitutionCreditDefault  = "DEFAULT"   // 학교 기본 정책(동교과 인정·타교과는 학교 설정)을 따른다
	SubstitutionCreditCredit   = "CREDIT"    // 건별로 시수를 인정한다
	SubstitutionCreditNoCredit = "NO_CREDIT" // 건별로 시수를 인정하지 않는다
)

// 대강 시수 인정 이력 단계
const (
	SubstitutionCreditStageApproval = "APPROVAL" // 일과계 승인 시 최초 판정
	SubstitutionCreditStageChange   = "CHANGE"   // 승인 후 사후 변경
	SubstitutionCreditStagePolicy   = "POLICY"   // 학교 설정(타교과 인정) 변경 시 일과계의 보존·소급 적용 선택
)

// 학교 설정 변경 시 영향 받는 기존 대강 1건에 대한 일과계의 처리 선택
const (
	CreditPolicyActionPreserve = "PRESERVE" // 기존 인정 결과를 그대로 유지(건별 판정으로 고정)
	CreditPolicyActionApply    = "APPLY"    // 새 학교 설정을 소급 적용(일반 기준 유지)
)

// 판정 근거(SubstitutionCreditDecision.Origin) 구분
const (
	SubstitutionCreditOriginPolicyPreserve = "POLICY_PRESERVE" // 학교 설정 변경 때 기존 결과 보존을 선택해 고정된 판정
	SubstitutionCreditOriginPolicyApply    = "POLICY_APPLY"    // 학교 설정 변경 때 새 기준 소급 적용을 선택한 판정
)

// SubstitutionCreditDecision은 대강 1건의 현재 시수 인정 판정과 근거입니다.
// 실제 원장 계산은 TimetableChangeRequest.SameSubjectSub(nil=기본 정책)를 따르며, 이 구조체는 판정 근거를 보관합니다.
type SubstitutionCreditDecision struct {
	Mode            string `json:"mode"`            // DEFAULT, CREDIT, NO_CREDIT
	Credited        bool   `json:"credited"`        // 판정 시점의 실제 인정 여부
	DefaultCredited bool   `json:"defaultCredited"` // 판정 시점의 학교 기본 정책 결과
	Overridden      bool   `json:"overridden"`      // 기본 정책과 다르게 처리했는지 여부
	Reason          string `json:"reason,omitempty"`
	DecidedByID     string `json:"decidedById,omitempty"`
	DecidedBy       string `json:"decidedBy,omitempty"`
	DecidedAt       string `json:"decidedAt,omitempty"`
	// 판정이 생긴 경로: 빈 값은 일과계의 승인·사후 변경, POLICY_PRESERVE·POLICY_APPLY는 학교 설정 변경 때의 선택
	Origin string `json:"origin,omitempty"`
}

// SubstitutionCreditChange는 대강 시수 인정 판정의 승인·사후 변경 이력 1건입니다.
type SubstitutionCreditChange struct {
	Stage           string `json:"stage"`                  // APPROVAL, CHANGE
	PrevMode        string `json:"prevMode,omitempty"`     // 이전 판정 방식 (최초 승인은 빈 값)
	PrevCredited    *bool  `json:"prevCredited,omitempty"` // 이전 실제 인정 여부 (최초 승인은 nil)
	PrevReason      string `json:"prevReason,omitempty"`
	Mode            string `json:"mode"`
	Credited        bool   `json:"credited"`
	DefaultCredited bool   `json:"defaultCredited"`
	Reason          string `json:"reason,omitempty"`
	ChangedByID     string `json:"changedById,omitempty"`
	ChangedBy       string `json:"changedBy,omitempty"`
	ChangedAt       string `json:"changedAt"`
}

// SubstitutionCreditInput은 승인 또는 사후 변경 시 일과계가 지정하는 시수 인정 판정입니다.
type SubstitutionCreditInput struct {
	Mode   string `json:"creditMode"`
	Reason string `json:"creditReason"`
}

// SubstitutionCreditView는 대강 1건의 시수 인정 판정·이력 조회 응답입니다.
type SubstitutionCreditView struct {
	RequestID       string                      `json:"requestId"`
	Status          ApprovalStatus              `json:"status"`
	TargetDate      string                      `json:"targetDate"`
	ClassName       string                      `json:"className"`
	Period          int                         `json:"period"`
	OriginalSubject string                      `json:"originalSubject"`
	ActualSubject   string                      `json:"actualSubject,omitempty"`
	OriginalTeacher string                      `json:"originalTeacherId"`
	SubstituteID    string                      `json:"substituteTeacherId"`
	SubstituteName  string                      `json:"substituteTeacherName"`
	RequesterID     string                      `json:"requesterId"`
	Mode            string                      `json:"mode"`
	Credited        bool                        `json:"credited"`
	DefaultCredited bool                        `json:"defaultCredited"`
	Decision        *SubstitutionCreditDecision `json:"decision,omitempty"`
	History         []SubstitutionCreditChange  `json:"history"`
	// 미인정 판정 시 학기 원장에 생기는 미보충 항목 ID와 그 항목의 수동 보충완료 표시 여부
	// (보강 편성과의 연결·유지/취소 처리는 보강 기능 확정 후 구현한다)
	LinkedDebtID       string `json:"linkedDebtId,omitempty"`
	LinkedDebtResolved bool   `json:"linkedDebtResolved"`
	// 미인정 대강과 같은 학급·과목이면서 어느 대강에도 연결되지 않은 승인된 보충 신청 ID(연결 정보가 없는 기존 자료를 추정한 후보)
	RelatedMakeupIDs []string `json:"relatedMakeupIds,omitempty"`
	// 수동 보충완료 또는 보충 후보가 있어 서버가 미인정→인정 사후 변경을 거부하는 상태인지 여부
	CreditRaiseBlocked bool `json:"creditRaiseBlocked"`
	// 일반 기준(DEFAULT) 판정 건의 현재 기본 정책 결과가 판정 당시와 다른지 여부
	// (학교 설정·교사 교과 변경으로 소급 변동됨. 서버는 알리기만 하며 처리 정책은 미정)
	DefaultDrifted bool `json:"defaultDrifted"`
	// 이 대강에 연결된 보강(취소·반려 포함 전체 이력)
	LinkedMakeups []SubstitutionLinkedMakeup `json:"linkedMakeups"`
	// 인정으로 바꿀 때 makeupActions로 유지·취소를 정해야 하는 실시 전 연결 보강이 있는지 여부
	MakeupDecisionRequired bool `json:"makeupDecisionRequired"`
}

// SubstitutionCreditPolicyImpactItem은 타교과 대강 인정 설정을 바꿀 때 인정 여부가 달라지는 승인된 대강 1건입니다.
type SubstitutionCreditPolicyImpactItem struct {
	RequestID         string `json:"requestId"`
	TargetDate        string `json:"targetDate"`
	ClassName         string `json:"className"`
	Period            int    `json:"period"`
	OriginalSubject   string `json:"originalSubject"`
	OriginalTeacherID string `json:"originalTeacherId"`
	SubstituteID      string `json:"substituteTeacherId"`
	SubstituteName    string `json:"substituteTeacherName"`
	CurrentCredited   bool   `json:"currentCredited"` // 현재 설정에서의 실제 인정 여부
	NewCredited       bool   `json:"newCredited"`     // 새 설정을 소급 적용할 때의 인정 여부
	// 판정 근거가 없는 기존 자료(이 기능 이전 승인) 여부: 승인 당시 기준을 알 수 없음
	Legacy bool `json:"legacy"`
	// 현재 결과가 승인 당시 일반 기준 결과와 이미 다른지(교사 교과 변경 등) 여부
	Drifted            bool     `json:"drifted"`
	LinkedDebtID       string   `json:"linkedDebtId,omitempty"`
	LinkedDebtResolved bool     `json:"linkedDebtResolved"`
	RelatedMakeupIDs   []string `json:"relatedMakeupIds,omitempty"`
	// 미인정→인정 소급 적용 시 보충되었을 수 있는 자료가 있어 서버가 APPLY를 거부하는 건인지 여부(PRESERVE만 가능)
	ApplyBlocked bool `json:"applyBlocked"`
	// 미인정→인정 건에 연결된 보강. APPLY를 고르면 실시 전 보강마다 makeupActions로 유지·취소를 정해야 한다
	LinkedMakeups []SubstitutionLinkedMakeup `json:"linkedMakeups,omitempty"`
}

// SubstitutionCreditPolicyImpact는 타교과 대강 인정 설정 변경의 영향 미리보기입니다. 아무것도 저장하지 않습니다.
type SubstitutionCreditPolicyImpact struct {
	CurrentCrossSubjectSubCredit bool                                 `json:"currentCrossSubjectSubCredit"`
	NewCrossSubjectSubCredit     bool                                 `json:"newCrossSubjectSubCredit"`
	Items                        []SubstitutionCreditPolicyImpactItem `json:"items"`
	AffectedCount                int                                  `json:"affectedCount"`
	ToCreditCount                int                                  `json:"toCreditCount"`   // 소급 적용 시 미인정→인정
	ToNoCreditCount              int                                  `json:"toNoCreditCount"` // 소급 적용 시 인정→미인정
	ApplyBlockedCount            int                                  `json:"applyBlockedCount"`
	// 건별 판정(CREDIT·NO_CREDIT)으로 고정되어 설정 변경의 영향을 받지 않는 승인된 대강 수
	PinnedCount int `json:"pinnedCount"`
	// 미리보기 시점 상태의 확인값: 변경 요청에 그대로 보내야 하며, 그 사이 자료가 바뀌면 변경이 거부됩니다
	ImpactToken string `json:"impactToken"`
}

// SubstitutionCreditPolicyChangeInput은 일과계가 영향 확인 후 설정 변경과 기존 대강 처리 방식을 함께 지정하는 요청입니다.
type SubstitutionCreditPolicyChangeInput struct {
	CrossSubjectSubCredit bool `json:"crossSubjectSubCredit"`
	// 영향 받는 건의 기본 처리(PRESERVE 또는 APPLY). 영향 건이 있으면 필수
	DefaultAction string `json:"defaultAction"`
	// 건별 처리 선택(requestId → PRESERVE·APPLY). defaultAction보다 우선
	ItemActions map[string]string `json:"itemActions,omitempty"`
	Reason      string            `json:"reason"`
	ImpactToken string            `json:"impactToken"`
	// APPLY로 인정이 되는 대강의 실시 전 연결 보강별 처리(makeupRequestId → KEEP·CANCEL). 실시한 보강은 자동 KEEP
	MakeupActions map[string]string `json:"makeupActions,omitempty"`
	// makeupActions에서 CANCEL을 고른 승인·당일 연결 보강마다 '실제로 실시하지 않았다'는 일과계 확인(보강 ID 목록).
	// 빠지면 409, CANCEL 대상인 당일 승인 보강이 아닌 ID가 들어 있으면 400입니다.
	ConfirmSameDayNotHeldMakeupIDs []string `json:"confirmSameDayNotHeldMakeupIds,omitempty"`
}

// SubstitutionCreditPolicyChangeResult는 설정 변경 결과입니다.
type SubstitutionCreditPolicyChangeResult struct {
	CrossSubjectSubCredit bool     `json:"crossSubjectSubCredit"`
	PreservedIDs          []string `json:"preservedIds"`
	AppliedIDs            []string `json:"appliedIds"`
	ChangedAt             string   `json:"changedAt"`
	KeptMakeupIDs         []string `json:"keptMakeupIds"`
	CancelledMakeupIDs    []string `json:"cancelledMakeupIds"`
}

// SubstitutionCreditChangeInput은 대강 시수 인정 사후 변경 요청입니다.
// 미인정→인정으로 바뀌고 실시 전 연결 보강이 있으면 MakeupActions(makeupRequestId → KEEP·CANCEL)가 필요합니다.
type SubstitutionCreditChangeInput struct {
	SubstitutionCreditInput
	MakeupActions map[string]string `json:"makeupActions,omitempty"`
	// CANCEL을 고른 승인·당일 연결 보강마다 실제 미실시 확인(보강 ID 목록). 규칙은 정책 변경 입력과 같습니다.
	ConfirmSameDayNotHeldMakeupIDs []string `json:"confirmSameDayNotHeldMakeupIds,omitempty"`
}
