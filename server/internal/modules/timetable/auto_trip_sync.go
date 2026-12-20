package timetable

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// 자동 출장 대강 동기화(행사 인솔 출장 EVENT_TRIP·외부 감독 파견 EXTERNAL_TRIP).
//
// 원칙
//   - 원하는 항목은 이벤트 자료가 아니라 트랜잭션 안에서 다시 읽은 현재 행사·공고·시간표로 계산합니다.
//     늦게 도착한 옛 이벤트도 최신 상태로 다시 맞출 뿐 최신 결과를 덮지 않습니다(저장소 잠금으로 직렬화).
//   - 같은 발생분은 ID가 아니라 (원천 종류, 원천 ID, 날짜, 교사, 칸) 키로 판정합니다. 새 건은 출처(autoTripOrigin)를 기록하고,
//     출처가 없는 기존 기록은 예전 ID 형식(접두어 뒤가 정확히 [날짜-]교사-칸)일 때만 같은 원천으로 봅니다
//     (예전 접두어 비교는 반복 행사 evt-X가 evt-X-2의 건까지 지웠음).
//   - 승인·반려 등 처리된 기록은 덮거나 지우지 않습니다. 반려 건은 행사 수정 재발행으로 되살리지 않습니다.
//   - 철회(대기 건 신청 취소)한 발생분은 철회 기록(auto_trip_withdrawals)을 남겨 재발행으로 같은 ID로 되살리지 않고,
//     일과계 재발행(auto_trip_withdraw.go)으로만 새 ID 대기 건을 만듭니다(동의는 새로 받음).
//   - 일과계가 명시 취소(CANCELLED, auto_trip_cancel.go)한 승인 건은 기록으로만 남고 같은 발생분의 대기 건 생성을 막지 않습니다
//     (원천이 다시 그 발생분을 대상으로 하면 새 ID 대기 건).
//   - 승인 대기 건은 동의 기록·ID·등록 시각을 보존한 채 행사 제목 등 자동 생성 값만 갱신합니다.
//   - 대상에서 빠진 승인 대기 건은 지우고, 승인된 건은 그대로 둔 채 확인 기록(auto_trip_reviews)을 남깁니다.

const autoTripReviewCollection = "auto_trip_reviews"

type autoTripSource struct {
	kind, id string
}

func (src autoTripSource) idPrefix() string {
	if src.kind == protocol.AutoTripKindExternalExam {
		return "ext-trip-" + src.id + "-"
	}
	return "evt-trip-" + src.id + "-"
}

func (src autoTripSource) requestType() string {
	if src.kind == protocol.AutoTripKindExternalExam {
		return "EXTERNAL_TRIP"
	}
	return "EVENT_TRIP"
}

func autoTripKey(o protocol.AutoTripOrigin) string {
	return strings.Join([]string{o.Kind, o.SourceID, o.Date, o.TeacherID, o.CellID}, "|")
}

// autoTripItem은 현재 원천 상태로 계산한 출장 대강 1건과, 같은 발생분을 가리키던 예전 ID 후보입니다.
type autoTripItem struct {
	req       protocol.TimetableChangeRequest
	legacyIDs []string
}

// autoTripPlan은 원천 1건의 현재 상태(원하는 항목·원천 존재 여부·제목)입니다.
type autoTripPlan struct {
	src         autoTripSource
	items       map[string]autoTripItem // key → 항목
	sourceAlive bool                    // 원천이 있고 출장 연동 대상인지(아니면 SOURCE_REMOVED)
	title       string
}

func autoTripPrefixedType(r protocol.TimetableChangeRequest) (autoTripSource, string, bool) {
	switch {
	case r.RequestType == "EVENT_TRIP" && strings.HasPrefix(r.ID, "evt-trip-"):
		return autoTripSource{kind: protocol.AutoTripKindSchoolEvent}, r.ID[len("evt-trip-"):], true
	case r.RequestType == "EXTERNAL_TRIP" && strings.HasPrefix(r.ID, "ext-trip-"):
		return autoTripSource{kind: protocol.AutoTripKindExternalExam}, r.ID[len("ext-trip-"):], true
	}
	return autoTripSource{}, "", false
}

