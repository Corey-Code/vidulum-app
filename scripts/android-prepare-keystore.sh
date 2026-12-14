#!/usr/bin/env bash
# Decode ANDROID_KEYSTORE_BASE64 into a temp keystore outside the repo.
# Prints ONLY the absolute path on success (consumed by Gradle). Never prints secrets.
set -euo pipefail

if [[ -z "${ANDROID_KEYSTORE_BASE64:-}" ]]; then
  echo "android-prepare-keystore: ANDROID_KEYSTORE_BASE64 is unset" >&2
  exit 1
fi

# Guardrails: a real JKS/PKCS12 base64 blob is large. Filename-like values are a common mistake.
len=${#ANDROID_KEYSTORE_BASE64}
if (( len < 200 )); then
  echo "android-prepare-keystore: ANDROID_KEYSTORE_BASE64 looks too short (${len} chars) to be a keystore; expected base64 of the .jks file, not a filename" >&2
  exit 2
fi

outdir="${ANDROID_KEYSTORE_TMPDIR:-/tmp/vidulum-android-signing}"
mkdir -p "$outdir"
chmod 700 "$outdir"
ks="$outdir/release.jks"
umask 077

# Decode without echoing the secret. Prefer python for reliable base64 + size checks.
python3 - "$ks" <<'PY'
import base64, binascii, os, sys
out = sys.argv[1]
raw_b64 = os.environ["ANDROID_KEYSTORE_BASE64"]
try:
    data = base64.b64decode(raw_b64, validate=False)
except binascii.Error as e:
    print(f"android-prepare-keystore: base64 decode failed: {e}", file=sys.stderr)
    sys.exit(3)
if len(data) < 64:
    print(
        f"android-prepare-keystore: decoded keystore too small ({len(data)} bytes)",
        file=sys.stderr,
    )
    sys.exit(4)
# JKS magic FEEDFEED or PKCS12/DER SEQUENCE
if not (data[:4] == b"\xfe\xed\xfe\xed" or data[:1] == b"\x30"):
    print(
        "android-prepare-keystore: decoded bytes do not look like JKS or PKCS12",
        file=sys.stderr,
    )
    sys.exit(5)
with open(out, "wb") as f:
    f.write(data)
os.chmod(out, 0o600)
print(out)
PY
