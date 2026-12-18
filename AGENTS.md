# 꼬미시간 (KkomiTimetable) 에이전트 및 개발 작업 수칙

수업운영 작업 진행: 대강 원장의 학교 설정 조회와 대리 신청 집계, 주차 교환 후보 탐색의 날짜 불일치 처리를 수정했다. 학기 원장 설정에는 별도 학기 식별자가 없어 기간 적용 설계를 확인해야 하며, 보강 시수 산정 등 미확정 기준은 `docs/협업/수업운영-기획.md`를 따른다.

이 문서는 저장소 작업을 이어받는 모든 개발자와 AI 에이전트가 반드시 준수해야 하는 절대 수칙입니다.

## 1. 핵심 개발 원칙 (추측 구현 절대 금지)
* **선(先) 로컬 테스트 후(後) 빌드:** 기능을 추측으로 작성하고 끝내지 않습니다. 코드 변경 후에는 반드시 로컬에서 `go vet ./...`, `go test -v ./...`(실제 포터블 MariaDB 기반 단위 + API/WebSocket E2E 테스트), 프론트엔드 `npm run lint` 및 `npm run build`를 실제로 실행해 통과한 뒤에만 `./scripts/build_all.sh`로 `bin/` 빌드를 생성합니다.
* **단일 DB 엔진(포터블 MariaDB):** SQLite 폴백을 사용하지 않으며, macOS(`bin/darwin/runtime/mariadb`)와 Windows(`bin/windows/runtime/mariadb`) 모두 무설치 포터블 MariaDB(`127.0.0.1:13306`, AES-256 암호화)로만 구동합니다.
* **릴리즈 이원화 원칙 (Gitea 프리뷰 우선 → GitHub 안정판):** 현재 최신 버전은 **`v0.2.28` 정식**입니다. (단일 버전 원본은 저장소 최상단 `VERSION` 파일이며, 변경 시 `./scripts/sync_version.sh`와 `TestVersionConsistency`로 일관성을 검증합니다.) 평소 개발·검증·현장 수정본은 **Gitea(`origin`) 프리뷰(`prerelease`, 예: `v0.2.29-rc.N`)로 먼저 배포**해 테스트하고, **GitHub(`github`) 정식 릴리즈 및 태그 푸시는 충분히 안정화된 뒤 사용자가 명시적으로 지시했을 때만 수행**합니다. (자동 업데이트 채널은 관리자 화면에서 **Gitea 프리뷰 ↔ GitHub 정식 채널**로 원클릭 전환 가능)

## 2. 5대 절대 개발 수칙
1. **100% 한국어 소통 및 기록:** 대화, 코드 주석, 문서, Git 커밋 메시지는 반드시 한국어로 작성합니다.
2. **경로 독립성 (`os.Executable()`):** `cwd`에 의존하지 않고 [paths.go](pkg/pathutil/paths.go)의 `os.Executable()` 기반 절대 경로와 UTF-8 NFC 결합을 사용해 한글 폴더명·공백 경로·바로가기 실행 시에도 안전하게 작동합니다.
3. **크로스 컴파일 (macOS 개발 · Windows 릴리즈):** 로컬 검증 후 `bin/darwin/`(macOS `.app`)과 `bin/windows/`(Windows `꼬미시간서버.exe`, `꼬미시간.exe`)를 함께 빌드하며, 릴리즈는 Windows 타겟만 배포합니다.
4. **Git 및 보안 최우선:** `.env`, `gitea_token.txt`, `update_config.json`, `*.db`, `*.sqlite`, `*.key`, `data/`, `backups/`, `runtime/mariadb/data/` 등 민감 파일은 `.gitignore`로 원천 차단합니다.
5. **파일당 500줄 이하 & 문서 최신화:** 모든 소스 파일(`.go`, `.jsx`, `.js`, `.css`)은 500줄 이하를 유지하며(`TestSourceFileLineLimit500` 자동 검증), 작업마다 `README.md`와 이 문서를 최신 상태로 유지합니다.
