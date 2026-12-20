package timetable

import (
	"sync"
	"time"
)

// 보강 실시·당일 판정 기준 시계
//
// 운영에서는 항상 time.Now를 씁니다. 실제 오늘이 주말이면 당일 보강의 시간표 정합성 검사(평일만 시간표가 있음)가
// 건너뛰어지므로, 테스트에서만 SetClockForTest로 평일 날짜를 주입해 당일 미실시 확인과 정합성 검사를 함께 검증합니다.

var (
	clockMu sync.RWMutex
	clockFn = time.Now
)

// currentTime은 판정 기준 현재 시각입니다(운영: time.Now).
func currentTime() time.Time {
	clockMu.RLock()
	defer clockMu.RUnlock()
	return clockFn()
}

// SetClockForTest는 테스트 전용으로 판정 기준 시계를 바꾸고, 원래대로 되돌리는 함수를 돌려줍니다.
// 운영 코드에서 호출하면 안 됩니다. 병렬 테스트(t.Parallel)와 함께 쓰지 마세요.
func SetClockForTest(fn func() time.Time) (restore func()) {
	clockMu.Lock()
	prev := clockFn
	clockFn = fn
	clockMu.Unlock()
	return func() {
		clockMu.Lock()
		clockFn = prev
		clockMu.Unlock()
	}
}

// TodayDate는 서버 판정 기준 오늘 날짜(YYYY-MM-DD)입니다. API 계층도 취소·재발행과 같은 기준일을 쓰도록 공개합니다(테스트 시계 주입 반영).
func TodayDate() string { return todayDate() }
