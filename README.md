# 🐾 꼬미시간 (KkomiTimetable)

**중·고등학교 학사 시간표, 내·외부 시험감독 및 주중·월중 행사 통합 관리 솔루션**

* **원본 저장소 (Gitea):** `https://gitea.gguk.link/purnpadosori/kkomi_timetable.git`
* **공개 릴리즈 · 자동 업데이트 저장소 (GitHub):** `https://github.com/purnpado/kkomi_timetable.git`

> 본 프로젝트는 교사용 업무망(LAN) 폐쇄 환경에서 **무설치 포터블(Portable)**로 즉시 동작하도록 설계된 서버-클라이언트 데스크톱 통합 업무 솔루션입니다.

---

## 1. 배포 및 실행 파일명 규칙

* **Windows 릴리즈 전용 (`dist/release/`):**
  * **메인 서버:** `꼬미시간서버.exe` (교무실 공용 PC 1대에 배치. Wails v3 GUI 컨트롤 센터 및 시스템 트레이 상주로 LAN 주소 복사·초기화 진행률·즉시 백업·로그 뷰어를 제공하며 `--headless` 콘솔 모드도 지원)
  * **교사 클라이언트:** `꼬미시간.exe` (교사 개인 PC에 배치, Wails v3 GUI, 트레이 상주, 260px 사이드 도킹 위젯, 마스터/담당자용 학년별·학급별 기초 시간표 작성 및 교사 관리 지원)
  * **통합 포터블 배포판:** `꼬미시간_v0.2.29-rc.2_windows_portable.zip` (영문 호환본 `kkomi-timetable_v0.2.29-rc.2.zip`)

* **macOS 개발/검증 빌드 (`bin/darwin/`):**
  * `꼬미시간서버`, `꼬미시간서버.app`, `꼬미시간`, `꼬미시간.app` (Apple `codesign` 호환을 위해 `.app/Contents/MacOS/` 내부 실행 파일은 `kkomi-timetable-server`, `kkomi-timetable` 영문 식별자 사용)

> **운영 원칙 (선 테스트 후 빌드 · Gitea 프리뷰 우선 → 안정화 후 GitHub 정식 릴리즈):**
> 1. **추측 구현 금지 ([AGENTS.md](AGENTS.md)):** 모든 변경은 로컬에서 `go vet ./...`, `go test -v ./...`(단위 + API/WebSocket E2E) 및 프론트엔드 `npm run lint` · `npm run build`로 실제 검증을 통과한 뒤에만 `bin/` 및 릴리즈 빌드를 실행합니다.
> 2. **이원화 릴리즈 · 전환형 자동 업데이트 (`Gitea 프리뷰 기본` ↔ `GitHub 정식`):** 수정·검증 배포본은 **Gitea(`purnpadosori/kkomi_timetable`)** 프리뷰(`prerelease`, `scripts/release_gitea_preview.sh`)로 우선 배포하며, 프로그램 내 자동 업데이트도 Gitea 프리뷰를 기본 감지(`SHA256SUMS.txt` 검증 포함)합니다. 충분히 안정화되면 관리자 화면에서 클릭 한 번으로 **GitHub Releases(`purnpado/kkomi_timetable`)** 정식 채널로 전환할 수 있습니다.

---

## 2. 5대 절대 개발 수칙 (영구 보존 맥락)

작업 공간이 유실되어 저장소를 다시 Clone 하더라도 아래 5대 수칙을 즉시 이어받아 개발합니다.

1. **100% 한국어 소통 및 문서화:** 모든 대화, 주석, 문서, Git 커밋 메시지는 반드시 한국어로 작성합니다.
2. **절대 경로 독립성 (`os.Executable()`):** 프로그램이 상대경로나 바로가기로 실행되더라도 DB·백업·템플릿 경로를 잃어버리지 않도록 `cwd` 대신 `pkg/pathutil/paths.go`의 `os.Executable()` 기준 절대 경로(`ExecutableDir()`, `BaseDir()`)를 사용합니다. 또한 `golang.org/x/text/unicode/norm` NFC 정규화로 한글 폴더명·공백 경로에서도 안전합니다.
3. **크로스 컴파일 (macOS 개발 · Windows 릴리즈):** 개발 및 테스트는 macOS에서 진행하고 빌드는 macOS와 Windows 둘 다 수행하며, 최종 릴리즈는 Windows x86_64(`.exe`) 타겟(`CGO_ENABLED=0 GOOS=windows GOARCH=amd64`)으로 생성합니다.
4. **형상 관리(Git) 및 보안 최우선:** `.gitignore`를 통해 `*.db`, `*.sqlite`, `*.key`, `.env`, `data/`, `backups/`, `updates/`, `runtime/mariadb/data/` 등 민감 파일 유출을 원천 차단합니다.
5. **파일당 500줄 이하 & 문서 최신화:** 모든 소스 파일(`.go`, `.jsx`, `.js`, `.css`)은 **500줄 이하** 원칙을 엄격히 준수하며(`TestSourceFileLineLimit500`으로 자동 검증), 작업 후 이 `README.md`를 최신 상태로 유지합니다.

---

## 3. 핵심 아키텍처 및 도메인 기능

### 3.1. 포터블 MariaDB(TDE) 단일 DB 및 이벤트 기반 아키텍처 (EDA)
* **무설치 포터블 MariaDB(`mariadbd` / `mariadbd.exe` + AES-256 암호화):** macOS(`bin/darwin/runtime/mariadb/`) 및 Windows(`bin/windows/runtime/mariadb/`) 모두 포터블 MariaDB 바이너리가 번들되어 `127.0.0.1:13306` 로컬 루프백 전용으로 자동 초기화·기동·종료 제어됩니다. (행 단위 잠금 Row-level Locking 및 UTF8MB4 완벽 지원)
* **중앙 도메인 이벤트 버스 (`server/internal/eventbus`):** `TimetableApproved`, `TimetableCellsUpdated`, `TeacherConstraintUpdated`, `ExamUnsealed`, `ExternalExamConfirmed`, `SchoolEventPublished`, `BellScheduleChanged` 이벤트를 발행하여 모듈 간 느슨한 결합(Zero-Coupling)과 WebSocket 실시간 브로드캐스트를 구현합니다.

### 3.2. 주요 업무 모듈
1. **업무분장 기반 6종 RBAC 권한 분리 (`server/internal/modules/auth`):**
   * `최고관리자(MASTER)`, `시간표 담당(TIMETABLE_ADMIN)`, `교내감독 담당(INTERNAL_EXAM_ADMIN)`, `외부감독 담당(EXTERNAL_EXAM_ADMIN)`, `행사 담당(EVENT_ADMIN)`, `일반 교사(TEACHER)`. 1인 다중 겸임 및 학년도 업무분장 인계(승계) 지원.
   * 서버 최초 기동·초기화용 기본 `admin`(`최고관리자`) 계정은 수업 및 내·외부 시험감독 자동 배정에서 제외되며 삭제·권한해제로부터 보호됩니다. 실제 담당교사에게도 `최고관리자` 권한을 부여·겸임·인계할 수 있습니다.
2. **시수표·교과교실제 기반 정규·일일 시간표 & 대기열(STAGING) → 최종 선택(Commit) (`timetable`):**
   * **학교 기본사항·요일별 기준시수·교사별 시수표 매트릭스(`curriculum.go`):** 1~3학년 학급수(가상반 포함), 요일별 기준 시수, 교사별·학급별 주당 배당 시수 일치성 검사(`일치/부족/초과`), 동시수업·연속수업·교과교실(특별실) 동시간대 중복 차단 기반 자동 시간표 편성.
   * **엑셀(`.xlsx`) · 인쇄 일괄 입출력(`xlsx_io.go`, `xlsx_dept_template.go`, `xlsx_dept_print.go`):** 교사 명렬표(`겸임과목` 포함) 및 컴시간 표준 형식 교사별 시수표 입출력, 학기 초 백지 상태에서도 과목별 시트(`00_작성안내`, `국어과`, `수학과`...) + 검증 수식(`=SUM`) + 기준시수 + 서명란이 채워진 교과협의회 배포용 엑셀·A4 가로 인쇄양식 출력, 다중 시트 업로드, `동일 과목 기존 배정 교체` 및 일반 교사 엑셀 제출 연동 지원.
   * **다주간(이번 주 · 다음 주 · 다다음 주) 시간표 & 주중 미출근 일괄 대책 (`multiweek.go`):** 정규 기본 시간표를 건드리지 않고 특정 일자/주차에만 적용되는 `CROSS_WEEK_SWAP`(주차 간 맞교환) 및 `DATE_ONLY` 일일 보강 오버레이를 지원하며, 주중 갑작스러운 병가·경조사·출장 시 다음주·다다음주 교환 후보와 당일 공강 교사 대타(동일교과·담임·누적횟수 순)를 자동 추천해 일괄 신청/확정할 수 있습니다.
   * **다단계 연쇄 교환 · 공강/기피 제약 · A/B/C 시나리오 & 20단계 Undo/Redo:** 60fps HTML5 Canvas(HiDPI, 주차별 날짜 헤더, 변동 배지, 드래그 고스트, 🟢 이동/맞교환 · 🟡 삼각(3단계)/사각(4단계) 순환 연쇄교환 1~4단계 상세 과정 시각화 · 🔴 충돌사유 신호등, PNG 클립보드 복사)와 교사별 고정 공강/기피 교시 제약(`constraints.go` · 부장회의·교과협의회 일괄 등록 포함), A/B/C안 품질 비교·채택(`scenarios.go`), 20단계 실행취소·다시실행(`history.go` · `Ctrl+Z`/`Ctrl+Y`) 및 교과교실/특별실별 주간 시간표 조회를 지원합니다.
   * 일반 교사 신청은 `STAGING`에 머물고, 시간표 담당교사가 Radix Dialog 전/후 비교 모달에서 **`[최종 선택(서버 반영)]`**을 눌러야만 마스터 DB에 반영됩니다. 나이스(NEIS) 입력 순서 정렬 및 과목코드 원클릭 복사 지원.
   * **동명이인 구분 간편 로그인(`LoginView.jsx`):** 서버의 교사/과목 디렉토리를 연동해 `담당과목 선택 → 교사 선택 → 비밀번호` 또는 `과목·성명·비밀번호` 직접 입력으로 동명이인을 정확히 구분하여 로그인합니다.
