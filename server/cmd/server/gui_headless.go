//go:build headless

package main

import (
	"fmt"
	"log"
	"os"

	"kkomi-timetable/pkg/pathutil"
)

// runControlCenterGUI는 리눅스·도커 헤드리스(-tags headless) 빌드에서 GUI 없이 서버를 직접 실행합니다.
func runControlCenterGUI(rt *ServerRuntime) {
	defer func() {
		if r := recover(); r != nil {
			rt.Shutdown()
			writeServerErrorLog("예기치 못한 서버 내부 오류(Panic)가 발생했습니다", fmt.Errorf("%v", r))
			log.Printf("서버 패닉 발생: %v (로그: %s)", r, pathutil.SafeJoin(pathutil.BaseDir(), "server-error.log"))
			os.Exit(1)
		}
	}()
	if err := rt.Start(); err != nil {
		rt.Shutdown()
		log.Printf("[오류] 서버 실행 실패: %v (상세 로그: %s)", err, pathutil.SafeJoin(pathutil.BaseDir(), "server-error.log"))
		os.Exit(1)
	}
}
