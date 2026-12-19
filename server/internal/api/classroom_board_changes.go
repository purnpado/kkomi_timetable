package api

import (
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// boardChangeSide는 교실보드 학급 알림에 띄울 승인 변경의 한 칸(날짜·학급·교시·과목 변화)입니다.
type boardChangeSide struct {
	date, className string
	dayOfWeek       int
	period          int
	from, to        string
}

// boardChangeSides는 승인 변경 1건을 교실보드에 띄울 칸 목록으로 바꿉니다.
// 주차 교환(CROSS_WEEK_SWAP)은 두 날짜의 칸을 각각 돌려줘, 한쪽 날짜만 이번 주에 들거나 이미 지난 경우에도
// 이번 주(미래) 쪽 칸이 시간표·통계와 같은 기준(보류 건은 호출 쪽에서 제외)으로 표시되게 합니다.
func boardChangeSides(rq protocol.TimetableChangeRequest) []boardChangeSide {
	if rq.RequestType == "CROSS_WEEK_SWAP" {
		return []boardChangeSide{
			newBoardSide(rq.SourceDate, rq.SourceCell, rq.SourceCell.Subject, rq.TargetCell.Subject),
			newBoardSide(rq.TargetDate, rq.TargetCell, rq.TargetCell.Subject, rq.SourceCell.Subject),
		}
	}
	date := strings.TrimSpace(rq.TargetDate)
	if date == "" {
		date = strings.TrimSpace(rq.SourceDate)
	}
	cls := strings.TrimSpace(rq.SourceCell.ClassName)
	if cls == "" {
		cls = strings.TrimSpace(rq.TargetCell.ClassName)
	}
	period := rq.SourceCell.Period
	if period == 0 {
		period = rq.TargetCell.Period
	}
	to := strings.TrimSpace(rq.TargetCell.Subject)
	if to == "" {
		to = "보강/자습"
	}
	return []boardChangeSide{{date: date, className: cls, dayOfWeek: rq.SourceCell.DayOfWeek, period: period,
		from: strings.TrimSpace(rq.SourceCell.Subject), to: to}}
}

func newBoardSide(date string, cell protocol.TimetableCell, from, to string) boardChangeSide {
	return boardChangeSide{date: strings.TrimSpace(date), className: strings.TrimSpace(cell.ClassName), dayOfWeek: cell.DayOfWeek,
		period: cell.Period, from: strings.TrimSpace(from), to: strings.TrimSpace(to)}
}

// boardChangeTag는 변경 종류별 교실보드 표시 이름입니다.
func boardChangeTag(requestType string) string {
	switch requestType {
	case "SUBSTITUTE", "ABSENCE_SUBSTITUTE":
		return "보강"
	case "SWAP", "TRIANGLE", "QUAD", "CROSS_WEEK_SWAP":
		return "교체"
	}
	return "변경"
}
