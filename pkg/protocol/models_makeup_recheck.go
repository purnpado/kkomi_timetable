package protocol

// DefaultLedgerWeeks는 기준 주수 설정이 없을 때 쓰는 학기 기준 수업 주수입니다.
const DefaultLedgerWeeks = 17

// MaxLedgerWeeks는 학기 기준 주수로 저장할 수 있는 최댓값입니다(입력 오류 방지).
const MaxLedgerWeeks = 30

// WeeksForSemester는 학기(1·2)에 적용할 기준 주수를 돌려줍니다.
// 학기별 값 → 공통 TotalWeeks → 기본 17주 순으로 정해 기존(공통 값만 있는) 설정과 호환됩니다.
func (c SemesterLedgerConfig) WeeksForSemester(semester int) int {
	if w := c.SemesterWeeks[semester]; w > 0 {
		return w
	}
	if c.TotalWeeks > 0 {
		return c.TotalWeeks
	}
	return DefaultLedgerWeeks
}

// 승인된 수업 대체형 보강의 학기 말 여유 재확인 상태
const (
	MakeupRecheckOK       = "OK"       // 최신 자료로도 내어준 과목 예상 시수가 기준 이상
	MakeupRecheckShortage = "SHORTAGE" // 내어준 과목의 학기 말 예상 시수가 기준보다 부족
	MakeupRecheckHeld     = "HELD"     // 일정·시간표 변경으로 실제 시간표에 적용되지 못함(충돌·보류)
	MakeupRecheckManual   = "MANUAL"   // 학기·편제·대강·분반 등으로 자동 계산 불가 → 수동 확인
)

// MakeupSurplusRecheckItem은 승인된 수업 대체형 보강 1건의 재확인 결과입니다(읽기 전용, 자료 변경 없음).
type MakeupSurplusRecheckItem struct {
	RequestID      string   `json:"requestId"`
	TargetDate     string   `json:"targetDate"`
	Period         int      `json:"period"`
	ClassName      string   `json:"className"`
	DonorSubject   string   `json:"donorSubject"`             // 내어준 원수업 과목
	DonorTeachers  []string `json:"donorTeacherIds"`          // 내어준 교사
	MakeupSubject  string   `json:"makeupSubject"`            // 보강 과목
	MakeupTeachers []string `json:"makeupTeacherIds"`         // 보강 교사
	Semester       int      `json:"semester,omitempty"`       // 보강 날짜가 속한 학기(판정 불가면 0)
	Weeks          int      `json:"weeks,omitempty"`          // 그 학기에 적용한 기준 주수
	Status         string   `json:"status"`                   // OK·SHORTAGE·HELD·MANUAL
	Past           bool     `json:"past"`                     // 보강 날짜가 지남(실시로 봄)
	ProjectedHours *int     `json:"projectedHours,omitempty"` // 이 보강을 포함한 학기 말 예상 시수
	TargetHours    *int     `json:"targetHours,omitempty"`    // 편제 주당 시수 × 기준 주수
	SurplusHours   *int     `json:"surplusHours,omitempty"`   // 예상 - 기준(음수면 부족)
	Reasons        []string `json:"reasons"`                  // 판정 근거·수동 확인 사유
}

// MakeupSurplusRecheckReport는 승인된 수업 대체형 보강 전체의 재확인 보고서입니다.
type MakeupSurplusRecheckReport struct {
	CheckedAt string                     `json:"checkedAt"`
	Summary   map[string]int             `json:"summary"` // 상태별 건수(OK·SHORTAGE·HELD·MANUAL·total)
	Items     []MakeupSurplusRecheckItem `json:"items"`
}
