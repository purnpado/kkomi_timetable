package timetable

import (
	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// AutoApproveInput은 일과계 즉시 반영(신청과 동시 승인) 때 승인 단계에 넘기는 값입니다.
type AutoApproveInput struct {
	ReviewerID, ReviewerName string
	ForceApprove             bool
	ForceApproveReason       string
	Credit                   *protocol.SubstitutionCreditInput
	Surplus                  *protocol.MakeupDonorSurplusInput
	Resched                  *protocol.MakeupRescheduleApproveInput
}

// AutoApproveCommitError는 즉시 반영의 신청 검사는 통과했지만 승인 단계에서 거부됐음을 알립니다.
// API는 신청 단계 오류와 승인 단계 오류의 응답 코드를 예전처럼 따로 정하므로(승인 단계는 makeupCommitErrorStatus) 구분해 돌려줍니다.
type AutoApproveCommitError struct{ Err error }

func (e *AutoApproveCommitError) Error() string { return e.Err.Error() }
func (e *AutoApproveCommitError) Unwrap() error { return e.Err }

// SubmitAndApproveRequest는 일과계 즉시 반영 신청을 한 트랜잭션에서 저장하고 승인합니다.
// 예전에는 신청 저장(커밋) → '승인 대기 등록' 알림 → 별도 트랜잭션 승인 → 실패하면 신청 삭제 순서여서
//   - 승인이 거부돼도 '승인 대기 등록' 알림·감사 기록이 이미 나가(유령 알림) 사라진 신청을 가리켰고,
//   - 저장과 승인 사이에 다른 일과계가 같은 신청을 승인·반려하면 이쪽 승인은 실패하고, 실패 처리의 삭제가
//     다른 사람이 처리한 기록을 지울 수 있었습니다.
//
// 이제 승인까지 성공해야 저장이 커밋되고, 실패하면 아무것도 남지 않으며 알림도 보내지 않습니다.
// 성공하면 예전과 같은 순서(신청 등록 알림 → 승인 알림 → 시간표 변경 알림)로 커밋 뒤에 알립니다.
func (s *Service) SubmitAndApproveRequest(req protocol.TimetableChangeRequest, in AutoApproveInput) (*protocol.TimetableChangeRequest, error) {
	if err := s.prepareSubmit(&req, true); err != nil {
		return nil, err
	}
	var out commitOutcome
	err := s.store.WithTx(func(tx *database.TxStore) error {
		saved := req // 트랜잭션 재시도 없이 한 번만 실행되지만, 실패 시 req가 일부 바뀐 채 남지 않도록 복사본 사용
		if err := saveNewRequestTx(tx, &saved, true); err != nil {
			return err
		}
		o, err := commitRequestTx(tx, commitInput{requestID: saved.ID, reviewerID: in.ReviewerID, reviewerName: in.ReviewerName, approve: true,
			forceApprove: in.ForceApprove, forceApproveReason: in.ForceApproveReason, credit: in.Credit, surplus: in.Surplus, resched: in.Resched})
		if err != nil {
			return &AutoApproveCommitError{Err: err}
		}
		req, out = saved, o
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.publishSubmitted(req)
	s.publishCommitOutcome(out)
	return out.target, nil
}