3. **교내 지필고사 시험감독 배정 & 보안 봉인 (`internal_exam`):**
   * **담임교사 자기 반 감독 원천 제외** (상피제에 따른 교사 자녀 학년 배제는 제외).
   * **담당 과목 시험 교시 처리:** 해당 교시 시험 과목 교사는 고사장(정·부감독)에서 100% 배제하고, 기본 설정(`CORRIDOR_FIRST`)으로 **해당 학년 층 복도감독으로 최우선 배치**합니다. (`평가본부 대기` 선택 가능)
   * 과목·교시별 **1인 단독(정감독) / 2인 정·부감독** 선택, **학부모 명예감독 On/Off** 및 **고교선택과목 분반 · 교과교실(특별실) · 선택적 별도고사실(독감·감염병 — 없을 시 미개설, 개설 시 일반교사 1인 순환감독)** 편성 지원.
   * **1년 전교원 감독 시수 균등 배정 · 다중일(3~5일) 통합 편성 & 연강 방지 (`assigner.go`, `fairness.go`, `multiday.go`):** 특수반 등 지정 제외 교원은 원천 분리하고(별도고사실은 일반 교사 순환 배정으로 연간 시수 합산), 3~5일 연속 지필고사 기간 통합 배정·동일 일자 연강(연속 교시) 감독 방지·1일 최대 감독 상한·일자별 순회/부재 필터링과 함께 연간 총 횟수 편차 및 정감독 횟수 편차가 0~1회 이내가 되도록 평탄화합니다.
   * **사전 봉인 & 일자별·일괄 공개 (`UnsealExamDate`):** 봉인(`IsSealed`) 중에는 서버 API 및 `.hwpx`/`.xlsx` 출력 시 고사장을 `🔒 당일 08:20 공개`로 마스킹하여 패킷 감청까지 차단하며, `08:20` 스케줄러 또는 담당교사의 일자별·전체 발표 클릭 시 해당 일자 고사장을 즉시 공개합니다. 당일 아침 결원 시 연강·일일상한 회피·비담임·공강 교사 원클릭 긴급 대타 추천을 제공합니다.
4. **외부 시험감독 지원 및 다단계 차출 조합기 (`external_exam`):**
   * **계좌번호·은행명·수당 정산 기능 전면 제거** (금융정보 노출 걱정 없는 원클릭 지원).
   * 학교마다 다른 인사내규에 대응하는 **다단계 차출 우선순위 조합기**: 1순위(`자발적 지원자`) 고정 후, `방식 A(혼합형)`, `방식 B(순번/쿨타임형)`, `방식 C(최근 전입자 우선형)` 및 `직접 순서 조합(전입일·마지막 파견일·누적횟수·비담임·비부장)` 지원. 면제 대상자(임산부/수험생 자녀/원로교사) 후순위 제외 및 투명한 산정 근거 배지 표시.
   * 평일 시험 파견 확정 시 시간표 담당교사 결보강 대기열(`STAGING`)로 자동 이관됩니다.
5. **주중·월중 행사 취합 · 월별/학기별 통합 정산 & 다중 출력 (`event_calendar`, `stats`, `exporter`):**
   * `[단순안내]`, `[학년/전교 수업블록]`, `[특정교사 출장/결보강]`, `[시종시간 변경]` 4종 속성 연동.
   * 월별·1학기·2학기·학년도·직접지정 기간별 결보강/수업교환/내외부 시험감독/행사 실적을 교원별로 집계하고(`stats/service.go`), 국가표준 한글(`.hwpx` 통합 정산 보고서·결보강 확인서·시험감독 배정표), 엑셀(`.xlsx` `excelize/v2` 4시트 통합 정산표·2시트 감독 시수표), B4/A3 고대비 흑백 현황판 출력(`settlement_exporter.go`)을 지원합니다.
6. **현장 밀착형 UI/UX & 깨끗한 초기 기동 (`client/frontend`, `database/reset.go`):**
   * 시종시간표 연동 **수업 중 방해 금지 모드**(쉬는 시간 일괄 브리핑 큐), `Ctrl+K` 커맨드 팔레트, 우측 **260px 사이드 도킹 위젯**, 무중단 원격 자가 업데이트(`Self-Replace`).
   * **Radix UI 7종 통합 및 디자인 마감:** `Dialog`, `Toast`, `Tabs`, `ContextMenu`(기초 시간표 우클릭 잠금·공강 지정), `AlertDialog`(초기화·복원·삭제 안전 확인), `Tooltip`(단축키 안내), `DropdownMenu`(문서 출력 메뉴)와 `prefers-reduced-motion` 접근성 지원.
   * **깨끗한 실학교 초기 기동 (`EnsureCleanInit`):** 기본 실행 시 시연용 가짜 데이터 없이 `admin` 최고관리자 계정과 기본 일과·학교설정만 초기화하고 대시보드 시작 가이드를 제공하며, 필요 시 `--seed-demo` 플래그로 예시 데이터를 별도 로드할 수 있습니다.

---

## 4. 프로젝트 디렉토리 구조

```text
kkomi-timetable/
├── ROADMAP.md                          # 구현 완료 · 진행 중 · 향후 구현 로드맵
├── pkg/
│   ├── pathutil/paths.go               # os.Executable() 절대 경로 및 UTF-8 NFC 안전 결합
│   └── protocol/                       # 공용 DTO(models.go) 및 이벤트(events.go)
├── server/
│   ├── cmd/server/                     # 꼬미시간서버(Wails v3 GUI 컨트롤 센터·트레이, --headless 콘솔 호환) & 웹 서빙
│   └── internal/
│       ├── api/                        # REST API & WebSocket 라우터/핸들러
│       ├── database/                   # 포터블 MariaDB(TDE) 단일 엔진 제어, 자동 복원, 백업, 초기화, 시드
│       ├── eventbus/                   # 중앙 도메인 이벤트 버스 (Pub/Sub)
│       ├── exporter/                   # .hwpx, .xlsx, 고대비 인쇄 HTML 생성기
│       ├── modules/                    # auth, timetable, internal_exam, external_exam, event_calendar
│       └── ws/                         # WebSocket 허브, GitHub Releases 업데이트 및 OS 헤더 검증
├── client/
│   ├── main.go                         # 꼬미시간 Wails v3 앱, 트레이, 멀티 윈도우 제어
│   ├── internal/                       # bridge(데스크톱 제어), netclient(WS 자동재연결/자가패치)
│   └── frontend/                       # React + Radix UI + HTML5 Canvas (7대 화면 모듈)
├── build/                              # Wails v3 macOS/Windows 아이콘 및 매니페스트
└── scripts/
    ├── build_all.sh                    # macOS + Windows 동시 빌드 및 Windows 전용 릴리즈 패키징
    ├── prepare_mariadb_runtime.sh      # macOS/Windows 포터블 MariaDB 바이너리 런타임 자동 구성
    └── setup_portable_mariadb.ps1      # Windows 공용 PC 포터블 MariaDB 수동/재설치 도우미
```

---

## 5. 테스트, 빌드 및 실행 방법

### 5.1. 단위·통합 테스트 및 500줄 제한 검사
```bash
go test -v ./...
```

### 5.2. macOS · Windows 동시 빌드 및 테스트 실행
```bash
# 릴리즈 없이 macOS / Windows 테스트 빌드만 수행 (기본값)
./scripts/build_all.sh

# 사용자가 릴리즈를 명시적으로 요청했을 때만 Windows 전용 릴리즈 패키지 생성
./scripts/build_all.sh --release
```
* **테스트 빌드 산출물 (`bin/`):**
  * macOS: `bin/darwin/꼬미시간서버.app`, `bin/darwin/꼬미시간.app`
  * Windows: `bin/windows/꼬미시간서버.exe`, `bin/windows/꼬미시간.exe`
* **로컬/현장 테스트 시 파일 이동 안내:**
  * 본 프로그램은 `os.Executable()` 기준 절대 경로를 사용하는 **완전 포터블** 구조이므로, `bin/` 폴더 안의 실행 파일(`꼬미시간서버.exe`, `꼬미시간.exe` 또는 `꼬미시간서버.app`, `꼬미시간.app`)을 **다른 테스트 폴더(예: `바탕화면\테스트서버`, `바탕화면\테스트클라이언트`)로 그대로 복사하여 실행**하면 소스 폴더를 오염시키지 않고 깔끔하게 테스트할 수 있습니다. (단, macOS에서 `꼬미시간서버.app` / `꼬미시간.app`은 번들이므로 내부 파일만 빼지 말고 `.app` 폴더 전체를 복사해야 합니다.)
* **Windows 정식/프리뷰 릴리즈 산출물 (`dist/release/`, `--release` 실행 시 생성):**
  * `dist/release/꼬미시간서버.exe`, `dist/release/꼬미시간.exe`, `dist/release/kkomi-timetable-server.exe`, `dist/release/kkomi-timetable-client.exe`, `dist/release/꼬미시간_v0.2.29-rc.2_windows_portable.zip`, `dist/release/kkomi-timetable_v0.2.29-rc.2.zip`, `dist/release/SHA256SUMS.txt`, `dist/release/RELEASE_NOTES.md`
  * Gitea 프리뷰 업로드: `GITEA_TOKEN=... ./scripts/release_gitea_preview.sh v0.2.29-rc.2` (`prerelease=true` 생성 및 다운로드 SHA-256 검증, `VERSION` 파일과 태그 일치 자동 확인)
  * 릴리즈 노트 원본: `docs/release-notes/v<VERSION>.md`가 있으면 `build_all.sh --release`가 `dist/release/RELEASE_NOTES.md`로 복사하고, 없으면 기본 안내문을 생성합니다.

### 5.3. 초기 최고관리자 접속 및 개발용 예시 계정 (`--seed-demo` 옵션 실행 시)
> * **기본 실사용 기동 (`꼬미시간서버`):** `admin` (`최고관리자`, 초기 비밀번호 `1234`) 1개 계정과 기본 일과·학교설정만 깨끗하게 초기화됩니다. 로그인 후 비밀번호를 변경하고 교사 명렬표 및 시수표를 등록하세요.
> * **예시 데이터 체험 기동 (`--seed-demo`):** 개발·확인 목적으로 아래 예시 계정이 함께 생성됩니다.

