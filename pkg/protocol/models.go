package protocol

import (
	"fmt"
	"strings"
)

// Role은 업무분장(RBAC) 권한 상수를 정의합니다. 1인의 교사가 여러 권한을 겸임할 수 있습니다.
type Role string

const (
	RoleMaster            Role = "MASTER"              // 최고관리자
	RoleTimetableAdmin    Role = "TIMETABLE_ADMIN"     // 시간표 담당교사
	RoleInternalExamAdmin Role = "INTERNAL_EXAM_ADMIN" // 교내 시험감독 담당교사
	RoleExternalExamAdmin Role = "EXTERNAL_EXAM_ADMIN" // 외부 시험감독 담당교사
	RoleEventAdmin        Role = "EVENT_ADMIN"         // 행사 담당교사
	RoleDutyAdmin         Role = "DUTY_ADMIN"          // 생활·안전지도(급식·등하교) 담당교사
	RoleTeacher           Role = "TEACHER"             // 일반 교사
)

// ApprovalStatus는 교사 신청이 대기열(STAGING)인지 담당교사 최종 선택(COMMITTED)인지 나타냅니다.
type ApprovalStatus string

const (
	StatusStaging  ApprovalStatus = "STAGING"
	StatusApproved ApprovalStatus = "APPROVED"
	StatusRejected ApprovalStatus = "REJECTED"
	// StatusCancelled는 승인·대기 중이던 보강이 연결 대강의 시수 인정 변경 또는 일과계 개별 취소(models_makeup_cancel.go)로
	// 취소된 상태입니다(기록은 삭제하지 않고 보존).
	StatusCancelled ApprovalStatus = "CANCELLED"
)

// TeacherType은 교원 유형(교과·특수·보건·상담·사서·영양·기타 비교과)을 정의합니다.
type TeacherType string

const (
	TeacherTypeSubject   TeacherType = "SUBJECT"   // 교과 교사
	TeacherTypePartTime  TeacherType = "PART_TIME" // 시간강사 (수업 담당, 시험감독·일반 대타 기본 제외)
	TeacherTypeSpecial   TeacherType = "SPECIAL"   // 특수 교사
	TeacherTypeHealth    TeacherType = "HEALTH"    // 보건 교사
	TeacherTypeCounselor TeacherType = "COUNSELOR" // 전문상담 교사
	TeacherTypeLibrarian TeacherType = "LIBRARIAN" // 사서 교사
	TeacherTypeNutrition TeacherType = "NUTRITION" // 영양 교사
	TeacherTypeOther     TeacherType = "OTHER"     // 기타 비교과
)

