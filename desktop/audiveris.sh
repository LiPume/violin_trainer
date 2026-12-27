#!/bin/bash
# Optional, local, CPU-only OMR. A new output directory keeps earlier edits intact.
set -eu
engine=$(command -v audiveris || true)
for bin in /Applications/Audiveris.app/Contents/MacOS/{Audiveris,audiveris}; do
  if [[ -x "$bin" ]]; then engine=$bin; break; fi
done
if [[ -z "$engine" ]]; then
  echo "请先安装 Audiveris https://github.com/Audiveris/audiveris/releases"
  exit 1
fi
if [[ $# -eq 0 ]]; then
  set -- "$(osascript -e 'POSIX path of (choose file with prompt "选择要识别的 PDF 或谱图")')"
fi
base="$(cd "$(dirname "$0")" && pwd)/work"
mkdir -p "$base"
dir=$(mktemp -d "$base/OMR.XXXXXX")
for f in "$@"; do
  test -f "$f"
  [[ "$f" == /* ]] || f="$PWD/$f"
  "$engine" -batch -save -export -output "$dir" -- "$f"
done
find "$dir" -name '*.mxl' -o -name '*.omr'
open "$dir"
