package protocol

// SubstitutionSourceBinding은 원수업 ID 칸 규칙(EXACT_ID)으로 승인한 일회성 대강이 실제 시간표에 반영될 수 있는
// 원수업 교사 범위를 승인 시점에 고정한 기록입니다(서버 관리, server/internal/modules/timetable/substitution_source_binding.go).
//
// 참여 교사 목록(VerifiedParticipantIDs)·개별 동의 맵(PartnerAgreements)은 동의 요구·감사 기록이라 지우거나 줄이지 않지만,
// 기존 대기 건은 예전 칸 찾기(분반 칸의 첫 수업)로 정해진 무관한 교사가 들어 있을 수 있습니다. 그 교사가 나중에 같은 수업을
// 맡게 되면 참여 교사라는 이유만으로 동의 없이 대강이 반영될 수 있어, 반영 허용 범위는 이 기록으로 따로 정합니다.
//   - TeacherIDs: 승인 때 고정 칸(EXACT_ID)의 실제 원수업 교사(협력 교사 포함)이며, 그 승인(동의 확인·대리 확인·사유 있는
//     예외 확정)이 직접 다룬 교사입니다. 반영할 때 그 수업 교사 전원이 이 목록 안에 있어야 하고, 기존 참여 교사 결속 검사도
//     함께 통과해야 합니다(완화 없음). 승인 때 칸이 비어 목록이 비면 이후 그 칸에 들어온 수업은 반영하지 않습니다(보류).
//   - nil이면 이 기록 도입 전 승인 건이라 예전 결속 검사만 씁니다(소급 변경 없음).
type SubstitutionSourceBinding struct {
	LessonID      string   `json:"lessonId,omitempty"`      // 승인 때 반영 칸으로 확인한 원수업 ID(요일 대체 복제 칸이면 복제 칸 ID)
	TeacherIDs    []string `json:"teacherIds,omitempty"`    // 반영을 허용하는 원수업 교사(협력 교사 포함)
	ForceApproved bool     `json:"forceApproved,omitempty"` // 미동의 예외 확정으로 승인된 범위인지(사유는 ForceApproveReason)
	BoundAt       string   `json:"boundAt,omitempty"`       // 고정 시각(승인 시각)
}
