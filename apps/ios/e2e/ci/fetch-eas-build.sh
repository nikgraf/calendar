#!/usr/bin/env bash
# Fetch the EAS simulator build of a profile for a native fingerprint into
# an output directory (as <out>/Solunivo.app), requesting one first when
# this fingerprint has none. CI never compiles the app itself: EAS owns
# native builds (see docs/distribution.md), and the Actions cache in the
# workflows keeps the result so only a changed fingerprint reaches this
# script at all.
#
#   fetch-eas-build.sh <fingerprint> <profile> <out-dir> [--wait-only | --find-only]
#
# --wait-only never requests a build: it waits for the one another job
# requests. The iOS e2e shards start together with the same new
# fingerprint; only the first may queue a build. --find-only neither
# requests one nor waits for one to be requested: with no build for the
# fingerprint it fails at once (one already requested is still waited
# for). For local installs (install-devclient.sh), where requesting a
# build is Nik's call.
set -euo pipefail

FP="${1:?native fingerprint hash}"
PROFILE="${2:?EAS build profile}"
OUT="${3:?output directory}"
MODE="${4:-}"

# Credentials first, in one cheap call: without them the first build:list
# below fails late, behind "eas build:list (finished) failed", and with no
# word on why a token is missing. eas reads EXPO_TOKEN (CI's secret) or the
# session `eas login` stored. Only a signed-out answer is reported as one:
# a network error or an EAS outage says so instead of blaming the token.
WHOAMI_ERR=$(mktemp)
if ! WHOAMI=$(pnpm exec eas whoami 2> "$WHOAMI_ERR"); then
  # "Not logged in" comes on stdout, a rejected token on stderr.
  WHOAMI_OUT="$WHOAMI"$'\n'"$(cat "$WHOAMI_ERR")"
  echo "$WHOAMI_OUT" >&2
  if grep -qiE 'not logged in|bearer token|unauthori[sz]ed' <<< "$WHOAMI_OUT"; then
    echo "::error::EAS is not signed in: set EXPO_TOKEN in the environment or run \`pnpm exec eas login\`." \
      "If your credentials come from the macOS login Keychain and \`security show-keychain-info ~/Library/Keychains/login.keychain-db\`" \
      "says \"User interaction is not allowed\", this shell is outside the desktop login (SSH or a background session):" \
      "run the command from a Terminal window on the desktop (\`open -a Terminal <script>\`)."
  else
    echo "::error::eas whoami failed (see its output above): EAS could not be reached or answered with an error"
  fi
  rm -f "$WHOAMI_ERR"
  exit 1
fi
rm -f "$WHOAMI_ERR"
# stdout only: eas-cli's "now available" notice goes to stderr.
echo "EAS account: $(head -n 1 <<< "$WHOAMI")"

list() {
  pnpm exec eas build:list --platform ios --build-profile "$PROFILE" \
    --fingerprint-hash "$FP" --status "$1" --limit 1 --json --non-interactive
}

# Sets BUILD_ID to the newest build in any live state, or leaves it empty.
# A lookup that fails ends the script rather than reading as "no build":
# this runs as an `if` condition, where errexit is off, and an EAS outage
# would otherwise request a second build for a fingerprint that has one.
find_build() {
  local status json
  BUILD_ID=""
  # Two pushes with the same new fingerprint must not queue two builds.
  for status in finished in-progress in-queue new; do
    json=$(list "$status") || { echo "::error::eas build:list ($status) failed"; exit 1; }
    BUILD_ID=$(jq -er 'if type == "array" then .[0].id // "" else error("not a list") end' <<< "$json") \
      || { echo "::error::eas build:list ($status) returned no build list"; exit 1; }
    [ -n "$BUILD_ID" ] && return 0
  done
  return 1
}

BUILD_ID=""
if ! find_build; then
  case "$MODE" in
    --find-only)
      echo "::error::EAS has no $PROFILE build for fingerprint $FP. Either the working tree" \
        "moved the native fingerprint (\`node e2e/ci/fingerprint-diff.ts origin/main\` says), or" \
        "nothing built this profile for it yet. A build costs one of the month's EAS builds:" \
        "ask Nik, then run fetch-eas-build.sh without --find-only, or build locally" \
        "(docs/distribution.md → Local Xcode build)."
      exit 1
      ;;
    --wait-only)
      echo "No $PROFILE build for fingerprint $FP yet — waiting for another job to request it"
      for _ in $(seq 1 20); do
        sleep 30
        find_build && break
      done
      test -n "$BUILD_ID" || { echo "::error::no $PROFILE build for fingerprint $FP appeared"; exit 1; }
      ;;
    *)
      echo "No $PROFILE build for fingerprint $FP — requesting one on EAS"
      BUILD_ID=$(pnpm exec eas build --platform ios --profile "$PROFILE" \
        --non-interactive --no-wait --json | jq -r '.[0].id // .id // empty')
      test -n "$BUILD_ID" || { echo "::error::eas build returned no build id"; exit 1; }
      ;;
  esac
fi

echo "Build $BUILD_ID (fingerprint $FP)"
while :; do
  STATUS=$(pnpm exec eas build:view "$BUILD_ID" --json 2>/dev/null | jq -r '.status // empty')
  case "$STATUS" in
    FINISHED) break ;;
    ERRORED|CANCELED|PENDING_CANCEL) echo "::error::build $BUILD_ID ended as $STATUS"; exit 1 ;;
    *) sleep 30 ;;
  esac
done

URL=$(pnpm exec eas build:view "$BUILD_ID" --json \
  | jq -r '.artifacts.applicationArchiveUrl // .artifacts.buildUrl // empty')
test -n "$URL" || { echo "::error::build $BUILD_ID has no application archive"; exit 1; }
# With runtimeVersion policy "fingerprint", a build's runtime version IS its fingerprint.
BUILT_FP=$(pnpm exec eas build:view "$BUILD_ID" --json | jq -r '.runtime.version // empty')
echo "Downloading build $BUILD_ID (fingerprint $BUILT_FP)"

rm -rf "$OUT" && mkdir -p "$OUT"
curl -fsSL "$URL" -o "$OUT/app.tar.gz"
tar -xzf "$OUT/app.tar.gz" -C "$OUT"
rm "$OUT/app.tar.gz"
APP=$(find "$OUT" -maxdepth 2 -name '*.app' | head -1)
test -n "$APP" || { echo "::error::archive held no .app"; exit 1; }
[ "$APP" = "$OUT/Solunivo.app" ] || mv "$APP" "$OUT/Solunivo.app"
echo "$PROFILE build ready at $OUT/Solunivo.app"
