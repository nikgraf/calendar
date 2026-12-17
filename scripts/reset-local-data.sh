#!/usr/bin/env bash
# Wipe Solunivo's state on this machine for the dev build: the desktop
# app's database, tokens, logs and settings, its safeStorage key in the
# login keychain, stray e2e profiles, and the dev client on every booted
# simulator. Run it after a schema baseline or whenever a clean first
# launch is wanted. Beta and production hold real accounts and changes
# not yet synced, so they are reset only when named: `--beta`,
# `--production` (with the production app on booted simulators), or
# `--all` for both. Their Squirrel update caches go with them.
# Quit the app being reset and stop Metro first: a running app rewrites
# its database on the next tick.
#
#   pnpm reset:local [--beta] [--production] [--all]
#
# Not touched: TCC grants (Contacts/Reminders permissions), your Apple
# Reminders and Contacts data, and apps/desktop/google-oauth.local.json.
# Physical iOS devices: delete the app by hand (the dev client and the
# TestFlight build are two apps, Solunivo Dev and Solunivo), and
# ~/.solunivo (the watched settings files and the agent sockets).
set -euo pipefail

beta=no
production=no
for arg in "$@"; do
  case "$arg" in
    --beta) beta=yes ;;
    --production) production=yes ;;
    --all) beta=yes production=yes ;;
    *)
      echo "unknown option $arg (--beta, --production, --all)" >&2
      exit 2
      ;;
  esac
done

remove() {
  if [ -e "$1" ]; then
    echo "removing $1"
    rm -rf "$1"
  fi
}

# Desktop: Electron userData (calendar.db, secure/tokens.json, logs/,
# settings.json, Chromium caches), and the safeStorage master key for
# tokens.json, kept in the login keychain under "<app name> Safe Storage":
# without it a leftover blob is unreadable anyway, but drop it so the next
# launch starts from nothing. The dev build is named after the package
# (@calendar/desktop); the packaged apps after their productName
# (apps/desktop/electron/variants.json).
reset_desktop() {
  local name=$1
  remove "$HOME/Library/Application Support/$name"
  if security find-generic-password -s "$name Safe Storage" >/dev/null 2>&1; then
    echo "removing keychain item: $name Safe Storage"
    security delete-generic-password -s "$name Safe Storage" >/dev/null
  fi
}

# Squirrel.Mac auto-update staging and defaults of a packaged app.
reset_updates() {
  local id=$1
  remove "$HOME/Library/Caches/$id"
  remove "$HOME/Library/Caches/$id.ShipIt"
  remove "$HOME/Library/Preferences/$id.plist"
}

reset_desktop "@calendar/desktop"
if [ "$beta" = yes ]; then
  reset_desktop "Solunivo Beta"
  reset_updates com.solunivo.desktop.beta
fi
if [ "$production" = yes ]; then
  reset_desktop "Solunivo"
  reset_updates com.solunivo.desktop
fi

# Desktop e2e profiles a crashed run may have left behind.
for dir in "${TMPDIR:-/tmp}"/calendar-e2e-*; do
  remove "$dir"
done

# iOS — the app container (Documents/calendar.db, crash log, expo-updates
# state) goes with the app. Keychain items on a simulator can outlive an
# uninstall; they are keyed by account id and overwritten at the next
# sign-in, so they are harmless.
if command -v xcrun >/dev/null 2>&1; then
  booted=$(xcrun simctl list devices booted -j 2>/dev/null \
    | python3 -c 'import json,sys; print("\n".join(d["udid"] for v in json.load(sys.stdin)["devices"].values() for d in v))' \
    || true)
  for udid in $booted; do
    ids=(com.solunivo.app.dev)
    if [ "$production" = yes ]; then ids+=(com.solunivo.app); fi
    for id in "${ids[@]}"; do
      if xcrun simctl get_app_container "$udid" "$id" >/dev/null 2>&1; then
        echo "uninstalling $id from simulator $udid"
        xcrun simctl uninstall "$udid" "$id"
      fi
    done
  done
  [ -n "$booted" ] || echo "no booted simulator; boot one first if the iOS app should be reset too"
fi

echo "done — a physical iOS device is reset by deleting the app"
