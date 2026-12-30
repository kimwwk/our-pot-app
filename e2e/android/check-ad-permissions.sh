#!/usr/bin/env bash
# Fail if the built app asks for an advertising permission. Our Pot shows no ads
# (docs/decisions.md, "No advertising ID").
# Usage: e2e/android/check-ad-permissions.sh <apk or aab>
#
# It reads the built app, not our AndroidManifest.xml: libraries add permissions of their
# own while the app is built, and an update of one can bring these back.
# The Android smoke test runs it on the debug APK, and both release workflows on the AAB
# for Google Play, because a release build can get other permissions than a debug build.
set -euo pipefail

app=$1
apk=$app
build_tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)

# aapt2 opens only APKs. An AAB has the same two files it needs, in the folder of the app's
# only module, so put those in an APK.
if [[ $app == *.aab ]]; then
    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT
    unzip -q "$app" base/manifest/AndroidManifest.xml base/resources.pb -d "$work" \
        || { echo "::error::Could not read $app."; exit 1; }
    apk=$work/app.apk
    zip -qj "$apk" "$work/base/manifest/AndroidManifest.xml" "$work/base/resources.pb"
fi

permissions=$("$build_tools/aapt2" dump permissions "$apk" | sed -nE "s/^uses-permission[^:]*: name='([^']+)'.*/\1/p" | sort -u)

echo "Permissions in $app:"
echo "$permissions"

# The app cannot work without this one, so a list without it was not read properly.
grep -qx 'android.permission.INTERNET' <<< "$permissions" \
    || { echo "::error::Could not read the permissions of $app."; exit 1; }

if found=$(grep -E '\.(AD_ID|ACCESS_ADSERVICES_[A-Z_]+)$' <<< "$permissions"); then
    echo "::error title=Advertising permission in the app::$(tr '\n' ' ' <<< "$found")must not be in the app. Remove it in android/app/src/main/AndroidManifest.xml, see docs/decisions.md, \"No advertising ID\"."
    exit 1
fi
echo "No advertising permission."