| 아이디 | 이름 | 담당 권한 (RBAC) |
| :--- | :--- | :--- |
| `admin` | 최고관리자 | 최고관리자 (시스템 전용 · 수업/시험감독 배정 제외) + 전체 권한 |
| `kim` | 김교무 | 교무부장 · 최고관리자 겸임 + 시간표 담당 (`국어`) |
| `timetable` | 이수업 | 시간표 담당교사 (수업계) |
| `internal` | 박평가 | 교내 시험감독 담당교사 (평가계) |
| `external` | 최외부 | 외부 시험감독 담당교사 (대외계) |
| `event` | 정행사 | 행사 담당교사 (행사계) |
| `t06` | 강국어 | 일반 교사 (1-2 담임) |

---

## 6. 현재 개발 상태 · 로드맵 ([ROADMAP.md](ROADMAP.md))

* **✅ 구현 완료 (`v0.1.01` ~ `v0.2.0` 차기 6단계 통합 고도화 전원 완료):**
  * [x] 1~6단계 코어 인프라, 포터블 MariaDB(TDE), 6종 RBAC(`최고관리자` 기본 계정 분리·권한 위임), 정규·다주간 시간표 & 1~4단계 연쇄교환, 교내·외부 시험감독, 행사 4종 연동, `.hwpx`/`.xlsx`/고대비 출력 완성
  * [x] GitHub Releases(`purnpado/kkomi_timetable`) `v0.2.0` 자동 업데이트(OS 바이너리 헤더 검증 포함), macOS/Windows 실행 안정화 및 1~2단계 보안·동시성·도메인·문서 정합성 강화 완료
  * [x] **`v0.2.x` 3단계 완료:** 교사별 절대 금지·회의 공강(부장/교과 일괄)·기피 교시 제약(`constraints.go`), 시간표 A/B/C안 품질 비교·채택(`scenarios.go`), 서버 측 20단계 실행취소/다시실행(`history.go`)
  * [x] **`v0.2.x` 4단계 완료:** 다중일(3~5일) 지필고사 통합 편성·연강 감독 방지·일자별 부분 공개(`multiday.go`), 월별/학기별 교무업무 통합 정산·결보강 확인서 `.hwpx`/`.xlsx` 출력(`stats/service.go`, `settlement_exporter.go`)
  * [x] **`v0.2.x` 5단계 완료:** 시작·관리 화면 테스트/시연 문구 및 데모 ID 정리, 깨끗한 초기 기동(`EnsureCleanInit` + `--seed-demo` 분리), Radix UI 7종 전면 적용(`Tabs`, `ContextMenu`, `AlertDialog`, `Tooltip`, `DropdownMenu`, `Dialog`, `Toast`), 모션·접근성 마감 및 포터블 MariaDB `ibdata1` 초기화 중단 자동 복구(`InspectMariaDBDataDir`) 완료
  * [x] **차기 6단계 통합 고도화 1단계 완료:** `admin` 시스템 계정 프론트엔드 6곳 완전 격리(`eventStore.js` 공용 헬퍼 + `TeacherManagerCard.jsx` 시스템 영역 분리), 비교과 교사(특수·보건·상담·사서·영양·기타) 유형 및 `수업 유무`/`결보강 대타 제외` 속성(`models.go`, `absence.go`, `base_builder.go`, `xlsx_teachers.go`), 특수교사 `특수학급고사실` 최우선 전담 배정(`special_class.go`, `assigner.go`) 완료
  * [x] **차기 6단계 통합 고도화 2단계 완료:** 일회성(`DATE_ONLY`)·정규 분리, 상대교사 사전 합의(`AgreeRequest`) 및 일과계 즉시 반영(`AutoApprove`), 수업 교체 전수 탐색 모달(`solver_explore.go` · `SwapExplorerModal.jsx`), 선택블록·2연강 통째 이동 및 3인+ 코티칭(`solver_block.go` · `models_stage2.go`), FET 재귀 교환·미배정 역추적 진단(`curriculum_fet.go`), 창체 고정 편성·3단계 잠금 워크플로우(`curriculum_workflow.go` · `TimetableWorkflowPanel.jsx`), 교과교실제 On/Off·특별실 동시 수용 한도, 학기 시수 확보 원장 및 미보충 부채 추적(`ledger.go` · `SemesterLedgerPanel.jsx`) 완료
  * [x] **차기 6단계 통합 고도화 3단계 완료:** 교내 동일 고사실 중복 배정 금지·차등 감면/연강 절대 금지(`reduction.go` · `policy.go` · `fairness.go`), 학년/출제 교사만 배제 옵션, 감염병 분리고사실 1·2·3실 & 고교학점제 다과목·공강 자습실(`STUDY_HALL`) 감독(`room_catalog.go` · `assigner.go`), 수동 맞교환(`SwapSlots`) 및 개인별 감독 시간표(`PersonalSchedule`), 외부 시험 기본 3종+자유 추가·가중치 점수제/별도 순번 트랙·전입 양방향 및 1년차 유예·제외 규칙·동점자/초과 선발 기준·학교 내규 프리셋·공고 수정/삭제(`presets.go` · `sorter.go` · `ExternalExamConfigModal.jsx` · `ExternalExamRulePanel.jsx`) 완료
  * [x] **차기 6단계 통합 고도화 4단계 완료:** `월간 달력` · `주간업무표` · `취합 대기함` 3종 뷰(`CalendarView.jsx` · `CalendarViewsGrid.jsx`), 다일 연속 행사(`EndDate` · `event_helpers.go`) 및 공휴일/재량휴업일(`HOLIDAY`) 학기 시수 원장 자동 차감(`ledger.go`), 단축수업 3종 원클릭 시종 프리셋(`presets_conflicts.go` · `CalendarEventForm.jsx`), 전교/복수학년/특정반·복수인솔·장소/학년교시 실시간 충돌 경고(`DetectConflicts`)·반복 일정(`WEEKLY`/`MONTHLY`)·행사 수정/삭제/부서필터(`handlers_stage4.go`) 완료
  * [x] **차기 6단계 통합 고도화 5단계 완료:** Radix UI 4종(`Switch`, `Collapsible`, `Popover`, `Progress`) 확장 기반 `SmartVisualKit.jsx` 공용 시각화 키트 구축 및 전 화면 이모지 제거·상태 도트/Lucide SVG 통일, `ResizeObserver` 기반 반응형 `TimetableCanvas`, 대시보드 현재 교시 타임라인 바(`DashboardView.jsx`), 클릭형 5×7 공강 히트맵(`ConstraintHeatmap.jsx`), 학급 시수 게이지(`CurriculumLoadManager.jsx`), 정/부/복도 스택드 막대 차트(`ExamFairnessPanel.jsx`), D-Day 모집 카드(`ExternalExamView.jsx`), 월별 SVG 막대 차트·인라인 바(`ReportsCharts.jsx` · `ReportsSettlementView.jsx`), 시스템 관리 4탭·RBAC 권한 체크 매트릭스(`RoleMatrixPanel.jsx` · `AdminRemoteView.jsx`) 완료
  * [x] **차기 6단계 통합 고도화 6단계 완료:** `꼬미시간서버` Wails v3 GUI 컨트롤 센터(520×640px) 및 시스템 트레이 전환(`gui_app.go` · `runtime.go` · `gui_assets/`), MariaDB 초기화 진행률/경과 시간 표시, LAN 주소 원클릭 복사, 실시간 접속 교사 수, 즉시 암호화 백업·서버 폴더 열기·접이식 로그 뷰어, 창 닫기 시 트레이 최소화 및 `--headless`/`--seed-demo`/`--init-template`/`--port` CLI 호환(`main.go` · `build_all.sh`) 완료
  * [x] **트랙 1 + 실사용 피드백 6종(Phase 1) + 교과협의회 배포·Gitea/GitHub 자동 업데이트 완료:** 학교 초기 설정 4단계 허브, **60fps Pointer Events 무지연 드래그 Canvas(`TimetableCanvas.jsx`)**, 초기설정 학급수(1학급 등)·7~8교시(`DailyPeriodLimits`·`BellScheduleEditor`) 100% 실시간 연동, 자유학기제 4대 활동 편제 추가, 전학년 자율·창체 3종 배정모드(`curriculum_creative.go`), 소규모학교 다교과 겸임(`SubSubjects`)·스포츠클럽 타교과 초빙 배정, **과목별 시트 배포용 엑셀·서명 포함 인쇄양식(`xlsx_dept_template.go`)·다중시트 수합/교과별 교체 업로드(`xlsx_io.go`)·일반교사 엑셀 제출 연동**, **Gitea(프리뷰 기본) ↔ GitHub(정식 전환) 자동 업데이트 감지·SHA-256 검증·컨트롤 센터·상단 알림 배너(`release_channel.go`, `UpdateChannelPanel.jsx`, `UpdateNotificationBanner.jsx`)** 완료
  * [x] **메뉴 분리 & 교사 동의·일과계 즉시 반영·3인 이상 연쇄교환 다자 동의 완료:** 그룹 1 **`시간표 편성`(`TimetablePlanningView.jsx`)** ↔ 그룹 2 **`결보강 · 시간표 운영`(`TimetableView.jsx`)** 분리 및 일반 교사 권한별 뷰·정규 시간표 확정 잠금(`LOCKED`) 안전장치 적용, 일반 교사 교체 신청 기본값 `상대 동의 대기(false)` 전환 및 상대 교사 상단·대시보드 원클릭 `[동의/거절]` 배너(`PartnerAgreementBanner.jsx` · `agreement.go`), 일과계 Canvas 상단 `[일과계 즉시 반영 모드]` 스위치, **3인 이상(삼각·사각) 연쇄 교환 승인 모달 전체 경로(1~4단계) 메인 시각화(`ApprovalModal.jsx`) 및 참여 교사 전원 개별 동의(`partnerAgreements`)** 완료
  * [x] **Proxmox 웹 체험 서버(`time.gguk.link`) & 4종 동시 자동 업데이트 완비:** 공용 MariaDB 11.4 외부 연결(`KKOMI_DB_DSN` · `external_db.go`), Linux 헤드리스 단일 바이너리(`-tags headless` · 내장 React 웹 UI), 공개 체험 모드(`--demo-public` · 역할별 원클릭 로그인 · 비밀번호/공장초기화 보호), 4종 통합 릴리즈·자가 업데이트(`kkomi-timetable-server-linux-amd64` ELF 검증 + Docker 자동 재기동) 및 `deploy/`(`Dockerfile`, `docker-compose.yml`, `init_mariadb.sql`, [PROXMOX_DEPLOY.md](deploy/PROXMOX_DEPLOY.md)) 구성 완료 (`proxmox` SSOT: `127.0.0.1:18086`, `kkomi_timetable_db`)
  * [x] **Phase 2(압핀·컴시간 장점 흡수) & 실사용 피드백 전면 반영 (`v0.2.1-rc.5`):** 전교사·전학급 장판지 그리드 뷰 + 키보드 방향키 이동·교체(`MasterBoardGridView.jsx`), 5종 일괄 인쇄(`timetable_print_pack.go`) 및 나이스 3시트 일괄 엑셀(`neis_export.go`), 단일학년 집중 전담 시수 배분·2인 분담(기술·가정)·전교 평균 시수 비교 및 부족 교과 외 시수(창체·자유학기·스동) 자동 배분(`SchoolWideExtraBalancePanel.jsx`), 비지정 연강 차단·국영수사과 분산 품질 스코어링(`curriculum_scoring.go`), 점심시간→5~8교시 자동 연동, 창체 요일·교시 즉시 변경/잠금 해제, 공개 체험 서버 `admin` 절대관리자 권한 분리 및 기준 스냅샷(`demo_golden.kbackup`) 복원 완료
  * [x] **[트랙 2] 교내 시험감독 전면 개편 & 24시간제 스마트 일과시간 (`v0.2.1-rc.6`):** 오전/오후·스핀 없는 24시간제 직접 입력(`Time24Input.jsx`) 및 1교시 시작 시각 기반 1~4교시·점심·5~8교시 스마트 자동 연동(`BellScheduleEditor.jsx`), 자유학기제·무시험 학년 자습감독(`SELF_STUDY`) 및 정규수업 유지(`REGULAR_CLASS`) 학년 수업 교사 자동 배제(`non_exam_grade.go`), 교시 번호가 달라도 시·분 구간(이동 여유시간 포함) 겹침 원천 차단(`time_overlap.go`), 겸임과목 포함 자동 배제 및 시험시간·역할·연강 기반 피로도 지수 균등화(`fatigue.go`, `ExamFairnessPanel.jsx`, `MultiDayExamEditor.jsx`) 완료
  * [x] **[트랙 3] 전 모듈 통합 문서 입출력 확장 & 체험 사이트 피드백함 (`v0.2.1-rc.7`):** 외부 시험감독·교사 명렬표 `.hwpx`/인쇄·PDF 추가, A4/B4 용지 전환 원클릭 PDF 저장 툴바(`print_exporter.go`), 학사일정·교내 시험시간표 엑셀 양식 및 일괄 업로드(`track3_io.go`, `handlers_import_track3.go`), 공개 체험 서버 원클릭 피드백 위젯·스냅샷 복원 영구 보존·절대관리자 피드백함·Gitea 이슈 자동 등록(`handlers_feedback.go`, `DemoFeedbackWidget.jsx`, `DemoFeedbackAdminPanel.jsx`) 완료
  * [x] **현장 피드백 고도화 & 전면 UI/UX 개편 (`v0.2.1-rc.8` ~ `v0.2.1-rc.15`):** 교사 3연강 강력 억제·후처리 패스 및 월~금 균등 분산(`curriculum_scoring.go`), 단일·전 학급/교사 개별 시간표 `.hwpx`/`.xlsx`/인쇄 출력(`timetable_grid_export.go`), 전교사 장판지 이동·교체 버그 수정(`MasterBoardGridView.jsx`), 초기설정 3단계 교육청 편제표(`.xlsx`/`.hwpx`/`.pdf`/`.csv`) 자동 파싱·미리보기 및 2022 중학교 `학교자율시간`(`curriculum_import.go`, `curriculum_import_hwpx.go`, `curriculum_import_pdf.go`, `CurriculumImportModal.jsx`), **전면 UI/UX 개편**(업데이트 알림 사이드바 통합, 사이드바 하단 슬림화, 시간표 편성 7겹 헤더→2단 압축, 결보강·외부감독·행사·통계 도구줄 통일 및 영문 용어 제거, 교내 시험감독 규칙 서랍화·고사실 행 압축, 대시보드 관리자 운영 요약 카드, `layout-extras.css` 모듈 분리), **체험 피드백함 텔레그램 봇 실시간 전달 전용 전환**(`handlers_feedback.go`, `DemoFeedbackAdminPanel.jsx`), **꼬미시간 전용 캐주얼 픽셀아트 로고(`.webp`)·파비콘·앱 아이콘 전면 적용**, **Go 보안 취약점 19건 패치 & React 코드 스플리팅(메인 번들 86% 경량화)**, **교내 시험감독 일자(요일)·교시×1·2·3학년 시험과목 매트릭스 입력기**(`ExamScheduleMatrix.jsx`), **사파리 의견·오류 제보 모달 표시 복구 및 체험 초기화 시 절대관리자(`purnpadosori`) 비밀번호·Gitea 토큰 영구 보존** 완료
  * [x] **현장 실무 완성도 확장 (`v0.2.1-rc.16` ~ `v0.2.1-rc.31`):** 편제표 성적 `산출/미산출`·학년별 `지필/수행100%` 전환 및 교내 시험감독 과목 자동 필터링(`room_catalog.go`), Windows 시스템 트레이 미확인 알림 숫자 배지·토스트(`tray_badge.go`), 학사일정 한글(`.hwpx`) 직접 업로드(`calendar_hwpx_import.go`), 결보강·시험감독 메신저 공지문 원클릭 복사(`messengerNotice.js`), 주간 자동 백업 스케줄러(1개월 자동 정리 + 수동 백업 영구 보호, `backup_scheduler.go`), **특별실 통합 예약 시스템 & 담당교사 선택형 승인 워크플로우 & 일과순(`1~4교시→점심시간→5~7교시→방과후`) 슬롯**(`room_booking/`, `RoomBookingView.jsx`), **교육과정 편제표 PDF 원시 글리프 좌표 복원 및 한글(`.hwpx`) 병합 셀(`rowSpan`·`colSpan`) 정밀 파서**(`curriculum_import_pdf.go`, `curriculum_import_hwpx.go`), **보안·세션·동의 정책 강화**(초기 비밀번호 변경 서버·WS 강제, B안 세션 폐기 DB 영속화 및 백업 복원·로그아웃·비번 변경 시 활성 WS 즉시 종료, 로그인 시도 제한, 미동의 교환 확정 차단 및 일과계 예외 확정 동일 트랜잭션 감사 기록) 완료
  * [x] **5단계 기초설정·나이스 편제·현장 5대 예외·창체/시수 정밀 배정 (`v0.2.1-rc.32` ~ `v0.2.1-rc.40`):**
    * **5단계 학교 초기설정 마법사 완성:** 2단계 업무부서 관리, 3단계 **1·2학기 완전 분리 편제표(`SemesterCurriculums`)**·학기별 자유학기제·나이스(NEIS) 편제 보고서 다중 파일 1·2학기 동시 분리 업로드(`curriculum_import_neis.go`), 4단계 과목별 교사 빠른 생성(클릭 즉시 삭제/겸임 해제 + **왕관 클릭 교과부장(`isSubjectHead`) 지정** + 명렬표 체크 일괄 삭제), 5단계 담임·특별실·업무부서 드래그 앤 드롭 배치 및 주중·월중행사 담당자 자동 연동
    * **학교 현장 5대 예외 시나리오 완벽 대응:** ① **시간강사(`PART_TIME`)** 정규 수업 + 기본 대타 제외 + 출근 요일 교내 시험감독 허용, ② **같은/타교과 대강 시수 인정 선택사항(`CrossSubjectSubCredit`)**, ③ **요일째 시간표 대체(`DAY_SWAP`)** 주차 합성·원장 가감, ④ **개별 교사 시수확보 보충(`MAKEUP_CLASS`)**, ⑤ **주말 체험학습 → 평일 대체 재량휴업일(`CompensatoryHolidayDates`) 자동 동반 생성·확정**
    * **시수 배정·창체·시험감독·초기화·업데이트 고도화:** 담임학급 자동 고정(🔒)·담임(1h)/업무부장(2h)/교과부장(1h) 배려 자동 연동, 5종 시수배정 모드·`분반/걸치기 개선` 가중치 정밀화, **창체 편제표 연동·시간표 표시명 수기 인라인 수정(`동아리`·`학교스포츠클럽`·`자율·진로`·`자치·범교과`)·`담임 우선(학교 평균 시수 초과 시 자동 이관)`(`HOMEROOM_BALANCED`)·`기배정 비교과 시수 반영` ON/OFF 토글**, 교내 시험감독 직군 기준 정교화(보건·순회오심 출근일·시간강사 출근일 포함 / 특수·영양·교장·교감·행정실 자동 제외), 핵심 4개 메뉴 개별 초기화 버튼, 공개 체험 서버 로그인 개선 및 **원클릭 업데이트 후 웹 브라우저 자동 새로고침** 완료
  * [x] **학사일정 달력형 한글·창체 운영계획 엑셀 불러오기 & 과목 이름 맞춤 정밀화 (`v0.2.1-rc.59`):** 달력형(`일~토` 머리줄, 칸마다 `14과학의날행사`) 연간 학사일정 `.hwpx` 인식·같은 행사 연속일 기간 묶기·`3학년기말`/`1,2학년` 대상 학년 인식(`calendar_hwpx_grid.go`), 창의적 체험활동 운영계획 `.xlsx`(학교마다 칸 순서가 달라도 `날짜`·`내용` 머리줄로 찾음)를 교시·대상 학년·영역과 함께 주중·월중 행사 미리보기로 등록(`calendar_activity_xlsx.go`, `/api/calendar/parse-activity-xlsx`), 4단계 과목별 교사 빠른 생성 1·2학기 탭 분리·창체·자유학기·학교자율시간 제외(`curriculumTeacherRows.js`), `특수학급`이 `수학`으로 잡히던 과목 이름 포함 비교를 앞·뒤 일치로 바꿈(`subjectNameMatches`), 대량 일괄 등록 ID 충돌 방지 시퀀스 보강
  * [x] **정식 릴리즈 안정화 · 수동 드래그 편성 · 다음 학년도 준비실 · 업데이트 재기동 보강 (`v0.2.2`):** 반 배정표 교사 드래그앤드롭·학년 일괄 드롭·1클릭 브러시·지우개(`ExpertClassBoardCard.jsx`), 소규모학교용 수동 드래그 시간표 편성기(`ManualTimetablePalette.jsx`, `BaseTimetableGrid.jsx`), 암호화 백업 PC 저장·외부 파일 복원 및 새 학년도(1학기) 전환 마법사(`NewYearRolloverModal.jsx`), 운영 DB와 격리된 다음 학년도 준비실(`kv_records_draft` · `draft_workspace.go` · `DraftWorkspaceControls.jsx`), 교실보드 전면 뱃지화·급식 상시 노출·담임 전달 사항 전용 카드(`ClassroomBoardView.jsx`), 원클릭 업데이트 재기동 확인 92% 멈춤 수정(3.5초 `AbortController` 타임아웃·`targetVersion` 완료 판정·데스크톱 폴백·API `Cache-Control: no-store`·수동 새로고침 보조 버튼) 완료
  * [x] **업데이트 재기동 즉시 감지 및 행사 일괄 초기화 안정화 (`v0.2.3`):** 서버 프로세스 고유 실행 ID(`bootId`) 기반 재기동 즉시 감지(빠른 재시작·동일 버전 재업데이트 시 92% 멈춤 완전 해결), 주중·월중 행사 일괄 초기화 배치 SQL 최적화(`TxStore.DeleteRecords` · `ClearCollections`), Safari/WebView 유휴 연결 끊김(`Load failed`) 자동 재시도 및 한국어 오류 안내 적용 완료
  * [x] **시간표 편성 편의성 및 창체 슬롯 인라인 수정 개선 (`v0.2.4`):** 창체·자유학기 슬롯 행에서 대상 학년(`전학년/1·2·3학년`)·배정 방식(`담임 우선·무조건 담임·시수 적은 교사·학급별 직접 지정`) 즉시 인라인 수정 및 미저장 알림(`CreativeActivityBatchCard.jsx`), 관리자 화면 협업·피드백 카드 기본 접힘 정리(`TimetableWorkflowPanel.jsx`), 시간표 편성 상단 5단계 실시간 진행 상태 뱃지 및 `[← 이전 / 다음 단계 →]` 가이드 바 추가(`TimetablePlanningView.jsx`) 완료
  * [x] **자동 편성 엔진 대폭 고도화(중학교·고교학점제 24학급 시뮬레이션 검증) 및 교사 주간 시간표 즉시 수정 모달 (`v0.2.5`):** 시수 많은 교사 우선 배치·주간 평균 대비 요일 균등 분산·14패스 다목적 후처리(`curriculum_scoring.go`)·고교학점제 선택 블록 고정 공강 회피·선택 블록 통째 스왑 및 삼각 순환(A→B→C→A) 연강 해소(`curriculum_elective_opt.go`)·반복 깊이 심화 2단계 FET 복구(`curriculum_fet.go`, `curriculum.go`), `3연강·4연강+ 현황` 및 `전일 공강`에서 교사 주간 시간표를 바로 열어 초록색 이동/교환 가능 교시를 1클릭 즉시 반영하는 전용 모달(`TeacherStreakFixModal.jsx`, `ScenarioComparePanel.jsx`) 완료
  * [x] **점심시간 연강 분리 · 전문계고 전일 실습 지원 · 자동 편성 진행률 모달 (`v0.2.6`):** 오전(1~4교시)·오후(5~8교시) 점심 경계 기준 연강 판정 통일(자동 편성·점검 점수판·교사 시간표 모달 일치 — 중학교 24학급 3연강 0건, 고교학점제 3연강 5건), 2~4연강 점심 걸침 차단 및 `1~2·3~4·5~6` 정형 블록 우선 정렬, 전문계고 4연강 및 5연강+ 전일 전공실습 예외 허용(`curriculum_state.go`), 시수표 기준 자동 편성 시 단계별 체크리스트·진행률 바·경과 시간·결과 요약 뱃지를 표시하는 시각적 진행 모달(`AutoGenerateProgressModal.jsx`) 추가 완료
  * [x] **자동 편성 응답 시간 상한(3초) 및 배치 삭제 최적화 (`v0.2.7`):** 미배정·불가능 시수가 많을 때 FET 연쇄 복구가 60초 이상 지연되던 현상을 해결하기 위해 전체 FET 복구 3초 시간 상한(`fetDeadline`) 및 1건당 탐색 예산 최적화 적용(`curriculum.go`, `curriculum_fet.go`), 기존 시간표 셀 삭제를 배치 SQL(`tx.DeleteRecords`)로 전환, 자동 편성 진행률 모달 15초 지연 시 안전 닫기 버튼 노출(`AutoGenerateProgressModal.jsx`) 완료
  * [x] **수업 교체 승인 시점 점심시간 경계 연강 검증 통일 (`v0.2.8`):** `solver.go`의 `exceedsThreeConsecutiveMap`에 오전(1~4교시)·오후(5~8교시) 점심 경계 분리를 적용해, 교사 주간 시간표 즉시 수정 모달에서 점심시간을 사이에 둔 이동/교환이 3연강 초과로 오인 차단되던 오류 해결 완료
  * [x] **삼각·사각 연쇄 최종 상태 충돌 검증 및 1단계 시수표 연동 창체 배정·이중 배정 차단 (`v0.2.9`):** `solver_explore.go`에 `isFinalChainValid`를 추가해 맞교환·삼각·사각 연쇄 이동 후 동일 교사의 최종 4연강·충돌 여부를 사전 차단함으로써 승인 시점 `3연강 초과 제한` 실패를 근본 해결, `1. 시수 배정`에서 일과계가 부족 교과에 배정한 비교과(창체 등)를 교과협의회가 담당 교사를 직접 선택·제출하고 배포용 엑셀 양식에도 자동 포함되도록 연동(`ExpertClassBoardCard.jsx`, `expertLoadHomeroom.js`, `xlsx_dept_template.go`), `2. 창체·협업` 배정 방식에 **`1단계 시수표 배정 교사 우선(FROM_LOADS)`** 추가(`curriculum_creative.go`, `CreativeActivityBatchCard.jsx`) 및 `4. 자동 편성`에서 1단계 창체 시수와 2단계 고정 창체 슬롯의 이중 배정 원천 차단(`curriculum.go`) 완료
  * [x] **교사 프로필·주간 시간표 모달, 주말 방해금지 해제·토스트 이동, 1단계 비교과 선배정 흐름, 순회교사 최우선 배치 및 체험 복원 최고관리자 보존 (`v0.2.10`):** 교사 이름 클릭 시 순회 여부·출강요일·겸임과목·담임·보직·실적과 주간 시간표를 띄우는 전역 모달(`TeacherProfileModal.jsx`) 신설 및 명렬표·장판지·시수표 연동, 토·일 주말 수업 중 방해금지 자동 해제(`eventStore.js`), 토스트·대기 알림 클릭 시 관련 메뉴 즉시 이동(`ToastHub.jsx`), `1. 시수 배정`을 `① 비교과 선배정 → ② 교과별 시수 배정·제출 → ③ 전체 시수표` 3단계 흐름으로 개편(`CurriculumLoadManager.jsx`), 자동 편성·FET 복구에서 출강 요일이 적은 순회교사(코티칭 포함) 최우선 배치(`curriculum.go`), 체험·백업 복원 시 시스템 최고관리자(`purnpadosori`/`admin`) 계정 유실 원천 차단(`reset.go`, `backup.go`) 완료
  * [x] **교사 프로필·주간 시간표 모달 표시 수정 및 시험감독·공강제약 교사 클릭 연동 확장 (`v0.2.11`):** `TeacherProfileModal.jsx`의 모달 오버레이·콘텐츠 클래스를 `radix-dialog-overlay` / `radix-dialog-content`로 수정해 교사 이름 클릭 시 모달이 즉시 정상 표시되도록 해결하고, 교내 시험감독 배정표·공정성 표·공강 제약 목록에도 교사 이름 클릭 연동을 확장 완료
  * [x] **Motion Prompt UI 모션 6종 적용 · 공개 체험 보안 강화 · 용어 순화 (`v0.2.12`):** Motion Prompt 6종(`#049` 모달 팝업, `#056` 토스트 시간바, `#060` 1단계 시수 배정 슬라이딩 세그먼트 탭, `#068` 5단계 진행선, `#071` 대기 알림 배지 팝, `#164` 교실보드 시계 숫자 롤링, `prefers-reduced-motion` 준수) 전면 적용(`motion-prompt.css`, `MotionPrimitives.jsx`), 공개 체험 모드(`KKOMI_PUBLIC_DEMO=1`) CORS·WebSocket 허용 출처 제한(`router.go`, `hub.go`), 로그인 5회 연속 실패 잠금 5분 상향(`ratelimit.go`), 체험 복원 최고관리자 환경변수 수정(`reset.go`) 및 화면·진단 `FET` 용어를 쉬운 한글(`연쇄 재배치`)로 순화 완료
  * [x] **시간표 편성 단계 진행 바 변수명 핫픽스 (`v0.2.13`):** `TimetablePlanningView.jsx`의 `StepProgressTrack`에 잘못 전달된 `STEP_FLOW`를 `PLANNING_STEPS`로 수정 완료
  * [x] **정밀 점검 보안·품질 일괄 보강 (`v0.2.14` 정식):** 다음 학년도 준비실 새로고침 함수명(`loadAllData → refreshAll`) 및 `onRefresh` 예외 분리(`App.jsx`, `DraftWorkspaceControls.jsx`), 교내 시험감독 메신저 공지 복사 변수명(`dateFilter → slotFilterDate`, `InternalExamView.jsx`), 자동 업데이트 `SHA256SUMS.txt` 필수 검증·짧은 해시 패닉 방지·Gitea 호스트 정확 일치 토큰 전송(`github_release.go`, `release_channel.go`, `release_integrity_test.go`), 로그인 잠금 신뢰 프록시(`127.0.0.1`, `::1`, `KKOMI_TRUSTED_PROXIES`) 기반 `X-Forwarded-For` 위조 차단 및 체험 모드 계정 단위 보조 잠금(`ratelimit.go`, `ratelimit_test.go`), 체험 모드 허용 출처 공용화(`pkg/protocol/origins.go`), 프론트엔드 ESLint(`npm run lint`) 도입 및 `build_all.sh` 사전 게이트 통합 완료
  * [x] **초기 비밀번호 변경 한글 헤더 오류 수정 · 시간표만 전체 비우기 · 겸임과목 교사 표시 보강 (`v0.2.15` 정식):** 한글 교사 ID 등 비-ASCII 헤더 값을 자동 URL 인코딩해 브라우저 `fetch` 헤더 오류 원천 차단(`eventStore.js`), `4. 자동 편성` 상단에 시수표를 100% 보존한 채 배치된 수업 칸만 비우고 수동 드래그 편성으로 바로 전환하는 `[시간표 비우기]` 모달·API(`POST /api/timetable/clear-cells`, 고정 창체 유지 선택 및 `Ctrl+Z` 실행취소 지원, `ClearTimetableCellsModal.jsx`, `curriculum.go`), `1. 시수 배정 > ① 비교과 선배정`에서 겸임과목(`subSubjects`) 담당 교사가 `교사 미등록`으로 빠지지 않고 `겸임 N명` 뱃지로 표시되도록 보강(`schoolWideLoadBalancer.js`, `SchoolWideExtraBalancePanel.jsx`) 완료
  * [x] **교실보드 이동수업 스위치 · 결보강 대기 신청 취소 · 새 꼬미 트레이 아이콘 (`v0.2.16` 정식):** 교실보드 기본 표시를 학급 교실 우선으로 정리하고 교과 교사가 대시보드에서 본인 이동수업 안내를 직접 켜고 끌 수 있는 인라인 위젯(`MoveRoomQuickCard.jsx`, `handlers_move_room.go`) 추가, 결보강·수업변경 대기 신청 취소(`DELETE /api/timetable/requests`, `handlers_timetable_cancel.go`) 및 클라이언트·서버 트레이 아이콘 새 꼬미 로고 교체 완료
  * [x] **2022 개정 교육과정 창체 51시간 스마트 편성 · 교사별 총 시수 합계표 · 수동 시간표 시수표 동기화 (`v0.2.17` 정식):** 창체 51시간(주 1.5시수 기준) 스마트 편성 배너·수동 행사 시수 연동(`CreativeSmartBanner.jsx`, `CreativeActivityBatchCard.jsx`), 교사별 교과+창체 주당 총 시수 합계표(`TeacherTotalHoursCard.jsx`), 수동 시간표 배치 셀에서 1단계 시수표로 자동 동기화(`POST /api/timetable/sync-loads-from-cells`, `curriculum_sync.go`) 및 6대 현장 시나리오 통합 시뮬레이션 검증 완료
  * [x] **교실보드 재부팅 학급 유지 · 학사일정 정기고사 기간 자동 감지 (`v0.2.18` 정식):** 설치형 교실보드(PWA) 재부팅 시 `1-1반`으로 초기화되던 현상 수정(`manifest.json`, `ClassroomBoardView.jsx`), 학사일정(주중·월중 행사)에서 정기고사 기간을 자동 감지해 교내 시험감독 화면에 원클릭 적용(`CalendarExamPeriodBanner.jsx`, `MultiDayExamEditor.jsx`) 완료
  * [x] **교내 시험감독 초기화 기능 및 미편성 가짜 편성 방지 (`v0.2.19` 정식):** 교내 시험감독 전체 초기화 API·확인 모달(`POST /api/internal-exam/reset`, `ResetInternalExamModal.jsx`) 추가 및 시험 미편성 상태에서 오늘 날짜 가짜 슬롯이 자동 노출되지 않도록 수정(`internal_exam/service.go`) 완료
  * [x] **컴시간 `전체시간표.xlsx` 가로 격자 자동 가져오기 · 교실보드 타학년 행사 필터링 및 공강 표기 (`v0.2.20` 정식):** 컴시간 2단 병합 헤더(`학년|반|월~금` + 교시 `1~7`) 자동 감지 파서·교사 앞 2글자 매칭·단축과목명 복원·시수표 자동 동기화(`xlsx_import_comcigan.go`, `comcigan_import_test.go`), 교실보드 타학년 행사 숨김 필터(`eventAppliesToClass`) 및 수업 없는 교시 종료·공강 표기 수정(`ClassroomBoardView.jsx`) 완료
  * [x] **클라이언트 접속 시 자동 업데이트 · 자동 로그인 유지 · 최근 접속자 자동 복원 (`v0.2.21` 정식):** 서버 패치 감지 시 데스크톱 클라이언트 자동 업데이트 안내 팝업(`UpdateNotificationBanner.jsx`), `자동 로그인 유지 (개인 PC 권장)` 체크박스(`eventStore.js`) 및 최근 접속 교사의 과목·성명·로그인 방식 자동 복원(`LoginView.jsx`) 완료
  * [x] **교과 교사 교실보드 수업 한줄 전달(오늘·내일 예약) 및 상단 꼬미 말풍선 연동 (`v0.2.22` 정식):** 교사 대시보드에서 오늘·내일(다음 등교일) 수업에 대한 한줄 전달 등록·삭제(`LessonNoticeQuickCard.jsx`, `handlers_lesson_notice.go`) 및 교실보드 시간표 교시 행(`ClassroomLessonGrid.jsx`)·상단 꼬미 말풍선 실시간 연동 완료
  * [x] **3차 정밀 점검 안정화 · 수업 중 자동 업데이트 유예(10초) · `VERSION` 단일 관리 (`v0.2.23` 정식):** 토스트 남은 시간 바 동작 줄이기 환경 정상화·호버 일시정지(`motion-prompt.css`), `VERSION` 단일 원본 체계 및 `TestVersionConsistency` 도입, 수업 중·모달·드래그 중 자동 업데이트 유예 및 10초 카운트다운(`UpdateNotificationBanner.jsx`), 수업 한줄 전달 7일 초과 자동 정리·14일 예약 제한(`handlers_lesson_notice.go`), 자동 업데이트 감시 중복 로그 제거·무인 적용 옵션(`KKOMI_AUTO_APPLY_UPDATE`), 컴시간 과목 3단계 정밀 매칭 및 과목 불일치 경고(`xlsx_parser.go`) 완료
  * [x] **시간표 편성 순서 개편(`1. 창체·협업 → 2. 시수 배정`) 및 비교과 수동배분 전체 드롭다운·직접입력 지원 (`v0.2.24` 정식):** 시간표 편성 5단계를 창체·협업 우선 흐름으로 개편(`TimetablePlanningView.jsx`, `CurriculumLoadManager.jsx`)하고, 비교과 수동 추가를 우리 학교 창체·협업 슬롯 + 편제표 비교과 + 기본 프리셋 전체 드롭다운 및 `직접 입력...` 방식으로 개선(`SchoolWideExtraBalancePanel.jsx`) 완료
  * [x] **주중·월중 행사 3종 개선, 교실보드 담임·교과 전달 자동 만료, 교직원 설문조사·통계 폼빌더 및 시간표 편성 5단계 UI/UX 통합 개편 (`v0.2.25` 정식):** 교직원 대상 행사·모달 입력·교과수업 이수 인정 기본 ON(`CalendarView.jsx`, `ledger.go`), 담임·교과 전달 시종시간표 종료/만료일시 자동 숨김(`handlers_homeroom_notice.go`, `handlers_lesson_notice.go`), 전 교사 생성·7종 문항·이미지/표 첨부·익명 분리·엑셀 출력 지원 교직원 설문조사(`survey/`, `SurveyView.jsx`), 겸임교사 총 시수 합산·순회오심 평균 제외(`schoolWideLoadBalancer.js`), 되돌리기 버튼 4·5단계 한정·편성 5단계 카드 재배치·과목 클릭 시 반 배정표 직행(`TimetablePlanningView.jsx`, `DeptSubmissionReviewCard.jsx`, `DraftFeedbackCard.jsx`) 및 결보강 장판지 툴바 1줄 정렬 완료
  * [x] **설문조사 응답자 화면 미리보기 및 원클릭 교사 교체·인수인계(휴직·전출입) (`v0.2.26` 정식):** 설문 폼빌더·목록 카드 즉시 미리보기(`SurveyRespondModal.jsx`, `SurveyBuilderModal.jsx`), 학기 중 휴직·기간제 교체 및 다음 학년도 전출→전입 시 시간표·시수표·담임·공강 제약·예정 시험감독·권한 일괄 이관 및 과거 정산 이력 보존·전임 교사 비활성(로그인 차단·대타 제외) 처리(`handlers_teacher_replace.go`, `TeacherReplaceModal.jsx`) 완료
  * [x] **설문 통계 인터랙티브 차트·Motion Prompt 풀스윕 게이지·인쇄/PDF 업그레이드 (`v0.2.27` 정식):** 응답률 풀스윕(`0%→100%→실제값`) 게이지 차트(`#229`)·숫자 카운트업(`#007`)·도넛 차트·5점 척도 세로 히스토그램·100% 누적 가로 막대(`#232`) ↔ 대각선 웨이브 히트맵(`#227`) 전환 및 통계 한 장 인쇄/PDF 출력(`SurveyStatsCharts.jsx`, `SurveyStatsModal.jsx`, `motion-prompt.css`) 완료
  * [x] **교육메신저 공개 링크 설문 응답, 설문 시작~마감 기간 설정 및 참고 파일 첨부 (`v0.2.28` 정식):** 무로그인 보안 토큰 링크(`/?survey=토큰`)·원클릭 메신저 안내문 복사·익명/기명(교사 명단 드롭다운·성명 수기 입력) 응답(`PublicSurveyPage.jsx`, `public.go`), 달력·시간 시작~마감 기간 제어 및 한글·PDF·엑셀 등 최대 15MB 참고 파일 첨부·다운로드(`SurveyBuilderModal.jsx`, `handlers_survey.go`) 완료
  * [x] **수업운영(수업교환·대강·보강) 재정비 1차 Gitea 프리뷰 (`v0.2.29-rc.1` 프리뷰):** 대강 건별 시수 인정·사후 변경 이력·학교 정책 변경 영향 확인, 미인정 대강 연결 보강, 수업 대체형 보강 신청·동의·승인과 학기별 예상 여유 시수, 승인 보강 보류·미실시 정정·개별 취소·일정 재편성, 수업교환 참여 교사 동의 보호, 원수업 미실시 원장 반영 방식 선택과 중복 차감 방지 (상세: `docs/release-notes/v0.2.29-rc.1.md`)
