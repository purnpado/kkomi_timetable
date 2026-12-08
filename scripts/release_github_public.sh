#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ ! -f "$ROOT_DIR/VERSION" ]; then
  echo "[오류] 저장소 최상단에 VERSION 파일이 없습니다."
  exit 1
fi
FILE_VERSION="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
EXPECTED_TAG="v${FILE_VERSION}"
TAG="${1:-}"
GITHUB_REPO="${GITHUB_REPO:-purnpado/kkomi_timetable}"
RELEASE_DIR="${RELEASE_DIR:-$ROOT_DIR/dist/release}"
IS_PRERELEASE="${IS_PRERELEASE:-0}"

if [ -z "$TAG" ]; then
  echo "[사용법] ./scripts/release_github_public.sh <태그명> (예: ${EXPECTED_TAG})"
  exit 1
fi

if [ "$TAG" != "$EXPECTED_TAG" ]; then
  echo "[오류] 지정한 태그(${TAG})가 VERSION 파일(${EXPECTED_TAG})과 다릅니다."
  echo "먼저 저장소 최상단의 VERSION 파일을 맞춘 뒤 ./scripts/sync_version.sh 및 빌드를 실행해 주세요."
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "[오류] gh CLI가 설치되어 있지 않습니다."
  exit 1
fi

if [ ! -d "$RELEASE_DIR" ] || [ ! -f "$RELEASE_DIR/SHA256SUMS.txt" ]; then
  echo "[오류] 릴리즈 산출물이 없습니다. 먼저 ./scripts/build_all.sh --release를 실행하세요."
  exit 1
fi

NOTES_FILE="$(mktemp)"
trap 'rm -f "$NOTES_FILE"' EXIT

if [ -f "$RELEASE_DIR/RELEASE_NOTES.md" ]; then
  # 공개 릴리즈 노트에 내부 저장소(Gitea 등) 관련 문구가 섞이지 않도록 필터링
  grep -viE 'gitea|gguk\.link|gitea_token' "$RELEASE_DIR/RELEASE_NOTES.md" > "$NOTES_FILE" || true
fi
if [ ! -s "$NOTES_FILE" ]; then
  cat > "$NOTES_FILE" <<EOF
## 꼬미시간 ${TAG}

- 학교용 교무·시간표·학사일정·시험감독 통합 관리 시스템 릴리즈입니다.
- 관리자 화면의 **[원클릭 자동 업데이트]** 또는 아래 첨부 파일을 내려받아 바로 설치·업데이트할 수 있습니다.
EOF
fi

ASSETS=()
for fname in \
  "kkomi-timetable-server.exe" \
  "kkomi-timetable-client.exe" \
  "kkomi-timetable-server-linux-amd64" \
  "SHA256SUMS.txt"; do
  if [ -f "$RELEASE_DIR/$fname" ]; then
    ASSETS+=("$RELEASE_DIR/$fname")
  fi
done
for zf in "$RELEASE_DIR"/*.zip; do
  [ -f "$zf" ] && ASSETS+=("$zf")
done

if [ "${#ASSETS[@]}" -eq 0 ]; then
  echo "[오류] 업로드할 릴리즈 파일이 없습니다."
  exit 1
fi

echo "[진행] GitHub 공개 릴리즈 게시 대상: ${GITHUB_REPO} (${TAG}, 파일 ${#ASSETS[@]}개)"
if gh release view "$TAG" -R "$GITHUB_REPO" >/dev/null 2>&1; then
  gh release edit "$TAG" -R "$GITHUB_REPO" --title "꼬미시간 ${TAG}" --notes-file "$NOTES_FILE"
  gh release upload "$TAG" -R "$GITHUB_REPO" --clobber "${ASSETS[@]}"
  echo "[완료] 기존 GitHub 공개 릴리즈(${TAG}) 파일 갱신 완료"
else
  if [ "$IS_PRERELEASE" = "1" ]; then
    gh release create "$TAG" -R "$GITHUB_REPO" \
      --target main \
      --title "꼬미시간 ${TAG}" \
      --notes-file "$NOTES_FILE" \
      --prerelease \
      "${ASSETS[@]}"
  else
    gh release create "$TAG" -R "$GITHUB_REPO" \
      --target main \
      --title "꼬미시간 ${TAG}" \
      --notes-file "$NOTES_FILE" \
      "${ASSETS[@]}"
  fi
  echo "[완료] 신규 GitHub 공개 릴리즈(${TAG}) 게시 완료"
fi
