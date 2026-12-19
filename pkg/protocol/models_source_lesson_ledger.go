package protocol

// 원수업 미실시 확인(models_source_lesson.go)의 학기 원장 반영 방식
//
// 배경: 미실시 보강의 원수업을 일과계가 NOT_HELD(미실시)로 확인하면 주차 시간표·나이스 일괄 자료·교사별 합계·
// 보강 여유 예상은 그 칸을 실시 수업으로 세지 않지만, 학기 원장은 실제 시수(ActualHours)·결손을 바꾸지 않아
// 두 집계가 어긋났습니다. 미실시 수업을 실제 시수에서 빼는지, 보충이 필요한 결손으로 관리하는지는 학교 운영
// 기준이라 일과계가 환경설정(SemesterLedgerConfig.SourceNotHeldLedgerMode)으로 고릅니다.
//
//   - REFERENCE(기본, 빈 값 포함): 기존 동작 그대로. 원장 ActualHours·결손·부채는 바꾸지 않고 확인 건수만 표시합니다.
//     차감하지 않은 미실시 확인 건은 행의 SourceNotHeldUndeductedHours·요약 makeupNotHeldSourceUndeductedCount로
//     '다른 집계와 다름'을 드러냅니다.
//   - DEDUCT: 원수업 학급·과목 행의 BlockedHours에 더해 ActualHours를 줄입니다(결손 항목·교사 부채는 만들지 않음).
//   - DEDUCT_WITH_DEBT: DEDUCT에 더해 원장 결손 항목(debt-srcnh-*)을 만들어 보충완료 표시로 관리합니다.
//     보충완료 표시된 결손은 다른 결손 항목처럼 AddedHours로 다시 채웁니다. 부채는 원수업 교사 앞으로 표시합니다.
//
// 차감·결손 대상(DEDUCT 계열): 현재 효력 있는 원수업 미실시 확인(보강 상태 NOT_HELD + 결과 NOT_HELD) 중
//   - 원장 '현재 변동 포함'(IncludeCurrent)일 때만,
//   - 학교 설정에 현재 학기 기간이 있으면 그 기간 안의 날짜만(밖은 makeupNotHeldSourceOutsideSemesterCount).
//     현재 학기 기간이 없는데 다른 학기 기간만 있으면 그 기간 안 날짜는 학기 밖, 나머지는 학기를 판정할 수 없어
//     차감하지 않고 수동 확인으로 둡니다(makeupNotHeldSourceTermUnknownCount, 지난 학기 건 소급 차감 방지),
//   - 원수업 학급·과목의 정규 원장 행이 있을 때만(없으면 makeupNotHeldSourceNoRowCount, 미리보기·보충완료 판정도 같음),
//   - 같은 날짜·학급·교시·과목에 미인정 대강·미보강 결강 결손이 이미 있으면 그 결손으로 처리되므로 다시 빼지 않음
//     (makeupNotHeldSourceAlreadyDeficitCount, 이중 차감 방지),
//   - 현재 주차 시간표에서 같은 원수업 칸이 그대로 있고 행사·휴업일로 막히지 않은 경우만
//     (칸이 바뀌었거나 행사로 이미 결손 처리된 경우는 makeupNotHeldSourceSlotMissingCount, 이중 차감 방지),
//   - 같은 날짜·학급·교시는 1건만(그 밖은 makeupNotHeldSourceDuplicateCount),
//   - 같은 칸에 실시(HELD) 확인 건이 함께 있으면 기록끼리 모순이라 차감하지 않음(makeupNotHeldSourceConflictCount).
//
// 실시 확인(HELD)·확인 전(실시 확인 필요)은 어떤 방식에서도 원장 시수를 바꾸지 않습니다(추측해 차감하지 않음).
// 결손 ID는 확인 기록 순번을 포함하므로 확인 취소(CLEAR)·실시로 변경 뒤 다시 미실시로 확인하면 새 결손이 되고,
// 예전 보충완료 표시가 조용히 되살아나지 않습니다(예전 표시는 기록으로만 남음).
//
// 방식 변경은 지난 확인 건에 소급되므로 일반 원장 설정 저장(/api/timetable/ledger/config)으로는 바꿀 수 없고(다른 값이면 409),
// 영향 미리보기(GET /api/timetable/ledger/source-not-held-policy)의 impactKey와 사유를 함께 보내는 변경(POST)으로만 바꿉니다.
// 미리보기 뒤 확인 건이 바뀌면 409(다시 미리보기 필요). 변경 이력은 일과계 전용 GET 응답과 감사 기록에 남습니다.
//
// 미확정 기준(추측해 확정하지 않음, 학교가 고르거나 별도 결정 필요):
//   - 원수업 미실시 결손을 보강(MAKEUP_CLASS linkedSubstitutionId)으로 연결해 갚는 흐름(현재는 수동 보충완료 표시만).
//   - 부채를 원수업 교사·보강 교사 중 누구에게 지울지(현재 원수업 교사로 표시만, 교사 순잔고 MissedHours는 바꾸지 않음).
//   - 두 학기 기간이 모두 설정되지 않은 학교의 학기 경계(현재는 기존 원장처럼 날짜로 거르지 않음).