* **🔄 운영 및 현장 검증 (`v0.2.29-rc.2` Gitea 프리뷰 · 최신 정식 `v0.2.28`):**
  * [ ] Windows 교무실 환경(`꼬미시간서버.exe` + `꼬미시간.exe`) 및 웹 체험 서버(`https://time.gguk.link`) 실사용 운영 및 원클릭 자동 업데이트 검증
  * **알려진 사항:** `gorilla/websocket v1.5.3`의 `GO-2026-6278`은 아직 업스트림 패치 버전이 없으며, 공개 체험 모드에서는 `KKOMI_ALLOWED_ORIGINS`로 허용 출처를 제한해 운영합니다. 리버스 프록시 뒤에서 실제 클라이언트 IP 기반 로그인 잠금을 쓰려면 환경변수 `KKOMI_TRUSTED_PROXIES`(쉼표 구분 IP/CIDR)를 설정하세요.
* **📋 구현 예정 (우선순위별 확정 백로그 · 상세: [ROADMAP.md](ROADMAP.md)):**
  * **공동 기획 초안:** [수업운영 기획](docs/협업/수업운영-기획.md) · [작업분담과 질문](docs/협업/작업분담과-질문.md). 학교 운영 기준은 사용자 확인 전 미확정입니다.
  * **보강 안전장치·수업 대체형 보강(서버/API):** 빈 교시 보강은 기존 수업과 겹치면 거부합니다. 보강 교사의 공강 시간에 대상 학급의 원수업을 보강 과목으로 바꾸는 수업 대체형 보강(`makeupMode: "REPLACE_LESSON"`)을 지원합니다. 서버가 실제 날짜 시간표에서 원수업·내어주는 교사(`partnerId`)를 정하고, 보강 교사 공강·교실·분반·행사·고정 수업·기존 대강/보강 중첩을 검증하며, 수업교환과 같은 상대 동의·일과계 승인(즉시 반영·사유 있는 예외 승인 포함)을 거칩니다. 신청 뒤 원수업이 바뀌면 승인을 거부(409)합니다. 여유 시수 자동 계산과 별개로 승인 시 일과계의 여유 확인 메모(`donorSurplusConfirmed`·`donorSurplusNote`)가 필수이며, 내어준 과목의 시수 차감은 미확정이라 원장 기존 계산에 반영하지 않고 `donatedPlannedHours`·`donatedDoneHours` 참고값만 표시합니다. 후보 조회는 `GET /api/timetable/makeup-replace-candidates`(조건 충족 시 예상·기준·여유 시수 표시)이며 신청·동의·승인 화면과 연결되어 있습니다. 수동 보충완료와 연결 보강의 중복 집계를 방지합니다. 승인 뒤 원수업 변경·행사로 실제 시간표에 적용되지 못한 승인 보강은 원장에서 추가·예정·실시로 세지 않고 보류(`heldMakeupHours`·`makeupHeldCount`·`heldMakeupIds`)로 표시하며, 적용 중인 보강을 덮거나 무시하게 되는 일회성 변경 승인은 409로 거부합니다. 일반 교사 신청의 요청 ID·처리 기록·예외 확정 값은 서버가 정하고 기존 ID 신청은 409입니다.
  * **수업운영 수정 진행:** 대강 시수 원장의 학교 설정 조회와 대리 신청 시 원수업 교사 집계, 주차 교환 후보 탐색의 날짜 불일치 처리를 수정했습니다. 대리 신청의 교사별 결강·미보충 집계도 회귀 검증합니다. 대강 건별 시수 인정 판정(일반 기준과 다르면 사유 필수)과 사후 변경 이력(이전 판정·변경자·시각·사유)을 서버/API로 기록하며, 일과계·원수업 교사·대강 교사만 이력을 볼 수 있습니다(승인·이력 화면 연결). 타교과 대강 인정 설정을 바꾸면 지난 일반 기준 대강의 인정 여부가 소급 변동되므로, 서버가 영향 건을 미리 보여 주고 일과계가 건별로 기존 결과 보존 또는 소급 적용을 선택·사유 기록한 뒤에만 반영합니다(일반 설정 저장은 영향 건이 있으면 거부하며 설정 화면에서 영향을 확인). 보강(시수확보 보충)은 미인정 대강에 연결해 신청할 수 있고(`linkedSubstitutionId`), 그 대강을 인정으로 바꿀 때 실시 전 연결 보강은 유지·취소를 함께 정하며 이미 실시한 보강은 기록을 유지합니다. 취소한 보강은 삭제하지 않고 취소 상태로 보존해 관련 교사에게 알리고, 유지·실시 보강은 원장에 추가 시수의 예정·실시로 구분해 표시합니다(사후 변경 화면에서 유지·취소 선택). 수업운영 전체 기능은 계속 개발 중입니다.
  * [ ] **수업교환·대강·학기 시수 보강 재정비:** 한 달 이후 수업교환과 변경 이력 정합성, 대강의 교사·과목 및 건별 시수 인정, 학기별 부족·초과 과목을 연결한 보강 편성, 원장·승인·출력 검증. 현재 타교과 인정 설정 미반영, 관리자 대리 신청의 결강 집계 오류, 학기 날짜 구분 및 실제 대체 수업 없는 보충완료 처리 등 개선이 필요합니다. [상세 구현 예정 및 검증 범위](ROADMAP.md)
  * [ ] **`v0.3.x` ~ `v1.0` 중·장기:** 고교학점제 학생 개인별 이동수업 시간표 생성·배포, 교무실 TV 전광판(키오스크) 전용 모드, GitHub 정식 릴리즈 채널 전환 및 macOS 자동 업데이트, Windows 서버 부팅 자동실행 도우미, 학년도 마감 아카이브 및 신학년도 이관 마법사

