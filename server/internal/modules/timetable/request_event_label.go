package timetable

import (
	"fmt"
	"strings"

	"kkomi-timetable/pkg/protocol"
)

// 실시간 알림(신청·동의·취소·반려·예외 확정)에 쓰는 수업 칸 표시
//
//   - 대강·교환 등 일반 신청은 예전처럼 원수업 칸(SourceCell)의 학급·교시를 표시합니다(문구 불변).
//   - 보강(MAKEUP_CLASS: 빈 교시·수업 대체·일정 재편성)은 보강이 실제로 들어가는 칸(TargetCell)의
//     날짜·학급·교시·과목을 표시합니다. 빈 교시 보강은 SourceCell이 비어 있어 예전에는 '반 0교시'로 나왔습니다.
//   - 알림 문구에는 기존 알림과 같은 정보(날짜·학급·교시·과목·신청 사유)만 넣고 새 개인정보를 더하지 않습니다.

// requestSlotLabel은 알림에 쓸 "학급반 N교시"를 돌려줍니다.
func requestSlotLabel(rq protocol.TimetableChangeRequest) string {
	if isMakeupRequest(rq) {
		cls, _ := makeupClassAndSubject(rq)
		return fmt.Sprintf("%s반 %d교시", cls, rq.TargetCell.Period)
	}
	return fmt.Sprintf("%s반 %d교시", rq.SourceCell.ClassName, rq.SourceCell.Period)
}

// requestSubjectLabel은 알림에 쓸 과목 표시를 돌려줍니다(수업 대체 보강은 "원과목→보강과목").
func requestSubjectLabel(rq protocol.TimetableChangeRequest) string {
	if !isMakeupRequest(rq) {
		return rq.SourceCell.Subject
	}
	_, subj := makeupClassAndSubject(rq)
	if IsMakeupReplaceRequest(rq) {
		if src := strings.TrimSpace(rq.SourceCell.Subject); src != "" && src != subj {
			return src + "→" + subj
		}
	}
	return subj
}

// makeupKindLabel은 보강 방식 이름을 돌려줍니다(재편성은 기존 보강 날짜·교시를 덧붙임).
func makeupKindLabel(rq protocol.TimetableChangeRequest) string {
	kind := "빈 교시 보강"
	if IsMakeupReplaceRequest(rq) {
		kind = "수업 대체 보강"
	}
	if !isRescheduleRequest(rq) {
		return kind
	}
	if rec := rq.RescheduleRecord; rec != nil && strings.TrimSpace(rec.OriginalDate) != "" {
		return fmt.Sprintf("보강 일정 재편성 · %s · 기존 %s %d교시", kind, rec.OriginalDate, rec.OriginalTargetCell.Period)
	}
	return "보강 일정 재편성 · " + kind
}

// requestSubmittedMessage는 '승인 대기 등록' 알림 본문을 만듭니다.
func requestSubmittedMessage(rq protocol.TimetableChangeRequest) string {
	if !isMakeupRequest(rq) {
		return fmt.Sprintf("%s %s (%s)", rq.TargetDate, requestSlotLabel(rq), rq.Reason)
	}
	msg := fmt.Sprintf("%s %s %s [%s]", rq.TargetDate, requestSlotLabel(rq), requestSubjectLabel(rq), makeupKindLabel(rq))
	if r := strings.TrimSpace(rq.Reason); r != "" {
		msg += fmt.Sprintf(" (%s)", r)
	}
	return msg
}
