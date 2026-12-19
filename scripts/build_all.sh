#!/usr/bin/env bash
set -euo pipefail

export PATH="/Users/kkomi/homebrew/bin:/Users/kkomi/go/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [ -z "${VERSION:-}" ]; then
  if [ -f "$ROOT_DIR/VERSION" ]; then
    VERSION="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
  else
    echo "[오류] 저장소 최상단에 VERSION 파일이 없습니다."
    exit 1
  fi
fi
DO_RELEASE="${RELEASE:-0}"
if [ "${1:-}" = "--release" ]; then
  DO_RELEASE="1"
fi

cd "$ROOT_DIR"

echo "============================================================"
echo "🐾 꼬미시간 v${VERSION} 로컬 검증 및 멀티 OS 빌드 (릴리즈: ${DO_RELEASE})"
echo "============================================================"

# 0. 선(先) 포터블 MariaDB 런타임 준비 및 정적 분석·테스트 통과 강제 게이트
echo ">>> [0/5] 포터블 MariaDB 런타임 확인, 정적 분석(go vet) 및 전체 단위·E2E 테스트 검증..."
if [ ! -x "bin/darwin/runtime/mariadb/bin/mariadbd" ] || [ ! -f "bin/windows/runtime/mariadb/bin/mariadbd.exe" ]; then
  ./scripts/prepare_mariadb_runtime.sh
fi
go vet ./...
go test -v ./...

# 1. 프론트엔드 프로덕션 빌드 및 서버 내장 웹 자산 동기화
if [ "${SKIP_FRONTEND_BUILD:-0}" != "1" ]; then
  echo ">>> [1/5] React 프론트엔드 오타 검사(lint) 및 프로덕션 빌드..."
  (cd client/frontend && npm run lint && npm run build)
