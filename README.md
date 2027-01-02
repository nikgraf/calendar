# Maytide

Maytide brings Google Calendar, Google Tasks, Apple Calendar and Apple
Reminders together on iOS 27+ and macOS 27+. It syncs directly with your
accounts. There is no Maytide server.

Edit recurring events, move tasks between accounts, answer invitations or
search your schedule offline. The optional Assistant runs on your device,
or on a model server you choose. It can turn speech, text or a screenshot
into events, find a time and answer questions about your calendar.

[Privacy](PRIVACY.md) · [Beta terms](TERMS.md) · [Imprint](https://maytide.app/imprint) · [Source licence](#licence) · [Credits](THIRD_PARTY_NOTICES.md) · [Brand assets](brand/README.md)

[Datenschutzerklärung](https://maytide.app/de/datenschutz) · [Nutzungsbedingungen](https://maytide.app/de/nutzungsbedingungen) · [Impressum](https://maytide.app/de/impressum)

## Run from source

The source is public to read and to try, not open source. Anyone may build
Maytide to evaluate it for less than 32 days; keeping a build in use takes a
purchase. See the [licence](#licence).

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
3. For Maytide development, use the [development client](docs/google-credentials.md).
   For your own Google project, create a **Desktop app** OAuth client. Set `GOOGLE_DESKTOP_CLIENT_ID` and
   `GOOGLE_DESKTOP_CLIENT_SECRET`, or create the ignored file
   `apps/desktop/google-oauth.local.json`:

   ```json
   { "clientId": "....apps.googleusercontent.com", "clientSecret": "..." }
   ```

   A packaged app leaves that file out. Before packaging one yourself, save
   the same JSON as `apps/desktop/google-oauth.json`, also ignored by Git.

4. For iOS, create a separate **iOS** client for each bundle ID you build.
   For `app.maytide`, set `expo.extra.googleIosClientId` and add the
   reversed ID to `expo.scheme` in `apps/ios/app.json`. For `app.maytide.dev`,
   set `DEV_GOOGLE_IOS_CLIENT_ID` in `apps/ios/app.config.js`. Rebuild that app.

To grant new scopes, choose **Add Google Account** again with the same address.

## Development

- Before committing: `pnpm check && pnpm knip && pnpm typecheck && pnpm test`.
- Desktop end-to-end tests: `pnpm --filter @calendar/desktop build && pnpm test:e2e`.
- iOS end-to-end tests: [start Metro with test fixtures](docs/google-sync-and-testing.md#ios-e2e), then run `pnpm test:e2e:ios`.
- Website: `pnpm --filter @calendar/web dev`. Follow the [distribution guide](docs/distribution.md#website) to keep both languages of the privacy policy and beta terms in sync.

See the [contributor guide](AGENTS.md) for project rules and the
[documentation index](AGENTS.md#deep-docs) for design, testing and releases.
Pull requests from outside are not accepted for now. Report a bug as an
[issue](https://github.com/nikgraf/calendar/issues).

For private reports, including security issues, see [SECURITY.md](SECURITY.md).
Keep real calendar data, screenshots and logs out of public issues.

### Reset local data

**Sync or export anything you need first.** Quit the Mac app you reset and stop
Metro. `pnpm reset:local` deletes the dev build's local database, tokens,
settings, logs, Keychain encryption key and test profiles, and uninstalls the
dev client on every booted simulator. Naming builds resets those alone:
`--production` (with the production app on booted simulators), `--beta`,
`--dev`, or `--all` for all three. A packaged build's update caches go with it.

It leaves physical devices, Apple data and permissions, `~/.maytide` and
`google-oauth.local.json` alone. Simulator Keychain entries can survive uninstall.

## Licence

Copyright © 2026 Naisho GmbH. Maytide's source is public so that you can read
it and check what the apps do. It is not open source. The
[PolyForm Free Trial License 1.0.0](LICENSE) applies, and its text decides.
In short:

- **Read it.** Beyond the licence, Naisho GmbH lets you clone the source and
  read it for as long as you like.
- **Try it.** You may build, run and change Maytide to evaluate it, for less
  than 32 days in a row.
- **Do not pass it on.** You may not distribute copies, changed or unchanged.
- **Buy it to keep it.** Maytide is not on sale yet. Once it is, a purchase
  for a platform also covers building, changing and running Maytide from
  source on that platform, for your own use. Without a purchase, a build
  must not stay in use after the trial. Taking the trial or the purchase
  check out of it does not change that.

The licence does not cover:

- **The brand.** The name Maytide, the icon and the logos in
  [`brand/`](brand/README.md) are Naisho GmbH's. They are not for another
  product or for anything you publish. A build you change for your own use,
  under the licence or a purchase, may keep them.
- **Other people's work.** Each keeps its own licence: Inter in `brand/fonts`
  ([SIL Open Font License](brand/fonts/LICENSE.txt)), the skills that
  `skills-lock.json` lists under `.agents/skills`
  ([MIT](.agents/skills/LICENSE-emilkowalski-skills.txt)), and the models and
  libraries in the [credits](THIRD_PARTY_NOTICES.md). The Assistant's own
  model is published separately under the Apache License 2.0.
