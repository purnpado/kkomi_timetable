#!/bin/sh
set -eu

LIVE_BIN="/app/live/kkomi-timetable-server"
SEED_BIN="/app/seed_bin/kkomi-timetable-server"

# 최초 기동이거나, Docker 재빌드된 내장 바이너리(SEED_BIN)가 기존 볼륨(LIVE_BIN)보다 최신이면 교체합니다.
# 이후 Gitea/GitHub 자가 업데이트 시 LIVE_BIN이 더 최신 시각으로 덮어씌워지므로 자가 업데이트본이 유지됩니다.
if [ ! -x "$LIVE_BIN" ] || [ "$SEED_BIN" -nt "$LIVE_BIN" ]; then
  cp "$SEED_BIN" "$LIVE_BIN"
  chmod +x "$LIVE_BIN"
fi

exec "$LIVE_BIN" "$@"