fi
rm -rf server/cmd/server/webdist/*
cp -R client/frontend/dist/* server/cmd/server/webdist/

# 2. 아이콘 및 Windows .syso 리소스 생성
echo ">>> [2/5] Wails v3 아이콘(.icns/.ico) 및 Windows 리소스(.syso) 생성..."
mkdir -p build/darwin build/windows bin/darwin bin/windows dist/release
wails3 generate icons \
  -input build/appicon.png \
  -macfilename build/darwin/icons.icns \
  -windowsfilename build/windows/icon.ico

wails3 generate syso \
  -arch amd64 \
  -icon build/windows/icon.ico \
  -manifest build/windows/wails.exe.manifest \
  -info build/windows/info.json \
  -out client/wails_windows_amd64.syso

wails3 generate syso \
  -arch amd64 \
  -icon build/windows/icon.ico \
  -manifest build/windows/wails.exe.manifest \
  -info build/windows/info.server.json \
  -out server/cmd/server/wails_windows_amd64.syso

# 3. macOS 빌드 (개발/검증용: 꼬미시간서버.app, 꼬미시간.app)
echo ">>> [3/5] macOS 바이너리 및 .app 번들 빌드..."
export CGO_CFLAGS="-mmacosx-version-min=12.0"
export CGO_LDFLAGS="-mmacosx-version-min=12.0"
export MACOSX_DEPLOYMENT_TARGET="12.0"

VER_LDFLAGS="-X kkomi-timetable/server/internal/ws.ServerVersion=${VERSION} -X kkomi-timetable/client/internal/netclient.ClientVersion=${VERSION}"

go build -tags production -trimpath -ldflags="-w -s ${VER_LDFLAGS}" -o "bin/darwin/꼬미시간서버" ./server/cmd/server
go build -tags production -trimpath -ldflags="-w -s ${VER_LDFLAGS}" -o "bin/darwin/꼬미시간" ./client

# macOS codesign 호환을 위해 .app 내부 실행 바이너리는 영문 식별자로 유지
rm -rf "bin/darwin/꼬미시간.app" "bin/darwin/꼬미시간서버.app"

mkdir -p "bin/darwin/꼬미시간.app/Contents/MacOS" "bin/darwin/꼬미시간.app/Contents/Resources"
cp "bin/darwin/꼬미시간" "bin/darwin/꼬미시간.app/Contents/MacOS/kkomi-timetable"
cp build/darwin/Info.plist "bin/darwin/꼬미시간.app/Contents/Info.plist"
cp build/darwin/icons.icns "bin/darwin/꼬미시간.app/Contents/Resources/icons.icns"
xattr -cr "bin/darwin/꼬미시간.app" || true
codesign --force --deep --sign - "bin/darwin/꼬미시간.app"

mkdir -p "bin/darwin/꼬미시간서버.app/Contents/MacOS" "bin/darwin/꼬미시간서버.app/Contents/Resources"
cp "bin/darwin/꼬미시간서버" "bin/darwin/꼬미시간서버.app/Contents/MacOS/kkomi-timetable-server"
cp build/darwin/Info.server.plist "bin/darwin/꼬미시간서버.app/Contents/Info.plist"
cp build/darwin/icons.icns "bin/darwin/꼬미시간서버.app/Contents/Resources/icons.icns"
xattr -cr "bin/darwin/꼬미시간서버.app" || true
codesign --force --deep --sign - "bin/darwin/꼬미시간서버.app"

# 4. Windows 교차 빌드 + Linux 헤드리스 웹서버 교차 빌드
echo ">>> [4/5] Windows x86_64 및 Linux 웹서버(headless) 크로스 컴파일..."
mkdir -p bin/linux
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -tags production -trimpath -buildvcs=false -ldflags="-w -s -H windowsgui ${VER_LDFLAGS}" -o "bin/windows/꼬미시간서버.exe" ./server/cmd/server
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -tags production -trimpath -buildvcs=false -ldflags="-w -s -H windowsgui ${VER_LDFLAGS}" -o "bin/windows/꼬미시간.exe" ./client
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -tags "production headless" -trimpath -buildvcs=false -ldflags="-w -s ${VER_LDFLAGS}" -o "bin/linux/kkomi-timetable-server-linux-amd64" ./server/cmd/server

rm -f client/*.syso server/cmd/server/*.syso

if [ "$DO_RELEASE" != "1" ]; then
  echo "============================================================"
  echo "✅ macOS & Windows 테스트 빌드 완료! (릴리즈 패키징 생략됨)"
  echo "   릴리즈 생성 시: RELEASE=1 ./scripts/build_all.sh 또는 ./scripts/build_all.sh --release"
  ls -lh bin/darwin/ bin/windows/
  echo "============================================================"
  exit 0
fi

# 5. Windows 전용 릴리즈 패키지 생성 (dist/release/) — 사용자 승인 후 실행
echo ">>> [5/5] Windows 전용 릴리즈 패키징 (dist/release/)..."
mkdir -p dist/release
rm -rf dist/release/*
STAGE_DIR="/tmp/kkomi_release_stage_$$"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/1_교무실_공용서버/runtime/mariadb" "$STAGE_DIR/1_교무실_공용서버/templates" "$STAGE_DIR/2_교사용_클라이언트"

cp "bin/windows/꼬미시간서버.exe" "$STAGE_DIR/1_교무실_공용서버/꼬미시간서버.exe"
if [ -d "bin/windows/runtime/mariadb/bin" ]; then
  cp -R bin/windows/runtime/mariadb/bin "$STAGE_DIR/1_교무실_공용서버/runtime/mariadb/"
  [ -d "bin/windows/runtime/mariadb/lib" ] && cp -R bin/windows/runtime/mariadb/lib "$STAGE_DIR/1_교무실_공용서버/runtime/mariadb/"
  [ -d "bin/windows/runtime/mariadb/share" ] && cp -R bin/windows/runtime/mariadb/share "$STAGE_DIR/1_교무실_공용서버/runtime/mariadb/"
fi
cp "scripts/setup_portable_mariadb.ps1" "$STAGE_DIR/1_교무실_공용서버/runtime/mariadb/README_포터블_MariaDB_안내_및_자동설치.ps1"
cp "bin/windows/꼬미시간.exe" "$STAGE_DIR/2_교사용_클라이언트/꼬미시간.exe"

# 기본 .hwpx 템플릿 생성 후 릴리즈에 포함
KKOMI_BASE_DIR="$STAGE_DIR/1_교무실_공용서버" "bin/darwin/꼬미시간서버" --init-template

cat << TXT > "$STAGE_DIR/사용설명서_빠른시작.txt"
[꼬미시간 v${VERSION} Windows 포터블 빠른 시작 안내]

1. 교무실 공용 PC (메인 서버)
   - "1_교무실_공용서버" 폴더를 공용 PC 원하는 위치(예: D:\꼬미시간서버)에 통째로 복사하세요.
   - 포터블 MariaDB(runtime\mariadb)가 기본 포함되어 별도 DB 설치 없이 꼬미시간서버.exe 실행 시 127.0.0.1:13306으로 자동 구동됩니다.
   - 꼬미시간서버.exe 를 실행하면 컨트롤 센터 GUI 창이 열리고 업무망 고정 IP 접속 주소(예: 192.168.x.x:18090)를 원클릭으로 복사할 수 있습니다. (닫기 시 시스템 트레이 상주, --headless 콘솔 모드도 지원)

2. 교사 개인 PC (클라이언트)
   - "2_교사용_클라이언트\꼬미시간.exe" 를 복사하여 실행하세요.
   - 첫 화면에서 서버 IP(예: http://192.168.x.x:18090)를 입력하고 로그인하세요. (초기 체험 비밀번호: 1234)
TXT

cp "bin/windows/꼬미시간서버.exe" "dist/release/꼬미시간서버.exe"
cp "bin/windows/꼬미시간.exe" "dist/release/꼬미시간.exe"
cp "bin/windows/꼬미시간서버.exe" "dist/release/kkomi-timetable-server.exe"
cp "bin/windows/꼬미시간.exe" "dist/release/kkomi-timetable-client.exe"
cp "bin/linux/kkomi-timetable-server-linux-amd64" "dist/release/kkomi-timetable-server-linux-amd64"

python3 - <<PYEOF
import os, unicodedata, zipfile

stage = "$STAGE_DIR"
out_zip = "$ROOT_DIR/dist/release/꼬미시간_v${VERSION}_windows_portable.zip"
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for root, dirs, files in os.walk(stage):
        for name in sorted(files):
            full = os.path.join(root, name)
            rel = unicodedata.normalize("NFC", os.path.relpath(full, stage)).replace(os.sep, "/")
            zi = zipfile.ZipInfo(rel)
            zi.flag_bits |= 0x800  # UTF-8 파일명 플래그 명시 (Windows 한글 호환)
            zi.compress_type = zipfile.ZIP_DEFLATED
            with open(full, "rb") as f:
                zf.writestr(zi, f.read())
PYEOF
cp "$ROOT_DIR/dist/release/꼬미시간_v${VERSION}_windows_portable.zip" "$ROOT_DIR/dist/release/kkomi-timetable_v${VERSION}.zip"
rm -rf "$STAGE_DIR"

(
  cd "$ROOT_DIR/dist/release"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 *.exe *.zip kkomi-timetable-server-linux-amd64 > SHA256SUMS.txt
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum *.exe *.zip kkomi-timetable-server-linux-amd64 > SHA256SUMS.txt
  fi
)

# 버전별 릴리즈 노트 원본(docs/release-notes/v<VERSION>.md)이 있으면 그것을 쓰고, 없으면 기본 안내문을 만듭니다.
NOTES_SRC="$ROOT_DIR/docs/release-notes/v${VERSION}.md"
if [ -f "$NOTES_SRC" ]; then
  cp "$NOTES_SRC" "$ROOT_DIR/dist/release/RELEASE_NOTES.md"
else
cat << NOTES > "$ROOT_DIR/dist/release/RELEASE_NOTES.md"
# 꼬미시간 v${VERSION} 프리뷰 · Windows 배포 안내

## 주요 변경 내역
- 1~6단계 통합 고도화 완료 (비교과·특수반 전담 배정, 시간표 전수 탐색/FET 복구/창체·시수 원장, 교내·외부 시험감독 내규, 월간 달력/주간업무표/휴업일 차감, Radix 시각화 키트, 꼬미시간서버 Wails v3 GUI 컨트롤 센터 & 트레이)

## 업데이트 및 실행 방법
1. **처음 설치:** \`꼬미시간_v${VERSION}_windows_portable.zip\` 압축을 원하는 폴더(예: \`D:\\꼬미시간\`)에 풉니다. (기존 사용자 \`data/\`, \`backups/\` 폴더는 자동 보존됩니다.)
2. **기존 사용자 수동 업데이트:** 실행 중인 프로그램을 닫은 뒤 \`꼬미시간서버.exe\` 또는 \`꼬미시간.exe\` 파일을 교체하세요.
3. **무결성 확인:** 첨부된 \`SHA256SUMS.txt\`로 실행 파일과 압축 파일의 SHA-256 지문값을 대조할 수 있습니다.

## Windows 학교·사무실 PC 실행 시 유의사항
- 코드 서명이 없는 초기 배포본이므로 Windows **SmartScreen** 경고가 나타나면 \`[추가 정보] → [실행]\`을 눌러 실행하세요.
- 백신(V3 등)에서 "처음 보는 프로그램 분석" 안내가 표시될 수 있으나 외부로 자료를 전송하지 않는 로컬 포터블 프로그램입니다.
- \`Program Files\` 대신 쓰기 권한이 있는 사용자 폴더에 압축 해제해 실행하세요.
NOTES
fi

echo "============================================================"
echo "✅ 빌드 및 Windows 릴리즈 완료!"
ls -lh bin/darwin/ bin/windows/ dist/release/
echo "============================================================"