보강 적용 보류 건은 원장·승인 내역·나이스 입력 도우미에서 미반영으로 구분하며 나이스 복사에서 제외합니다.

보강 후보는 편제 주당 시수와 기준 주수(기본 17주), 학기별 확정 학사일정 및 시간표를 이용해 예상 여유를 표시합니다. 대강·분반 등으로 정확한 계산이 어려우면 수동 확인으로 표시합니다. 기준 주수는 학기별로 설정하며 미설정 시 기존 공통 주수, 그마저 없으면 17주를 사용합니다.

승인 시 최신 자료로 여유를 재검증하며, 자동 계산이 불가능한 경우에는 일과계의 수동 확인을 유지합니다.

승인된 수업 대체 보강은 일과계 전용 재확인 API에서 적용 보류·예상 시수 부족·수동 확인·정상 상태를 조회합니다. 일정 변경 시 자동 취소하지 않습니다. 학기 원장에서 학기별 주수를 설정하고 재확인 목록을 조회할 수 있습니다.

날짜가 지난 보강은 일과계가 사유를 남겨 미실시로 정정하거나 복원할 수 있으며, 서버는 이력과 감사 기록을 보존합니다. 미실시 정정 사유·처리자는 일반 교사 목록과 알림에서 숨기며 원수업의 실제 실시 여부는 확인 필요로 구분합니다. 시간표·원장·나이스 도우미에서 확인 필요 상태를 표시하며, 참고용 나이스 엑셀은 해당 건을 시수 합계에서 제외합니다.