// Teacher는 교사 기초 인사 및 업무분장 모델입니다(주의: 수당 지급, 은행명, 계좌번호 등 금융정보 필드는 학교 실무 요구에 따라 일체 취급하지 않습니다).
type Teacher struct {
	ID                       string      `json:"id"`
	Username                 string      `json:"username"`
	PasswordHash             string      `json:"passwordHash,omitempty"`
	MustChangePassword       bool        `json:"mustChangePassword"`
	Name                     string      `json:"name"`
	Position                 string      `json:"position"`                           // 직위 (예: 교무부장, 연구부장, 평교사)
	Department               string      `json:"department,omitempty"`               // 주 소속 업무부서 (예: 교무기획부, 학생생활안전부)
	SubDepartments           []string    `json:"subDepartments,omitempty"`           // 겸임 업무부서 목록 (소규모 학교 지원)
	IsDepartmentHead         bool        `json:"isDepartmentHead"`                   // 업무부서 부장교사 여부
	IsSubjectHead            bool        `json:"isSubjectHead,omitempty"`            // 교과부장(교과 대표) 여부
	Subject                  string   `json:"subject"`                            // 주 담당 과목 (예: 수학, 영어, 국어)
	SubSubjects              []string `json:"subSubjects,omitempty"`              // 소규모학교 다교과 겸임·스포츠클럽·자유학기 담당 가능 과목 목록
	ShortSubject             string   `json:"shortSubject,omitempty"`             // 2자 단축 과목명 (컴시간 호환, 예: 국어, 생국)
	TeacherType              TeacherType `json:"teacherType,omitempty"`              // 교원 유형 (SUBJECT, SPECIAL, HEALTH, COUNSELOR, LIBRARIAN, NUTRITION, OTHER)
	HasClasses               *bool       `json:"hasClasses,omitempty"`               // 정규 수업 담당 여부 (미지정 시 교과교사만 true)
	SubstituteExempt         *bool       `json:"substituteExempt,omitempty"`         // 결보강 대타 배정 제외 여부 (미지정 시 비교과 교사 true)
	DefaultRoom              string      `json:"defaultRoom,omitempty"`              // 교과교실제 교사 전용 강의실/특별실
	MoveRoomEnabled          bool        `json:"moveRoomEnabled,omitempty"`          // 교실보드 이동수업 표시 활성화 여부 (기본 false = 학급 교실 수업 우선)
	MoveRoomName             string      `json:"moveRoomName,omitempty"`             // 교과 교사가 지정한 이동수업 장소명 (예: 과학실1, 체육관)
	MoveRoomDate             string      `json:"moveRoomDate,omitempty"`             // YYYY-MM-DD 설정 시 해당 날짜만 적용("오늘만 적용"), 빈 값이면 계속 유지
	HomeroomClass            string   `json:"homeroomClass"`                      // 담임 학급 (예: "2-3", 비담임이면 "")
	Phone                    string   `json:"phone"`                              // 교내 내선 또는 연락처 (외부감독 파견 명단용)
	Roles                    []Role   `json:"roles"`                              // 다중 겸임 가능한 RBAC 권한 목록
	TransferDate             string   `json:"transferDate"`                       // 현임교 전입일 (YYYY-MM-DD)
	LastExternalDispatch     string   `json:"lastExternalDispatch"`               // 마지막 외부감독 파견일 (YYYY-MM-DD, 미파견 시 "")
	ExternalExamCount        int      `json:"externalExamCount"`                  // 최근 1~3년 외부감독 누적 파견 횟수
	InternalExamCount        int      `json:"internalExamCount"`                  // 올해 교내 시험감독 누적 횟수
	SubstitutionCount        int      `json:"substitutionCount"`                  // 올해 결보강/대타 횟수
	ExemptReasons            []string `json:"exemptReasons"`                      // 외부감독 면제 사유 (예: 임산부, 수험생 자녀, 원로교사)
	ItinerantDays            []int    `json:"itinerantDays"`                      // 본교 출강 가능 요일 (1=월 ~ 5=금, 빈 슬라이스면 전일 근무)
	ItinerantType            string   `json:"itinerantType,omitempty"`          // "", "OUTGOING"(순회나감), "INCOMING"(순회오심)
	ItinerantOutDays         []int    `json:"itinerantOutDays,omitempty"`       // OUTGOING 교사가 타교로 순회 나가는 요일 (1=월 ~ 5=금)
	ItinerantExternalHours   int      `json:"itinerantExternalHours,omitempty"` // 순회 나감 시 타교 수업 시수 / 순회 오심 시 본교 목표 시수
	ItinerantSchool          string   `json:"itinerantSchool,omitempty"`        // 순회 상대 학교명 (방문교 또는 원적교)
	ParentOfStudentClass     string   `json:"parentOfStudentClass"`               // 학부모 명예감독일 경우 자녀 학년-반 (예: "1-2")
	IsParentHonorary         bool     `json:"isParentHonorary"`                   // 학부모 명예감독 여부
	InternalExamExempt       bool     `json:"internalExamExempt"`                 // 특수반 등 교내 감독 제외 여부
	InternalExamExemptReason string   `json:"internalExamExemptReason,omitempty"` // 교내 감독 제외 사유
	ExamMaxCount             int      `json:"examMaxCount,omitempty"`             // 교내 시험 최대 배정 횟수 상한 (0=제한 없음)
	ExamReductionWeight      int      `json:"examReductionWeight,omitempty"`      // 사회적 약자/보직 경감 가중치 (배정 횟수 등가 가산)
	ExamNoConsecutive        bool     `json:"examNoConsecutive,omitempty"`        // 교내 연속 교시(연강) 감독 절대 금지 여부
	ExamReductionReason      string   `json:"examReductionReason,omitempty"`      // 감면 사유 (예: "임산부 보호", "원로교사", "보직부장")
	BirthYear                int      `json:"birthYear,omitempty"`                // 출생연도 (동점자 연령순 비교용)
	SalaryStep               int      `json:"salaryStep,omitempty"`               // 호봉 (동점자 호봉순 비교용)
	AnnualMainCount          int      `json:"annualMainCount"`                    // 1년 기실시 정감독 누적 횟수
	AnnualSubCount           int      `json:"annualSubCount"`                     // 1년 기실시 부감독 누적 횟수
	AnnualCorridorCount      int      `json:"annualCorridorCount"`                // 1년 기실시 복도감독 누적 횟수
	Inactive                 bool     `json:"inactive,omitempty"`                 // 휴직·전출 비활성 여부 (로그인 차단·대타 제외·과거 정산 보존)
	InactiveReason           string   `json:"inactiveReason,omitempty"`           // 비활성 사유 (예: 휴직, 전출, 기간제 만료)
}

// TimetableCell은 주간 정규/일일 시간표의 단일 수업 셀을 나타냅니다.
type TimetableCell struct {
	ID            string `json:"id"`
	DayOfWeek     int    `json:"dayOfWeek"`            // 1(월)~5(금)
	Period        int    `json:"period"`               // 1~7교시
	ClassName     string `json:"className"`            // 학급 또는 선택반명 (예: "2-3", "고교학점제-심화수학A")
	Grade         int    `json:"grade"`                // 1, 2, 3
	Subject       string `json:"subject"`              // 과목명
	SubjectCode   string `json:"subjectCode"`          // 나이스(NEIS) 과목 코드
	TeacherID     string   `json:"teacherId"`            // 주 담당 교사 ID
	CoTeacherID   string   `json:"coTeacherId"`          // 코티칭 협력 교사 ID (선택)
	CoTeacherIDs  []string `json:"coTeacherIds,omitempty"` // 복수 코티칭 협력 교사 ID 목록 (3인 이상 지원)
	Room          string `json:"room"`                 // 교실 또는 이동수업/교과교실 전용실
	ElectiveGroup string `json:"electiveGroup"`        // 고교학점제 이동수업 동시간대 블록 그룹 ID
	BlockGroupID  string `json:"blockGroupID"`         // 연속 블록타임 묶음 ID
	IsLocked      bool   `json:"isLocked,omitempty"`   // 이동금지 고정 수업 여부
	BlockedBy     string `json:"blockedBy"`            // 행사 등으로 수업 블록 처리된 사유
	LessonDate    string `json:"lessonDate,omitempty"` // 주차별 조회 시 해당 수업 실제 일자 (YYYY-MM-DD)
	ChangeNote    string `json:"changeNote,omitempty"` // [주차교환] / [일일보강] 등 주차별 변동 표시
	// 실제 진행 여부 미확정(LessonUncertain)·미실시 확인(LessonNotHeld) 칸: 시수 집계·나이스 자료에서 실시로 세지 않음(models_source_lesson.go)
	LessonUncertain bool `json:"lessonUncertain,omitempty"`
	LessonNotHeld   bool `json:"lessonNotHeld,omitempty"`
}

