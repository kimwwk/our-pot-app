#!/usr/bin/env bash
# Give the running emulator a newer WebView, if the one it came with is too old for the app.
# Usage: e2e/android/update-webview.sh
#
# On a phone, the Play Store updates the WebView by itself, whatever the Android version. An
# emulator keeps the one from the day its Android version came out, and the app needs a browser
# with Chromium 111 or newer (the default of Next.js).
# This installs the WebView of Android 14, with Chromium 113. It works on Android 7 and newer, as
# the app does.
set -euo pipefail

NEEDED=111
APK_URL=https://android.googlesource.com/platform/external/chromium-webview/+/refs/tags/android-14.0.0_r1/prebuilt/x86_64/webview.apk
APK_SHA256=8e8b2eed6c71f9f4def2395f92683dce42071109795e5b4cad3d82a0fa367f48
# Emulator images are signed with Android's public test key, and take an update only from the same one.
KEY_URL=https://android.googlesource.com/platform/build/+/refs/tags/android-10.0.0_r1/target/product/security/testkey
KEY_SHA256=495675d32e89a149d5abe191f4e9c0e218b9068714e9b53a7c91e164a0741a23
CERTIFICATE_SHA256=a4384ba815b9499a5ce349b4e33c1755278873fe2eac150a068823f526e6dbde

webview_version() { # the first one listed: after an update, the one Android came with is there too
    adb shell dumpsys package com.android.webview | awk -F= '/versionName=/ && !seen { print $2; seen = 1 }'
}

# The workflow keeps this folder, so that not every run downloads 223 MB.
FILES=$HOME/.cache/our-pot-webview

download() { # <address> <file> <sha256>; the site gives files as base64
    if echo "$3  $2" | sha256sum --check --status 2> /dev/null; then return; fi
    curl --fail --silent --show-error --retry 3 --max-time 300 "$1?format=TEXT" | base64 -d > "$2"
    echo "$3  $2" | sha256sum --check --quiet
}

version=$(webview_version)
echo "This emulator's WebView has Chromium $version"
if [ "${version%%.*}" -ge "$NEEDED" ]; then exit 0; fi

mkdir -p "$FILES"
download "$APK_URL" "$FILES/webview.apk" "$APK_SHA256"
download "$KEY_URL.pk8" "$FILES/testkey.pk8" "$KEY_SHA256"
download "$KEY_URL.x509.pem" "$FILES/testkey.x509.pem" "$CERTIFICATE_SHA256"
signed=$(mktemp --suffix .apk)
trap 'rm -f "$signed"' EXIT
apksigner=$(find "$ANDROID_HOME/build-tools" -name apksigner | sort -V | tail -1)
"$apksigner" sign --key "$FILES/testkey.pk8" --cert "$FILES/testkey.x509.pem" --out "$signed" "$FILES/webview.apk"
adb install -r "$signed"

version=$(webview_version)
echo "Now it has Chromium $version"
[ "${version%%.*}" -ge "$NEEDED" ]
