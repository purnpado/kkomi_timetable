package ws

import "testing"

// TestAutoUpdateTrackerDeduplicatesLogs는 동일 버전에 대한 반복 로그를 차단하고 버전 변경 시에만 다시 기록하는지 검증합니다.
func TestAutoUpdateTrackerDeduplicatesLogs(t *testing.T) {
	tr := &autoUpdateTracker{}
	if !tr.ShouldLog("github", "v0.2.22") {
		t.Fatal("최초 감지 버전은 로그를 남겨야 합니다")
	}
	if tr.ShouldLog("github", "v0.2.22") {
		t.Fatal("동일 버전 재감지 시 중복 로그를 남기면 안 됩니다")
	}
	if !tr.ShouldLog("github", "v0.2.23") {
		t.Fatal("새 버전으로 바뀌면 다시 로그를 남겨야 합니다")
	}
	if !tr.ShouldAttemptApply("github", "v0.2.23") {
		t.Fatal("최초 자동 적용 시도는 허용되어야 합니다")
	}
	if tr.ShouldAttemptApply("github", "v0.2.23") {
		t.Fatal("동일 버전 중복 자동 적용 시도는 차단되어야 합니다")
	}
}

// TestShouldAutoApplyUpdateEnv는 KKOMI_AUTO_APPLY_UPDATE 환경변수의 기본 꺼짐 및 활성화 동작을 검증합니다.
func TestShouldAutoApplyUpdateEnv(t *testing.T) {
	t.Setenv("KKOMI_AUTO_APPLY_UPDATE", "")
	if ShouldAutoApplyUpdate() {
		t.Fatal("기본값은 꺼짐(false)이어야 합니다")
	}
	t.Setenv("KKOMI_AUTO_APPLY_UPDATE", "1")
	if !ShouldAutoApplyUpdate() {
		t.Fatal("KKOMI_AUTO_APPLY_UPDATE=1일 때 true여야 합니다")
	}
	t.Setenv("KKOMI_AUTO_APPLY_UPDATE", "0")
	if ShouldAutoApplyUpdate() {
		t.Fatal("KKOMI_AUTO_APPLY_UPDATE=0일 때 false여야 합니다")
	}
}