// SpecialRoom은 교과교실제 전용 강의실 및 특별실(과학실·컴퓨터실·음악실 등) 정의입니다.
type SpecialRoom struct {
	ID                 string `json:"id"`
	Name               string `json:"name"`
	Subject            string `json:"subject"`
	Capacity           int    `json:"capacity"`
	MaxConcurrent      int    `json:"maxConcurrent,omitempty"`      // 동시 수용 학급수 (기본 1, 예: 체육관 2학급)
	ManagerTeacherID   string `json:"managerTeacherId,omitempty"`   // 특별실 담당교사 ID (승인 요청·알림 대상)
	ManagerTeacherName string `json:"managerTeacherName,omitempty"` // 특별실 담당교사명
	RequireApproval    bool   `json:"requireApproval,omitempty"`    // true면 예약 신청 시 담당교사 승인 후 확정
}

// CurriculumSubject는 학교 교육과정 편제표의 단일 과목 및 학년별 주당 시수·성적산출·지필평가 여부 정의입니다.
type CurriculumSubject struct {
	ID             string       `json:"id"`
	Group          string       `json:"group"`                    // 교과군명 (국어·수학·영어·사회·과학·체육·예술·선택 등)
	Subject        string       `json:"subject"`                  // 과목명
	ShortSubject   string       `json:"shortSubject,omitempty"`   // 2자 단축 과목명
	GradeHours     map[int]int  `json:"gradeHours"`               // 학년(1~3) -> 반당 주당 시수
	GradeHasExam   map[int]bool `json:"gradeHasExam,omitempty"`   // 학년(1~3) -> 지필평가 실시 여부 (false면 수행100% 또는 미산출)
	IsFreeSemester map[int]bool `json:"isFreeSemester,omitempty"` // 학년(1~3) -> 자유학기제(지필 미실시) 여부
	IsNonGraded    bool         `json:"isNonGraded,omitempty"`    // 성적 미산출 과목 여부 (창체·자유학기·학교자율시간·스포츠클럽 등)
	DedicatedRoom  string       `json:"dedicatedRoom,omitempty"`  // 지정 특별실
	BlockHours     int          `json:"blockHours,omitempty"`     // 기본 연속수업 시수 (기본 1)
}

// IsNonGradedSubject는 과목이 성적 미산출(창체·자유학기·학교자율시간·스포츠클럽 등)에 해당하는지 판별합니다.
func IsNonGradedSubject(group, subject string, explicitFlag bool) bool {
	if explicitFlag {
		return true
	}
	combined := strings.TrimSpace(group) + " " + strings.TrimSpace(subject)
	for _, kw := range []string{
		"창체", "창의적", "자유학기", "동아리", "스포츠클럽",
		"학교자율", "자율시간", "자율활동", "진로활동", "봉사활동", "주제선택", "진로탐색",
	} {
		if strings.Contains(combined, kw) {
			return true
		}
	}
	return false
}

// SchoolConfig는 학교 기본사항(학교명·학교급·학급수·요일별 기준 시수·교과교실·교육과정 편제표) 설정입니다.
type SchoolConfig struct {
	ID                   string                 `json:"id"`
	SchoolName           string                 `json:"schoolName"`
	SchoolLevel          string                 `json:"schoolLevel,omitempty"`          // "MIDDLE"(중학교) | "HIGH"(고등학교)
	AcademicYear         int                    `json:"academicYear"`
	Semester             int                    `json:"semester,omitempty"`             // 1 또는 2 (기본 1)
	Semester1Start       string                 `json:"semester1Start,omitempty"`       // 1학기 시작일 (YYYY-MM-DD)
	Semester1End         string                 `json:"semester1End,omitempty"`         // 1학기 종료일 (YYYY-MM-DD)
	Semester2Start       string                 `json:"semester2Start,omitempty"`       // 2학기 시작일 (YYYY-MM-DD)
	Semester2End         string                 `json:"semester2End,omitempty"`         // 2학기 종료일 (YYYY-MM-DD)
	WinterBreakStart     string                 `json:"winterBreakStart,omitempty"`     // 겨울방학 시작일 (선택, 2학기 주수 자동 차감)
	WinterBreakEnd       string                 `json:"winterBreakEnd,omitempty"`       // 겨울방학 종료일 (선택, 2학기 주수 자동 차감)
	GradeClassCounts     map[int]int            `json:"gradeClassCounts"`               // 학년 -> 실제 학급수 (1~3)
	VirtualClassCounts   map[int]int            `json:"virtualClassCounts"`             // 학년 -> 수준별/선택 가상학급수
	DailyPeriodLimits    map[int]map[int]int    `json:"dailyPeriodLimits"`              // 학년 -> (요일 1~5 -> 기준 교시수)
	SpecialRooms         []SpecialRoom          `json:"specialRooms"`                   // 교과교실·특별실 등록부
	Departments          []string               `json:"departments,omitempty"`          // 우리 학교 업무부서 목록 (주중·월중행사 및 교직원 배치 연동)
	SubjectClassroomMode  *bool                  `json:"subjectClassroomMode,omitempty"`  // 교과교실제 활성화 여부 (nil이면 기본 true)
	CrossSubjectSubCredit bool                   `json:"crossSubjectSubCredit,omitempty"` // 타교과 대강 시수 인정 여부 (기본 false=같은 교과만 인정, true=타교과도 인정)
	EnableDutyModule      bool                   `json:"enableDutyModule,omitempty"`      // 생활·안전지도(급식·등하교 정문지도) 모듈 활성화 여부 (기본 false)
	EnableClassroomBoard  *bool                  `json:"enableClassroomBoard,omitempty"`  // 교실 학생용 공개 보드(전자칠판·스마트폰) 활성화 여부 (nil이면 기본 true)
	EnableMealWidget      bool                   `json:"enableMealWidget,omitempty"`      // 나이스 오늘/내일 급식 식단 대시보드·미니위젯 표시 여부 (기본 false)
	NeisOfficeCode        string                 `json:"neisOfficeCode,omitempty"`        // 나이스 시도교육청코드 (예: B10)
	NeisSchoolCode        string                 `json:"neisSchoolCode,omitempty"`        // 나이스 행정표준학교코드 (예: 7010536)
	NeisApiKey            string                 `json:"neisApiKey,omitempty"`            // 선택: 학교 개별 무료 나이스 Open API 키 (비우면 sample 키 사용)
	CreativeActivities    []CreativeActivitySlot    `json:"creativeActivities,omitempty"`    // 창체 동시/고정 편성 슬롯
	CreativeEventHours    int                       `json:"creativeEventHours,omitempty"`    // 학기 중 행사·체험·진로의 날 등으로 확보하는 창체 시수(기본 0)
	CurriculumSubjects    []CurriculumSubject       `json:"curriculumSubjects,omitempty"`    // 현재 활성 학기 2022 개정 교육과정 편제표 과목 목록
	SemesterCurriculums   map[int][]CurriculumSubject `json:"semesterCurriculums,omitempty"` // 학기(1·2)별 분리 교육과정 편제표 (자유학기·집중이수 구분)
	DeptDistributedExtras map[string][]DeptExtraDuty  `json:"deptDistributedExtras,omitempty"` // 교과명 -> 일과계가 묶어 배포한 비교과 시수 목록
	SetupCompletedSteps   []string                    `json:"setupCompletedSteps,omitempty"`   // 완료 처리된 초기 설정 단계 키
}