실시 전 승인 보강 개별 취소 서버 API를 구현했으며 일과계 사유·이력을 보존하고 교사에게 알립니다. 개별 취소와 연동 취소 화면에서 당일 보강의 실제 미실시 확인을 받습니다. 당일 보강 취소는 `confirmSameDayNotHeld: true`(실제 미실시 확인)가 없으면 409로 거부합니다. 대강 인정 변경·정책 변경의 연결 보강 CANCEL도 같은 시간표 정합성 검사를 트랜잭션 안에서 적용해 위반 시 409로 전체 롤백하며, 연동 취소 알림 자료는 비공개 기록을 지워 보냅니다.

대강 인정·학교 정책 변경으로 당일 승인 보강을 취소할 때도 보강별 미실시 확인을 서버에서 요구하며, 화면에서 보강별 확인을 받으며 평일 당일 시간표 충돌도 회귀 검증합니다.

보강 일정 재편성 서버는 새 신청의 최종 승인 전까지 기존 보강을 유지하고 승인 시 두 건을 원자적으로 교체합니다. 신청·동의·승인 화면을 연결하고 기존·새 보강 교사와 새 내어주는 교사의 동의 상태를 표시합니다.

일반 교사의 수업교환·결근 대책 신청에 포함된 상대 동의 값은 서버에서 초기화하며 상대 교사가 직접 동의해야 합니다. 서버는 신청 자료의 교사 값 대신 실제 시간표(일회성은 해당 주차, 정규는 정규 시간표)에서 원수업·교환 수업 교사(협력 교사 포함)를 다시 찾아 `verifiedParticipantIds`와 `partnerAgreements`에 넣고 셀·연쇄 단계 교사 값을 고칩니다(`request_participants.go`). 다른 교사 수업의 교환·대강을 신청하면 원수업 교사 전원이 동의해야 하고, 본인 수업 대강은 대강 교사만 동의합니다. 승인 때 다시 확인해 신청 뒤 원수업 교사가 바뀌면 새 교사를 미동의로 보고 사유 있는 예외 확정만 허용합니다. 일과계 즉시 반영·사전 합의 확인은 확인된 원수업 교사까지 대리 확인으로, 일과계가 등록한 대강은 원수업 교사 확인을 갈음합니다. 개별 동의 기록이 있는 기존 대기 건은 기록에 없는 원수업 교사도 동의해야 합니다. 화면 정합성은 진행 중입니다.

