package timetable

import (
	"fmt"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 원수업 미실시 차감의 안전장치(ledger_source_not_held.go의 evalSourceNotHeld가 사용)
//
//   - 학기 판정(sourceNotHeldTermSkip): 현재 학기 기간이 없고 다른 학기 기간만 있으면 지난·다음 학기 건을 현재 원장에서
//     소급 차감하지 않도록, 다른 학기 기간 안 날짜는 학기 밖, 나머지는 판정 불가(수동 확인)로 둡니다.
//   - 원장 행(sourceNotHeldRowKeys): 원장이 정규 시간표로 만드는 학급·과목 행이 없으면 차감 대상이 아닙니다.
//     원장 반영만이 아니라 미리보기·결손 보충완료 판정·확인 응답도 같은 평가를 써서 판정이 어긋나지 않게 합니다.
//   - 기존 결손(sourceNotHeldDeficitKeys): 같은 날짜·학급·교시·과목에 원장이 미인정 대강(debt-diffsub-*)·미보강 결강
//     (debt-req-*) 결손을 이미 만들었으면 그 결손으로 처리되므로 원수업 미실시로 다시 빼지 않습니다(ledger.go 2단계와 같은 조건).

// otherTermWindow는 현재 학기가 아닌 다른 학기의 기간을 돌려줍니다(없으면 ok=false).
func otherTermWindow(school protocol.SchoolConfig) (string, string, bool) {
	start, end := school.Semester2Start, school.Semester2End
	if school.Semester == 2 {
		start, end = school.Semester1Start, school.Semester1End
	}
	if validProjectionDate(start) && validProjectionDate(end) && start <= end {
		return start, end, true
	}
	return "", "", false
}

// sourceNotHeldTermSkip은 날짜의 학기 판정으로 차감 제외 사유를 돌려줍니다(차감 가능하면 빈 문자열).
// 두 학기 기간이 모두 없으면 기존 원장처럼 날짜로 거르지 않습니다(미확정 기준, 추측하지 않음).
func sourceNotHeldTermSkip(school protocol.SchoolConfig, date string) string {
	if start, end, ok := activeTermWindow(school); ok {
		if date < start || date > end {
			return protocol.SourceNotHeldSkipOutsideTerm
		}
		return ""
	}
	start, end, ok := otherTermWindow(school)
	if !ok {
		return ""
	}
	if date >= start && date <= end {
		return protocol.SourceNotHeldSkipOutsideTerm
	}
	return protocol.SourceNotHeldSkipTermUnknown
}

// sourceNotHeldRowKey는 원장 행 키(학급|과목)입니다. 원장 반영(applySourceNotHeldLedger)과 같이 원수업 칸 값을 다듬어 씁니다.
func sourceNotHeldRowKey(cls, subj string) string {
	return strings.TrimSpace(cls) + "|" + strings.TrimSpace(subj)
}

// sourceNotHeldRowKeys는 원장이 정규 시간표로 만드는 행 키 집합입니다(ledger.go rowAcc와 같이 칸의 값을 그대로 씀).
// 원장 행 조회는 다듬은 값으로 하므로, 앞뒤 공백이 있는 칸 값은 원장에서도 찾지 못하는 것과 같게 원래 값으로 둡니다.
func sourceNotHeldRowKeys(cells []protocol.TimetableCell) map[string]bool {
	keys := make(map[string]bool, len(cells))
	for _, c := range cells {
		keys[c.ClassName+"|"+c.Subject] = true
	}
	return keys
}

// sourceNotHeldDeficitKey는 기존 결손과 비교하는 칸 키(날짜|학급|교시|과목)입니다.
func sourceNotHeldDeficitKey(date, cls string, period int, subj string) string {
	return fmt.Sprintf("%s|%s|%d|%s", strings.TrimSpace(date), strings.TrimSpace(cls), period, strings.TrimSpace(subj))
}

// sourceNotHeldDeficitKeys는 원장 2단계(ledger.go)가 결손을 만드는 승인 대강·결강의 칸 키 집합입니다.
// 반영 보류(원장 제외) 대강은 결손을 만들지 않으므로 빼고, 지난 날짜 확인 필요 보류는 기존 집계를 유지하므로 넣습니다.
func sourceNotHeldDeficitKeys(in sourceNotHeldInputs) map[string]bool {
	keys := map[string]bool{}
	for _, rq := range in.reqs {
		if rq.Status != protocol.StatusApproved || !isSubstitutionType(rq.RequestType) {
			continue
		}
		if h, held := in.holds[rq.ID]; held && overlayHoldExcluded(h) {
			continue
		}
		if rq.PartnerID != "" && effectiveSubstitutionCredit(rq, in.tMap, in.school.CrossSubjectSubCredit) {
			continue // 시수 인정 대강은 결손을 만들지 않음
		}
		date := strings.TrimSpace(rq.TargetDate)
		if date == "" {
			continue
		}
		keys[sourceNotHeldDeficitKey(date, rq.SourceCell.ClassName, rq.SourceCell.Period, rq.SourceCell.Subject)] = true
	}
	return keys
}
