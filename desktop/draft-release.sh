#!/bin/bash
# Run explicitly from a Mac with GitHub CLI access. Never publish automatically.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=LiPume/violin_trainer
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' desktop/mac/Info.plist)
test -z "$(git status --porcelain)" || { echo '请先提交项目变更'; exit 1; }
sha=$(git rev-parse HEAD)
test "$(gh api repos/$repo/commits/main --jq .sha)" = "$sha" || { echo '请先同步 main'; exit 1; }
node --test desktop/test.cjs
bash desktop/package.sh
cd build/desktop
shasum -c SHA256SUMS.txt
files=("Xianyin-Offline-$version.zip")
notes="电脑离线版请完整解压后打开 index.html。支持谱图导入、人工校对、导出 MusicXML。导出前请对照原谱核对音高与节拍。"
if [[ -n "${NOTARY_PROFILE:-}" && -n "${SIGN_ID:-}" ]]; then
  files+=("Xianyin-macOS-Universal-$version.zip")
  notes+=" Mac 应用支持 macOS 13 及以上，解压后拖入应用程序。"
fi
shasum -a 256 "${files[@]}" > downloads.sha256
gh release create "desktop-v$version" --repo "$repo" --target "$sha" --draft --prerelease \
  --title "弦音 · 电脑试用版 $version" --notes "$notes" "${files[@]}" downloads.sha256
