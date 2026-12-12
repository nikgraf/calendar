#!/usr/bin/env bash
# Puts the dev client that matches this working tree on a simulator, in
# one command: the dev variant's native fingerprint (fingerprint.ts), the
# EAS `development-simulator` build for it (downloaded into
# build/devclient, and reused while the fingerprint holds), then
# prepare-simulator.sh's install and grants on SIMULATOR_UDID, else the
# booted simulator, else the one CI uses, booted first. The app's data
# stays; a clean slate is the ios-simulator skill's.
#
#   pnpm ios:devclient     (from the repo root)
#
# It never requests a build (fetch-eas-build.sh --find-only): a build
# costs one of the month's EAS builds, which is Nik's call. EAS has one
# for main's fingerprint once the nightly live suite ran on it; a branch
# that moved the fingerprint has none. Then start Metro
# (`pnpm --filter @calendar/ios start`) and open the app on it.
set -euo pipefail
cd "$(dirname "$0")/../.."

FP=$(APP_VARIANT=development node e2e/ci/fingerprint.ts)
OUT=build/devclient
APP="$OUT/Solunivo.app"
# The fingerprint the build was made for (Expo.plist only says
# `file:fingerprint`, pointing here).
HAVE=$(cat "$APP/EXUpdates.bundle/fingerprint" 2> /dev/null || true)
if [ "$HAVE" = "$FP" ]; then
  echo "$APP is already the dev client for fingerprint $FP"
else
  bash e2e/ci/fetch-eas-build.sh "$FP" development-simulator "$OUT" --find-only
fi

UDID=${SIMULATOR_UDID:-$(xcrun simctl list devices booted -j | jq -r '[.devices[][]] | .[0].udid // empty')}
if [ -z "$UDID" ]; then
  # boot hands its simulator over the way a CI job reads it, as a line
  # in $GITHUB_ENV.
  handover=$(mktemp)
  # Without CI: with it set, boot switches the Mac's firewall off, which
  # only a runner may do.
  env -u CI GITHUB_ENV="$handover" bash e2e/ci/prepare-simulator.sh boot
  UDID=$(sed -n 's/^SIMULATOR_UDID=//p' "$handover")
  rm -f "$handover"
fi
SIMULATOR_UDID="$UDID" bash e2e/ci/prepare-simulator.sh install "$APP"
# Shows it where there is a screen; a headless Mac has no Simulator.app.
if [ -z "${CI:-}" ]; then
  open -b com.apple.iphonesimulator --args -CurrentDeviceUDID "$UDID" 2> /dev/null || true
fi
echo "Dev client for $FP installed on $UDID. Next: \`pnpm --filter @calendar/ios start\`, then"
echo "  xcrun simctl openurl $UDID 'solunivo-dev://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081'"
