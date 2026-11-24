#!/bin/sh
set -eu

LIVE_BIN="/app/live/kkomi-timetable-server"
SEED_BIN="/app/seed_bin/kkomi-timetable-server"

# 최초 기동 또는 볼륨이 비어 있을 때 이미지 내장 바이너리를 실행 볼륨(/app/live)으로 복사
# 이후 Gitea/GitHub 자가 업데이트 시 /app/live/kkomi-timetable-server가 최신 ELF로 자동 교체됨
if [ ! -x "$LIVE_BIN" ]; then
  cp "$SEED_BIN" "$LIVE_BIN"
  chmod +x "$LIVE_BIN"
fi

exec "$LIVE_BIN" "$@"