// DeptExtraDuty는 일과계가 시수가 적은 교과에 묶어서 함께 배포하는 비교과(창체·자유학기·스포츠클럽 등) 시수 항목입니다.
type DeptExtraDuty struct {
	Title string `json:"title"`
	Grade int    `json:"grade"`
	Hours int    `json:"hours"`
}

// TeachingLoad는 컴시간 방식 교사별·과목별·학급별 주당 배당 시수표 행 모델입니다.
type TeachingLoad struct {
	ID                string         `json:"id"`
	TeacherID         string         `json:"teacherId"`
	TeacherName       string         `json:"teacherName"`
	Subject           string         `json:"subject"`
	ShortSubject      string         `json:"shortSubject"`
	SubjectCode       string         `json:"subjectCode"`
	Grade             int            `json:"grade"`
	ClassHours        map[string]int `json:"classHours"`             // 학급명("1-1") -> 주당 시수
	TotalHours        int            `json:"totalHours"`             // 행 합계 시수
	BlockHours        int            `json:"blockHours"`             // 연속수업 시수 (예: 2연강=2)
	SimultaneousGroup string         `json:"simultaneousGroup"`      // 동시수업/수준별 그룹 코드
	DedicatedRoom     string         `json:"dedicatedRoom"`          // 지정 교과교실/특별실
	CoTeacherID       string         `json:"coTeacherId"`            // 복수교사(코티칭) ID
	CoTeacherIDs      []string       `json:"coTeacherIds,omitempty"` // 3인 이상 복수교사 ID 목록
}

// ChainSwapStep은 삼각(3단계) 또는 사각(4단계) 연쇄 수업 교환의 단계별 상세 이동 내역입니다.
type ChainSwapStep struct {
	Step        int    `json:"step"`
	CellID      string `json:"cellId"`
	ClassName   string `json:"className"`
	Subject     string `json:"subject"`
	TeacherID   string `json:"teacherId"`
	TeacherName string `json:"teacherName"`
	Room        string `json:"room"`
	FromDay     int    `json:"fromDay"`
	FromPeriod  int    `json:"fromPeriod"`
	FromDate    string `json:"fromDate,omitempty"`
	ToDay       int    `json:"toDay"`
	ToPeriod    int    `json:"toPeriod"`
	ToDate      string `json:"toDate,omitempty"`
	Description string `json:"description"`
}

// EvaluateMoveRequest는 시간표 Canvas 드래그 앤 드롭 시 신호등 판정을 요청하는 구조체입니다.
type EvaluateMoveRequest struct {
	SourceCellID   string `json:"sourceCellId"`
	TargetDay      int    `json:"targetDay"`
	TargetPeriod   int    `json:"targetPeriod"`
	TargetClass    string `json:"targetClass"`
	TargetTeacher  string `json:"targetTeacher"`
	TargetDate     string `json:"targetDate,omitempty"`     // 특정 주차·일자 컨텍스트 (YYYY-MM-DD, 비어 있으면 정규 시간표)
	MoveWholeBlock bool   `json:"moveWholeBlock,omitempty"` // 고교학점제 선택블록/연강 통째 이동 여부
}

// MoveEvaluationResult는 신호등 판정 결과(GREEN/YELLOW/RED)와 다단계 연쇄 교환 과정을 담습니다.
type MoveEvaluationResult struct {
	Signal       string          `json:"signal"`               // "GREEN", "YELLOW", "RED"
	Mode         string          `json:"mode"`                 // "MOVE", "SWAP", "TRIANGLE", "QUAD", "BLOCKED"
	Reason       string          `json:"reason"`               // 한글 안내 또는 충돌 불가 사유
	TrianglePath []string        `json:"trianglePath"`         // 연쇄 교환 경로 셀 ID 목록
	ChainSteps   []ChainSwapStep `json:"chainSteps,omitempty"` // 1~4단계 연쇄 교환 상세 변경 과정
}

