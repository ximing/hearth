#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f .private/test-server.sh && -z "${HEARTH_TEST_ENV:-}" ]]; then
  exec bash .private/test-server.sh
fi
cfg="${HEARTH_TEST_ENV:?Set HEARTH_TEST_ENV to the absolute path of an isolated local test environment}"
[[ "$cfg" = /* && -r "$cfg" ]]
node --env-file="$cfg" -e '
const e=process.env;
if (e.HOST!=="127.0.0.1" || !["localhost","127.0.0.1"].includes(new URL(e.DATABASE_URL).hostname) ||
    new URL(e.OIDC_REDIRECT_URI).hostname!=="localhost") process.exit(1);'
if [[ -n "${ANDROID_SERIAL:-}" ]]; then
  adb -s "$ANDROID_SERIAL" reverse tcp:13210 tcp:13210
fi
cd apps/server
node --env-file="$cfg" --import tsx src/index.ts
