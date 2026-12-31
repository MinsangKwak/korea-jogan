#!/bin/sh
# 배포본의 CSS·JS에서 주석과 공백을 걷어 낸다. 사용: sh project/tools/minify.sh <배포 폴더>
# 원본은 그대로 두고 올리기 직전의 사본에만 돌린다. 전부 성공해야 덮어써 일부만 바뀐 채 나가지 않는다
set -eu
cd "$1"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
find sw.js src law admin assets -path law/data -prune -o \( -name '*.js' -o -name '*.css' \) -print \
  | xargs npx --yes esbuild@0.25.12 --minify --charset=utf8 --outdir="$out" --outbase=. --log-level=warning
cp -R "$out"/. .