// autoTripOriginCandidates는 요청이 자동 출장 대강이면 출처 후보를 돌려줍니다. 출처 기록이 있으면 그것 1건입니다.
// 출처 기록이 없는 기존 건은 예전 ID 형식(evt-trip-{원천}-[{날짜}-]{교사}-{칸}, ext-trip-{원천}-{교사}-{칸})에서
// 교사·칸·날짜를 요청 내용과 대조해 원천 ID를 찾습니다. 교사·칸은 승인 때 원수업 고정으로 바뀌었을 수 있어 신청자·원수업·대상 칸 값을 모두 시도합니다.
// 행사 건에서 남은 부분이 '-{날짜}'로 끝나면 하루 행사(원천 ID 자체가 날짜로 끝남)와 여러 날 행사(ID에 날짜 포함) 두 해석을
// [그대로, 날짜 뗀 것] 순서로 돌려주며, 어느 쪽인지는 autoTripResolver가 현재 행사 기록으로 정합니다.
func autoTripOriginCandidates(r protocol.TimetableChangeRequest) []protocol.AutoTripOrigin {
	if r.AutoTripOrigin != nil {
		if r.AutoTripOrigin.Kind == "" || r.AutoTripOrigin.SourceID == "" {
			return nil
		}
		return []protocol.AutoTripOrigin{*r.AutoTripOrigin}
	}
	src, rest, ok := autoTripPrefixedType(r)
	if !ok {
		return nil
	}
	date := strings.TrimSpace(r.SourceDate)
	for _, tid := range compactIDs(r.RequesterID, r.SourceCell.TeacherID) {
		for _, cell := range compactIDs(r.SourceCell.ID, r.TargetCell.ID) {
			head, found := strings.CutSuffix(rest, "-"+tid+"-"+cell)
			if !found || head == "" {
				continue
			}
			out := []protocol.AutoTripOrigin{{Kind: src.kind, SourceID: head, Date: date, TeacherID: tid, CellID: cell}}
			if src.kind == protocol.AutoTripKindSchoolEvent && date != "" {
				if h, multi := strings.CutSuffix(head, "-"+date); multi && h != "" {
					out = append(out, protocol.AutoTripOrigin{Kind: src.kind, SourceID: h, Date: date, TeacherID: tid, CellID: cell})
				}
			}
			return out
		}
	}
	return nil
}

// syncAutoTripSources는 원천들의 자동 출장 대강을 한 트랜잭션에서 현재 상태에 맞춥니다.
// sources가 nil이고 allKind가 있으면 그 종류로 기록된 모든 원천(일괄 삭제 등 ID를 모를 때)을 맞춥니다.
func (s *Service) syncAutoTripSources(allKind string, sources ...autoTripSource) error {
	return s.store.WithTx(func(tx *database.TxStore) error {
		_, err := syncAutoTripSourcesTx(tx, allKind, sources...)
		return err
	})
}

