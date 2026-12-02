package protocol

// DutyTypeConfig는 급식지도·등교 정문지도·하교 생활지도·야자감독 등 학교별 지도 유형 설정입니다.
type DutyTypeConfig struct {
	ID             string   `json:"id"`                       // 예: "morning_gate", "lunch", "after_school", "night_study"
	Name           string   `json:"name"`                     // 예: "등교 정문지도", "급식지도"
	TimeRange      string   `json:"timeRange"`                // 예: "08:00~08:30", "12:30~13:20"
	Zones          []string `json:"zones"`                    // 구역 목록 (예: ["정문", "후문"]) — 구역 수만큼 일일 배정
	Weekdays       []int    `json:"weekdays"`                 // 운영 요일 (1=월 ~ 5=금)
	Enabled        bool     `json:"enabled"`                  // 이 지도 유형 사용 여부
	ExcludePeriod4 bool     `json:"excludePeriod4,omitempty"` // 4교시 수업 교사 우선 배려 (급식지도용)
}

// DutyConfig는 학교 전체 생활·안전지도 설정(유형·면제 교사·사전 알림 옵션)입니다.
type DutyConfig struct {
	ID               string           `json:"id"`
	Types            []DutyTypeConfig `json:"types"`
	ExemptTeacherIDs []string         `json:"exemptTeacherIds,omitempty"` // 당번 자동 편성 제외 교사 ID 목록
	AlertDayBefore   bool             `json:"alertDayBefore"`             // 하루 전(다음 등교일) 사전 알림 활성화
	UpdatedAt        string           `json:"updatedAt,omitempty"`
}

// DutyAssignment는 특정 일자·지도 유형·구역에 배정된 교사 당번 기록입니다.
type DutyAssignment struct {
	ID          string `json:"id"`
	Date        string `json:"date"`        // YYYY-MM-DD
	TypeID      string `json:"typeId"`      // DutyTypeConfig.ID
	TypeName    string `json:"typeName"`    // 예: "등교 정문지도"
	TimeRange   string `json:"timeRange"`   // 예: "08:00~08:30"
	Zone        string `json:"zone"`        // 예: "정문"
	TeacherID   string `json:"teacherId"`
	TeacherName string `json:"teacherName"`
	Note        string `json:"note,omitempty"`
	IsSwapped   bool   `json:"isSwapped,omitempty"`
}

// DutySwapRequest는 교사 간 생활·안전지도 당번 1:1 교대(맞바꾸기) 요청입니다.
type DutySwapRequest struct {
	ID                 string `json:"id"`
	AssignmentID       string `json:"assignmentId"`
	TargetAssignmentID string `json:"targetAssignmentId,omitempty"` // 1:1 맞교대할 상대방 당번 ID (선택)
	TargetDate         string `json:"targetDate,omitempty"`         // 맞교대 상대 날짜 (표시용)
	TargetZone         string `json:"targetZone,omitempty"`         // 맞교대 상대 구역 (표시용)
	Date               string `json:"date"`
	TypeName           string `json:"typeName"`
	Zone               string `json:"zone"`
	FromTeacherID      string `json:"fromTeacherId"`
	FromTeacherName    string `json:"fromTeacherName"`
	ToTeacherID        string `json:"toTeacherId"`
	ToTeacherName      string `json:"toTeacherName"`
	Reason             string `json:"reason,omitempty"`
	VerbalConfirmed    bool   `json:"verbalConfirmed,omitempty"` // 구두 확인 후 즉시 교체 여부
	Status             string `json:"status"`                    // PENDING | APPROVED | REJECTED
	CreatedAt          string `json:"createdAt"`
}

// DutyAlertSummary는 로그인한 교사의 당일(D-Day) 및 다음 등교일(D-1) 당번 알림 요약입니다.
type DutyAlertSummary struct {
	Enabled           bool              `json:"enabled"`
	TodayDate         string            `json:"todayDate"`
	Today             []DutyAssignment  `json:"today"`
	NextSchoolDayDate string            `json:"nextSchoolDayDate"`
	NextSchoolDay     []DutyAssignment  `json:"nextSchoolDay"`
	PendingSwaps      []DutySwapRequest `json:"pendingSwaps"`
}
