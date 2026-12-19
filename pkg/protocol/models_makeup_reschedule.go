package protocol

// 승인된 실시 전 보강(MAKEUP_CLASS)의 일정 재편성
//
// 확정된 운영 기준(docs/협업/수업운영-기획.md):
//   - 일정에 변수가 생기면 날짜가 지나기 전에 변경한다. 지난 보강은 미실시 정정으로만 처리한다.
//   - 일반 교사의 보강은 수업교환과 같은 흐름(본인 신청 → 상대 동의 → 일과계 승인)이며, 일과계 즉시 반영과
//     사유를 남기는 미동의 예외 승인도 같다. 보강 취소는 관련 교사에게 알리고 별도 동의는 받지 않는다.
//   - 변경·취소·재승인 이력을 보존한다.
//
// 서버 처리(별도 경로 없이 기존 신청·동의·승인 API를 사용):
//   - 신청: POST /api/timetable/requests 에 보강(MAKEUP_CLASS) 신청과 reschedulesMakeupId(기존 승인 보강 ID)를 보낸다.
//     · 기존 보강은 승인(APPROVED)이고 날짜가 오늘 이후(당일 포함)여야 한다. 새 날짜도 오늘 이후여야 한다.
//     · 새 신청은 기존 보강과 학급·과목이 같아야 하고(같은 보강을 옮기는 것), 날짜·교시·보강 교사·방식 중 하나는 달라야 한다.
//     · 연결 대강(linkedSubstitutionId)은 기존 보강의 값을 서버가 그대로 이어받는다(다른 값을 보내면 400).
//     · 기존 보강 1건에는 승인 대기 중인 재편성 신청을 1건만 둔다(1:1, 같은 트랜잭션에서 확인, 중복은 409).
//     · 일반 교사는 기존 보강의 신청자·보강 교사·내어준 교사일 때만 신청할 수 있다(아니면 403). 새 신청 자체의 권한·동의
//       규칙(수업 대체형의 동의 대상 등)은 일반 보강 신청과 같다.
//     · 동의 대상(신청자 제외): 새 보강 교사·기존 보강 교사(각 협력 교사 포함)와 수업 대체형이면 새 내어주는 교사(협력 포함).
//       기존 내어준 교사는 수업이 돌아오므로 알림만 받는다. 일반 교사 신청은 방식과 관계없이(빈 교시 포함) 보낸 동의 값을
//       지우고 미동의로 시작하며, 승인은 참여 교사별 동의 기록이 모두 있거나 사유 있는 미동의 예외 확정이어야 한다.
//       일과계 신청은 수업교환과 같이 partnerAgreed=true(즉시 반영·대리 확인)면 전원 동의로 기록한다.
//     · 인정된 대강에 유지(KEEP)된 연결 보강을 재편성하면 승인 때 새 보강의 makeupLinkHistory에
//       origin=RESCHEDULE·inheritedFromId(기존 보강 ID) KEEP 기록을 남겨, 여러 번 이어 재편성해도 유지 결정이 승계된다.
//     · 신청·동의·반려·철회 동안 기존 보강은 승인 상태 그대로 시간표·원장에 남는다.
//     · 충돌 검사는 기존 보강이 빠진 상태를 가정해 계산한다(같은 칸을 다른 교사로 바꾸는 재편성 허용).
//   - 승인(일과계, POST /api/timetable/commit 또는 즉시 반영): 한 트랜잭션에서
//     1) 기존 보강이 아직 승인·실시 전인지, 연결 대강이 그대로인지 다시 확인하고(아니면 409)
//     2) 기존 보강 날짜가 오늘이면 confirmOriginalSameDayNotHeld=true(기존 보강 실제 미실시 확인)가 없으면 409
//     3) 기존 보강을 빼도 다른 승인 변경이 그대로인지 개별 취소와 같은 정합성 검사를 하고(아니면 409)
//     4) 기존 보강을 CANCELLED로 바꾸고 CancelHistory에 rescheduledToId를 남긴 뒤
//     5) 새 신청을 기존 보강 승인과 같은 검사(실제 날짜 충돌·연결 대강·보강 덮어쓰기·예상 여유·내어주는 과목 여유 확인·
//        동의 또는 사유 있는 예외 확정)로 승인한다.
//     하나라도 실패하면 전체를 롤백해 기존 보강은 승인 상태로 남는다. 감사 로그와 관련 교사 알림을 남긴다.
//   - 경합: 같은 기존 보강을 다른 경로(개별 취소·미실시 정정·대강 인정 변경 CANCEL)가 먼저 처리하면 재편성 승인은 409이며,
//     대기 신청은 그대로 남아 일과계가 반려하거나 신청자가 철회한다.
//
// 미확정 기준(추측해 확정하지 않음):
//   - 재편성으로 바뀐 보강의 내어준 과목·교사 시수 차감: 기존 보강과 같이 미결(참고값만).
//   - 재편성 승인을 되돌리는 기능: 제공하지 않는다. 다시 바꾸려면 새 보강을 다시 재편성 신청한다.

// MakeupRescheduleRecord는 재편성 신청이 대체하는 기존 보강의 신청 시점 모습과 승인 시 확인 결과입니다(서버 관리).
type MakeupRescheduleRecord struct {
	OriginalID                   string         `json:"originalId"`
	OriginalDate                 string         `json:"originalDate"`
	OriginalMakeupMode           string         `json:"originalMakeupMode,omitempty"`
	OriginalTargetCell           TimetableCell  `json:"originalTargetCell"`
	OriginalSourceCell           *TimetableCell `json:"originalSourceCell,omitempty"` // 수업 대체형이면 내어준 원수업
	OriginalPartnerID            string         `json:"originalPartnerId,omitempty"`
	OriginalLinkedSubstitutionID string         `json:"originalLinkedSubstitutionId,omitempty"`
	// 아래는 승인 때 기록합니다.
	OriginalWasHeld         bool   `json:"originalWasHeld,omitempty"` // 승인 시점에 기존 보강이 적용 보류였는지
	OriginalSameDay         bool   `json:"originalSameDay,omitempty"` // 기존 보강 당일 승인이었는지
	SameDayNotHeldConfirmed bool   `json:"sameDayNotHeldConfirmed,omitempty"`
	ApprovedAt              string `json:"approvedAt,omitempty"`
}

// MakeupRescheduleApproveInput은 재편성 신청 승인(또는 즉시 반영) 때 함께 보내는 확인값입니다.
type MakeupRescheduleApproveInput struct {
	// ConfirmOriginalSameDayNotHeld는 기존 보강 날짜가 오늘일 때 '기존 보강은 실제로 실시하지 않았다(않을 것이다)'는 일과계 확인입니다.
	ConfirmOriginalSameDayNotHeld bool `json:"confirmOriginalSameDayNotHeld,omitempty"`
}