일반 브라우저 실시간 연결은 접속한 서버 주소를 사용하며 실제 WebSocket 연결 상태를 표시합니다. 독립 검토는 제공자 사용량 제한으로 완료되지 않았습니다.

일회성 대강 적용 시 실제 원수업 교사가 해당 신청의 동의 대상인지 다시 확인하고 불일치하면 시간표 적용을 보류합니다. 보류된 일회성 대강은 원장 집계에서 제외하고, 주차 교환은 양쪽을 함께 보류합니다. 나이스 화면과 기타 보고서 정합성은 검토 중입니다.

연결된 여러 주의 시간표를 확정 순서로 함께 계산해 주차 교환을 양쪽에 일관되게 반영합니다. 과거 보류 중 실제 실시 여부를 확정할 수 없는 건은 확인 필요로 분리합니다. 보류 이력은 시간표 변경 이벤트 후 백그라운드에서 갱신하며 후보·승인 검증에도 반영합니다. 서버가 중지된 동안 기록하지 못한 건은 확인 필요로 남습니다.

미실시 보강의 원수업 실시·미실시 확인을 화면과 서버에 연결했습니다. 보류 이력은 당일 변경을 확인 필요로 구분하고 자정 경계와 백업 복원 경합을 방어합니다.

# 결보강 신청 화면과 일회성 대강 원수업 확인