// 원수업 미실시 확인의 원장 반영 방식
const (
	SourceNotHeldLedgerReference  = "REFERENCE"        // 기본: 건수만 표시(기존 계산 유지)
	SourceNotHeldLedgerDeduct     = "DEDUCT"           // 실제 시수에서 차감
	SourceNotHeldLedgerDeductDebt = "DEDUCT_WITH_DEBT" // 차감 + 보충 필요 결손 항목 생성
)

// 원수업 미실시 결손 항목 ID 접두사(뒤에 보강 요청 ID와 확인 기록 순번)
const SourceNotHeldDebtPrefix = "debt-srcnh-"

// 차감 제외 사유(SourceNotHeldLedgerEffect.SkipReason, SourceNotHeldImpactItem.SkipReason)
const (
	SourceNotHeldSkipNotCurrent     = "NOT_INCLUDED"     // 원장이 현재 변동을 포함하지 않음
	SourceNotHeldSkipOutsideTerm    = "OUTSIDE_SEMESTER" // 현재 학기 기간 밖
	SourceNotHeldSkipSlotMissing    = "SLOT_MISSING"     // 현재 시간표에 같은 원수업 칸이 없거나 행사로 막힘
	SourceNotHeldSkipDuplicate      = "DUPLICATE"        // 같은 날짜·학급·교시를 이미 다른 건이 차감
	SourceNotHeldSkipConflict       = "CONFLICT"         // 같은 날짜·학급·교시에 실시(HELD) 확인 건이 함께 있어 기록끼리 모순
	SourceNotHeldSkipReferenceOnly  = "REFERENCE_MODE"   // 참고 표시 방식이라 차감하지 않음
	SourceNotHeldSkipTermUnknown    = "TERM_UNKNOWN"     // 현재 학기 기간이 없고 다른 학기 기간만 있어 학기 판정 불가(수동 확인)
	SourceNotHeldSkipNoLedgerRow    = "NO_LEDGER_ROW"    // 원수업 학급·과목의 정규 원장 행이 없음
	SourceNotHeldSkipAlreadyDeficit = "ALREADY_DEFICIT"  // 같은 날짜·학급·교시·과목에 미인정 대강·미보강 결강 결손이 이미 있음
)

// SourceNotHeldLedgerEffect는 원수업 실시 확인 1건이 처리 시점 원장 설정에서 어떻게 반영되는지 알려 줍니다(응답 전용).
type SourceNotHeldLedgerEffect struct {
	Mode       string `json:"mode"`                 // 처리 시점 반영 방식
	Deducted   bool   `json:"deducted"`             // 원장 실제 시수에서 차감되는지
	DebtID     string `json:"debtId,omitempty"`     // DEDUCT_WITH_DEBT에서 만들어지는 결손 ID
	SkipReason string `json:"skipReason,omitempty"` // 미실시 확인이지만 차감하지 않는 사유
}

