package protocol

// 미실시로 정정된 수업 대체 보강의 원수업(내어준 수업) 실시 확인
//
// 배경(models_makeup_not_held.go): 수업 대체 보강이 미실시로 정정되면 내어준 원수업이 실제로 진행됐는지 알 수 없어
// 주차 시간표의 원수업 칸을 LessonUncertain(실시 확인 필요)으로 표시한다.
//
// 이 기능이 하는 일(사실 기록만, 시수 처리 기준은 정하지 않음):
//   - 일과계가 그 원수업의 실제 진행 여부를 HELD(실시)·NOT_HELD(미실시)로 사유와 함께 기록하고, 잘못 기록했으면
//     다른 결과로 고치거나 CLEAR로 확인 전(실시 확인 필요) 상태로 되돌린다. 모든 처리는 SourceLessonHistory와 감사 기록에 남는다.
//   - 대상: 상태가 NOT_HELD인 수업 대체 보강(MAKEUP_CLASS + REPLACE_LESSON)만. 결과는 이 상태일 때만 효력이 있다.
//   - HELD: 원수업 칸의 LessonUncertain을 풀어 시간표 출력·나이스 일괄 자료·교사별 합계·보강 여유 예상에서 정상 수업으로 센다.
//   - NOT_HELD: 원수업 칸을 LessonNotHeld(미실시 확인)로 표시해 위 집계에서 실시 수업으로 세지 않는다.
//     보강 여유 예상은 수동 확인 대신 그 칸을 뺀 값으로 계산한다(실시하지 않은 수업이라는 사실만 반영).
//   - 원장: 원수업 행의 NotHeldSourceHeldHours·NotHeldSourceNotHeldHours와 요약 makeupNotHeldSourceHeldCount·
//     makeupNotHeldSourceNotHeldCount로 확인 결과 건수를 표시하고, 확인 전 건은 NotHeldSourceUncertainHours·
//     makeupNotHeldSourceUncertainCount에 남긴다. 미실시 확인의 실제 시수 차감·결손 생성은 일과계가 고른 반영 방식
//     (models_source_lesson_ledger.go, 기본 REFERENCE = 기존 계산 유지)을 따른다.
//   - 보강 미실시 정정 되돌리기(RESTORE): 원수업 확인 결과가 있으면 409로 거부한다(먼저 CLEAR로 확인을 취소해야 함).
//     보강이 실시됐다면 원수업은 그 칸에서 진행될 수 없으므로 기록끼리 모순되지 않게 하려는 것이다.
//   - 공개 범위: 확인 사유·처리자는 일과계에게만 보인다(미실시 정정과 같은 관례). 결과와 처리 시각은 관련 교사도 본다.
//   - 교사 동의: 사실 기록이라 동의 절차는 두지 않고 관련 교사(보강 교사·내어준 교사·신청자)에게 알린다.
//
// 미확정 기준(추측해 확정하지 않음):
//   - 원수업 미실시 확인 시 원장 실제 시수 차감·결손 생성은 학교별 선택(반영 방식)으로 두었고 기본값은 기존 계산이다.
//   - 원수업 실시 확인 시 내어준 과목 시수 처리(원래 차감하지 않으므로 변화 없음).
//   - 원수업 교사의 확인·동의가 필요한지 여부.

// 원수업 실시 확인 결과·처리 방식
const (
	SourceLessonHeld        = "HELD"     // 원수업이 실제로 진행됨
	SourceLessonNotHeld     = "NOT_HELD" // 원수업도 진행되지 않음
	SourceLessonActionClear = "CLEAR"    // 확인을 취소하고 다시 '실시 확인 필요'로 되돌림
)

// SourceLessonConfirmation은 원수업 실시 확인 1건의 기록입니다(서버 관리, 누적 보존).
type SourceLessonConfirmation struct {
	Action     string `json:"action"`               // HELD, NOT_HELD, CLEAR
	PrevResult string `json:"prevResult,omitempty"` // 처리 전 결과("" = 확인 필요)
	NewResult  string `json:"newResult,omitempty"`  // 처리 후 결과("" = 확인 필요)
	// 확인 대상이 된 미실시 정정 시각(NotHeldHistory의 마지막 NOT_HELD DecidedAt). 정정을 되돌렸다 다시 정정한 경우 구분용
	NotHeldMarkedAt string `json:"notHeldMarkedAt,omitempty"`
	// 처리 시점 현재 주차 시간표에서 원수업 칸을 찾았는지(못 찾으면 시간표 칸 표시는 바뀌지 않음)
	SlotFound   bool   `json:"slotFound"`
	Reason      string `json:"reason"` // 필수 사유
	DecidedByID string `json:"decidedById"`
	DecidedBy   string `json:"decidedBy"`
	DecidedAt   string `json:"decidedAt"`
	// 처리 시점 원장 반영 방식(참고 기록, models_source_lesson_ledger.go). 원장은 계산 시점의 설정을 따릅니다
	LedgerMode string `json:"ledgerMode,omitempty"`
}

// SourceLessonConfirmInput은 원수업 실시 확인 API 입력입니다.
type SourceLessonConfirmInput struct {
	RequestID string `json:"requestId"`
	Result    string `json:"result"` // HELD, NOT_HELD, CLEAR
	Reason    string `json:"reason"`
}

// SourceLessonConfirmResult는 원수업 실시 확인 결과입니다.
type SourceLessonConfirmResult struct {
	Request      TimetableChangeRequest   `json:"request"`
	Confirmation SourceLessonConfirmation `json:"confirmation"`
	// 처리 결과가 현재 원장 설정에서 어떻게 반영되는지(미실시가 아니면 Deducted=false)
	LedgerEffect SourceNotHeldLedgerEffect `json:"ledgerEffect"`
	Warnings     []string                  `json:"warnings"`
}

// SourceLessonReviewItem은 원수업 실시 확인 대상(미실시 수업 대체 보강) 1건의 요약입니다(일과계 목록).
type SourceLessonReviewItem struct {
	RequestID       string `json:"requestId"`
	Date            string `json:"date"`
	ClassName       string `json:"className"`
	Period          int    `json:"period"`
	SourceSubject   string `json:"sourceSubject"`
	SourceTeacherID string `json:"sourceTeacherId"`
	SourceTeacher   string `json:"sourceTeacher"`
	MakeupSubject   string `json:"makeupSubject"`
	MakeupTeacherID string `json:"makeupTeacherId"`
	MakeupTeacher   string `json:"makeupTeacher"`
	Result          string `json:"result"`    // "" = 확인 필요, HELD, NOT_HELD
	SlotFound       bool   `json:"slotFound"` // 현재 주차 시간표에서 원수업 칸을 찾았는지
	LastDecidedAt   string `json:"lastDecidedAt,omitempty"`
}

// CellCountsAsLesson은 칸이 시수 합계에서 실시 수업으로 셀 수 있는지 돌려줍니다(실시 확인 필요·미실시 확인 칸 제외).
func CellCountsAsLesson(c TimetableCell) bool {
	return !c.LessonUncertain && !c.LessonNotHeld
}
