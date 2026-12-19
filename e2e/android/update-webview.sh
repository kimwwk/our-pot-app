#!/usr/bin/env bash
# Give the running emulator a newer WebView, if the one it came with is too old for the app.
# Usage: e2e/android/update-webview.sh
#
# On a phone, the Play Store updates the WebView by itself, whatever the Android version. An
# emulator keeps the one from the day its Android version came out, and the app needs a browser
# with Chromium 111 or newer (the default of Next.js).
# This installs the WebView of Android 15, with Chromium 124. It works on Android 8 and newer.
set -euo pipefail

NEEDED=111
APK_URL=https://android.googlesource.com/platform/external/chromium-webview/+/refs/tags/android-15.0.0_r1/prebuilt/x86_64/webview.apk
APK_SHA256=b76f0b24f2f3f90dbbc7c23007721428b74eb0b2b969dc8315b5a9dc98469c8f
# Emulator images are signed with Android's public test key, and take an update only from the same one.
KEY_URL=https://android.googlesource.com/platform/build/+/refs/tags/android-10.0.0_r1/target/product/security/testkey
KEY_SHA256=495675d32e89a149d5abe191f4e9c0e218b9068714e9b53a7c91e164a0741a23
CERTIFICATE_SHA256=a4384ba815b9499a5ce349b4e33c1755278873fe2eac150a068823f526e6dbde

webview_version() {
    adb shell dumpsys webviewupdate | sed -n 's/.*Current WebView package[^:]*: (\(.*\), \([0-9.]*\)).*/\2/p'
}

download() { # <address> <file> <sha256>; the site gives files as base64
    curl --fail --silent --show-error --retry 3 --max-time 300 "$1?format=TEXT" | base64 -d > "$2"
    echo "$3  $2" | sha256sum --check --quiet
}

version=$(webview_version)
echo "This emulator's WebView has Chromium ${version:-unknown}"
if [ "${version%%.*}" -ge "$NEEDED" ]; then exit 0; fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
download "$APK_URL" "$work/webview.apk" "$APK_SHA256"
download "$KEY_URL.pk8" "$work/testkey.pk8" "$KEY_SHA256"
download "$KEY_URL.x509.pem" "$work/testkey.x509.pem" "$CERTIFICATE_SHA256"
apksigner=$(find "$ANDROID_HOME/build-tools" -name apksigner | sort -V | tail -1)
"$apksigner" sign --key "$work/testkey.pk8" --cert "$work/testkey.x509.pem" --out "$work/signed.apk" "$work/webview.apk"
adb install -r "$work/signed.apk"

version=$(webview_version)
echo "Now it has Chromium $version"
[ "${version%%.*}" -ge "$NEEDED" ]
