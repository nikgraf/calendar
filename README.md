# Solunivo

Solunivo brings Google Calendar, Google Tasks, Apple Calendar and Apple
Reminders together on iOS 27+ and macOS 27+. It syncs directly with your
accounts. There is no Solunivo server.

Edit recurring events, move tasks between accounts, answer invitations or
search your schedule offline. The optional Assistant runs on your device,
or on a model server you choose. It can turn speech, text or a screenshot
into events, find a time and answer questions about your calendar.

[Privacy](PRIVACY.md) · [Credits](THIRD_PARTY_NOTICES.md) · [Brand assets](brand/README.md)

## Run from source

Install Node.js 24+ and pnpm 12+, then run `pnpm install` at the repo root.
You can start the app without Google credentials or the optional Mac helpers.

### Mac

Run `pnpm dev:desktop` in one terminal and `pnpm --filter @calendar/desktop dev:app`
in another. The dev app has its own profile but can access **your real Apple data**.
To run without Apple calendars, reminders, contacts or notifications, start the
second terminal's command like this:

```sh
CALENDAR_APPLE_CALENDAR=off CALENDAR_REMINDERS=off \
  CALENDAR_CONTACTS=off CALENDAR_NOTIFICATIONS=off \
  pnpm --filter @calendar/desktop dev:app
```

For Apple services and dictation, build the Swift helper with Xcode 27.
For the Assistant, build `llama-server` with CMake. These commands download
FluidAudio and llama.cpp respectively. Restart the app after building.

```sh
pnpm --filter @calendar/desktop build:helper
pnpm --filter @calendar/desktop build:llama
```

### iPhone simulator

Run `pnpm ios:devclient` to install the [simulator dev client](docs/distribution.md#simulator-dev-client),
then `pnpm --filter @calendar/ios start` to start Metro. To build locally
with Xcode 27 instead, run `pnpm ios`.

## Set up Google sign-in

1. In Google Cloud, enable the Calendar, Tasks and People APIs. People provides contact suggestions.
2. Set the OAuth audience to External, choose Testing and add your test users.
   Use the [scopes requested by the apps](packages/google/src/oauth/scopes.ts).
3. Create a **Desktop app** OAuth client. Set `GOOGLE_DESKTOP_CLIENT_ID` and
   `GOOGLE_DESKTOP_CLIENT_SECRET`, or create the ignored file
   `apps/desktop/google-oauth.local.json`:

   ```json
   { "clientId": "....apps.googleusercontent.com", "clientSecret": "..." }
   ```

4. For iOS, create a separate **iOS** client for each bundle ID you build.
   For `com.solunivo.app`, set `expo.extra.googleIosClientId` and add the
   reversed ID to `expo.scheme` in `apps/ios/app.json`. For `com.solunivo.app.dev`,
   set `DEV_GOOGLE_IOS_CLIENT_ID` in `apps/ios/app.config.js`. Rebuild that app.

To grant new scopes, choose **Add Google Account** again with the same address.

## Development

- Before committing: `pnpm check && pnpm knip && pnpm typecheck && pnpm test`.
- Desktop end-to-end tests: `pnpm --filter @calendar/desktop build && pnpm test:e2e`.
- iOS end-to-end tests: [start Metro with test fixtures](docs/google-sync-and-testing.md#ios-e2e), then run `pnpm test:e2e:ios`.
- Website: `pnpm --filter @calendar/web dev`. The privacy page uses `PRIVACY.md` directly.

See the [contributor guide](AGENTS.md) for project rules and the
[documentation index](AGENTS.md#deep-docs) for design, testing and releases.

### Reset local data

**Sync or export anything you need first.** Quit the Mac app you reset and stop
Metro. `pnpm reset:local` deletes the dev build's local database, tokens,
settings, logs, Keychain encryption key and test profiles, and uninstalls the
dev client on every booted simulator. Naming builds resets those alone:
`--production` (with the production app on booted simulators), `--beta`,
`--dev`, or `--all` for all three. A packaged build's update caches go with it.

It leaves physical devices, Apple data and permissions, `~/.solunivo` and
`google-oauth.local.json` alone. Simulator Keychain entries can survive uninstall.
