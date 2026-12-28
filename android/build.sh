#!/bin/bash
# Builds and signs LogNotes.apk. Needs: apt-get install aapt apksigner zipalign dalvik-exchange, and a JDK.
# ANDROID_JAR: org.robolectric:android-all 14 from Maven Central (Android 14's framework).
# KEYSTORE and KEYSTORE_PASS: the signing key. Always use the same one, or testers can't update without reinstalling.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_JAR:?}" "${KEYSTORE:?}" "${KEYSTORE_PASS:?}"
rm -rf out && mkdir -p out/{gen,classes,dex}
# DEBUGGABLE=1 is only for check.mjs, which needs to reach into the page.
aapt package ${DEBUGGABLE:+--debug-mode} -f -m -J out/gen -M AndroidManifest.xml -S res -A assets -I "$ANDROID_JAR" -F out/app.apk
javac -nowarn --release 8 -encoding UTF-8 -cp "$ANDROID_JAR" -d out/classes $(find src out/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=29 --output=out/dex/classes.dex out/classes
(cd out/dex && aapt add ../app.apk classes.dex)
zipalign -f 4 out/app.apk out/aligned.apk
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out out/LogNotes.apk out/aligned.apk
apksigner verify --verbose --min-sdk-version 29 out/LogNotes.apk
