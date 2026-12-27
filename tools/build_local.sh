#!/bin/bash
set -eu
# Offline fallback for a Mac with a populated Kotlin/Android Studio cache.
cd "$(dirname "$0")/.."
D=$(mktemp -d)
trap 'rm -rf "$D"' EXIT
export JAVA_HOME="${STUDIO_JDK:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$JAVA_HOME/bin:$sdk/build-tools/36.1.0:$PATH"
lib="${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2/files-2.1"
android=$sdk/platforms/android-36.1/android.jar
cp=$(find "$lib" -name '*.jar' |grep -E '/(kotlin-(stdlib|script-runtime|compiler-embeddable|daemon-embeddable)-2.2.21|kotlin-reflect-[0-9.]+|annotations-23.0.0|kotlinx-coroutines-core-jvm-1.9.0|trove4j-[0-9.]+)\.jar$' |paste -sd: -)
stdlib=$(find "$lib" -name kotlin-stdlib-2.2.21.jar|head -1)
junit=$(find "$lib" -name junit-4.13.2.jar|head -1)
ham=$(find "$lib" -name hamcrest-core-1.3.jar|head -1)
for path in "$android" "$stdlib" "$junit" "$ham" "$HOME/.android/debug.keystore"; do
    if [[ ! -f "$path" ]]; then echo "Missing local build prerequisite: $path" >&2; exit 1; fi
done
out=$D
src=app/src/main
mkdir -p "$out/classes" "$out/dex"
javac -proc:none --release 11 -d "$out/classes" $(find $src/java -name '*.java')
compile(){ java -Xmx1800m -cp "$cp" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 11 -classpath "$stdlib:$android:$out/classes:$junit:$ham" "$@"; }
compile -d "$out/classes" $(find $src/java -name '*.kt')
if [ -f app/src/test/java/com/lzx/violintrainer/MusicTest.kt ]; then
 compile -d "$out/tests" app/src/test/java/com/lzx/violintrainer/MusicTest.kt
 java -cp "$out/tests:$out/classes:$stdlib:$junit:$ham" org.junit.runner.JUnitCore com.lzx.violintrainer.MusicTest
fi
jar cf "$out/classes.jar" -C "$out/classes" .
d8 --min-api 26 --lib "$android" --output "$out/dex" "$out/classes.jar" "$stdlib"
versionCode=$(awk '/versionCode =/{print $3}' app/build.gradle.kts)
versionName=$(awk -F'"' '/versionName =/{print $2}' app/build.gradle.kts)
sed 's/package="com.lzx.violintrainer"//;s#<manifest #<manifest package="com.lzx.violintrainer" android:versionCode="'$versionCode'" android:versionName="'$versionName'" #;s#<application#<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="36"/><application#' "$src/AndroidManifest.xml" > "$out/AndroidManifest.xml"
aapt2 compile --dir "$src/res" -o "$out/res.zip"
aapt2 link -I "$android" -A "$src/assets" --manifest "$out/AndroidManifest.xml" -o "$out/raw.apk" "$out/res.zip"
(cd "$out/dex" && zip -q -0 "$out/raw.apk" *.dex)
zipalign -f 4 "$out/raw.apk" "$out/aligned.apk"
mkdir -p app/build/outputs/apk/local
apk=app/build/outputs/apk/local/ViolinTrainer.apk
apksigner sign --ks "$HOME/.android/debug.keystore" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "$apk" "$out/aligned.apk"
apksigner verify --verbose "$apk"
aapt dump badging "$apk" |grep -E "^(launchable-activity|package|uses-permission|targetSdkVersion|sdkVersion|application-label):"
zipalign -c 4 "$apk"
echo "$apk"
