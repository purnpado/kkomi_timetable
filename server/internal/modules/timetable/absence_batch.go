package timetable

import (
	"fmt"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// applyAbsenceBatch는 결근 대책 항목을 한 트랜잭션에서 모두 신청 저장(일과계 즉시 반영이면 승인까지)하고, 하나라도 실패하면
// 전체를 롤백합니다. 예전에는 항목마다 따로 저장·승인해 중간 항목이 실패하면 앞 항목은 저장(또는 승인)된 채 API는 실패로 보였고,
// 다시 등록하면 앞 항목이 중복 신청됐습니다. 이제 실패 응답이면 저장된 항목이 없으므로 같은 요청을 그대로 다시 보내도 중복되지 않습니다.
// 각 항목은 앞 항목이 저장·승인된 상태를 같은 트랜잭션에서 보고 검사하므로(원수업·동의 대상·보강 칸) 예전 순차 처리와 판정 기준이 같습니다.
// 알림은 커밋 뒤 항목 순서대로(신청 → 승인) 보냅니다.
func (s *Service) applyAbsenceBatch(req protocol.AbsenceApplyRequest, reviewerName string, canApprove bool) ([]protocol.TimetableChangeRequest, error) {
	autoApprove := req.AutoApprove && canApprove
	prepared := make([]protocol.TimetableChangeRequest, 0, len(req.Items))
	for i, it := range req.Items {
		reqType := "ABSENCE_SUBSTITUTE"
		tgtCell := it.SourceCell
		if it.Mode == "CROSS_WEEK_SWAP" {
			reqType = "CROSS_WEEK_SWAP"
			tgtCell = it.TargetCell
		}
		// 일과계(canApprove)는 기존처럼 대강 교사 확인 완료로 등록하고, 일반 교사 일괄 등록은 대강·교환 교사의 실제 동의를 받도록
		// 일반 교사 신청 기준(isAdmin=false)으로 저장합니다(동의 값은 request_submit_guard.go에서 비움).
		rq := protocol.TimetableChangeRequest{
			RequestType:   reqType,
			Scope:         "DATE_ONLY",
			SourceDate:    it.SourceDate,
			TargetDate:    it.TargetDate,
			RequesterID:   req.RequesterID,
			RequesterName: req.RequesterName,
			PartnerID:     it.PartnerID,
			PartnerName:   it.PartnerName,
			PartnerAgreed: canApprove,
			SourceCell:    it.SourceCell,
			TargetCell:    tgtCell,
			Reason:        it.Reason,
		}
		if err := s.prepareSubmit(&rq, canApprove); err != nil {
			return nil, absenceItemError(i, len(req.Items), it, err)
		}
		prepared = append(prepared, rq)
	}
	var saved []protocol.TimetableChangeRequest
	var outcomes []commitOutcome
	err := s.store.WithTx(func(tx *database.TxStore) error {
		saved, outcomes = saved[:0], outcomes[:0]
		for i := range prepared {
			rq := prepared[i]
			if err := saveNewRequestTx(tx, &rq, canApprove); err != nil {
				return absenceItemError(i, len(prepared), req.Items[i], err)
			}
			saved = append(saved, rq)
			if !autoApprove {
				continue
			}
			o, err := commitRequestTx(tx, commitInput{requestID: rq.ID, reviewerName: reviewerName, approve: true})
			if err != nil {
				return absenceItemError(i, len(prepared), req.Items[i], err)
			}
			outcomes = append(outcomes, o)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	results := make([]protocol.TimetableChangeRequest, 0, len(saved))
	for i := range saved {
		s.publishSubmitted(saved[i])
		if autoApprove {
			s.publishCommitOutcome(outcomes[i])
			results = append(results, *outcomes[i].target)
		} else {
			results = append(results, saved[i])
		}
	}
	return results, nil
}

// absenceItemError는 몇 번째 항목에서 실패했고 전체 등록이 취소됐음을 알립니다(원인 오류는 errors.Is로 확인 가능).
func absenceItemError(i, total int, it protocol.AbsenceApplyItem, err error) error {
	date := it.TargetDate
	if date == "" {
		date = it.SourceDate
	}
	return fmt.Errorf("결근 대책 %d건 중 %d번째 항목(%s %s반 %d교시)을 등록하지 못해 전체 등록을 취소했습니다(저장된 항목 없음): %w",
		total, i+1, date, it.SourceCell.ClassName, it.SourceCell.Period, err)
}
