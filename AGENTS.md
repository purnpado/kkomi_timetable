# 꼬미시간 (KkomiTimetable) 에이전트 및 개발 작업 수칙

수업운영 작업 진행: 대강 원장의 학교 설정 조회와 대리 신청 집계, 주차 교환 후보 탐색의 날짜 불일치 처리를 수정했다. 학기별 기준 주수를 지원하며, 대강 건별 시수 인정(`creditMode` DEFAULT·CREDIT·NO_CREDIT, 일반 기준과 다르면 사유 필수)과 사후 변경 이력·열람 권한은 서버/API(`/api/timetable/commit`, `/api/timetable/requests/credit`)와 승인·이력 화면에 연결했다. 타교과 대강 인정 설정 변경은 지난 일반 기준 대강에 조용히 소급되지 않도록, 일반 학교 설정 저장(`/api/timetable/config`)은 영향 건이 있으면 409로 거부하고 `/api/timetable/requests/credit/policy`(GET 영향 미리보기·확인값, POST 건별 PRESERVE·APPLY 선택+사유)로만 바꾼다. 보충완료·관련 보충이 있는 미인정 건은 소급 인정(APPLY)이 거부되며, 선택마다 `POLICY` 이력이 남아 사후 변경으로 되돌릴 수 있으며 설정 화면에서 영향과 선택을 표시한다. 보강(`MAKEUP_CLASS`)은 `linkedSubstitutionId`로 미인정 대강 1건에 연결(같은 학급·과목, 대강당 활성 1건, 신청·승인 시 검증)하며, 그 대강을 인정으로 바꿀 때(사후 변경 `makeupActions`, 정책 APPLY `makeupActions`) 실시 전 연결 보강은 KEEP·CANCEL 필수(없으면 409), 날짜가 지난 승인 보강은 자동 KEEP이다. CANCEL은 `CANCELLED` 상태로 보존·관련 교사 알림, 처리 이력은 `makeupLinkHistory`에 남고 원장은 `extraMakeup{Planned,Done}Hours`로 예정·실시를 구분한다(기존 시수 계산 불변, 인정 변경 화면에서 유지·취소 선택 가능). 연결 없는 같은 학급·과목 승인 보충과 수동 보충완료 표시는 여전히 인정 변경을 거부한다. 보강 시수 산정 등 미확정 기준은 `docs/협업/수업운영-기획.md`를 따른다.

이 문서는 저장소 작업을 이어받는 모든 개발자와 AI 에이전트가 반드시 준수해야 하는 절대 수칙입니다.

보강 안전장치: 빈 교시 보강은 기존 수업과 겹치면 거부한다. 수업 대체형 보강(`MAKEUP_CLASS` + `makeupMode: REPLACE_LESSON`, `makeup_replace*.go`)은 후보 조회·신청·동의·승인 화면과 서버/API를 연결했다: `sourceCell`=서버가 실제 날짜 시간표에서 다시 찾은 원수업, `targetCell`=보강 교사·과목, `partnerId`=내어주는 교사이며, 보강 교사·내어주는 교사 중 신청자가 아닌 교사가 동의 대상이다. 일반 교사는 본인이 보강 교사·내어주는 교사일 때만 신청(아니면 403)하고 보낸 동의 값은 무시된다. 승인 때 원수업이 신청 때와 다르면 409, 여유 시수 자동 계산과 별개로 승인 시 `donorSurplusConfirmed`+`donorSurplusNote` 필수(없으면 409, `donorSurplus`에 기록)다. 내어준 과목 시수 차감은 미확정이라 원장 기존 계산 불변, `donated{Planned,Done}Hours` 참고값만 둔다. 후보 조회 `GET /api/timetable/makeup-replace-candidates`는 계산 가능할 때 예상·기준·여유 시수를 제공하며 불가능하면 수동 확인으로 표시한다. 수동 보충완료와 연결 보강의 중복 집계를 방지한다. 승인 뒤 실제 주차 시간표에 들어가지 못한 승인 보강(원수업 변경·행사 등)은 자료를 보존한 채 원장 추가·예정·실시·내어준 건수·연결 보충에서 빼고 `heldMakeupHours`·`makeupHeldCount`·`heldMakeupIds`로 보류 표시한다(`makeup_guard.go`, 주말 보강은 판정 제외). 일회성 변경 승인이 적용 중인 보강 칸을 덮거나 보강으로 바뀐 원수업 이동이 무시되면 409로 거부한다(영구 변경·행사는 막지 않고 보류 표시). 일반 교사 신청은 요청 ID·등록 시각을 서버가 정하고 모든 신청에서 처리자·처리 시각·반려 사유·예외 확정 값을 비우며, 기존 ID 신청은 409(`request_submit_guard.go`). 보강 승인 알림은 내어준 교사·보강 교사 역할로 표시한다.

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

보강 적용 보류 건은 원장·승인 내역·나이스 입력 도우미에서 미반영으로 구분하며 나이스 복사에서 제외합니다.

보강 후보는 편제 주당 시수와 기준 주수(기본 17주), 학기별 확정 학사일정 및 시간표를 이용해 예상 여유를 표시합니다. 대강·분반 등으로 정확한 계산이 어려우면 수동 확인으로 표시합니다. 기준 주수는 학기별로 설정하며 미설정 시 기존 공통 주수, 그마저 없으면 17주를 사용합니다.

승인 시 최신 자료로 여유를 재검증하며, 자동 계산이 불가능한 경우에는 일과계의 수동 확인을 유지합니다.

승인된 수업 대체 보강은 일과계 전용 재확인 API에서 적용 보류·예상 시수 부족·수동 확인·정상 상태를 조회합니다. 일정 변경 시 자동 취소하지 않습니다. 학기 원장에서 학기별 주수를 설정하고 재확인 목록을 조회할 수 있습니다.

날짜가 지난 보강은 일과계가 사유를 남겨 미실시로 정정하거나 복원할 수 있으며, 서버는 이력과 감사 기록을 보존합니다. 미실시 정정 사유·처리자는 일반 교사 목록과 알림에서 숨기며 원수업의 실제 실시 여부는 확인 필요로 구분합니다. 시간표·원장·나이스 도우미에서 확인 필요 상태를 표시하며, 참고용 나이스 엑셀은 해당 건을 시수 합계에서 제외합니다.