// SourceNotHeldImpactItem은 방식 변경 미리보기의 영향 건 1개입니다.
type SourceNotHeldImpactItem struct {
	RequestID       string `json:"requestId"`
	Date            string `json:"date"`
	ClassName       string `json:"className"`
	Period          int    `json:"period"`
	Subject         string `json:"subject"`
	SourceTeacherID string `json:"sourceTeacherId"`
	DebtID          string `json:"debtId,omitempty"`     // 이 확인 건의 결손 ID(방식과 무관하게 계산)
	Deductible      bool   `json:"deductible"`           // 차감 방식이면 실제로 차감되는지
	SkipReason      string `json:"skipReason,omitempty"` // 차감 방식에서도 차감하지 않는 사유
	DebtResolved    bool   `json:"debtResolved"`         // 이 결손 ID에 보충완료 표시가 있는지
}

// SourceNotHeldPolicyImpact는 반영 방식 변경 미리보기입니다(일과계 전용).
type SourceNotHeldPolicyImpact struct {
	CurrentMode     string                    `json:"currentMode"`
	NextMode        string                    `json:"nextMode"`
	Items           []SourceNotHeldImpactItem `json:"items"`           // 현재 효력 있는 원수업 미실시 확인 전체
	DeductibleCount int                       `json:"deductibleCount"` // 차감 방식에서 실제로 차감되는 건수
	// 현재 → 다음 방식으로 바꿀 때 원장 실제 시수 합계 변화(음수=감소)와 결손 항목 수 변화
	ActualHoursDelta int `json:"actualHoursDelta"`
	DebtCountDelta   int `json:"debtCountDelta"`
	// 변경 요청에 그대로 돌려보낼 확인값(영향 건이 바뀌면 달라짐)
	ImpactKey string                      `json:"impactKey"`
	History   []SourceNotHeldPolicyChange `json:"history"`
}

// SourceNotHeldPolicyChangeInput은 반영 방식 변경 입력입니다.
type SourceNotHeldPolicyChangeInput struct {
	Mode      string `json:"mode"`
	Reason    string `json:"reason"`    // 필수
	ImpactKey string `json:"impactKey"` // 미리보기의 impactKey
}

// SourceNotHeldPolicyChange는 반영 방식 변경 기록 1건입니다(누적 보존, 일과계 전용 공개).
type SourceNotHeldPolicyChange struct {
	PrevMode      string   `json:"prevMode"`
	NewMode       string   `json:"newMode"`
	AffectedIDs   []string `json:"affectedIds"`   // 변경 시점의 영향 확인 건(보강 요청 ID)
	DeductedCount int      `json:"deductedCount"` // 변경 시점에 차감 대상이던 건수
	Reason        string   `json:"reason"`
	DecidedByID   string   `json:"decidedById"`
	DecidedBy     string   `json:"decidedBy"`
	DecidedAt     string   `json:"decidedAt"`
}

// SourceNotHeldPolicyChangeResult는 반영 방식 변경 결과입니다.
type SourceNotHeldPolicyChangeResult struct {
	Config   SemesterLedgerConfig      `json:"config"`
	Change   SourceNotHeldPolicyChange `json:"change"`
	Warnings []string                  `json:"warnings"`
}

// NormalizeSourceNotHeldLedgerMode는 반영 방식을 정규화합니다(빈 값 = REFERENCE). 알 수 없는 값이면 ok=false입니다.
func NormalizeSourceNotHeldLedgerMode(mode string) (string, bool) {
	switch mode {
	case "", SourceNotHeldLedgerReference:
		return SourceNotHeldLedgerReference, true
	case SourceNotHeldLedgerDeduct, SourceNotHeldLedgerDeductDebt:
		return mode, true
	}
	return "", false
}

// SourceNotHeldModeDeducts는 반영 방식이 원장 실제 시수를 차감하는지 돌려줍니다.
func SourceNotHeldModeDeducts(mode string) bool {
	return mode == SourceNotHeldLedgerDeduct || mode == SourceNotHeldLedgerDeductDebt
}
