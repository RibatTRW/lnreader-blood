#!/usr/bin/env bash
# Builds the installable app: blood/build.sh [release|preview|debug]   (preview when absent)
# The APK lands in blood/out/. See blood/README.md for what each kind is signed with.
set -euo pipefail
cd "$(dirname "$0")"
. ./versions.env

kind=${1:-preview}
# A launcher cuts long names short, so the word that tells the kinds apart comes first.
case "$kind" in
  release) id=io.github.ribattrw.lnreaderblood; label="LNReader Blood"; suffix= ;;
  preview) id=io.github.ribattrw.lnreaderblood.preview; label="Preview LNReader Blood"; suffix=-preview ;;
  debug) id=io.github.ribattrw.lnreaderblood.debug; label="Debug LNReader Blood"; suffix=-debug ;;
  *) echo "usage: build.sh [release|preview|debug]" >&2; exit 64 ;;
esac
stop() { echo "build.sh: $*" >&2; exit 1; }

blood=${BLOOD:-$(command -v blood || echo "$HOME/.blood/bin/blood")}
[ -x "$blood" ] || stop "Blood $BLOOD_VERSION is not installed; see blood/README.md"
has=$("$blood" --version | awk '{print $2}')
[ "$has" = "$BLOOD_VERSION" ] || stop "this app is pinned to Blood $BLOOD_VERSION, but $blood is $has"

sdk=${ANDROID_HOME:-$HOME/Android/Sdk}
tools=$sdk/build-tools/$BUILD_TOOLS_VERSION
jar=$sdk/platforms/android-$PLATFORM_VERSION/android.jar
[ -x "$tools/aapt2" ] || stop "no Android build tools $BUILD_TOOLS_VERSION in $sdk"
[ -f "$jar" ] || stop "no Android platform $PLATFORM_VERSION in $sdk"
[ -d "$sdk/ndk/$NDK_VERSION" ] || stop "no Android NDK $NDK_VERSION in $sdk"
export ANDROID_HOME=$sdk ANDROID_NDK_HOME=$sdk/ndk/$NDK_VERSION

if [ "$kind" = release ]; then
  keys=${LNREADER_BLOOD_KEYS:-$HOME/.config/lnreader-blood}
  store=$keys/release.jks pass=file:$keys/release.pass
  [ -f "$store" ] || stop "the release key is not in $keys; build preview or debug instead"
else
  # Public on purpose, like Android's own debug key: preview builds update one another.
  store=shell/debug.keystore pass=pass:android
fi

work=out/$kind
rm -rf "$work"
mkdir -p "$work/classes" "$work/res" "$work/lib/arm64-v8a" "$work/assets"

if ! grep -q '"3.51.3"' parts/data/vendor/sqlite3.h 2>/dev/null; then
  mkdir -p parts/data/vendor
  curl -fsSL --retry 3 -o out/sqlite.zip "https://sqlite.org/$SQLITE_ZIP"
  echo "$SQLITE_SHA256  out/sqlite.zip" | sha256sum -c --quiet || stop "the SQLite download is not the pinned one"
  unzip -qjo out/sqlite.zip '*/sqlite3.c' '*/sqlite3.h' -d parts/data/vendor
fi

if ! (cd parts/plugins/vendor 2>/dev/null && echo "$QUICKJS_SHA256  quickjs-amalgam.c" | sha256sum -c --status 2>/dev/null); then
  mkdir -p parts/plugins/vendor
  curl -fsSL --retry 3 -o out/quickjs.zip "https://github.com/quickjs-ng/quickjs/releases/download/$QUICKJS_ZIP"
  echo "$QUICKJS_ZIP_SHA256  out/quickjs.zip" | sha256sum -c --quiet || stop "the QuickJS download is not the pinned one"
  unzip -qjo out/quickjs.zip quickjs-amalgam.c quickjs.h -d parts/plugins/vendor
fi

# LNReader's language files change with every update from Crowdin, so their tables are never kept.
python3 -I parts/words/tools/import_strings.py

# Blood cannot compile C from a fetched package, so its drawing host is copied out of the locked one.
"$blood" pkg fetch
package() {
  local hash
  hash=$(grep -A8 "name: \"$1\"" package.lock | sed -n 's/.*hash: "blake3:\(.*\)"/\1/p' | head -n 1)
  local at=${BLOOD_PKG_CACHE:-$HOME/.cache/blood/v1/pkgs}/$hash
  [ -n "$hash" ] && [ -d "$at" ] || stop "package $1 is not in Blood's cache"
  echo "$at"
}
ui=$(package ui)
android=$(package ui.android)
rm -rf app/host
mkdir -p app/host/mac app/host/android
cp "$ui"/ui_*.h app/host/
cp "$ui/mac/ui_types.h" app/host/mac/
cp "$android/AndroidApp.h" app/host/android/
cp -r "$android/host" app/host/android/

# Blood takes most of the time and needs nothing from the Java half, so both run at once.
"$blood" build app.main --target android-arm64 --emit cdylib -o "$work/lib/arm64-v8a/libapp.so" &
library=$!
trap 'kill "$library" 2>/dev/null || true' EXIT

