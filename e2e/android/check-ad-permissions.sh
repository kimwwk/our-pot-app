#!/usr/bin/env bash
# Fail if the built app asks for an advertising permission. Our Pot shows no ads
# (docs/decisions.md, "No advertising ID").
# Usage: e2e/android/check-ad-permissions.sh <apk>
#
# It reads the APK, not our AndroidManifest.xml: libraries add permissions of their own
# while the app is built, and an update of one can bring these back.
# The debug and release builds get the same permissions, because the app has one manifest,
# in src/main, and the same libraries in both.
set -euo pipefail

apk=$1
build_tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
permissions=$("$build_tools/aapt2" dump permissions "$apk" | sed -nE "s/^uses-permission[^:]*: name='([^']+)'.*/\1/p" | sort -u)

echo "Permissions in $apk:"
echo "$permissions"

# The app cannot work without this one, so a list without it was not read properly.
grep -qx 'android.permission.INTERNET' <<< "$permissions" \
    || { echo "::error::Could not read the permissions of $apk."; exit 1; }

if found=$(grep -E '\.(AD_ID|ACCESS_ADSERVICES_[A-Z_]+)$' <<< "$permissions"); then
    echo "::error title=Advertising permission in the app::$(tr '\n' ' ' <<< "$found")must not be in the app. Remove it in android/app/src/main/AndroidManifest.xml, see docs/decisions.md, \"No advertising ID\"."
    exit 1
fi
echo "No advertising permission."