// TimetableChangeRequest는 교사 간 수업 교환 및 결보강 대기열(STAGING) 요청입니다.
type TimetableChangeRequest struct {
	ID            string          `json:"id"`
	RequestType   string          `json:"requestType"`          // "SWAP", "TRIANGLE", "QUAD", "CROSS_WEEK_SWAP", "SUBSTITUTE", "ABSENCE_SUBSTITUTE", "EXTERNAL_TRIP", "EVENT_TRIP"
	Scope         string          `json:"scope,omitempty"`      // "DATE_ONLY"(특정 일자·주차 한정) 또는 ""(정규 시간표)
	SourceDate    string          `json:"sourceDate,omitempty"` // 원본 수업 적용 일자 (YYYY-MM-DD)
	TargetDate    string          `json:"targetDate"`           // 변경/교환 대상 일자 (YYYY-MM-DD)
	RequesterID   string          `json:"requesterId"`
	RequesterName string          `json:"requesterName"`
	PartnerID     string          `json:"partnerId"` // 맞교환/보강 교사 ID
	PartnerName   string          `json:"partnerName"`
	PartnerAgreed     bool            `json:"partnerAgreed"`               // 참여(상대) 교사 전원 동의 완료 여부
	PartnerAgreements map[string]bool `json:"partnerAgreements,omitempty"`   // 참여 교사별 개별 동의 상태 (teacherId -> agreed)
	AgreementNote     string          `json:"agreementNote,omitempty"`     // 사전 합의/동의 메모
	PartnerAgreedAt   string          `json:"partnerAgreedAt,omitempty"`   // 상대 교사 전원 동의 완료 시각
	VerifiedParticipantIDs []string `json:"verifiedParticipantIds,omitempty"` // 서버가 실제 시간표에서 확인한 원수업·교환 수업 교사(협력 교사 포함, 서버 관리, request_participants.go)
	SourceSlotRule         string   `json:"sourceSlotRule,omitempty"`         // 일회성 대강 반영 칸 규칙: ""(기존 기록, 학급·교시 첫 칸) 또는 EXACT_ID(원수업 ID 칸만, 서버 관리, substitution_source_guard.go)
	SourceTeacherBinding   *SubstitutionSourceBinding `json:"sourceTeacherBinding,omitempty"` // EXACT_ID 일회성 대강을 승인할 때 고정한 반영 허용 원수업 교사(서버 관리, nil=기존 기록, models_source_binding.go)
	AutoTripOrigin         *AutoTripOrigin `json:"autoTripOrigin,omitempty"` // 행사·외부 감독 연동 자동 출장 대강의 원천 발생분(서버 관리, nil=사용자 신청·기존 기록, models_auto_trip.go)
	AutoApprove     bool            `json:"autoApprove,omitempty"`     // 일과계·교무부장 즉시 반영 요청 플래그
	SourceCell      TimetableCell   `json:"sourceCell"`                // 변경 전 셀
	TargetCell    TimetableCell   `json:"targetCell"`           // 변경 후/대상 셀
	ChainSteps    []ChainSwapStep `json:"chainSteps,omitempty"` // 다단계 연쇄 교환 1~4단계 목록
	Reason        string          `json:"reason"`               // 신청 사유 또는 비고
	Status             ApprovalStatus  `json:"status"`                       // STAGING, APPROVED, REJECTED
	RejectReason       string          `json:"rejectReason"`                 // 반려 사유 칩
	ForceApproved      bool            `json:"forceApproved,omitempty"`      // 참여 교사 미동의 상태에서 일과계 예외 확정 여부
	ForceApproveReason string          `json:"forceApproveReason,omitempty"` // 미동의 예외 확정 사유
	SameSubjectSub     *bool           `json:"sameSubjectSub,omitempty"`     // 대강 시 같은 교과 시수 인정 여부 (nil이면 학교 기본 정책, 값이 있으면 건별 판정)
	CreditDecision     *SubstitutionCreditDecision `json:"creditDecision,omitempty"` // 대강 시수 인정 판정 근거 (서버 관리)
	CreditHistory      []SubstitutionCreditChange  `json:"creditHistory,omitempty"`  // 대강 시수 인정 승인·변경 이력 (서버 관리)
	LinkedSubstitutionID string               `json:"linkedSubstitutionId,omitempty"` // 보강(MAKEUP_CLASS)이 보충하는 시수 미인정 대강 요청 ID
	MakeupLinkHistory    []MakeupLinkDecision `json:"makeupLinkHistory,omitempty"`    // 연결 대강의 인정 변경 시 보강 유지·취소 처리 이력 (서버 관리)
	MakeupMode           string                   `json:"makeupMode,omitempty"`   // 보강 방식: ""(빈 교시 추가) 또는 REPLACE_LESSON(원수업 대체, models_makeup_replace.go)
	DonorSurplus         *MakeupDonorSurplusCheck `json:"donorSurplus,omitempty"` // 수업 대체형 보강의 내어주는 과목 여유 확인 근거 (서버 관리)
	NotHeldHistory       []MakeupNotHeldCorrection `json:"notHeldHistory,omitempty"` // 보강 사후 미실시 정정·되돌리기 이력 (서버 관리, models_makeup_not_held.go)
	CancelHistory        []MakeupCancellation      `json:"cancelHistory,omitempty"`  // 승인 보강 개별 취소 이력 (서버 관리, models_makeup_cancel.go)
	SourceLessonResult   string                    `json:"sourceLessonResult,omitempty"`  // 미실시 수업 대체 보강의 원수업 실시 확인 결과 HELD·NOT_HELD (서버 관리, models_source_lesson.go)
	SourceLessonHistory  []SourceLessonConfirmation `json:"sourceLessonHistory,omitempty"` // 원수업 실시 확인·변경·취소 이력 (서버 관리)
	ReschedulesMakeupID  string                    `json:"reschedulesMakeupId,omitempty"` // 이 보강 신청이 일정을 재편성(대체)하는 기존 승인 보강 ID (models_makeup_reschedule.go)
	RescheduleRecord     *MakeupRescheduleRecord   `json:"rescheduleRecord,omitempty"`    // 재편성 대상 기존 보강의 모습·승인 확인 (서버 관리)
	ReviewedByID       string          `json:"reviewedById,omitempty"`       // 확정·반려 처리자 ID
	ReviewedBy         string          `json:"reviewedBy"`
	CreatedAt          string          `json:"createdAt"`
	CommittedAt        string          `json:"committedAt"`
}

