#!/usr/bin/env bash
# Build a debug APK of the app in <source-dir> for the emulator tests.
# Usage: e2e/android/build-debug-apk.sh <source-dir> <output-apk>
# It runs npm ci in <source-dir> (replacing node_modules) and puts back the two
# tracked files it edits when it exits.
#
# Test builds differ from release builds only in this:
# - debug build type (WebView debugging on, so Playwright can drive the app);
# - application id com.ourpot.app.dev, as in the dev build workflow;
# - Firebase Analytics collection off, so CI runs never reach the owner's analytics;
# - a backend address that does not exist, so nothing leaves the emulator.
set -euo pipefail

source_dir=$(cd "$1" && pwd)
output_apk=$(realpath -m "$2")
manifest="$source_dir/android/app/src/main/AndroidManifest.xml"
gradle_file="$source_dir/android/app/build.gradle"

# The edits below are for this build only.
saved=$(mktemp -d)
cp "$gradle_file" "$saved/build.gradle"
cp "$manifest" "$saved/AndroidManifest.xml"
restore_tracked_files() {
    cp "$saved/build.gradle" "$gradle_file"
    cp "$saved/AndroidManifest.xml" "$manifest"
    rm -rf "$saved"
}
trap restore_tracked_files EXIT

cd "$source_dir"
npm ci --no-audit --no-fund
NEXT_PUBLIC_BACKEND_URL="${NEXT_PUBLIC_BACKEND_URL:-http://localhost:9}" npm run build
npx cap sync android

sed -i 's/applicationId "com.ourpot.app"/applicationId "com.ourpot.app.dev"/' "$gradle_file"
grep -q 'applicationId "com.ourpot.app.dev"' "$gradle_file" \
    || { echo "Could not set the dev application id in $gradle_file" >&2; exit 1; }

sed -i 's|</application>|    <meta-data android:name="firebase_analytics_collection_deactivated" android:value="true" />\n    </application>|' "$manifest"
grep -q 'firebase_analytics_collection_deactivated' "$manifest" \
    || { echo "Could not turn off analytics in $manifest" >&2; exit 1; }

(cd android && chmod +x gradlew && ./gradlew --no-daemon assembleDebug)

mkdir -p "$(dirname "$output_apk")"
cp android/app/build/outputs/apk/debug/app-debug.apk "$output_apk"
echo "Built $output_apk"
