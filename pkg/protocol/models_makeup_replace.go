package protocol

// 수업 대체형 보강(MAKEUP_CLASS + makeupMode=REPLACE_LESSON)
//
// 사용자 확정 기준(docs/협업/수업운영-기획.md):
//   - 보강 교사의 공강 시간에 대상 학급의 원래 수업(시수에 여유가 있는 과목)을 보강 과목으로 바꾼다.
//   - 일반 교사의 보강은 수업교환과 같은 흐름(본인 신청 → 상대 교사 동의 → 일과계 최종 승인)을 따르고,
//     일과계 즉시 반영과 사유를 남기는 미동의 예외 승인도 수업교환과 같다.
//   - 승인 시 실제 날짜의 교사 공강·학급 수업과 기존 변경 이력을 다시 확인한다. 기존 자료는 삭제하지 않는다.
//
// 요청 필드 의미(수업 대체형):
//   - sourceCell: 대체될 원수업. 서버가 실제 날짜 시간표(기존 변경 반영)에서 다시 찾아 덮어쓴다.
//   - targetCell: 보강 학급·교시·과목·보강 교사(teacherId 필수).
//   - partnerId: 수업을 내어주는 원수업 교사(서버가 sourceCell에서 도출).
//   - requesterId: 신청자(대리 신청이면 일과계). 보강 교사·내어주는 교사 중 신청자가 아닌 교사가 동의 대상이다.
//
// 미확정 기준(추측해 확정하지 않음):
//   - 내어주는 과목의 "여유 시수" 자동 산정은 지원하지 않는다. 승인 시 일과계가 여유 확인 메모를 남겨야 한다.
//   - 내어준 과목·교사의 시수 차감 여부는 정해지지 않아 원장 기존 계산에 반영하지 않고 별도 건수로만 표시한다.

// 보강 방식
const (
	MakeupModeEmptySlot     = ""               // 기존 방식: 학급의 빈 교시에 보강 추가
	MakeupModeReplaceLesson = "REPLACE_LESSON" // 학급의 원래 수업을 보강 과목으로 대체
)

// MakeupSurplusBasisManual은 여유 시수를 서버가 산정하지 않고 일과계 확인으로 대신한다는 표시입니다.
const MakeupSurplusBasisManual = "MANUAL"

// MakeupSurplusBasisProjected는 편제 주당 시수 × 학기 기준 주수와 확정 일정·시간표로 예상 여유를 계산했다는 표시입니다.
const MakeupSurplusBasisProjected = "PROJECTED"

// MakeupDonorSurplusInput은 수업 대체형 보강 승인 시 일과계가 남기는 내어주는 과목의 여유 확인 입력입니다.
type MakeupDonorSurplusInput struct {
	DonorSurplusConfirmed bool   `json:"donorSurplusConfirmed,omitempty"` // 내어주는 과목에 시수 여유가 있음을 담당자가 확인
	DonorSurplusNote      string `json:"donorSurplusNote,omitempty"`      // 확인 근거 메모(필수)
}

// MakeupDonorSurplusCheck는 승인 시 기록된 내어주는 과목의 여유 확인 근거입니다(서버 관리).
type MakeupDonorSurplusCheck struct {
	Basis         string `json:"basis"`         // MANUAL (자동 산정 미지원)
	DonorSubject  string `json:"donorSubject"`  // 내어준 과목
	Note          string `json:"note"`          // 담당자 확인 메모
	ConfirmedByID string `json:"confirmedById"` // 확인자 ID
	ConfirmedBy   string `json:"confirmedBy"`   // 확인자 이름
	ConfirmedAt   string `json:"confirmedAt"`   // 확인 시각
}

// MakeupReplaceCandidate는 보강 교사의 공강 시간과 대상 학급의 실제 원수업이 겹치는 대체 후보 1건입니다.
// 여유 시수는 산정하지 않으며(SurplusBasis=MANUAL), 판단은 신청자·일과계가 합니다.
type MakeupReplaceCandidate struct {
	Date            string        `json:"date"`
	DayOfWeek       int           `json:"dayOfWeek"`
	Period          int           `json:"period"`
	ClassName       string        `json:"className"`
	Lesson          TimetableCell `json:"lesson"`          // 실제 날짜의 원수업(기존 변경 반영)
	DonorTeacherIDs []string      `json:"donorTeacherIds"` // 수업을 내어주는 교사(동의 대상)
	ProjectedHours  *int          `json:"projectedHours,omitempty"`
	TargetHours     *int          `json:"targetHours,omitempty"`
	SurplusHours    *int          `json:"surplusHours,omitempty"`
	SurplusBasis    string        `json:"surplusBasis"`    // MANUAL 또는 PROJECTED
	PendingRequests []string      `json:"pendingRequests"` // 같은 학급·교시에 대기 중인 다른 보강 신청 ID(승인 시 하나만 반영)
}