// SubjectHandlingMode는 담당과목 시험 교시 배정 옵션을 정의합니다.
type SubjectHandlingMode string

const (
	SubjectModeCorridorFirst SubjectHandlingMode = "CORRIDOR_FIRST" // 기본값: 해당 학년 층 복도감독 우선 배치
	SubjectModeHQStandby     SubjectHandlingMode = "HQ_STANDBY"     // 평가본부 대기 / 공강 처리
)

// ExamConfig는 교내 지필고사 감독 배정 옵션 설정입니다.
type ExamConfig struct {
	ID                   string              `json:"id"`
	Title                string              `json:"title"`                       // 예: "2026학년도 2학기 기말고사"
	ExamDate             string              `json:"examDate"`                    // 시험 일자 (YYYY-MM-DD, 다중일 시 시작일)
	ExamDates            []string            `json:"examDates,omitempty"`         // 다중일(3~5일) 지필고사 일자 목록
	UnsealedDates        []string            `json:"unsealedDates,omitempty"`     // 일자별 부분 공개가 완료된 시험 날짜 목록
	AvoidConsecutive     bool                `json:"avoidConsecutive,omitempty"`  // 동일 일자 연속 교시(연강) 감독 방지
	MaxDailyPerTeacher   int                 `json:"maxDailyPerTeacher,omitempty"` // 1일 1교사 최대 감독 교시 상한(0=무제한)
	UnsealTime           string              `json:"unsealTime"`                  // 당일 고사장 자동 공개 시각 (기본 "08:20")
	IsSealed             bool                `json:"isSealed"`                    // 사전 봉인 여부 (true면 고사장 비공개)
	InstantRevealMode    bool                `json:"instantRevealMode"`           // 학교 설정: 즉시 공개 모드 여부
	DeputyMode           bool                `json:"deputyMode"`                  // 정·부감독 2인 선택 운영 (false면 1인 단독)
	BalanceMode          string              `json:"balanceMode,omitempty"`       // "TOTAL_AND_ROLE"(연간총계+역할균형) | "STRICT_ROLE"(정·부 각각 균등)
	HonoraryParentOn     bool                `json:"honoraryParentOn"`            // 학부모 명예감독 선택적(On/Off) 투입
	SubjectTeacherPolicy  SubjectHandlingMode `json:"subjectTeacherPolicy"`           // 담당과목 시험 교시 처리 (CORRIDOR_FIRST 기본)
	PreventSameRoomRepeat   bool                `json:"preventSameRoomRepeat,omitempty"`   // 동일 교사 같은 고사실 중복 배정 금지
	SubjectExcludeMode      string              `json:"subjectExcludeMode,omitempty"`      // ALL_SUBJECT(기본) | GRADE_ONLY(해당학년담당) | AUTHORS_ONLY(출제교사만)
	CountsCommitted         bool                `json:"countsCommitted,omitempty"`         // 이번 시험 감독 횟수가 연간 누적에 확정 반영되었는지 여부 (이중 누적 방지)
	GradeModes              map[int]string      `json:"gradeModes,omitempty"`              // 학년별 시험 운영 모드: "EXAM"(기본) | "SELF_STUDY"(자습감독) | "REGULAR_CLASS"(정규수업 유지)
	SelfStudyHomeroomFirst  bool                `json:"selfStudyHomeroomFirst,omitempty"`  // 무시험 학년 자습감독 시 담임교사 우선 배정 여부
	TransitionBufferMinutes int                 `json:"transitionBufferMinutes,omitempty"` // 교시 간 이동 최소 여유시간(분, 기본 0)
	FatigueBalanceOn        bool                `json:"fatigueBalanceOn,omitempty"`        // 피로도 지수 균등화 활성화 여부
	FatigueWeights          map[string]float64  `json:"fatigueWeights,omitempty"`          // 역할별 피로도 가중치(MAIN/ISOLATED/SUB/CORRIDOR/SELF_STUDY/STUDY_HALL/CONSECUTIVE)
}

