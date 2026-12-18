package timetable

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ErrSubstitutionCreditMakeupConflict는 미인정 대강을 인정으로 바꾸려 할 때, 그 결손을 이미 보충했을 가능성이 있는
// 자료(수동 보충완료 표시 또는 같은 학급·과목의 승인된 시수확보 보충)가 있어 변경을 거부할 때 반환됩니다.
//
// 대강에 연결된 보강은 인정 변경 때 유지·취소를 정하지만(makeup_link.go), 수동 보충완료 표시와 연결 정보가 없는
// 보충은 이 대강을 보충한 것인지 알 수 없으므로 조용히 인정으로 바꿔 시수가 이중으로 잡히지 않도록 안전하게 거부합니다.
// 기존 보충완료 표시와 보충 신청은 어떤 경우에도 삭제하거나 바꾸지 않습니다.
var ErrSubstitutionCreditMakeupConflict = errors.New("이미 보충되었을 수 있는 자료가 있어 미인정 대강을 인정으로 바꿀 수 없습니다")

// substitutionDebtID는 시수 미인정 대강이 학기 원장에 만드는 미보충 항목 ID입니다(ledger.go와 같은 규칙).
func substitutionDebtID(rq protocol.TimetableChangeRequest) string {
	return "debt-diffsub-" + rq.ID
}

// makeupClassAndSubject는 시수확보 보충(MAKEUP_CLASS) 신청의 대상 학급·과목을 원장 집계와 같은 규칙으로 구합니다.
func makeupClassAndSubject(rq protocol.TimetableChangeRequest) (string, string) {
	cls, subj := rq.TargetCell.ClassName, rq.TargetCell.Subject
	if cls == "" {
		cls = rq.SourceCell.ClassName
	}
	if subj == "" {
		subj = rq.SourceCell.Subject
	}
	return strings.TrimSpace(cls), strings.TrimSpace(subj)
}

// relatedMakeupRequestIDs는 대강의 원수업과 같은 학급·과목이면서 어느 대강에도 연결되지 않은(LinkedSubstitutionID 없음)
// 승인된 시수확보 보충 신청 ID를 후보로 돌려줍니다. 연결된 보강은 makeup_link.go의 유지·취소 처리 대상이므로 제외합니다.
//
// 후보 판정의 한계(연결 정보가 없는 기존 자료·연결 없이 신청한 보충):
//   - 연결 정보가 없어 "같은 학급·과목"만으로 판정합니다. 실제로는 다른 결손(행사·다른 대강)을
//     보충한 건도 후보에 포함될 수 있어 과하게 거부할 수 있습니다(안전 쪽으로 기움).
//   - 학기 식별자가 없어 날짜 범위로 좁히지 않습니다. 대강 날짜보다 앞선 보충이나 지난 학기 보충도 후보가 됩니다.
//   - 교사는 비교하지 않습니다(보충은 다른 교사가 할 수 있음).
//   - 승인(APPROVED)된 보충만 봅니다. 대기 중(STAGING) 보충은 후보가 아니며, 나중에 승인되면 이중 집계될 수 있습니다.
//   - 교환·대강으로 실제 보충한 경우나 원장 밖에서 처리한 보충은 알 수 없습니다.
func relatedMakeupRequestIDs(sub protocol.TimetableChangeRequest, reqs []protocol.TimetableChangeRequest) []string {
	cls := strings.TrimSpace(sub.SourceCell.ClassName)
	subj := strings.TrimSpace(sub.SourceCell.Subject)
	if cls == "" || subj == "" {
		return nil
	}
	var ids []string
	for _, rq := range reqs {
		if rq.RequestType != "MAKEUP_CLASS" || rq.Status != protocol.StatusApproved || rq.ID == sub.ID || strings.TrimSpace(rq.LinkedSubstitutionID) != "" {
			continue
		}
		if mc, ms := makeupClassAndSubject(rq); mc == cls && ms == subj {
			ids = append(ids, rq.ID)
		}
	}
	return ids
}

// checkCreditRaiseSafeTx는 미인정→인정 사후 변경 전에 보충되었을 가능성이 있는 자료가 있는지 트랜잭션 안에서 확인합니다.
// 자료를 읽지 못하면 안전하게 거부합니다(fail-closed).
func checkCreditRaiseSafeTx(tx *database.TxStore, rq protocol.TimetableChangeRequest) error {
	var reasons []string
	debtID := substitutionDebtID(rq)
	rec, err := database.LoadRecordTx[resolvedDebtRecord](tx, "semester_debt_resolved", debtID)
	switch {
	case err == nil && rec != nil && rec.Resolved:
		reasons = append(reasons, fmt.Sprintf("원장 미보충 항목(%s)이 수동으로 보충완료 표시되어 있음", debtID))
	case err != nil && !errors.Is(err, sql.ErrNoRows):
		return fmt.Errorf("보충완료 표시를 확인하지 못해 시수 인정 변경을 중단합니다: %w", err)
	}
	reqs, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return fmt.Errorf("관련 보충 신청을 확인하지 못해 시수 인정 변경을 중단합니다: %w", err)
	}
	if ids := relatedMakeupRequestIDs(rq, reqs); len(ids) > 0 {
		reasons = append(reasons, fmt.Sprintf("같은 학급(%s)·과목(%s)의 대강 연결 없는 승인된 시수확보 보충 %d건(%s)이 있음",
			rq.SourceCell.ClassName, rq.SourceCell.Subject, len(ids), strings.Join(ids, ", ")))
	}
	if len(reasons) == 0 {
		return nil
	}
	return fmt.Errorf("%w: %s. 이 대강과의 연결 여부를 알 수 없어 인정으로 바꾸면 시수가 이중으로 잡힐 수 있으므로 변경하지 않았습니다(기존 표시와 보충은 그대로 유지)",
		ErrSubstitutionCreditMakeupConflict, strings.Join(reasons, "; "))
}

// defaultCreditDrifted는 일반 기준(DEFAULT)으로 판정된 대강의 현재 기본 정책 결과가 판정 당시와 달라졌는지 판별합니다.
// 학교 설정(타교과 인정)이나 교사 교과가 바뀌면 DEFAULT 건의 인정 여부가 소급해 바뀌므로, 이를 알리기만 하고 바꾸지는 않습니다.
// 판정 근거(CreditDecision)가 없는 기존 자료는 판정 당시 값을 알 수 없어 false입니다.
func defaultCreditDrifted(rq protocol.TimetableChangeRequest, tMap map[string]protocol.Teacher, crossSubjectCredit bool) bool {
	if rq.SameSubjectSub != nil || rq.CreditDecision == nil || rq.CreditDecision.Mode != protocol.SubstitutionCreditDefault {
		return false
	}
	return rq.CreditDecision.DefaultCredited != defaultSubstitutionCredit(rq, tMap, crossSubjectCredit)
}
