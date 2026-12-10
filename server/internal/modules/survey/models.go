package survey

// SurveyAttachment는 설문에 첨부하는 참고 문서·파일(한글·PDF·엑셀 등) 메타데이터입니다.
type SurveyAttachment struct {
	Name string `json:"name"`
	URL  string `json:"url"`
	Size int64  `json:"size,omitempty"`
}

// Survey는 교직원 대상 설문조사 정의(폼빌더 문항·이미지·표·첨부파일·기간·익명/기명·외부링크 설정)입니다.
type Survey struct {
	ID              string             `json:"id"`
	Title           string             `json:"title"`
	Description     string             `json:"description,omitempty"`
	CreatorID       string             `json:"creatorId"`
	CreatorName     string             `json:"creatorName"`
	Department      string             `json:"department,omitempty"`
	Anonymous       bool               `json:"anonymous"`                 // true면 참여자와 응답 내용 DB 완전 분리
	AllowEdit       bool               `json:"allowEdit"`                 // 기명 시 마감 전 응답 수정 허용
	ShowResultToAll bool               `json:"showResultToAll"`           // 전교직원 결과 열람 허용
	AllowPublicLink bool               `json:"allowPublicLink,omitempty"` // 교육메신저 등 무로그인 외부 링크 응답 허용
	ShareToken      string             `json:"shareToken,omitempty"`      // 추측 불가 16자 보안 공유 토큰
	PublicNameMode  string             `json:"publicNameMode,omitempty"`  // BOTH(기본: 드롭다운+수기) | DROPDOWN | MANUAL
	TargetScope     string             `json:"targetScope,omitempty"`     // ALL(전교직원) | DEPT(특정 부서)
	TargetDept      string             `json:"targetDept,omitempty"`      // TargetScope == DEPT일 때 부서명
	StartAt         string             `json:"startAt,omitempty"`         // 설문 시작일시 ("YYYY-MM-DD HH:MM", 비우면 즉시 시작)
	Deadline        string             `json:"deadline,omitempty"`        // 설문 마감일시 ("YYYY-MM-DD HH:MM" 또는 빈 값)
	Status          string             `json:"status"`                    // OPEN | CLOSED
	BannerImage     string             `json:"bannerImage,omitempty"`     // 상단 안내 이미지 URL
	BannerTable     [][]string         `json:"bannerTable,omitempty"`     // 상단 안내 표(행×열)
	Attachments     []SurveyAttachment `json:"attachments,omitempty"`     // 참고 문서·파일 첨부 목록
	Questions       []SurveyQuestion   `json:"questions"`
	CreatedAt       string             `json:"createdAt"`
	UpdatedAt       string             `json:"updatedAt"`
}

// SurveyQuestion은 구글폼/네이버설문 형태의 7종 문항 모델입니다.
type SurveyQuestion struct {
	ID            string     `json:"id"`
	Type          string     `json:"type"` // SINGLE | MULTI | SCALE | SHORT | LONG | DROPDOWN | GRID
	Title         string     `json:"title"`
	Description   string     `json:"description,omitempty"`
	Required      bool       `json:"required"`
	Options       []string   `json:"options,omitempty"`
	MaxSelect     int        `json:"maxSelect,omitempty"` // MULTI 최대 선택 수(0=무제한)
	ScaleMin      int        `json:"scaleMin,omitempty"`
	ScaleMax      int        `json:"scaleMax,omitempty"`
	ScaleMinLabel string     `json:"scaleMinLabel,omitempty"`
	ScaleMaxLabel string     `json:"scaleMaxLabel,omitempty"`
	GridRows      []string   `json:"gridRows,omitempty"` // GRID(표형) 행 항목
	GridCols      []string   `json:"gridCols,omitempty"` // GRID(표형) 열 척도
	ImageURL      string     `json:"imageUrl,omitempty"` // 문항별 첨부 이미지
	TableData     [][]string `json:"tableData,omitempty"`
}

