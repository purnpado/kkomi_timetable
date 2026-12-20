package timetable

import (
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ErrRequestIDConflict는 신청에 지정한 ID의 요청이 이미 있어 덮어쓸 수 없을 때 반환됩니다.
var ErrRequestIDConflict = errors.New("같은 ID의 수업 변경 신청이 이미 있어 덮어쓸 수 없습니다")

// requestIDSeq는 같은 나노초에 들어온 동시 신청도 서로 다른 ID를 받도록 붙이는 순번입니다.
var requestIDSeq atomic.Uint64

// newRequestID는 서버가 정하는 새 신청 ID입니다(시각+프로세스 내 순번). 그래도 겹치면 saveNewRequest가 덮어쓰지 않고 거부합니다.
func newRequestID() string {
	return fmt.Sprintf("treq-%d-%d", time.Now().UnixNano(), requestIDSeq.Add(1))
}

// sanitizeSubmittedRequest는 신청 단계에서 믿을 수 없는 서버 관리 값을 지웁니다.
//   - 처리(승인·반려) 기록은 승인 단계에서만 서버가 남기므로 누구의 신청이든 비웁니다.
//   - 일반 교사(isAdmin=false) 신청은 요청 ID·등록 시각을 서버가 정하고, 예외 확정 표시를 받지 않습니다.
//     (기존 요청 ID를 보내 다른 사람의 신청·승인 자료를 덮어쓰는 것을 막습니다)
//   - 일반 교사 신청은 상대 교사 동의 값(partnerAgreed·partnerAgreements·partnerAgreedAt)을 믿지 않고 비웁니다.
//     참여 교사가 있으면 전원 미동의로 시작해 각 교사가 동의 API(RespondAgreement)로 직접 동의해야 하며,
//     미동의 건은 일과계가 사유를 남기는 예외 확정으로만 승인됩니다. 참여 교사가 없으면(본인 수업 이동 등)
//     normalizeRequestAgreements가 동의 완료로 정규화합니다. 일과계(isAdmin=true) 신청의 즉시 반영·대리 확인 값은 그대로 받습니다.
//     합의 메모(agreementNote)는 신청자가 남기는 참고 글이라 유지합니다(동의 처리 시 덮어씀).
func sanitizeSubmittedRequest(req *protocol.TimetableChangeRequest, isAdmin bool) {
	req.ReviewedByID, req.ReviewedBy, req.CommittedAt, req.RejectReason = "", "", "", ""
	// 예외 확정 여부는 승인 시 입력(forceApprove)으로만 기록합니다(일과계 즉시 반영은 핸들러가 별도로 전달)
	req.ForceApproved, req.ForceApproveReason = false, ""
	req.NotHeldHistory = nil         // 보강 미실시 정정 이력은 정정 API(makeup_not_held.go)만 기록합니다
	req.CancelHistory = nil          // 보강 개별 취소 이력은 취소 API(makeup_cancel.go)만 기록합니다
	req.RescheduleRecord = nil       // 재편성 대상 기록은 서버가 정합니다(makeup_reschedule.go)
	req.VerifiedParticipantIDs = nil // 원수업 참여 교사는 서버가 실제 시간표에서 확인합니다(request_participants.go)
	req.SourceSlotRule = ""          // 일회성 대강 반영 칸 규칙은 서버가 원수업 확인 뒤 정합니다(substitution_source_guard.go)
	req.SourceTeacherBinding = nil   // 반영 허용 원수업 교사는 승인 때 서버가 고정합니다(substitution_source_binding.go)
	req.AutoTripOrigin = nil         // 자동 출장 대강 출처는 행사·공고 연동만 기록합니다(auto_trip_sync.go)
	// 자동 출장 대강 ID 접두어는 서버 연동 전용입니다. 이 접두어의 신청 ID는 받지 않고 서버 ID를 새로 정합니다
	// (예전 ID 형식으로 위장한 신청이 행사 수정·삭제 동기화에 섞여 지워지거나 갱신되는 것을 막음)
	if id := strings.TrimSpace(req.ID); strings.HasPrefix(id, "evt-trip-") || strings.HasPrefix(id, "ext-trip-") {
		req.ID = ""
	}
	if !isAdmin {
		req.ID = ""
		req.CreatedAt = ""
		req.AutoApprove = false
		req.PartnerAgreed, req.PartnerAgreements, req.PartnerAgreedAt = false, nil, ""
	}
	req.ID = strings.TrimSpace(req.ID)
}

// saveNewRequest는 새 신청을 저장하되 같은 ID의 요청이 이미 있으면 덮어쓰지 않고 거부합니다.
// 보강 재편성 신청은 같은 트랜잭션에서 기존 보강 상태와 1:1(대기 재편성 1건) 조건을 다시 확인합니다(동시 신청 경합 방지).
func (s *Service) saveNewRequest(req *protocol.TimetableChangeRequest, isAdmin bool) error {
	return s.store.WithTx(func(tx *database.TxStore) error { return saveNewRequestTx(tx, req, isAdmin) })
}

// saveNewRequestTx는 호출 트랜잭션 안에서 saveNewRequest와 같은 검사를 거쳐 새 신청을 저장합니다(결근 대책 일괄 등록 absence_batch.go).
func saveNewRequestTx(tx *database.TxStore, req *protocol.TimetableChangeRequest, isAdmin bool) error {
	if existing, err := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", req.ID); err == nil && existing != nil {
		return fmt.Errorf("%w (ID: %s)", ErrRequestIDConflict, req.ID)
	}
	req.SourceTeacherBinding = nil // 새 신청은 어떤 경로든 승인 전 고정 값을 갖지 않습니다(승인 때 bindSubstitutionSourceTx가 기록)
	if err := prepareRescheduleTx(tx, req, isAdmin); err != nil {
		return err
	}
	// 신청 자료의 교사 값 대신 실제 시간표에서 원수업 참여 교사를 확인(request_participants.go)
	if err := resolveLessonParticipantsTx(tx, req, isAdmin); err != nil {
		return err
	}
	normalizeRequestAgreements(req) // 재확인으로 동의 값이 초기화됐을 수 있어 다시 정규화(반복 호출 안전)
	return tx.SaveRecord("timetable_requests", req.ID, *req)
}