// ExamSlot은 지필고사 교시별 고사장/복도감독 배정 항목입니다.
type ExamSlot struct {
	ID               string `json:"id"`
	ExamID           string `json:"examId"`
	ExamDate         string `json:"examDate"`
	Period           int    `json:"period"`
	StartTime        string `json:"startTime"`             // 예: "08:50" (과목별 시작 시각)
	EndTime          string `json:"endTime"`               // 예: "09:35" (과목별 종료 시각)
	DurationMinutes  int    `json:"durationMinutes"`       // 예: 45 (과목별 시험 시간 분)
	Grade            int    `json:"grade"`
	Subject          string `json:"subject"`
	SessionMode      string `json:"sessionMode,omitempty"` // "EXAM"(기본) | "SELF_STUDY"(자유학기·무시험 자습감독)
	SlotRole         string `json:"slotRole"`              // "MAIN"(정감독), "SUB"(부감독), "CORRIDOR"(복도감독), "SELF_STUDY"(자습감독), "STUDY_HALL"(공강자습), "HONORARY"(학부모명예)
	RoomName         string `json:"roomName"`              // 봉인 중일 때 일반 교사에게는 "🔒 당일 08:20 공개"로 마스킹됨
	ActualRoomHidden bool   `json:"actualRoomHidden"`      // 마스킹 표시 여부
	TeacherID        string `json:"teacherId"`
	TeacherName      string `json:"teacherName"`
	Note             string `json:"note"`
}

// ExternalExamCriteria는 학교별 외부 시험감독 차출 정렬 조건 키워드입니다.
type ExternalExamCriteria string

const (
	CriteriaVolunteer      ExternalExamCriteria = "VOLUNTEER"       // 해당 시험 자발적 지원자 우선
	CriteriaLowCount       ExternalExamCriteria = "LOW_COUNT"       // 누적 외부감독 횟수 적은 순
	CriteriaLateTransfer   ExternalExamCriteria = "LATE_TRANSFER"   // 현임교 전입일 늦은 순 (최근 전입자 우선)
	CriteriaEarlyTransfer  ExternalExamCriteria = "EARLY_TRANSFER"  // 현임교 전입일 빠른 순 (장기근속 우선)
	CriteriaOldestDispatch ExternalExamCriteria = "OLDEST_DISPATCH" // 이전 외부차출이 오래된 순 (미파견 최우선)
	CriteriaNonHomeroom    ExternalExamCriteria = "NON_HOMEROOM"    // 비담임 우선
	CriteriaNonDeptHead    ExternalExamCriteria = "NON_DEPT_HEAD"   // 비부장 우선
)

// ExternalExamNotice는 수능·모의평가·검정고시·임용고사 등 대외 시험 공고입니다.
type ExternalExamNotice struct {
	ID                    string                 `json:"id"`
	Title                 string                 `json:"title"`         // 예: "2027학년도 대학수학능력시험 감독관 파견"
	ExamCategory          string                 `json:"examCategory"`  // 검정고시, 수능감독, 임용고사 또는 담당자 자유 추가 종목
	ExamDate              string                 `json:"examDate"`      // 시험 일자 (YYYY-MM-DD)
	OpenAt                string                 `json:"openAt,omitempty"`  // 신청 오픈 예약 일시 (YYYY-MM-DDTHH:MM, 비어있으면 즉시 오픈)
	CloseAt               string                 `json:"closeAt,omitempty"` // 신청 마감 일시 (YYYY-MM-DDTHH:MM, 선택)
	Location              string                 `json:"location"`      // 파견 고사장 또는 관내 학교
	RequiredCount         int                    `json:"requiredCount"` // 필요 차출 인원
	PresetMode            string                 `json:"presetMode"`    // PRESET_MIXED, PRESET_COOLDOWN, PRESET_RECENT_TRANSFER, CUSTOM
	ScoringMode           string                 `json:"scoringMode,omitempty"`           // TOTAL_COUNT | WEIGHTED_SCORE | SEPARATE_TRACK
	PriorityOrder         []ExternalExamCriteria `json:"priorityOrder"`                   // 다단계 차출 우선순위 배열
	ExcludeExempt         bool                   `json:"excludeExempt"`                   // 면제 대상자(임산부/수험생자녀/원로교사 등) 제외
	TransferGraceYear     bool                   `json:"transferGraceYear,omitempty"`     // 전입 1년차 유예 적용 여부
	CategoryExcludeRules  []string               `json:"categoryExcludeRules,omitempty"`  // 시험 종류별 제외 규칙 코드 목록
	TieBreaker            string                 `json:"tieBreaker,omitempty"`            // NAME_ASC | AGE_YOUNG | AGE_OLD | SALARY_LOW | SALARY_HIGH | LOTTERY
	LotterySeed           string                 `json:"lotterySeed,omitempty"`           // 공정 추첨용 시드
	VolunteerOverflowMode string                 `json:"volunteerOverflowMode,omitempty"` // PRIORITY_ORDER | LOW_COUNT_FIRST | FIRST_COME | LOTTERY
	VolunteerIDs          []string               `json:"volunteerIds"`                    // 자발적 지원 교사 ID 목록
	ConfirmedIDs          []string               `json:"confirmedIds"`                    // 담당교사 최종 선택(파견 확정) 교사 ID 목록
	IsConfirmed           bool                   `json:"isConfirmed"`
	LinkedToTimetable     bool                   `json:"linkedToTimetable"` // 평일 시험 시 결보강 대기열 이관 완료 여부
}

// ExternalExamCandidate는 차출 순번 산정기가 계산한 교사별 순위와 근거입니다.
type ExternalExamCandidate struct {
	Rank           int     `json:"rank"`
	Teacher        Teacher `json:"teacher"`
	IsVolunteer    bool    `json:"isVolunteer"`
	IsExempt       bool    `json:"isExempt"`
	IsSelected     bool    `json:"isSelected"`
	IsGracePeriod  bool    `json:"isGracePeriod,omitempty"`
	EffectiveScore float64 `json:"effectiveScore,omitempty"` // 가중치 점수제/트랙 반영 환산 점수
	CategoryCount  int     `json:"categoryCount,omitempty"`  // 동일 종목 누적 파견 횟수 (별도 트랙용)
	ReasonBadge    string  `json:"reasonBadge"`              // 예: "[1순위: 자발적 지원]"
	DaysSinceLast  int     `json:"daysSinceLast"`            // 마지막 파견일로부터 경과 일수 (미파견 시 99999)
}