// SurveyParticipant는 설문 참여 여부만 기록하는 분리 컬렉션 레코드입니다.
// 익명 설문 시 응답 ID를 저장하지 않아 관리자도 응답 내용을 역추적할 수 없습니다.
type SurveyParticipant struct {
	ID          string `json:"id"` // surveyId|teacherId
	SurveyID    string `json:"surveyId"`
	TeacherID   string `json:"teacherId"`
	TeacherName string `json:"teacherName"`
	SubmittedAt string `json:"submittedAt"`
}

// SurveyAnswer는 문항 1개에 대한 교사 응답 값입니다.
type SurveyAnswer struct {
	Choice  string            `json:"choice,omitempty"`
	Choices []string          `json:"choices,omitempty"`
	Scale   int               `json:"scale,omitempty"`
	Text    string            `json:"text,omitempty"`
	Grid    map[string]string `json:"grid,omitempty"` // rowLabel -> colLabel
}

// SurveyResponse는 설문 응답 레코드입니다. 익명 설문 시 Respondent* 필드는 모두 빈 문자열로 저장됩니다.
type SurveyResponse struct {
	ID             string                  `json:"id"`
	SurveyID       string                  `json:"surveyId"`
	RespondentID   string                  `json:"respondentId,omitempty"`
	RespondentName string                  `json:"respondentName,omitempty"`
	RespondentDept string                  `json:"respondentDept,omitempty"`
	Answers        map[string]SurveyAnswer `json:"answers"`
	SubmittedAt    string                  `json:"submittedAt"`
}

// SurveyListItem은 설문 목록 화면에 내려주는 요약 뷰입니다.
type SurveyListItem struct {
	Survey
	ResponseCount   int  `json:"responseCount"`
	TargetCount     int  `json:"targetCount"`
	RespondedByMe    bool `json:"respondedByMe"`
	EffectivePending bool `json:"effectivePending,omitempty"`
	EffectiveClosed  bool `json:"effectiveClosed"`
	CanManage       bool `json:"canManage"`
	CanViewStats    bool `json:"canViewStats"`
}

// OptionCount는 객관식/복수선택/드롭다운 선택지별 득표 집계입니다.
type OptionCount struct {
	Label string  `json:"label"`
	Count int     `json:"count"`
	Pct   float64 `json:"pct"`
}

// GridRowStat은 표형(GRID) 문항의 행별 열 득표 집계입니다.
type GridRowStat struct {
	Row    string         `json:"row"`
	Counts map[string]int `json:"counts"`
	Total  int            `json:"total"`
}

// QuestionStat은 문항 1개의 통계 요약입니다.
type QuestionStat struct {
	QuestionID   string          `json:"questionId"`
	Type         string          `json:"type"`
	Title        string          `json:"title"`
	Answered     int             `json:"answered"`
	Options      []OptionCount   `json:"options,omitempty"`
	ScaleAvg     float64         `json:"scaleAvg,omitempty"`
	ScaleDist    []OptionCount   `json:"scaleDist,omitempty"`
	Texts        []string        `json:"texts,omitempty"`
	GridCols     []string        `json:"gridCols,omitempty"`
	GridRows     []GridRowStat   `json:"gridRows,omitempty"`
}

// NamedResponseRow는 기명 설문 통계 화면 및 엑셀 출력용 교사별 응답 원자료 행입니다.
type NamedResponseRow struct {
	RespondentName string            `json:"respondentName"`
	RespondentDept string            `json:"respondentDept"`
	SubmittedAt    string            `json:"submittedAt"`
	Values         map[string]string `json:"values"` // questionId -> 표시 문자열
}

// SurveyStatsReport는 설문 통계 전체 결과입니다.
type SurveyStatsReport struct {
	Survey          Survey             `json:"survey"`
	TargetCount     int                `json:"targetCount"`
	ResponseCount   int                `json:"responseCount"`
	ResponseRatePct float64            `json:"responseRatePct"`
	Questions       []QuestionStat     `json:"questions"`
	NamedRows       []NamedResponseRow `json:"namedRows,omitempty"`
}
