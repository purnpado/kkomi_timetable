# 🚀 꼬미시간 (`time.gguk.link`) Proxmox Dockge 배포 가이드

> **SSOT 배정 정보 (`proxmox` 관제 저장소 등록 완료)**
> - **도메인:** `https://time.gguk.link`
> - **내부 포트:** `127.0.0.1:18086`
> - **공용 DB:** MariaDB 11.4 (`192.168.100.110:3306`) → `kkomi_timetable_db` / `kkomi_timetable_user`
> - **스택 경로:** LXC 100 (`192.168.100.110`) `/opt/stacks/kkomi_timetable`

---

## 1단계: 공용 MariaDB 전용 DB · 계정 1회 생성
LXC 100(`192.168.100.110`)에서 아래 명령으로 전용 DB와 계정을 생성합니다. (기존 운영 DB 무접촉)
```bash
docker exec -i mariadb mariadb -uroot -p < /opt/stacks/kkomi_timetable/deploy/init_mariadb.sql
```
*(실행 전 `init_mariadb.sql`의 비밀번호를 실제 비밀번호로 바꿔 주세요.)*

## 2단계: 스택 코드 배치 및 `.env` 설정
```bash
cd /opt/stacks
git clone https://gitea.gguk.link/purnpadosori/kkomi_timetable.git kkomi_timetable
cd /opt/stacks/kkomi_timetable/deploy
cp .env.example .env
nano .env   # KKOMI_DB_DSN 비밀번호 입력
```

## 3단계: Dockge 배포 및 헬스 체크
* **CLI 배포:**
  ```bash
  cd /opt/stacks/kkomi_timetable/deploy
  docker compose up -d --build
  ```
* **또는 Dockge 웹 UI (`http://192.168.100.110:5001`):** `/opt/stacks/kkomi_timetable/deploy` 스택 Deploy 클릭
* **동작 확인:**
  ```bash
  curl -s http://127.0.0.1:18086/api/health
  ```
  `{"status":"ok","publicDemo":true,...}` 응답이 나오면 정상입니다.

## 4단계: Nginx Proxy Guard (`https://192.168.100.110:81`) 도메인 연결
1. **Proxy Host 추가:**
   * **Domain Names:** `time.gguk.link`
   * **Scheme:** `http` / **Forward Hostname:** `127.0.0.1` / **Forward Port:** `18086`
   * **WebSockets Support:** **반드시 켜기 (ON)** *(실시간 결보강·동의 알림용)*
2. **SSL 탭:** Let's Encrypt 신규 인증서 발급, **Force SSL 켜기**, **HTTP/2 지원 켜기**.

## 5단계: 4종 동시 업데이트 운영 방법
* Gitea 릴리즈(`scripts/release_gitea_preview.sh v0.2.1-rc.N`) 1회 실행 시 아래 3개 바이너리가 동시 게시됩니다.
  1. `kkomi-timetable-server-linux-amd64` (웹서버 + **내장 웹 클라이언트**)
  2. `kkomi-timetable-server.exe` (Windows 공용 PC 서버 + **내장 웹 클라이언트**)
  3. `kkomi-timetable-client.exe` (Windows 교사 PC 클라이언트)
* **`time.gguk.link` 웹서버 자동 업데이트:**
  * 관리자(`kim` / `1234`)로 로그인 → `[권한·백업·업데이트 > 업데이트·배포]`에서 Gitea 읽기 토큰을 1회 등록해 두면, 새 릴리즈 감지 시 **`[서버+클라이언트 전체 업데이트]`** 클릭만으로 `/app/live/kkomi-timetable-server`가 최신 Linux ELF 바이너리로 자동 교체·재기동되며 **웹 클라이언트까지 즉시 최신 버전**으로 갱신됩니다.
  * **무인 자동 적용 옵션 (`KKOMI_AUTO_APPLY_UPDATE=1`, 공개 체험 서버 전용):** 기본값은 꺼짐(학교 서버는 관리자가 직접 눌러 적용)입니다. 공개 체험 서버처럼 새 릴리즈가 올라오면 사람 손 없이 자동 적용·재기동하고 싶을 때만 `.env` 또는 `docker-compose.yml`에 `KKOMI_AUTO_APPLY_UPDATE=1`을 설정하세요.
* **리버스 프록시 신뢰 IP 설정 (`KKOMI_TRUSTED_PROXIES`):** Nginx Proxy Manager 등 프록시 뒤에서 실제 접속자 IP 기준으로 로그인 실패 잠금을 적용하려면 환경변수 `KKOMI_TRUSTED_PROXIES`(예: `172.18.0.0/16,192.168.0.10`)에 프록시 IP/CIDR을 지정하세요. (기본 신뢰: `127.0.0.1`, `::1`)
