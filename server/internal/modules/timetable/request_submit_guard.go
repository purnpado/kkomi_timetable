package timetable

import (
	"errors"
	"fmt"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ErrRequestIDConflict는 신청에 지정한 ID의 요청이 이미 있어 덮어쓸 수 없을 때 반환됩니다.
var ErrRequestIDConflict = errors.New("같은 ID의 수업 변경 신청이 이미 있어 덮어쓸 수 없습니다")

// sanitizeSubmittedRequest는 신청 단계에서 믿을 수 없는 서버 관리 값을 지웁니다.
//   - 처리(승인·반려) 기록은 승인 단계에서만 서버가 남기므로 누구의 신청이든 비웁니다.
//   - 일반 교사(isAdmin=false) 신청은 요청 ID·등록 시각을 서버가 정하고, 예외 확정 표시를 받지 않습니다.
//     (기존 요청 ID를 보내 다른 사람의 신청·승인 자료를 덮어쓰는 것을 막습니다)
//   - 상대 교사 사전 합의(partnerAgreed) 체크는 기존 신청 화면 기능이라 일반 교사도 그대로 받습니다
//     (수업 대체형 보강은 prepareMakeupReplaceSubmit에서 따로 미동의로 시작).
func sanitizeSubmittedRequest(req *protocol.TimetableChangeRequest, isAdmin bool) {
	req.ReviewedByID, req.ReviewedBy, req.CommittedAt, req.RejectReason = "", "", "", ""
	// 예외 확정 여부는 승인 시 입력(forceApprove)으로만 기록합니다(일과계 즉시 반영은 핸들러가 별도로 전달)
	req.ForceApproved, req.ForceApproveReason = false, ""
	req.NotHeldHistory = nil // 보강 미실시 정정 이력은 정정 API(makeup_not_held.go)만 기록합니다
	req.CancelHistory = nil  // 보강 개별 취소 이력은 취소 API(makeup_cancel.go)만 기록합니다
	if !isAdmin {
		req.ID = ""
		req.CreatedAt = ""
		req.AutoApprove = false
	}
	req.ID = strings.TrimSpace(req.ID)
}

// saveNewRequest는 새 신청을 저장하되 같은 ID의 요청이 이미 있으면 덮어쓰지 않고 거부합니다.
func (s *Service) saveNewRequest(req protocol.TimetableChangeRequest) error {
	return s.store.WithTx(func(tx *database.TxStore) error {
		if existing, err := database.LoadRecordTx[protocol.TimetableChangeRequest](tx, "timetable_requests", req.ID); err == nil && existing != nil {
			return fmt.Errorf("%w (ID: %s)", ErrRequestIDConflict, req.ID)
		}
		return tx.SaveRecord("timetable_requests", req.ID, req)
	})
}
