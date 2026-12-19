package protocol

// 승인된 일회성 대강·주차 교환의 시간표 반영 보류(overlay hold)
//
// 일회성 대강(DATE_ONLY SUBSTITUTE·ABSENCE_SUBSTITUTE·EXTERNAL_TRIP·EVENT_TRIP)과 주차 교환(CROSS_WEEK_SWAP)은
// 승인 뒤에도 주차 시간표를 그릴 때마다 학급·교시 칸에 다시 겹쳐 반영됩니다. 승인 뒤 정규 시간표 변경·행사·다른 변경으로
// 그 칸의 실제 수업이 없어지거나, 동의하지 않은 교사의 수업으로 바뀌면 서버는 칸을 바꾸지 않고(반영 보류) 자료(승인 상태)는 그대로 둡니다.
//   - 원장: 보류 대강은 결강·대강 시수, 시수 인정·미인정 건수, 미인정 결손·미보충 부채에 넣지 않고
//     원수업 행의 HeldSubstitutionHours와 요약 substitutionHeldCount, 보고서 heldSubstitutionIds·overlayHolds로만 표시합니다.
//   - 나이스 입력 도우미: 각 항목에 overlayHold를 붙여 실제 반영되지 않은 건임을 구분합니다(자료는 그대로).
//   - 보강(MAKEUP_CLASS) 적용 보류(heldMakeupIds·makeupHeldCount)와는 별개 목록·건수입니다.
// 자동 취소·재신청은 하지 않습니다(일과계가 사유를 보고 재신청·재확인).

// 반영 보류 대상 종류
const (
	OverlayHoldKindSubstitution  = "SUBSTITUTION"    // 일회성 대강
	OverlayHoldKindCrossWeekSwap = "CROSS_WEEK_SWAP" // 주차 교환
)

// 반영 보류 사유 코드
const (
	OverlayHoldNoSourceLesson      = "NO_SOURCE_LESSON"     // 그 날짜·학급·교시에 실제 수업이 없음
	OverlayHoldSourceBlocked       = "SOURCE_BLOCKED"       // 확정 행사·휴업일로 그 수업이 열리지 않음(대강, 주차 교환은 어느 한쪽 칸)
	OverlayHoldParticipantMismatch = "PARTICIPANT_MISMATCH" // 실제 수업 교사가 신청의 동의 대상(참여 교사)이 아님
	OverlayHoldLessonChanged       = "LESSON_CHANGED"       // 실제 수업 과목이 신청 때와 다름(주차 교환만)
)

// OverlayHold는 승인됐지만 실제 주차 시간표에 반영되지 못한 일회성 대강·주차 교환 1건의 보류 상태입니다(서버 계산, 저장하지 않음).
type OverlayHold struct {
	RequestID   string `json:"requestId"`
	RequestType string `json:"requestType"`
	Kind        string `json:"kind"`      // OverlayHoldKind*
	Code        string `json:"code"`      // OverlayHold* 사유 코드
	Reason      string `json:"reason"`    // 사람이 읽는 사유
	Date        string `json:"date"`      // 보류된 칸 날짜(주차 교환은 문제가 된 쪽 날짜)
	ClassName   string `json:"className"` // 보류된 칸 학급
	Period      int    `json:"period"`    // 보류된 칸 교시
	// 실제 칸 교사(협력 교사 포함). 수업이 없으면 비어 있습니다. 일반 교사에게도 보이는 시간표 정보 수준입니다
	ActualTeacherIDs []string `json:"actualTeacherIds,omitempty"`
	// 날짜가 지난 건이라 현재 시간표 기준 판정임을 뜻합니다. 정규 시간표 변경 시점 기록이 없어 당시 실시 여부를 알 수 없으므로
	// 원장·통계 집계에서 빼지 않고(기존 집계 유지) 확인 필요로만 표시합니다. 행사·휴업일로 막힌 건(SOURCE_BLOCKED)은 해당 없음
	PastReview bool `json:"pastReview,omitempty"`
	// 판정 기록(overlay_hold_history) 근거. Recorded=true면 날짜가 지나기 전 서버가 남긴 반영·보류 판정 기록으로 정한 것이고,
	// RecordedOn은 그 판정을 마지막으로 기록한 날짜입니다. 기록된 보류는 날짜가 지나도 실적으로 되돌리지 않습니다
	Recorded   bool   `json:"recorded,omitempty"`
	RecordedOn string `json:"recordedOn,omitempty"`
	// 판정 기록이 없는(이 기능 이전 또는 기록 전) 지난 날짜 건. 당시 반영 여부를 알 수 없어 PastReview와 함께 표시합니다
	HistoryMissing bool `json:"historyMissing,omitempty"`
	// 주차 교환의 한쪽 날짜만 지난 건. 남은(미래) 쪽은 시간표에 반영하지 않으므로 집계에서 빼고,
	// 지난 쪽의 실제 실시 여부는 따로 확인이 필요함을 뜻합니다
	PartialPast bool `json:"partialPast,omitempty"`
}

// NEISHelperItem은 나이스 입력 도우미 항목입니다. 기존 요청 필드를 그대로 펼쳐 보내고(하위 호환),
// 시간표에 반영되지 못한 일회성 대강·주차 교환이면 overlayHold를 덧붙입니다.
type NEISHelperItem struct {
	TimetableChangeRequest
	OverlayHold *OverlayHold `json:"overlayHold,omitempty"`
	// 보강(MAKEUP_CLASS)이 연결된 대강(linkedSubstitutionId)이 반영 보류(집계 제외)면 그 보류 상태입니다.
	// 보강 자체는 시간표에 들어가도 회복할 결손이 확정되지 않아 시수 확정 전 확인이 필요합니다
	LinkedSubstitutionHold *OverlayHold `json:"linkedSubstitutionHold,omitempty"`
}

// RequestHoldIndex는 승인 요청 중 실제 주차 시간표에 반영되지 못한 건의 목록입니다(서버 계산, 저장하지 않음).
// 기간 통계·교실보드·나이스 결보강대장 내보내기가 원장·나이스 도우미와 같은 기준으로 보류를 구분하는 데 씁니다.
type RequestHoldIndex struct {
	Held   map[string]string `json:"held"`   // 집계에서 빼는 보류 건(요청 ID → 사유): 반영 보류 대강·주차 교환, 적용 보류 보강
	Review map[string]string `json:"review"` // 지난 날짜라 집계는 유지하되 실제 실시 확인이 필요한 건(요청 ID → 사유)
}
