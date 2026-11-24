#!/usr/bin/env bash
# ==============================================================================
# 꼬미시간 (KkomiTimetable) — Proxmox LXC 100 (/opt/stacks/kkomi_timetable) 원클릭 자동 배포 스크립트
# 실행 위치: LXC 100 쉘 (또는 PVE 호스트에서 pct exec 100 -- bash /opt/stacks/kkomi_timetable/scripts/deploy_nas.sh)
# ==============================================================================
set -euo pipefail

STACK_DIR="/opt/stacks/kkomi_timetable"
REPO_URL="https://gitea.gguk.link/purnpadosori/kkomi_timetable.git"
DB_NAME="kkomi_timetable_db"
DB_USER="kkomi_timetable_user"

git config --global credential.helper store 2>/dev/null || true

mkdir -p /opt/stacks "${STACK_DIR}/data" "${STACK_DIR}/live"
LOG_FILE="${STACK_DIR}/data/deploy.log"
exec > >(tee -a "${LOG_FILE}") 2>&1

echo "===================================================="
echo " 🐾 꼬미시간 (time.gguk.link) NAS Docker 스택 자동 배포 시작"
echo " 시각: $(date '+%Y-%m-%d %H:%M:%S')"
echo "===================================================="

# 1. 저장소 클론 또는 최신화
if [ ! -d "${STACK_DIR}/.git" ]; then
  echo "▶ [1/4] Gitea에서 꼬미시간 저장소 클론..."
  rm -rf "${STACK_DIR}"
  git clone "${REPO_URL}" "${STACK_DIR}"
else
  echo "▶ [1/4] 기존 스택 저장소 최신화 (git pull)..."
  git -C "${STACK_DIR}" fetch origin main
  git -C "${STACK_DIR}" reset --hard origin/main
fi
echo "   현재 적용 커밋: $(git -C "${STACK_DIR}" log -1 --oneline)"

cd "${STACK_DIR}"
mkdir -p "${STACK_DIR}/data" "${STACK_DIR}/live"

# 2. .env 자동 생성 (이미 있으면 기존 DB 비밀번호 유지)
if [ -f "${STACK_DIR}/.env" ]; then
  echo "▶ [2/4] 기존 .env 설정 파일을 유지합니다."
  DB_PASS=$( (grep -E '^KKOMI_DB_PASSWORD=' "${STACK_DIR}/.env" 2>/dev/null || true) | cut -d= -f2- | tr -d '"' | tr -d "'" | tr -d '\r' )
fi
if [ -z "${DB_PASS:-}" ]; then
  echo "▶ [2/4] 보안 난수로 .env 설정 파일을 자동 생성합니다..."
  DB_PASS=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)
  umask 077
  cat > "${STACK_DIR}/.env" <<EOF
KKOMI_VERSION=0.2.1-rc.4
KKOMI_DB_PASSWORD=${DB_PASS}
KKOMI_DB_DSN=${DB_USER}:${DB_PASS}@tcp(192.168.100.110:3306)/${DB_NAME}?charset=utf8mb4&parseTime=true&loc=Local
EOF
fi

# 3. 공용 MariaDB(mariadb 컨테이너)에 전용 DB 및 최소 권한 계정 자동 생성
#    (주의: sky_bentobox 등 타 프로젝트 DB는 절대 건드리지 않음)
echo "▶ [3/4] 공용 MariaDB에 ${DB_NAME} 및 ${DB_USER} 권한 설정..."
cat <<SQL | docker exec -i mariadb sh -lc 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mariadb -u root'
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${DB_USER}'@'%' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'%' IDENTIFIED BY '${DB_PASS}';
CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASS}';
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
ALTER USER '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'%';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'127.0.0.1';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'localhost';
FLUSH PRIVILEGES;
SQL

# 4. Docker 이미지 빌드, 컨테이너 기동 및 NPG 네트워크 자동 연결
echo "▶ [4/4] 꼬미시간 컨테이너 빌드 및 기동 (127.0.0.1:18086 -> 18086)..."
docker compose build
rm -f "${STACK_DIR}/live/kkomi-timetable-server"
docker compose up -d --force-recreate

for net in $(docker inspect npg-proxy --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' 2>/dev/null || true); do
  if [ "$net" != "host" ] && [ "$net" != "none" ]; then
    docker network connect "$net" kkomi_timetable 2>/dev/null || true
  fi
done

echo "===================================================="
echo " ✅ 꼬미시간 컨테이너 배포 완료!"
echo " - 내부 헬스 체크: curl -s http://127.0.0.1:18086/api/health"
echo " - 이제 NPG [프록시 호스트 추가 -> Docker 컨테이너 선택]에서"
echo "   'kkomi_timetable' (포트 18086)을 선택하고 time.gguk.link로 연결하세요!"
echo "===================================================="
