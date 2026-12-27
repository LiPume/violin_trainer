#!/bin/bash
# Produce two shareable archives from a clean allowlist. Never copy desktop/work.
set -euo pipefail
cd "$(dirname "$0")/.."
version=0.2.1
out="$PWD/build/desktop"
mkdir -p "$out"
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
web="$d/Xianyin-Offline"
app="$d/弦音.app"
res="$app/Contents/Resources"
bin="$app/Contents/MacOS"
mkdir -p "$web/vendor" "$res" "$bin"
chmod 755 "$app"
cp desktop/{analysis.js,studio.js,editor.js,index.html,score.js,scan.js,style.css} "$web/"
cp desktop/vendor/{pitchy.js,abcjs-basic-min.js,abcjs-LICENSE.md,abcjs_basic.LICENSE} "$web/vendor/"
cp -R "$web" "$res/editor"
cp desktop/mac/Icon.icns "$res"
cp desktop/mac/Info.plist "$app/Contents/"
plutil -lint "$app/Contents/Info.plist"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
clang -Os -arch arm64 -arch x86_64 -mmacosx-version-min=13.0 -fobjc-arc \
  -framework Cocoa -framework PDFKit -framework WebKit -framework UniformTypeIdentifiers \
  desktop/mac/main.m -o "$bin/Xianyin"
lipo "$bin/Xianyin" -verify_arch x86_64 arm64
if [[ -n "${SIGN_ID:-}" ]]; then
  codesign -f --options runtime --timestamp --sign "${SIGN_ID:-}" "$app"
else
  codesign -f --sign - "$app"
fi
codesign --verify --deep --strict --verbose=2 "$app"
if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  test -n "${SIGN_ID:-}"
  ditto -c -k --keepParent "$app" "$d/submit.zip"
  xcrun notarytool submit "$d/submit.zip" --keychain-profile "${NOTARY_PROFILE:-}" --wait
  xcrun stapler staple "$app"
  xcrun stapler validate "$app"
fi
maczip=Xianyin-macOS-Universal-$version.zip
webzip=Xianyin-Offline-$version.zip
ditto -c -k --norsrc --keepParent "$app" "$d/$maczip"
ditto -c -k --norsrc --keepParent "$web" "$d/$webzip"
for archive in "$maczip" "$webzip"; do
  unzip -tq "$d/$archive"
  mv "$d/$archive" "$out"
done
(cd "$out" && shasum -a 256 "$maczip" "$webzip" > SHA256SUMS.txt)
echo "$out"
