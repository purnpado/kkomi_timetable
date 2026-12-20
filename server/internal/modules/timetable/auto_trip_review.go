package timetable

import (
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// ListAutoTripReviews는 원천 행사·공고가 바뀌어 더는 대상이 아닌 승인 출장 대강 확인 목록을 돌려줍니다(일과계 확인용).
// 승인 기록은 자동으로 취소·삭제하지 않으므로 일과계가 이 목록을 보고 명시 취소(auto_trip_cancel.go) 등 필요한 조치를 직접 합니다.
func (s *Service) ListAutoTripReviews() ([]protocol.AutoTripReview, error) {
	list, err := database.LoadCollection[protocol.AutoTripReview](s.store, autoTripReviewCollection)
	if err != nil {
		return nil, err
	}
	slices.SortFunc(list, func(a, b protocol.AutoTripReview) int {
		if c := strings.Compare(a.Origin.Date, b.Origin.Date); c != 0 {
			return c
		}
		return strings.Compare(a.RequestID, b.RequestID)
	})
	return list, nil
}

// ListAutoTripReviewViews는 확인 목록에 화면 경고용 계산 값을 붙여 돌려줍니다(저장하지 않음).
//   - executionState: 오늘 기준 FUTURE·SAME_DAY·PAST(명시 취소 때 필요한 확인값 안내)
//   - replacements: 같은 원천·같은 출장 교사의 다른 날짜 자동 출장 건(대기·승인). 새 날짜 건을 승인해도 옛 날짜 승인 건은
//     자동 취소되지 않으므로, doubleApplied=true면 두 날짜가 모두 원장·주차 시간표에 반영되고 있다는 뜻입니다.
//   - linkedMakeups: 이 대강에 연결된 진행 중 보강(있으면 명시 취소 409)
func (s *Service) ListAutoTripReviewViews(today string) ([]protocol.AutoTripReviewView, error) {
	list, err := s.ListAutoTripReviews()
	if err != nil {
		return nil, err
	}
	reqs, err := s.ListRequests()
	if err != nil {
		return nil, err
	}
	var ctx autoTripSyncCtx
	if err := s.store.WithTx(func(tx *database.TxStore) error {
		var cErr error
		ctx, cErr = loadAutoTripSyncCtxTx(tx)
		return cErr
	}); err != nil {
		return nil, err
	}
	out := make([]protocol.AutoTripReviewView, 0, len(list))
	for _, rv := range list {
		v := protocol.AutoTripReviewView{AutoTripReview: rv, Replacements: []protocol.AutoTripReplacement{}}
		switch d := rv.Origin.Date; {
		case d == today:
			v.ExecutionState = protocol.AutoTripExecSameDay
		case d < today:
			v.ExecutionState = protocol.AutoTripExecPast
		default:
			v.ExecutionState = protocol.AutoTripExecFuture
		}
		for _, r := range reqs {
			if r.ID == rv.RequestID || (r.Status != protocol.StatusStaging && r.Status != protocol.StatusApproved) {
				continue
			}
			o, ok := ctx.resolve.origin(r, "")
			if !ok || o.Kind != rv.Origin.Kind || o.SourceID != rv.Origin.SourceID || o.TeacherID != rv.Origin.TeacherID || o.Date == rv.Origin.Date {
				continue
			}
			if sameWeekday(o.Date, rv.Origin.Date) && o.CellID != rv.Origin.CellID {
				continue // 같은 요일로 옮겼으면 같은 정규 칸만 대응 건으로 봄(요일이 바뀌면 칸이 달라 교사 기준으로 모두 표시)
			}
			v.Replacements = append(v.Replacements, protocol.AutoTripReplacement{RequestID: r.ID, Date: o.Date, CellID: o.CellID, Status: r.Status})
			if r.Status == protocol.StatusApproved {
				v.DoubleApplied = true
			}
		}
		slices.SortFunc(v.Replacements, func(a, b protocol.AutoTripReplacement) int {
			if c := strings.Compare(a.Date, b.Date); c != 0 {
				return c
			}
			return strings.Compare(a.RequestID, b.RequestID)
		})
		for _, mk := range linkedMakeupsOf(rv.RequestID, reqs) {
			if isActiveMakeup(mk) {
				v.LinkedMakeups = append(v.LinkedMakeups, mk.ID)
			}
		}
		out = append(out, v)
	}
	return out, nil
}

func sameWeekday(a, b string) bool {
	da, errA := time.Parse("2006-01-02", a)
	db, errB := time.Parse("2006-01-02", b)
	return errA == nil && errB == nil && da.Weekday() == db.Weekday()
}