// syncAutoTripSourcesTx는 syncAutoTripSources의 트랜잭션 본문입니다(재발행 등 다른 처리와 한 트랜잭션으로 묶을 때 사용).
// 처리 뒤 요청 목록을 돌려줍니다.
func syncAutoTripSourcesTx(tx *database.TxStore, allKind string, sources ...autoTripSource) ([]protocol.TimetableChangeRequest, error) {
	existing, err := database.LoadCollectionTx[protocol.TimetableChangeRequest](tx, "timetable_requests")
	if err != nil {
		return nil, err
	}
	ctx, err := loadAutoTripSyncCtxTx(tx)
	if err != nil {
		return nil, err
	}
	if allKind != "" {
		seen := map[string]bool{}
		for _, src := range sources {
			seen[src.id] = true
		}
		for _, r := range existing {
			if o, ok := ctx.resolve.origin(r, ""); ok && o.Kind == allKind && !seen[o.SourceID] {
				seen[o.SourceID] = true
				sources = append(sources, autoTripSource{kind: allKind, id: o.SourceID})
			}
		}
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	for _, src := range sources {
		plan, pErr := buildAutoTripPlanTx(tx, src, now)
		if pErr != nil {
			return nil, pErr
		}
		if existing, err = applyAutoTripPlanTx(tx, existing, plan, ctx, now); err != nil {
			return nil, err
		}
	}
	return existing, nil
}

// buildAutoTripPlanTx는 트랜잭션 안에서 원천·시간표·교사 자료를 다시 읽어 원하는 항목을 계산합니다.
func buildAutoTripPlanTx(tx *database.TxStore, src autoTripSource, now string) (autoTripPlan, error) {
	plan := autoTripPlan{src: src, items: map[string]autoTripItem{}}
	type target struct {
		date    string
		teacher []string
		periods [2]int
	}
	var targets []target
	multiDay := false
	var reason string
	switch src.kind {
	case protocol.AutoTripKindSchoolEvent:
		ev, err := database.LoadRecordTx[protocol.SchoolEvent](tx, "school_events", src.id)
		if err != nil || ev == nil || ev.Status != protocol.StatusApproved || ev.LinkType != protocol.EventLinkTeacherTrip {
			if ev != nil {
				plan.title = ev.Title
			}
			return plan, nil
		}
		plan.sourceAlive, plan.title = true, ev.Title
		dates := protocol.EventDates(*ev)
		multiDay = len(dates) > 1
		for _, d := range dates {
			targets = append(targets, target{date: d, teacher: ev.LeadTeachers, periods: [2]int{ev.StartPeriod, ev.EndPeriod}})
		}
		reason = fmt.Sprintf("[행사 자동이관] %s 인솔 출장", ev.Title)
	case protocol.AutoTripKindExternalExam:
		n, err := database.LoadRecordTx[protocol.ExternalExamNotice](tx, "external_exams", src.id)
		if err != nil || n == nil || !n.IsConfirmed {
			if n != nil {
				plan.title = n.Title
			}
			return plan, nil
		}
		plan.sourceAlive, plan.title = true, n.Title
		targets = append(targets, target{date: n.ExamDate, teacher: n.ConfirmedIDs})
		reason = fmt.Sprintf("[외부감독 자동이관] %s 파견 출장", n.Title)
	default:
		return plan, fmt.Errorf("알 수 없는 자동 출장 원천 종류: %s", src.kind)
	}
	cells, err := database.LoadCollectionTx[protocol.TimetableCell](tx, "timetable_cells")
	if err != nil {
		return plan, err
	}
	teachers, err := database.LoadCollectionTx[protocol.Teacher](tx, "teachers")
	if err != nil {
		return plan, err
	}
	names := make(map[string]string, len(teachers))
	for _, t := range teachers {
		names[t.ID] = t.Name
	}
	for _, tg := range targets {
		parsed, pErr := time.Parse("2006-01-02", tg.date)
		if pErr != nil {
			continue
		}
		wd := int(parsed.Weekday())
		if wd < 1 || wd > 5 {
			continue
		}
		for _, tid := range tg.teacher {
			for _, c := range cells {
				if c.DayOfWeek != wd || !slices.Contains(protocol.AllCellTeachers(c), tid) {
					continue
				}
				if tg.periods[0] != 0 && (c.Period < tg.periods[0] || c.Period > tg.periods[1]) {
					continue
				}
				origin := protocol.AutoTripOrigin{Kind: src.kind, SourceID: src.id, Date: tg.date, TeacherID: tid, CellID: c.ID}
				pre := src.idPrefix()
				// 예전 ID: 외부 감독·하루 행사는 날짜 없이, 여러 날 행사는 날짜 포함. 새 ID는 항상 날짜를 넣어 날짜가 바뀌면 다른 건이 됨
				legacy := pre + tid + "-" + c.ID
				if multiDay {
					legacy = pre + tg.date + "-" + tid + "-" + c.ID
				}
				plan.items[autoTripKey(origin)] = autoTripItem{
					legacyIDs: compactIDs(legacy, pre+tid+"-"+c.ID, pre+tg.date+"-"+tid+"-"+c.ID),
					req: protocol.TimetableChangeRequest{
						ID: pre + tg.date + "-" + tid + "-" + c.ID, RequestType: src.requestType(), Scope: "DATE_ONLY",
						SourceDate: tg.date, TargetDate: tg.date, RequesterID: tid, RequesterName: names[tid],
						PartnerName: "보강교사 미배정", SourceCell: c, TargetCell: c, Reason: reason,
						Status: protocol.StatusStaging, CreatedAt: now, AutoTripOrigin: &origin,
					},
				}
			}
		}
	}
	return plan, nil
}

// applyAutoTripPlanTx는 계획에 맞춰 대기 건을 만들거나 갱신·삭제하고, 대상에서 빠진 승인 건의 확인 기록을 남깁니다.
// existing은 같은 트랜잭션에서 읽은 요청 목록이며, 이 함수가 바꾼 내용을 반영한 목록을 돌려줍니다(같은 호출의 다음 원천 처리용).
func applyAutoTripPlanTx(tx *database.TxStore, existing []protocol.TimetableChangeRequest, plan autoTripPlan, ctx autoTripSyncCtx, now string) ([]protocol.TimetableChangeRequest, error) {
	byID := make(map[string]int, len(existing))
	owned := map[string][]int{} // key → existing 색인
	for i, r := range existing {
		byID[r.ID] = i
		if o, ok := ctx.resolve.origin(r, plan.src.id); ok && o.Kind == plan.src.kind && o.SourceID == plan.src.id {
			owned[autoTripKey(o)] = append(owned[autoTripKey(o)], i)
		}
	}
	// 예전 하루 행사 ID(날짜 없음)는 내용의 날짜가 같을 때만 같은 발생분으로 봅니다(날짜 변경 시 새 날짜 건 누락 방지)
	for key, it := range plan.items {
		for _, lid := range it.legacyIDs {
			i, ok := byID[lid]
			if !ok || existing[i].AutoTripOrigin != nil || existing[i].SourceDate != it.req.SourceDate ||
				existing[i].RequestType != it.req.RequestType || slices.Contains(owned[key], i) {
				continue
			}
			for k, idx := range owned { // 내용 대조로 다른 키에 묶였으면 옮김
				owned[k] = slices.DeleteFunc(idx, func(v int) bool { return v == i })
			}
			owned[key] = append(owned[key], i)
		}
	}
	deleted := map[int]bool{}
	del := func(i int) error {
		deleted[i] = true
		return tx.DeleteRecord("timetable_requests", existing[i].ID)
	}
	keys := make([]string, 0, len(owned)+len(plan.items))
	for k := range owned {
		keys = append(keys, k)
	}
	for k := range plan.items {
		if _, ok := owned[k]; !ok {
			keys = append(keys, k)
		}
	}
	slices.Sort(keys) // 처리 순서 고정(재현 가능한 동작)
	for _, key := range keys {
		idx := slices.Clone(owned[key])
		slices.SortFunc(idx, func(a, b int) int { return strings.Compare(existing[a].ID, existing[b].ID) })
		var staging, processed, rejected []int
		for _, i := range idx {
			switch existing[i].Status {
			case protocol.StatusStaging:
				staging = append(staging, i)
			case protocol.StatusRejected:
				rejected = append(rejected, i)
			case protocol.StatusCancelled: // 일과계 명시 취소 기록: 보존만 하고 판정에서 뺌(새 대기 건 생성을 막지 않음)
			default:
				processed = append(processed, i)
			}
		}
		it, want := plan.items[key]
		if !want {
			for _, i := range staging {
				if err := del(i); err != nil {
					return nil, err
				}
			}
			for _, i := range processed {
				if existing[i].Status == protocol.StatusApproved {
					if err := upsertAutoTripReviewTx(tx, existing[i], plan, ctx, now); err != nil {
						return nil, err
					}
				}
			}
			continue
		}
		for _, i := range processed { // 다시 대상이 된 승인 건은 확인 기록 해제
			if err := tx.DeleteRecord(autoTripReviewCollection, existing[i].ID); err != nil {
				return nil, err
			}
		}
		switch {
		case len(processed) > 0: // 이미 처리된 같은 발생분이 있으면 중복 대기 건을 만들지 않음
			for _, i := range staging {
				if err := del(i); err != nil {
					return nil, err
				}
			}
		case len(staging) > 0: // 대기 건 1건만 남기고 자동 생성 값만 갱신(동의·ID·등록 시각 보존)
			for _, i := range staging[1:] {
				if err := del(i); err != nil {
					return nil, err
				}
			}
			cur := existing[staging[0]]
			upd := cur
			upd.RequestType, upd.Scope = it.req.RequestType, it.req.Scope
			upd.SourceDate, upd.TargetDate = it.req.SourceDate, it.req.TargetDate
			upd.RequesterID, upd.RequesterName = it.req.RequesterID, it.req.RequesterName
			upd.SourceCell, upd.TargetCell, upd.Reason = it.req.SourceCell, it.req.TargetCell, it.req.Reason
			upd.AutoTripOrigin = it.req.AutoTripOrigin
			if !reflect.DeepEqual(cur, upd) {
				if err := tx.SaveRecord("timetable_requests", upd.ID, upd); err != nil {
					return nil, err
				}
				existing[staging[0]] = upd
			}
		case len(rejected) > 0: // 반려된 발생분은 되살리지 않음(일과계 결정 보존)
		case ctx.withdrawn[key]: // 철회한 발생분은 재발행으로 되살리지 않음(일과계 재발행으로만 새 ID)
		default:
			req := it.req
			taken := func(id string) bool { _, t := byID[id]; return t || ctx.usedIDs[id] }
			if taken(req.ID) { // 다른 발생분·철회·취소 기록이 같은 ID를 썼으면 덮거나 다시 쓰지 않고 새 ID
				for n := 2; ; n++ {
					cand := fmt.Sprintf("%s-v%d", it.req.ID, n)
					if !taken(cand) {
						req.ID = cand
						break
					}
				}
			}
			if err := tx.SaveRecord("timetable_requests", req.ID, req); err != nil {
				return nil, err
			}
			byID[req.ID] = len(existing)
			existing = append(existing, req)
		}
	}
	out := existing[:0:0]
	for i, r := range existing {
		if !deleted[i] {
			out = append(out, r)
		}
	}
	return out, nil
}

// upsertAutoTripReviewTx는 대상에서 빠진 승인 건의 확인 기록을 남깁니다(처음 감지 시각 유지, 승인 기록은 바꾸지 않음).
func upsertAutoTripReviewTx(tx *database.TxStore, r protocol.TimetableChangeRequest, plan autoTripPlan, ctx autoTripSyncCtx, now string) error {
	o, _ := ctx.resolve.origin(r, plan.src.id)
	reason := protocol.AutoTripReviewNotTarget
	if !plan.sourceAlive {
		reason = protocol.AutoTripReviewSourceRemoved
	}
	rv := protocol.AutoTripReview{RequestID: r.ID, Origin: o, Reason: reason, SourceTitle: plan.title, RequestStatus: r.Status, DetectedAt: now}
	if prev, err := database.LoadRecordTx[protocol.AutoTripReview](tx, autoTripReviewCollection, r.ID); err == nil && prev != nil {
		rv.DetectedAt = prev.DetectedAt
		if reflect.DeepEqual(*prev, rv) {
			return nil
		}
	}
	return tx.SaveRecord(autoTripReviewCollection, r.ID, rv)
}
