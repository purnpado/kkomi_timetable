package protocol

// 승인된 보강(MAKEUP_CLASS)의 사후 미실시 정정
//
// 확정된 운영 기준(docs/협업/수업운영-기획.md 완료 조건 3):
//   - 보강 날짜가 지나면 자동으로 실시 처리한다(별도 실시 기록 없이 날짜 경과로 판단).
//   - 날짜가 지난 뒤 실제 미실시 사실을 확인하면 일과계 담당자가 사유를 남기고 미실시로 정정할 수 있다.
//   - 변경·취소·재승인 이력을 보존한다(기록은 삭제하지 않는다).
//
// 서버 처리:
//   - 정정(NOT_HELD): 승인(APPROVED)이고 날짜가 지난(당일 제외) 보강만 가능하며 상태를 NOT_HELD로 바꾼다.
//     NOT_HELD는 승인 상태가 아니므로 원장 추가 시수·예정·실시·내어준 건수·연결 대강 보충·적용 보류·나이스 도우미·
//     통계·충돌 보호에서 모두 빠지고, 미실시 건수(makeupNotHeldCount·NotHeldMakeupHours)로만 표시한다.
//     연결된 미인정 대강의 결손은 다시 미보충으로 돌아오며 새 보강을 연결할 수 있다.
//   - 되돌리기(RESTORE): 잘못 정정한 경우 NOT_HELD를 정정 전 상태(APPROVED)로 되돌린다. 승인 때와 같은 시간표 충돌·
//     대강 연결 검증을 다시 통과해야 하며(실패 시 409), 이력에 함께 남는다.
//   - 보류(실제 시간표 적용 보류) 보강: 정정은 허용하고 WasHeld로 기록한다. 되돌리기는 시간표 충돌 검증을 통과하면 정상 복원,
//     통과하지 못하면 '정정 당시 보류였고 복원해도 여전히 보류(어떤 칸도 덮지 않음)'일 때만 보류 상태로 복원(WasHeld=true)하며,
//     그 밖에는 409로 거부한다. 대강 연결·다른 보강 보호 검증은 어느 경우에나 다시 거친다.
//   - 공개 범위: 정정 사유·처리자는 일과계에게만 보인다(일반 교사 목록·알림 본문·알림 자료에서는 비움).
//
// 미확정 기준(추측해 확정하지 않음):
//   - 수업 대체형 보강이 미실시일 때 내어준 원수업이 실제로 진행됐는지와 그 과목 시수 처리.
//     원장은 원래도 내어준 과목을 차감하지 않으므로 기존 계산(ActualHours)을 유지하되, 실시한 것으로 단정하지 않도록
//     주차 시간표의 원수업 칸을 LessonUncertain(실시 확인 필요)으로 표시하고, 나이스 일괄 자료·교사별 시수 합계·
//     보강 여유 예상 계산에서 실시 수업으로 세지 않으며(예상 계산은 수동 확인으로 전환), 원장에는 원수업 행의
//     NotHeldSourceUncertainHours와 요약 makeupNotHeldSourceUncertainCount로 확인 필요 건수를 표시한다.

// StatusNotHeld는 승인된 보강이 날짜 경과 후 실제로 실시되지 않았다고 일과계가 정정한 상태입니다(기록 보존).
const StatusNotHeld ApprovalStatus = "NOT_HELD"

// 미실시 정정 처리 방식
const (
	MakeupNotHeldActionMark    = "NOT_HELD" // 승인 보강을 미실시로 정정
	MakeupNotHeldActionRestore = "RESTORE"  // 미실시 정정을 되돌려 승인(실시) 상태로 복원
)

// MakeupNotHeldCorrection은 보강 1건의 미실시 정정·되돌리기 기록입니다(서버 관리, 누적 보존).
type MakeupNotHeldCorrection struct {
	Action               string         `json:"action"`                         // NOT_HELD, RESTORE
	PrevStatus           ApprovalStatus `json:"prevStatus"`                     // 처리 전 상태
	NewStatus            ApprovalStatus `json:"newStatus"`                      // 처리 후 상태
	WasHeld              bool           `json:"wasHeld,omitempty"`              // NOT_HELD: 정정 시점에 적용 보류였는지, RESTORE: 보류 상태로 복원했는지
	LinkedSubstitutionID string         `json:"linkedSubstitutionId,omitempty"` // 처리 시점에 연결된 대강
	Reason               string         `json:"reason"`                         // 필수 사유
	DecidedByID          string         `json:"decidedById"`
	DecidedBy            string         `json:"decidedBy"`
	DecidedAt            string         `json:"decidedAt"`
}

// MakeupNotHeldInput은 미실시 정정 API 입력입니다.
type MakeupNotHeldInput struct {
	RequestID string `json:"requestId"`
	Action    string `json:"action,omitempty"` // 비우면 NOT_HELD
	Reason    string `json:"reason"`
}

// MakeupNotHeldResult는 미실시 정정·되돌리기 결과입니다.
type MakeupNotHeldResult struct {
	Request    TimetableChangeRequest  `json:"request"`
	Correction MakeupNotHeldCorrection `json:"correction"`
	// 연결된 미인정 대강의 원장 결손 ID(정정이면 다시 미보충, 되돌리기면 다시 이 보강으로 보충)
	LinkedDebtID string   `json:"linkedDebtId,omitempty"`
	Warnings     []string `json:"warnings"`
}
