#!/usr/bin/env bash
# Local signing only. Do not put signing material into the ArkTS project.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
ide="${DEVECO_HOME:-/Applications/DevEco-Studio.app/Contents}"
export DEVECO_SDK_HOME="${DEVECO_SDK_HOME:-$ide/sdk}"
export JAVA_HOME="$ide/jbr/Contents/Home"
export PATH="$ide/tools/node/bin:$ide/tools/ohpm/bin:$JAVA_HOME/bin:$PATH"
lib="$DEVECO_SDK_HOME/default/openharmony/toolchains/lib/hap-sign-tool.jar"
base="${HEARTH_SIGNING_DIR:-$HOME/.config/hearth/harmony-release}"
out=../../artifacts/harmony/releases
mkdir -p "$out"
version=$(node -e 'const a=JSON.parse(require("fs").readFileSync("AppScope/app.json5","utf8")).app; console.log(a.versionName+"-"+a.versionCode)')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+-[0-9]+$ ]] || exit 1
# Signing the same input again can produce different bytes. Preserve every
# verified pair so a previously uploaded App Pack is always reproducible by hash.
stage=$(mktemp -d "$out/.work.XXXXXXXX")
for file in hearth-release.p12 HearthHarmonyRelease.p7b hearth-release-chain.cer .p12-pass; do
  test -s "$base/$file" || { echo "Missing release signing input: $file" >&2; exit 1; }
done
if [[ ! -d entry/oh_modules/libhearth.so ]]; then ohpm install; fi
"$ide/tools/hvigor/bin/hvigorw" --mode project -p product=default -p buildMode=release assembleApp --no-daemon
pack=build/outputs/default/harmony-default-unsigned.app
# Sign the SDK's App Pack for distribution. Extract the exact entry from
# the pack for a separately verified HAP, never reuse a previous debug build.
unzip -p "$pack" entry-default.hap > "$stage/entry.hap"
node scripts/check-hap.mjs "$stage/entry.hap" --release
for ext in hap app; do
  input="$pack"
  if [[ "$ext" = hap ]]; then input="$stage/entry.hap"; fi
  signed="$stage/hearth-release-signed.$ext"
  java -cp "$lib" scripts/SignRelease.java "$base" "$input" "$signed"
  java -jar "$lib" verify-app -outCertChain "$stage/$ext.cer" -outProfile "$stage/$ext.p7b" -inFile "$signed"
  cmp "$base/HearthHarmonyRelease.p7b" "$stage/$ext.p7b"
  unzip -tq "$signed"
done
node scripts/check-hap.mjs "$stage/hearth-release-signed.hap" --release
sha=$(shasum -a 256 "$stage/hearth-release-signed.app" | cut -d ' ' -f1)
dest="$out/$version-${sha:0:12}"
mkdir "$dest"
mv "$stage/hearth-release-signed.hap" "$stage/hearth-release-signed.app" "$dest/"
(cd "$dest" && shasum -a 256 hearth-release-signed.app hearth-release-signed.hap > SHA256SUMS)
printf 'Verified release %s\n' "$dest"
shasum -a 256 "$dest/hearth-release-signed.app"
# Only files produced by this invocation.
unlink "$stage/entry.hap"
for ext in hap app; do
  unlink "$stage/$ext.cer"
  unlink "$stage/$ext.p7b"
done
rmdir "$stage"