// EventLinkType은 주중·월중 행사의 시간표/시종 연동 속성입니다.
type EventLinkType string

const (
	EventLinkSimpleNotice EventLinkType = "SIMPLE_NOTICE" // [단순안내]
	EventLinkClassBlock   EventLinkType = "CLASS_BLOCK"   // [학년/전교 수업블록]
	EventLinkTeacherTrip  EventLinkType = "TEACHER_TRIP"  // [특정교사 출장/결보강]
	EventLinkBellChange   EventLinkType = "BELL_CHANGE"   // [시종시간 변경]
	EventLinkHoliday      EventLinkType = "HOLIDAY"       // [공휴일/휴업일]
	EventLinkDaySwap      EventLinkType = "DAY_SWAP"      // [요일째 시간표 대체] (예: 수요일에 월요일 시간표 운영)
)

// SchoolEvent는 주중·월중 행사 취합 및 확정 항목입니다.
type SchoolEvent struct {
	ID                       string         `json:"id"`
	Title                    string         `json:"title"`
	Department               string         `json:"department"`                         // 제안 부서 (예: 학생생활안전부, 교무기획부)
	ManagerID                string         `json:"managerId,omitempty"`                // 주관 부서 담당자 교사 ID
	ManagerName              string         `json:"managerName,omitempty"`              // 주관 부서 담당자 성명
	EventDate                string         `json:"eventDate"`                          // 시작 일자 YYYY-MM-DD
	EndDate                  string         `json:"endDate,omitempty"`                  // 종료 일자 YYYY-MM-DD (다일 연속 행사)
	StartPeriod              int            `json:"startPeriod"`                        // 시작 교시 (0이면 종일/해당없음)
	EndPeriod                int            `json:"endPeriod"`
	TargetGrades             []int          `json:"targetGrades"`                       // 대상 학년 (예: [1,2] 또는 [1,2,3])
	TargetClasses            []string       `json:"targetClasses"`                      // 특정 학급 지정 시
	TargetAudience           string         `json:"targetAudience,omitempty"`           // STUDENT(기본) | FACULTY(교직원 회의·연수)
	CountsAsClass            *bool          `json:"countsAsClass,omitempty"`            // CLASS_BLOCK 시 교과수업 이수 인정 여부(기본 true)
	LeadTeachers             []string       `json:"leadTeachers"`                       // 인솔/담당 교사 ID 목록
	LinkType                 EventLinkType  `json:"linkType"`                           // 6종 연동 속성
	SubstituteWeekday        int            `json:"substituteWeekday,omitempty"`        // DAY_SWAP 시 적용할 대체 요일 (1=월~5=금)
	CompensatoryHolidayDates []string       `json:"compensatoryHolidayDates,omitempty"` // 주말 체험학습 등에 연동할 평일 재량휴업일 목록
	ParentEventID            string         `json:"parentEventId,omitempty"`            // 자동 연동 생성된 대체 휴업일의 원본 행사 ID
	HolidayKind              string         `json:"holidayKind,omitempty"`              // PUBLIC_HOLIDAY, DISCRETIONARY, FOUNDATION, ETC
	Location        string         `json:"location,omitempty"`        // 행사 장소 (강당, 시청각실 등)
	BellPreset      string         `json:"bellPreset,omitempty"`      // SHORT_40, SHORT_45, MORNING_EVENT, CUSTOM
	BellOverride    []BellPeriod   `json:"bellOverride"`              // [시종시간 변경] 시 적용할 교시별 시각
	Recurrence      string         `json:"recurrence,omitempty"`      // NONE, WEEKLY, MONTHLY
	RecurrenceEnd   string         `json:"recurrenceEnd,omitempty"`   // YYYY-MM-DD
	RecurrenceGroup string         `json:"recurrenceGroup,omitempty"` // 반복 일정 그룹 ID
	Description     string         `json:"description"`
	Status          ApprovalStatus `json:"status"` // STAGING -> APPROVED(행사 담당교사 최종 선택)
	StudentVisible  *bool          `json:"studentVisible,omitempty"` // 학생 교실보드 공개 여부 (nil이면 TEACHER_TRIP 외 기본 공개)
	ProposedBy      string         `json:"proposedBy"`
	CommittedBy     string         `json:"committedBy"`
}

// BellPeriod는 교시별 시종시간(수업 중 방해 금지 모드 판정 기준) 및 점심시간 구간을 정의합니다.
type BellPeriod struct {
	Period    int    `json:"period"`
	Label     string `json:"label"`             // 예: "1교시", "점심시간"
	StartTime string `json:"startTime"`         // "08:40"
	EndTime   string `json:"endTime"`           // "09:30"
	IsBreak   bool   `json:"isBreak,omitempty"` // true면 점심시간 등 비수업(방해 금지 제외) 구간
}

// BellRecordID는 bell_schedule 컬렉션에 저장할 정규화된 레코드 키를 반환합니다.
func BellRecordID(b BellPeriod) string {
	if b.Period > 0 && !b.IsBreak {
		return fmt.Sprintf("period-%d", b.Period)
	}
	label := strings.TrimSpace(b.Label)
	if label != "" && !strings.Contains(label, "점심") {
		return "break-" + label
	}
	return "break-lunch"
}
