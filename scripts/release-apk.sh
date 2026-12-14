#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export NODE_ENV=production CI=1 EXPO_PUBLIC_API_URL=https://hearth.aimo.plus
version=$(node -p 'require("./apps/mobile/app.json").expo.version')
[[ "${GITHUB_REF_NAME:-v$version}" == "v$version" ]]
mkdir -p artifacts
node scripts/brand.mjs
(
 cd apps/mobile
 # A clean prebuild avoids inheriting staging native changes.
 if [[ -e android ]]; then echo "Use a clean checkout without apps/mobile/android" >&2; exit 1; fi
 pnpm exec expo prebuild --platform android --no-install
 grep -Fq 'Hearth requires an explicit user action' node_modules/expo-audio/android/src/main/java/expo/modules/audio/AudioModule.kt
 cd android
 python3 - <<'PY'
from pathlib import Path
p=Path("app/build.gradle")
s=p.read_text()
assert "applicationId 'plus.aimo.hearth'" in s
target="signingConfig signingConfigs.debug"
assert s.count(target)==2
a,b=s.rsplit(target,1)
assert "release {" in a.split(target)[-1]
p.write_text(a+b)
PY
 ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=3 --no-daemon
)
cp apps/mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk artifacts/unsigned.apk
