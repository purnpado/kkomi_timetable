#!/usr/bin/env bash
set -euo pipefail

GITEA_URL="${GITEA_URL:-https://gitea.gguk.link}"
GITEA_USER="${GITEA_USER:-purnpadosori}"

GITEA_URL="$GITEA_URL" GITEA_USER="$GITEA_USER" python3 - <<'PYEOF'
import base64
import getpass
import json
import os
import sys
import time
import urllib.error
import urllib.request

base = os.environ["GITEA_URL"].rstrip("/")
user = os.environ["GITEA_USER"]

password = getpass.getpass(f"Gitea({user}) 비밀번호 입력 후 Enter: ")
if not password:
    print("❌ 비밀번호가 입력되지 않았습니다.")
    sys.exit(1)

auth_raw = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")
token_name = f"macbook-release-cli-{int(time.time())}"
payload = json.dumps({"name": token_name, "scopes": ["write:repository"]}).encode("utf-8")

req = urllib.request.Request(
    f"{base}/api/v1/users/{user}/tokens",
    data=payload,
    method="POST",
    headers={
        "Authorization": f"Basic {auth_raw}",
        "Content-Type": "application/json",
    },
)

try:
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
except urllib.error.HTTPError as e:
    if e.code in (401, 403):
        print("❌ 인증 실패(HTTP", e.code, "): 비밀번호가 틀렸거나 Gitea 2단계 인증(2FA/OTP)이 켜져 있습니다.")
        print("   2FA 사용 시에는 Gitea 웹 [설정 -> 애플리케이션 -> 새 토큰 생성]에서 발급해 주세요.")
    else:
        print(f"❌ 토큰 발급 실패(HTTP {e.code})")
    sys.exit(1)
except Exception as e:
    print(f"❌ Gitea 서버 연결 오류: {e}")
    sys.exit(1)

token = data.get("sha1", "").strip()
if not token:
    print("❌ 서버 응답에 토큰이 포함되지 않았습니다.")
    sys.exit(1)

zshrc = os.path.expanduser("~/.zshrc")
lines = []
if os.path.exists(zshrc):
    with open(zshrc, encoding="utf-8") as f:
        lines = [ln for ln in f.read().splitlines() if not ln.startswith("export GITEA_TOKEN=")]

lines.append(f'export GITEA_TOKEN="{token}"')
with open(zshrc, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")

print("✅ GITEA_TOKEN 발급 및 ~/.zshrc 저장 완료!")
print("   아래 명령을 실행한 뒤 진행해 주세요: source ~/.zshrc")
PYEOF
