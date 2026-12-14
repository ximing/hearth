#!/usr/bin/env bash
# Build a bundled, debug-signed staging APK. No production secrets are required.
set -euo pipefail
cd "$(dirname "$0")/.."
export NODE_ENV=production CI=1 EXPO_PUBLIC_API_URL=http://localhost:13210
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
mkdir -p artifacts
node scripts/brand.mjs
(
 cd apps/mobile
 pnpm exec expo prebuild --platform android --no-install
 grep -q 'plus.aimo.hearth.test' android/app/build.gradle
 grep -q 'Hearth requires an explicit user action' node_modules/expo-audio/android/src/main/java/expo/modules/audio/AudioModule.kt
 cd android
 ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=3
)
cp apps/mobile/android/app/build/outputs/apk/release/app-release.apk artifacts/Hearth-debug-arm64.apk