주간 시간표 위 `결보강 신청` 줄에서 수업교환 탐색·대강 신청·빈 교시 보강·수업 대체 보강을 바로 엽니다. 대강·보강 버튼은 `신청 · 승인함` 탭의 해당 양식으로 이동하며, 예전 수동 맞교환 양식 대신 수업교환은 탐색 모달·드래그·클릭으로 신청합니다.

| 항목 | 처리 |
| --- | --- |
| 드래그 지원 범위 | 개별 학급 시간표: 이동·1:1 맞교환·삼각/사각 연쇄교환·블록 이동. 전체 학급 보기: 클릭 2번 이동·맞교환. 대강·보강은 드래그 미지원(신청 버튼 이용) |
| 빈 교시 보강 | 선택 날짜 주차 시간표가 실제로 로드됐을 때만 교시별 학급 빈 교시·보강 교사 공강·행사를 표시(이전 주·정규 시간표로 대신하지 않음). 미인정 대강 연결·일과계 즉시 반영 지원, 최종 충돌 판정은 서버 |
| 대강 원수업 | 일회성 대강은 선택 날짜 실제 주차 셀 ID만 제출. 행사 막힘·승인 보강 칸은 신청 불가, 이미 대강된 칸·지난 날짜는 확인 필요 |
| 서버 원수업 고정 | 신청 저장·승인 때 그 날짜 실제 칸에서 원수업을 확인해 ID·교사를 고정하고 `sourceSlotRule: EXACT_ID` 기록. 이후 반영·보류·동의 대상은 그 ID 칸만 봄. 요일·과목·ID 불일치나 ID 없는 분반 칸 다수는 409, 빈 칸은 반영 때 보류 |
| 기존 자료 | 규칙 값 없는 기존 승인 대강은 예전 칸 찾기를 유지해 소급 변경 없음. 기존 대기 건은 승인 때 확인·고정 |
| 신청 뒤 교사 변경 | 승인 때 신청 자료 기준 참여 교사와 비교해 새 원수업 교사는 미동의로 보고 사유 있는 예외 확정만 허용 |
| 보강 덮어쓰기 재검사 | 승인 때 참여 교사 재확인으로 원수업 교사가 바뀌면(원수업이 승인 수업 대체 보강으로 바뀐 경우 등) 최종 참여 교사 기준으로 다시 검사. 일반 승인·예외 확정·결근 대책 일괄 승인 모두 승인 보강 칸을 덮으면 409(대기 유지) |
| 반영 허용 교사 고정 | 원수업 ID 칸(EXACT_ID) 일회성 대강은 승인 때 실제 원수업 교사(협력 교사 포함)를 `sourceTeacherBinding`으로 한 번 고정. 이후 범위 밖 교사가 그 수업을 맡으면 반영하지 않고 보류(원래 교사로 돌아오면 다시 반영). 신청 자료로 보낸 고정 값은 무시 |
| 이력 보존 | 참여 교사 목록·개별 동의 기록은 지우거나 줄이지 않음. 승인은 대기 상태에서만 가능해 재승인으로 고정 값이 바뀌지 않음 |
| 빈 칸·기존 승인 건 | 승인 때 칸이 비었으면 빈 범위로 고정해 나중에 들어온 수업에는 반영 안 함(보류). 고정 기록 없는 기존 승인 건·정규 대강은 예전 검사 그대로(소급 변경 없음) |
| 결근 대책 일괄 등록 | 모든 항목을 한 트랜잭션으로 저장·즉시 승인. 한 건이라도 실패하면 전체 롤백(실패 항목 번호 안내, 재전송해도 중복 없음). 시간표 충돌 409, 입력 오류 400 |

미결: 대강·보강 드래그, 이미 대강된 칸 재대강 시 기존 대강 자동 취소 없음, 화면의 동의 대상·빈 교시 표시는 안내용(최종 판정은 서버), 나이스·기타 보고서 정합성 검토.

# 자동 출장 대강 동기화와 일과계 확인

행사 인솔 출장·외부 시험감독 파견으로 자동 생성되는 출장 대강(`EVENT_TRIP`·`EXTERNAL_TRIP`)은 행사·공고가 바뀔 때마다 서버가 현재 원천 상태로 다시 맞춥니다. 일과계는 `신청 · 승인함`의 자동 출장 대강 확인 카드에서 확인 목록·철회 목록을 봅니다.

| 항목 | 처리 |
| --- | --- |
| 동기화 기준 | 트랜잭션 안에서 다시 읽은 현재 행사·공고·시간표로 계산. 같은 발생분은 원천 종류·ID·날짜·교사·칸으로 판정(원천 ID 정확히 일치) |
| 대기 건 | 동의·ID·등록 시각을 보존하고 자동 생성 값만 갱신. 대상에서 빠지면 삭제 |
| 승인 건 | **원천 변경·삭제로 자동 취소·삭제하지 않음.** 확인 목록에 `SOURCE_REMOVED`(원천 삭제·취소)·`NOT_TARGET`(날짜·교사·교시 변경)로 표시, 다시 대상이 되면 표시만 해제 |
| 두 날짜 동시 집계 | 같은 원천·교사의 새 날짜 건도 승인되면 옛 날짜 승인 건과 함께 원장·주차 시간표에 반영됨(`doubleApplied`). 일과계가 옛 건을 확인·정리해야 함 |
| 반려 건 | 행사 수정으로 되살리지 않음 |
| 명시 취소 | 일과계 전용, 사유 필수. 오늘 건은 실제 대강 미실시 확인(`confirmSameDayNotHeld`), 지난 건은 출장·대강이 없었다는 정정 확인(`confirmPastNotHeld`, 원장 소급 변경)이 없으면 409 |
| 취소 거부(409) | 원천이 지금도 대상으로 함, 이미 취소, 화면이 본 상태와 다름, 연결된 진행 중 보강 있음, 대강 칸 밖 주차 시간표 변화, 되살아나는 원수업 교사의 같은 시각 일회성 수업 충돌 |
| 취소 결과 | `CANCELLED`로 기록 보존(취소 이력·감사 로그), 원장·시간표·나이스에서 제외, 관련 교사 알림(사유 숨김). 복원 기능 없음 |
| 대기 신청 경고 | 같은 날짜·칸에 걸린 승인 대기 신청은 막지 않고 ID·경고로 표시. 연쇄 교환 중간 단계와 날짜 없는 정규 변경 신청까지 포함 |
| 철회 | 대기 건을 신청 취소하면 철회 기록을 남겨 행사 수정으로 같은 건이 다시 생기지 않음 |
| 재발행 | 일과계가 사유를 남겨 새 ID **대기 건**만 생성(동의 새로 받음, 원장 반영은 승인 때). 지난 날짜는 사후 등록 확인(`confirmPastReissue`) 필수, 없으면 409. 이미 재발행·원천 대상 아님·같은 발생분 처리 기록 있음도 409 |
| 날짜 기준 통일 | 확인 목록의 `executionState`(미래·당일·과거)와 명시 취소·재발행 모두 같은 서버 기준일(`TodayDate`)을 사용해 자정 경계 판정이 일치함 |

한계: 출처 기록이 없는 예전 자동 출장 건은 예전 ID 형식이 요청 내용(교사·칸·날짜)과 맞을 때만 식별합니다. 식별되지 않으면 사용자가 만든 출장 대강으로 보고 동기화·확인 목록·철회 기록 대상에서 빠지므로 일과계가 직접 확인해야 합니다. 하루 행사·여러 날 행사로 해석이 둘이면 현재 행사 기록으로 고르며, 명시 취소는 어느 해석이든 지금 대상이면 거부합니다.

# 최근 알림 공개 범위와 처리자 익명화

| 대상 · 경로 | 동작 |
| --- | --- |
| 일반 교사 `GET /api/events/recent` | 서버 메모리 이벤트 버스 최근 300건 중 WebSocket과 동일한 수신 대상(전체 알림 또는 본인 대상 알림)만 `payload`·대상 목록 없이 최신순 최대 30건 제공. 메모리 보관이라 서버 재시작 시 비워짐 |
| 일과계 `GET /api/events/recent` | 최고관리자 포함 감사 로그 원본(처리자·사유 포함) 유지 |
| 일과계 처리 알림(WebSocket·최근 알림) | 보강 미실시 정정/복원·보강 개별 취소·원수업 확인·연동 보강 취소·자동 출장 대강 명시 취소/재발행 알림은 최상위 `actor`를 `"일과계"`(`actorId` 비움)로 익명화(처리자·사유 원본은 감사 기록에만 보존) |

# 원수업 미실시 원장 반영

연결 보강 처리 사유와 처리자는 일반 교사의 이력·알림 자료에 표시되지 않습니다. 수신자가 없는 개별 알림은 전송하지 않으며, 초기화 또는 백업 복원 후에는 이전 메모리 알림이 지워집니다.

학기 원장에서 원수업 미실시 확인을 참고 표시, 시수 차감 또는 시수 차감과 결손 관리로 반영할 수 있습니다. 기본값은 참고 표시이며, 기준 변경은 기존 확인 건에 미치는 영향을 확인하고 사유를 남겨야 합니다.


차감 방식에서도 다음 확인 건은 원장 실제 시수를 바꾸지 않고 원장 요약에 건수로 따로 표시합니다.

| 경우 | 처리 |
| --- | --- |
| 같은 날짜·학급·교시·과목에 미인정 대강·미보강 결강 결손이 이미 있음 | 이중 차감 방지로 제외 |
| 원수업 학급·과목의 정규 원장 행이 없음 | 제외 |
| 현재 학기 기간이 없고 다른 학기 기간만 설정됨 | 그 기간 안 날짜는 학기 밖, 나머지는 수동 확인(소급 차감 안 함) |
| 두 학기 기간이 모두 없음 | 기존처럼 날짜로 거르지 않음 |

영향 미리보기 뒤 원수업 확인·시간표·설정이나 결손 보충완료 표시가 바뀌면 변경이 거부되므로 영향을 다시 확인해야 합니다. 시간표 초기화 시 반영 방식 변경 이력도 함께 지워지며(감사 로그와 초기화 전 백업에는 남음) 방식은 참고 표시로 돌아갑니다.