shopt -s nullglob
# What only a comparison on a developer's phone needs stays out of the kinds people install.
debug=()
if [ "$kind" = debug ]; then debug=(parts/*/debug); fi
python3 -I tools/merge_manifest.py shell/AndroidManifest.xml "$work/AndroidManifest.xml" \
  parts/*/shell/manifest.xml "${debug[@]/%//manifest.xml}"
# The three kinds install side by side, so a name Android wants only once carries the kind's own ID.
sed -i "s/\${applicationId}/$id/g" "$work/AndroidManifest.xml"

echo "<resources><string name=\"app_name\">$label</string></resources>" > "$work/res/name.xml"
mkdir -p "$work/res/name/values"
mv "$work/res/name.xml" "$work/res/name/values/name.xml"
overlays=()
n=0
for dir in shell/res parts/*/shell/res "../assets/android-icons/$kind/res" "$work/res/name"; do
  n=$((n + 1))
  "$tools/aapt2" compile --dir "$dir" -o "$work/res/$n.zip"
  overlays+=(-R "$work/res/$n.zip")
done
for dir in parts/*/shell/assets; do cp -r "$dir/." "$work/assets/"; done
cp ../assets/reader/fonts/pt-sans-bold.ttf ../assets/{anilist,mal,mangaupdates,kitsu}.png "$work/assets/"
# The reader's page is LNReader's own, with the addresses it has there.
cp -r ../assets/reader/{js,css,fonts} "$work/assets/"
printf '%s\n' "AniList=$ANILIST_CLIENT_ID" "MyAnimeList=$MYANIMELIST_CLIENT_ID" > "$work/assets/trackers_clients.txt"
# The About page and the crash report read these lines: the kind, the commit and the day.
printf '%s\n' "${kind^}" "$(git rev-parse --short HEAD 2>/dev/null || true)" "$(LC_ALL=C date -u '+%d/%m/%y %I:%M %p UTC')" \
  > "$work/assets/settings_build.txt"
# These licences ask for their text in every copy handed out, and the APK is one.
notices=$work/assets/notices
home=$(dirname "$(readlink -f "$blood")")
# A `blood` of another version hands over to the pinned one it finds here, which has its own notices.
own=$(BLOOD_TOOLCHAIN=local "$blood" --version | awk '{print $2}')
[ "$own" = "$BLOOD_VERSION" ] || home=$HOME/.blood/toolchains/v$BLOOD_VERSION
mkdir -p "$notices"
cp ../LICENSE "$notices/LNReader-LICENSE.txt"
cp THIRD-PARTY-NOTICES.md MATERIAL-COLOR-UTILITIES-LICENSE.txt LICENSE-APACHE-2.0.txt SIL-OPEN-FONT-LICENSE-1.1.txt "$notices/"
cp parts/plugins/runtime/LICENCES.txt "$notices/plugin-packages-LICENCES.txt"
cp parts/reader_settings/tools/code/LICENCES.txt "$notices/code-tools-LICENCES.txt"
cp "$home/LICENSE" "$notices/Blood-LICENSE.txt"
cp "$home/THIRD-PARTY-NOTICES.md" "$notices/Blood-THIRD-PARTY-NOTICES.md"
cp "$home/UNICODE-LICENSE.txt" "$notices/Unicode-LICENSE.txt"
# Android opens Blood's fonts in place, so they stay uncompressed.
"$tools/aapt2" link -0 ttf -o "$work/app.apk" -I "$jar" --manifest "$work/AndroidManifest.xml" \
  --rename-manifest-package "$id" --auto-add-overlay "${overlays[@]}" -A "$work/assets" \
  --version-name "$VERSION_NAME$suffix" --version-code "${LNREADER_BLOOD_VERSION_CODE:-$VERSION_CODE}"

# A part that needs a Java library names it in shell/jars.txt, pinned by its SHA-256.
mkdir -p out/jars
jars=()
while read -r sha path; do
  file=out/jars/$sha.jar
  if ! echo "$sha  $file" | sha256sum -c --status 2>/dev/null; then
    curl -fsSL --retry 3 -o "$file.part" "https://repo1.maven.org/maven2/$path"
    echo "$sha  $file.part" | sha256sum -c --quiet || stop "$path is not the pinned one"
    mv "$file.part" "$file"
  fi
  jars+=("$file")
done < <(cat /dev/null parts/*/shell/jars.txt | grep -v '^#' | sort -u)
classpath=$(IFS=:; echo "$jar${jars[*]:+:${jars[*]}}")

java=$(find shell/java "$android/java" parts/*/shell/java "${debug[@]/%//java}" -name '*.java')
# shellcheck disable=SC2086 # one path per word; the repository has no spaces in them
javac -Xlint:-options -nowarn -source 17 -target 17 -cp "$classpath" -d "$work/classes" $java
python3 -I tools/api_floor.py "$sdk/platforms/android-$PLATFORM_VERSION/data/api-versions.xml" "$work/classes"
java -cp "$work/classes:$jar" parts/settings/tools/ReportTest.java
(cd "$work/classes" && zip -qr ../classes.jar .)
"$tools/d8" --release --min-api 28 --lib "$jar" --output "$work" "$work/classes.jar" "${jars[@]}"
# Libraries read their own files from the APK's top, as from their jar.
mkdir -p "$work/files"
for file in "${jars[@]}"; do unzip -qo "$file" -d "$work/files" -x '*.class' 'META-INF/*' '*.kotlin_builtins' || [ $? = 11 ]; done
find "$work/files" -type d -empty -delete

wait "$library" || stop "Blood did not build the app"
trap - EXIT
if [ -d "$work/files" ]; then (cd "$work/files" && zip -qr ../app.apk .); fi
(cd "$work" && zip -q app.apk classes*.dex && zip -q -0 app.apk lib/arm64-v8a/libapp.so)
apk=out/lnreader-blood-$kind.apk
"$tools/zipalign" -f -P 16 4 "$work/app.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$store" --ks-pass "$pass" --out "$apk" "$work/aligned.apk"
"$tools/apksigner" verify "$apk"
rm -f "$apk.idsig"
echo "built blood/$apk ($(stat -c %s "$apk") bytes, $id)"
