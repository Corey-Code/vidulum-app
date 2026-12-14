#!/usr/bin/env bash
# Build release APK + AAB using env signing secrets (or debug fallback).
# Never prints secret values. Decodes keystore outside the repo when provided.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export ANDROID_HOME="${ANDROID_HOME:-/opt/android-sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
export JAVA_HOME="${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-amd64}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

printf 'sdk.dir=%s\n' "$ANDROID_HOME" > android/local.properties

# Ensure web assets are current (WalletConnect project id must come from env, not committed files).
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
npm run build:web
npx cap sync android

KS_PATH=""
cleanup() {
  if [[ -n "${KS_PATH}" && -f "${KS_PATH}" ]]; then
    rm -f "${KS_PATH}"
  fi
  if [[ -n "${ANDROID_KEYSTORE_TMPDIR:-}" && -d "${ANDROID_KEYSTORE_TMPDIR}" ]]; then
    rm -rf "${ANDROID_KEYSTORE_TMPDIR}"
  fi
}
trap cleanup EXIT

if [[ -n "${ANDROID_KEYSTORE_BASE64:-}" ]]; then
  export ANDROID_KEYSTORE_TMPDIR="${ANDROID_KEYSTORE_TMPDIR:-$(mktemp -d /tmp/vidulum-android-signing.XXXXXX)}"
  KS_PATH="$(bash scripts/android-prepare-keystore.sh)"
  export ANDROID_KEYSTORE_PATH="$KS_PATH"
  echo "android-release: using env release keystore (path outside repo)"
else
  echo "android-release: ANDROID_KEYSTORE_BASE64 unset; release will fall back to debug signing"
fi

# Require companion secrets when a keystore was prepared; otherwise Gradle falls back to debug.
if [[ -n "${ANDROID_KEYSTORE_PATH:-}" ]]; then
  missing=0
  for v in ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; do
    if [[ -z "${!v:-}" ]]; then
      echo "android-release: $v is unset/empty" >&2
      missing=1
    fi
  done
  if (( missing )); then
    exit 6
  fi
fi

cd android
./gradlew assembleRelease bundleRelease --no-daemon
cd "$ROOT"

APK="android/app/build/outputs/apk/release/app-release.apk"
AAB="android/app/build/outputs/bundle/release/app-release.aab"
test -f "$APK"
test -f "$AAB"
echo "android-release: built $APK"
echo "android-release: built $AAB"
