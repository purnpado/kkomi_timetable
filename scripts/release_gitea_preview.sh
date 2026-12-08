#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ ! -f "$ROOT_DIR/VERSION" ]; then
  echo "[오류] 저장소 최상단에 VERSION 파일이 없습니다."
  exit 1
fi
FILE_VERSION="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
EXPECTED_TAG="v${FILE_VERSION}"
TAG="${1:-$EXPECTED_TAG}"
if [ "$TAG" != "$EXPECTED_TAG" ]; then
  echo "[오류] 지정한 태그(${TAG})가 VERSION 파일(${EXPECTED_TAG})과 다릅니다."
  echo "먼저 저장소 최상단의 VERSION 파일을 맞춘 뒤 ./scripts/sync_version.sh 및 빌드를 실행해 주세요."
  exit 1
fi
GITEA_URL="${GITEA_URL:-https://gitea.gguk.link}"
GITEA_REPO="${GITEA_REPO:-purnpadosori/kkomi_timetable}"
RELEASE_DIR="${RELEASE_DIR:-$ROOT_DIR/dist/release}"

if [ -z "${GITEA_TOKEN:-}" ]; then
  echo "[안내] GITEA_TOKEN 환경변수가 설정되어 있지 않아 자동 업로드를 진행할 수 없습니다."
  echo "1) Gitea 웹 -> 우측 상단 프로필 -> [설정] -> [애플리케이션] -> [새 토큰 생성] (권한: write:repository)"
  echo "2) 아래 명령으로 프리뷰 릴리즈 생성·첨부·SHA-256 검증을 한 번에 실행하세요:"
  echo "   GITEA_TOKEN=\"발급받은토큰\" ./scripts/release_gitea_preview.sh ${TAG}"
  exit 1
fi

if [ ! -d "$RELEASE_DIR" ] || [ ! -f "$RELEASE_DIR/SHA256SUMS.txt" ]; then
  echo "[오류] 릴리즈 산출물 또는 SHA256SUMS.txt가 없습니다. 먼저 ./scripts/build_all.sh --release를 실행하세요."
  exit 1
fi

TAG="$TAG" GITEA_URL="$GITEA_URL" GITEA_REPO="$GITEA_REPO" RELEASE_DIR="$RELEASE_DIR" python3 - <<'PYEOF'
import hashlib
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

tag = os.environ["TAG"]
base = os.environ["GITEA_URL"].rstrip("/")
repo = os.environ["GITEA_REPO"]
rel_dir = os.environ["RELEASE_DIR"]
token = os.environ["GITEA_TOKEN"]
api_base = f"{base}/api/v1/repos/{repo}"

def api_req(method, url, body=None, headers=None):
    req = urllib.request.Request(url, data=body, method=method)
    req.add_header("Authorization", f"token {token}")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw.decode("utf-8")) if raw else {}
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8", errors="replace")
        return e.code, {"message": err_body}

notes_path = os.path.join(rel_dir, "RELEASE_NOTES.md")
notes = f"꼬미시간 {tag} Gitea 프리뷰 릴리즈"
if os.path.exists(notes_path):
    notes = open(notes_path, encoding="utf-8").read()

code, rel = api_req("GET", f"{api_base}/releases/tags/{urllib.parse.quote(tag)}")
if code == 404:
    payload = json.dumps({
        "tag_name": tag,
        "target_commitish": "main",
        "name": f"꼬미시간 {tag} (프리뷰)",
        "body": notes,
        "draft": False,
        "prerelease": True,
    }).encode("utf-8")
    code, rel = api_req("POST", f"{api_base}/releases", payload, {"Content-Type": "application/json"})
    if code not in (200, 201):
        print(f"[오류] 프리뷰 릴리즈 생성 실패(HTTP {code}): {rel}")
        sys.exit(1)
    print(f"[완료] Gitea 프리뷰 릴리즈 생성: {tag} (prerelease=true)")
elif code == 200:
    rel_id = rel["id"]
    payload = json.dumps({"prerelease": True, "body": notes}).encode("utf-8")
    _, rel = api_req("PATCH", f"{api_base}/releases/{rel_id}", payload, {"Content-Type": "application/json"})
    print(f"[안내] 기존 릴리즈({tag}) 갱신(prerelease=true)")
else:
    print(f"[오류] Gitea API 조회 실패(HTTP {code}): {rel}")
    sys.exit(1)

rel_id = rel["id"]
existing_assets = {a["name"]: a["id"] for a in rel.get("assets", [])}
expected_sums = {}
for line in open(os.path.join(rel_dir, "SHA256SUMS.txt"), encoding="utf-8"):
    parts = line.strip().split(None, 1)
    if len(parts) == 2:
        expected_sums[parts[1].lstrip("*")] = parts[0]

upload_files = [
    "kkomi-timetable-server.exe",
    "kkomi-timetable-client.exe",
    "kkomi-timetable-server-linux-amd64",
    "SHA256SUMS.txt",
    "RELEASE_NOTES.md",
]
for fname in sorted(os.listdir(rel_dir)):
    if fname.endswith(".zip") and fname not in upload_files:
        upload_files.append(fname)

uploaded_urls = {}
for fname in upload_files:
    fpath = os.path.join(rel_dir, fname)
    if not os.path.isfile(fpath):
        continue
    if fname in existing_assets:
        api_req("DELETE", f"{api_base}/releases/{rel_id}/assets/{existing_assets[fname]}")
    boundary = uuid.uuid4().hex
    ctype = mimetypes.guess_type(fpath)[0] or "application/octet-stream"
    file_bytes = open(fpath, "rb").read()
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="attachment"; filename="{fname}"\r\n'
        f"Content-Type: {ctype}\r\n\r\n"
    ).encode("utf-8") + file_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
    up_url = f"{api_base}/releases/{rel_id}/assets?name={urllib.parse.quote(fname)}"
    up_code, asset = api_req("POST", up_url, body, {"Content-Type": f"multipart/form-data; boundary={boundary}"})
    if up_code not in (200, 201):
        print(f"[오류] 에셋 업로드 실패({fname}, HTTP {up_code}): {asset}")
        sys.exit(1)
    uploaded_urls[fname] = asset.get("browser_download_url", "")
    print(f"[업로드 완료] {fname} ({len(file_bytes):,} bytes)")

for fname, expected_sha in expected_sums.items():
    dl_url = uploaded_urls.get(fname)
    if not dl_url:
        continue
    dl_req = urllib.request.Request(dl_url)
    dl_req.add_header("Authorization", f"token {token}")
    with urllib.request.urlopen(dl_req, timeout=120) as resp:
        got_sha = hashlib.sha256(resp.read()).hexdigest()
    if got_sha != expected_sha:
        print(f"[오류] 다운로드 SHA-256 불일치({fname}): 기대={expected_sha}, 실제={got_sha}")
        sys.exit(1)
    print(f"[지문 검증 완료] {fname}: {got_sha[:12]}...")

print(f"✅ Gitea 프리뷰 릴리즈({tag}) 게시 및 다운로드 검증 완료: {rel.get('html_url', base)}")
PYEOF
