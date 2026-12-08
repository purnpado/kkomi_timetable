#!/usr/bin/env bash
set -euo pipefail

# VERSION 파일의 단일 버전 값을 docker-compose.yml 2종과 client/frontend/package.json에 동기화합니다.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ ! -f "$ROOT_DIR/VERSION" ]; then
  echo "[오류] 저장소 최상단에 VERSION 파일이 없습니다."
  exit 1
fi
VER="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
if [ -z "$VER" ]; then
  echo "[오류] VERSION 파일이 비어 있습니다."
  exit 1
fi

ROOT_DIR="$ROOT_DIR" VER="$VER" python3 - <<'PYEOF'
import os
import re

root = os.environ["ROOT_DIR"]
ver = os.environ["VER"]

for rel in ["docker-compose.yml", "deploy/docker-compose.yml"]:
    p = os.path.join(root, rel)
    raw = open(p, encoding="utf-8").read()
    updated = re.sub(r'(\$\{KKOMI_VERSION:-)([^}]+)(\})', rf'\g<1>{ver}\g<3>', raw)
    if updated != raw:
        open(p, "w", encoding="utf-8").write(updated)
        print(f"[동기화] {rel} -> {ver}")

pkg = os.path.join(root, "client/frontend/package.json")
raw = open(pkg, encoding="utf-8").read()
updated = re.sub(r'("version"\s*:\s*")([^"]+)(")', rf'\g<1>{ver}\g<3>', raw, count=1)
if updated != raw:
    open(pkg, "w", encoding="utf-8").write(updated)
    print(f"[동기화] client/frontend/package.json -> {ver}")

print(f"[완료] VERSION({ver}) 기준 동기화가 끝났습니다. README.md · AGENTS.md · ROADMAP.md 문구도 함께 확인하세요.")
PYEOF
