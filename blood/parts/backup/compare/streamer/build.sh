#!/bin/bash
# build.sh <folder of backups> <output.apk>: an app that hands the backups out as a cloud service does.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
. "$here/../../../../versions.env"
tools=$ANDROID_HOME/build-tools/$BUILD_TOOLS_VERSION
jar=$ANDROID_HOME/platforms/android-$PLATFORM_VERSION/android.jar
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/assets/backups" "$work/classes"
cp "$1"/*.zip "$work/assets/backups/"
javac -nowarn --release 17 -cp "$jar" -d "$work/classes" "$here/Streams.java"
"$tools/d8" --lib "$jar" --min-api 28 --output "$work" "$work"/classes/example/streamer/*.class
"$tools/aapt2" link -I "$jar" --manifest "$here/AndroidManifest.xml" -A "$work/assets" -o "$work/raw.apk"
(cd "$work" && zip -q raw.apk classes.dex)
"$tools/zipalign" -f 4 "$work/raw.apk" "$2"
"$tools/apksigner" sign --ks "$here/../../../../shell/debug.keystore" --ks-pass pass:android "$2"
