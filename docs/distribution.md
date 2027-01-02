# Builds and releases

- **Mac:** [install a release](#installing), [publish a version](#versions) or [check signing](#mac-signing).
- **iPhone:** [preview a PR](#one-install-per-variant), [install a simulator build](#simulator-dev-client) or [build locally](#local-xcode-build).
- **Website:** [build the site or update screenshots](#website).

## Installing

On an Apple Silicon Mac running macOS 27+, download the
[latest release](https://github.com/nikgraf/calendar/releases/latest) or
[Beta](https://github.com/nikgraf/calendar/releases/tag/beta). Unzip the app,
move it to `/Applications` and open it there. Updates are disabled elsewhere.

### Three desktop variants

| App          | Profile under `~/Library/Application Support/` | File under `~/.maytide/` | Updates                   |
| ------------ | ---------------------------------------------- | ------------------------ | ------------------------- |
| Maytide      | `Maytide`                                      | `maytide.jsonc`          | Latest release            |
| Maytide Beta | `Maytide Beta`                                 | `maytide-beta.jsonc`     | Rolling `beta` prerelease |
| From source  | `@calendar/desktop`                            | `maytide-dev.jsonc`      | None                      |

[Bundle IDs and icons](../apps/desktop/electron/variants.json) and
[other names](../apps/desktop/electron/variantNames.ts) vary by app. Each has
its own credentials, permissions, downloads and [agent gateway](agent-gateway.md).
Apple data is shared. Avoid duplicate reminders and mirror runs by enabling
them in just one app.

Deleting the Mac app leaves its profile. If startup rejects an old database,
quit the app and back up the folder named in the dialog. Move `calendar.db`
and its `calendar.db-*` files aside together. Starting fresh loses local-only
changes. [Resetting a packaged variant](../README.md#reset-local-data) (`pnpm reset:local --production` or `--beta`, which leave the dev build alone) is rarely necessary.

## Versions

1. Bump the root, desktop, iOS and local module package versions together. Update `expo.version` in `apps/ios/app.json`.
2. Add a `## X.Y.Z` section to [CHANGELOG.md](../CHANGELOG.md) for release notes.
3. On `main`, [CI](../.github/workflows/ci.yml) publishes `vX.Y.Z` when the desktop version is newer than the latest release and has no tag. The first release requires a version change. A later push can pick up a missed release.

Beta uses `X.Y.Z-beta.N`, where `N` counts commits on main. On Mac,
`CFBundleShortVersionString` is the version and `CFBundleVersion` is the
short commit SHA. EAS assigns iOS build numbers. An iOS version bump alone
does not trigger a native build. Run the iOS workflow manually if needed.

## Releases and updates

The [release script](../scripts/desktopRelease.ts) publishes a signed, notarized
arm64 ZIP and `RELEASES.json`. The signing job and the job with release write
access run separately.

- **Production:** only production may be marked **latest**. Rerun a failed job to recover an interrupted draft. Never roll the feed back. Keep platform names out of ZIP filenames so the 0.1.0 test builds are never offered an app with another bundle ID.
- **Beta:** each desktop change on `main` updates one prerelease. Upload the ZIP before replacing the feed. Retain the two newest ZIPs for downloads in progress. Read the build commit from the notes, not the fixed `beta` tag.
- **Manual build:** Actions → CI → Run workflow on `main` makes a signed `desktop-beta` artifact without publishing. For local builds, run `pnpm --filter @calendar/desktop package:app` or `pnpm --filter @calendar/desktop make` for a ZIP. Prefix either command with `MAYTIDE_VARIANT=beta` for Beta.

The [updater](../apps/desktop/electron/updater/) checks about a minute after
launch, hourly and on wake. Downloads install on quit or via **Restart**. For a
failed download, check `[updates]` in `logs/main.log`, then restart or check
manually. Unsigned builds and `CALENDAR_UPDATER=off` disable updates.

The feed and ZIP must stay publicly accessible. Squirrel does not enforce
`LSMinimumSystemVersion`. Plan how to keep older Macs on a compatible feed
before raising the minimum. See [updater behavior](platform-notes.md#electron).

### Mac signing

Set these repository Actions secrets before building:

| Secret                                        | Value                                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| `MACOS_CERTIFICATE_P12`                       | Base64-encoded Developer ID Application certificate and private key exported as `.p12` |
| `MACOS_CERTIFICATE_PASSWORD`                  | Password used for that export                                                          |
| `APPLE_SIGNING_IDENTITY`                      | Full signing identity from `security find-identity -v -p codesigning`                  |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Developer email, app-specific password and team ID                                     |

Signed Beta and release builds also need `MAYTIDE_GOOGLE_DESKTOP_CLIENT_ID`
and `MAYTIDE_GOOGLE_DESKTOP_CLIENT_SECRET` in the **production** GitHub
environment. CI writes them to `apps/desktop/google-oauth.json`. Run manual
signed builds from `main`. See [Google credential setup](google-credentials.md).

Verify the app extracted from the final ZIP, not an earlier build. CI checks
signatures, notarization, stapling, bundle metadata, the embedded OAuth
client, helper permissions and both `maytide-cli --version` and
`llama-server --version`. The app and Swift helper need Address Book and Calendar entitlements. The app also needs camera
access. Usage descriptions alone are not enough.

## iOS builds

Both apps need iOS 27+. [app.json](../apps/ios/app.json) defines production.
[app.config.js](../apps/ios/app.config.js) applies development settings only
when `APP_VARIANT=development`. Keep it CommonJS.

| Variant     | Bundle ID         | URL scheme    | [EAS profiles](../apps/ios/eas.json)                    |
| ----------- | ----------------- | ------------- | ------------------------------------------------------- |
| Maytide     | `app.maytide`     | `maytide`     | `testflight`                                            |
| Maytide Dev | `app.maytide.dev` | `maytide-dev` | `development`, `development-simulator`, `e2e-simulator` |

Use separate [Google clients and redirects](../README.md#set-up-google-sign-in),
app groups and share extension IDs. Apple calendars and reminders still belong
to the device. Signing into the same account twice can duplicate notifications.

### One install per variant

Keep TestFlight and Dev side by side. A new build of either replaces the
previous install of that variant. TestFlight also offers **Previous Builds**.

- **JavaScript-only PR:** in TestFlight's Maytide app, open **Settings → Advanced → PR Preview**. Enter `pr-<number>` from the PR comment and choose **Load**. A missing or incompatible update leaves the previous channel selected. A dev client uses Metro, not these previews.
- **Native change:** the installed runtime must match. Get approval before requesting a build. The `testflight` label builds the PR on the `main` channel. Install it, then load the PR preview.
- **When done:** choose **Back to Main**. Closing a PR removes its preview channel and branch, not the phone's selection. A phone left on that channel stops receiving updates.

### What triggers a build

The [iOS workflow](../.github/workflows/ios.yml) compares the native fingerprint
on `main` with the latest finished main-channel build, not the version on a
particular phone. A labelled PR build can change that baseline.

- **Match:** publish an over-the-air update. One launch downloads it and the next cold start runs it. Launch never waits for the check.
- **Mismatch, no finished build, failed lookup or manual run:** request a native EAS build and submit to TestFlight. Ask Nik before pushing a fingerprint change. Cloud builds use a limited quota.
- **Fingerprint that can't be trusted:** stop with an error. Nothing is built or published until it is fixed.
- **PR push:** publish to `--channel pr-<number>`. Publishing only a branch does not create a channel. Cleanup leaves channels with builds alone.

Native dependencies, plugins, icons, `Info.plist`, Swift bridges and even iOS
package scripts can change the fingerprint. App version and `eas.json` alone
do not. Rebuild manually after a profile-only change if needed. Keep [extra Swift sources](../apps/ios/fingerprint.config.cjs): hashing symlinks
alone misses bridge changes.

Before a push, run `node apps/ios/e2e/ci/fingerprint-diff.ts origin/main` from
the repo root. It compares your branch with its merge base for both variants
and names the sources that changed. After a rebase that moved `pnpm-lock.yaml`,
run `pnpm install` first.

Get the hash from [fingerprint.ts](../apps/ios/e2e/ci/fingerprint.ts), not from
Expo's `fingerprint:generate`. When autolinking or the app config fails to load,
Expo prints a different hash and still exits 0. The script
[checks the sources](../apps/ios/e2e/ci/nativeFingerprint.ts) and fails instead.

### Simulator dev client

Use an Apple Silicon Mac, Xcode 27 and `jq`. Sign in once with
`pnpm exec eas login` in `apps/ios`, or set `EXPO_TOKEN`. Then, from the repo
root:

```sh
pnpm ios:devclient
pnpm --filter @calendar/ios start
```

[install-devclient.sh](../apps/ios/e2e/ci/install-devclient.sh) finds the EAS
build that matches your working tree, downloads it and installs it. It keeps the
app's data. It uses `SIMULATOR_UDID`, the booted simulator or the iPhone CI uses,
which it boots. It never orders a build. If none matches, build locally or, with
approval, run `pnpm exec eas build --platform ios --profile development-simulator`
in `apps/ios` and start again. Run `pnpm --filter @calendar/ios check:devclient`
to check the installed version.

CI uses `e2e-simulator` for [fixture tests](google-sync-and-testing.md#ios-e2e).
That release build embeds JavaScript and ignores Metro. The live Google job
uses `development-simulator`. Both are arm64 builds of the same Dev app.

### Device dev client

From `apps/ios`, register the phone with `pnpm exec eas device:create`, then
run `pnpm exec eas build --platform ios --profile development` with approval.
Install from the build link and run Metro on the same network.

The first signed build may need an interactive Apple login. Provision both
app and share extension with their matching app group before relying on CI.
For TestFlight, check the App Store Connect ID in `eas.json`, the signing
credentials in EAS and the `EXPO_TOKEN` repository secret. A missing token
skips publishing. An Apple `403 PLA Update available` needs the account holder
to accept the agreement before you retry.

`EXPO_TOKEN` is stored twice: under Actions secrets and under Dependabot
secrets, the only ones its PRs can read. Renew both together. With an expired
copy, Dependabot's PRs pass until one changes the native fingerprint and has to
fetch a build from EAS. Its iOS tests then fail, and `main` won't take the PR.

### Local Xcode build

From the repo root:

```sh
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
pnpm --filter @calendar/ios prebuild
pnpm ios
```

`apps/ios/ios/` is generated. After adding a module, make sure CocoaPods
installed it before rebuilding. See [native startup problems](platform-notes.md#expo-metro-and-the-dev-client).

## Google's verification

The Mac and iPhone releases use the Google Cloud project `maytide`. Maytide
Dev on iOS and the [nightly live tests](google-sync-and-testing.md#live-google-suite)
use `maytide-dev`. Its OAuth audience is External and In production as of
2027-01-02. It has not been submitted for verification. This avoids
[Testing's seven-day expiry](https://developers.google.com/identity/protocols/oauth2#expiration)
for new grants and removes the test-user allowlist. Keep the dev client
out of releases. Before a release, [check both sign-in flows](google-credentials.md#before-a-release).
See **Google Auth Platform** in the production project for the status of
[Google's verification requirements](https://support.google.com/cloud/answer/13464321).

As read off on 2026-12-28: in production, External, not verified. On
2026-12-29 the branding read as verified and published, and the scope review,
not yet submitted, had the reason and lacked only the recording ("Missing the
following fields for one or more requested scopes: demo video").

- **Audience** shows the publishing status. In Testing only listed test
  users sign in, 100 at most, and a grant ends after seven days. In
  production, until the scopes are verified, sign-in shows Google's
  "unverified app" warning and admits 100 accounts over the project's whole
  life. The count never resets: test with accounts that have signed in before.
- **Data Access** lists the scopes by class. `calendar`, `tasks`,
  `contacts.readonly` and `contacts.other.readonly` are sensitive and need the
  review below. None is restricted, which would also need a yearly security
  assessment.
- **Branding** comes first: the app's name, a square logo, the home page and
  the privacy policy on a verified domain, here `maytide.app`. The home page
  has to describe the app and link the same privacy policy. The user support
  email must be the signed-in Google account's or a Google Group's; the
  developer contact can be any address.
- **The domain** counts only as a Domain property in Search Console (a DNS
  TXT record, in Cloudflare), verified by the Google account that owns the
  project. A "URL prefix" property does not count, and neither does another
  account's verification: "The website of your home page URL is not
  registered to you." Each account adds its own TXT record beside the
  others. Google asks for 24 hours before the next try.
- **Publish branding** after it is verified: unpublished, the result lapses
  after seven days. Published, the page reads "Your branding has been
  verified and is being shown to users."
- **The scope review** needs the project in production and the branding
  published, and can take up to 10 days. It takes the reason below and a link
  to one recording. Google's
  [steps](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
  want it on YouTube as Unlisted, with the sign-in as users meet it, in
  English: the consent screen with the app's name, the browser's address bar
  with the client ID, and then what each scope makes possible. Its
  [help page](https://support.google.com/cloud/answer/13804565) adds every
  consent flow, here the Mac's and the iPhone's, and that narration is
  optional. The Mac signs in through the browser, which shows the address;
  the iPhone's sheet shows only the host. Both apps send `prompt=consent`;
  try one sign-in with the recording's account first to see that the whole
  screen comes up for an account that signed in before.
- **Clients.** Rebuild the iOS development app when its client ID changes.
  The native callback scheme comes from that ID. Existing refresh tokens
  belong to the previous client. After installing the rebuilt Maytide Dev,
  use **Settings → Add Google Account** for each existing test address,
  even if the app hasn't asked you to sign in again. Choosing the same
  address updates the account in place. Use a dedicated test account.
  Metro serves the client ID from the checkout, while the installed app
  registers the callback scheme. Keep them on the same version. Switching
  back across the change requires the matching build and another sign-in.
  Retire the old client in `maytide` only after active dev checkouts and
  builds have migrated and sync works. Check the client list against the
  recording before submitting.
- **The minimum scope** is what the review checks. If it asks for less than
  `calendar`, the answer is `calendar.events`, `calendar.calendars` and
  `calendar.calendarlist` together, which #565 passed over for one permission.

The reason, as entered under "How will the scopes be used?" (1,000 characters
at most, kept under 990 in case a line break counts twice; it has to say why
a narrower scope would not do):

```text
Maytide is a calendar and task app for macOS and iOS. It has no server: it talks to Google from the device, where Google data is cached. We never receive it.

calendar: shows the user's calendars and lets them create, edit, move and delete events, answer invitations, and create, rename, recolor, delete and unsubscribe calendars. calendar.events cannot manage calendars; adding calendar.calendars and calendar.calendarlist would take three permissions for one. Maytide never changes sharing.

tasks: shows the user's task lists and lets them create, edit, complete, move and delete tasks. tasks.readonly cannot edit.

contacts.readonly: reads names, email addresses and birthdays of saved contacts to suggest guests as the user types and to show birthdays. No narrower scope exists.

contacts.other.readonly: reads names and email addresses of "Other contacts" for the same suggestions: most invitees were never saved.

Tasks and contacts are optional at sign-in.
```

The recording, on builds from `main` with an account that signed in before:

1. Mac: the setup's "What do you use?" with the three Google boxes ticked,
   then "Add a Google account…" and the whole consent screen, set to English,
   with the browser's address bar in view.
2. Mac, each scope: create, edit and delete an event, answer an invitation,
   create and delete a calendar; create and complete a task; pick a saved
   contact and one from "Other contacts" as a guest, and show a birthday.
3. iPhone: the same sign-in, then one event, one task and one suggested guest.

The scopes the apps ask for are in
[`scopes.ts`](../packages/google/src/oauth/scopes.ts). Changing them after
the review means a new one, with the reason and the recording brought up to
date.

## Website

[apps/web](../apps/web/) builds static HTML. Edit [PRIVACY.md](../PRIVACY.md)
for `/privacy`, [TERMS.md](../TERMS.md) for `/terms`,
[links.ts](../apps/web/src/links.ts) for downloads and the
[brand sources](../brand/README.md) for shared styles.

English stays at `/` and German starts at `/de`. The header links to the
matching page using [the route pairs](../apps/web/src/links.ts). Keep
[the German policy](../apps/web/src/pages/de/datenschutz.md) in sync with
`PRIVACY.md` and [the German terms](../apps/web/src/pages/de/nutzungsbedingungen.md)
with `TERMS.md`. Change each pair together, including its revision date.
Record the terms version and Git revision with each release. See the
[release checklist](legal.md) before changing providers or offering purchases.

Edit website copy and labels in [en.json](../apps/web/src/locales/en.json)
and [de.json](../apps/web/src/locales/de.json). Components call
[`translator(lang)`](../apps/web/src/i18n.ts) to get a typed i18next
translator. Pass `count` to select the matching plural form. The Assistant
directory uses English language names as keys so searches and examples agree.
The page on Outlook, Exchange and CalDAV
([AccountsPage.tsx](../apps/web/src/components/AccountsPage.tsx)) says what works
through Apple Calendar. Change its rows with the app: when EventKit support, the
search window, the invitation horizon or what a move drops changes.
Astro renders the translations at build time. Visitors download neither the
catalogs nor i18next.

The Mac beta buttons link to the rolling GitHub release. On a regular click,
[beta.js](../apps/web/src/inline/beta.js) checks GitHub for the newest uploaded
Apple silicon beta ZIP and starts the download. With JavaScript off or if the
lookup fails, the link opens the release page. Keep the filename pattern in
sync with [desktopRelease.ts](../scripts/desktopRelease.ts).

```sh
pnpm --filter @calendar/web dev
pnpm --filter @calendar/web build
pnpm --filter @calendar/web preview
```

Development runs on port 5174. Preview serves the built `apps/web/dist/` on 4174
as Cloudflare does, with its redirects and the 404 page.
The build checks CSS classes, variables and asset collisions. The website
render tests build the site as part of `pnpm test`.

### Deploying the website

[website.yml](../.github/workflows/website.yml) runs the gate, builds the site
and uploads it to the Cloudflare Worker `maytide-web` on every push to `main`
that touches the site or the dependency versions. To deploy by hand, use
**Actions → Website → Run workflow** on `main`. Don't re-run an old run: it
deploys its old commit. Cloudflare has no access to the repository.
[wrangler.jsonc](../apps/web/wrangler.jsonc) holds the domain and the 404 page.

The workflow needs two repository secrets:

| Secret                  | Value                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | A token from **Account API tokens** with the policy **Edit Cloudflare Workers**, limited to this account and the domain maytide.app |
| `CLOUDFLARE_ACCOUNT_ID` | The account ID from the Cloudflare dashboard                                                                                        |

Create the Worker by hand before its first deploy, from Cloudflare's Hello World
starter and under the name `maytide-web`. Without it, our first deploy stopped
at "No access to the specified resource", as if the token were wrong. The deploy
then replaces the starter's content and connects the domain.

Two redirects are set up only in Cloudflare, so no deploy restores them:

- `www.maytide.app` redirects to `maytide.app`. The DNS record `www` is a proxied
  `A` record to the placeholder `192.0.2.1`, because no server answers there. A
  **Redirect Rule** sends `http*://www.maytide.app/*` to
  `https://maytide.app/${2}` with status 301 and keeps the query string.
- `http` redirects to `https`: **Always Use HTTPS** is on under **SSL/TLS → Edge
  Certificates**. Without it the site also answered over plain `http`.

Pull requests get no hosted preview, because their runs would need the deploy
token. Use the local preview above.

To go back to an earlier version, open the Worker's **Deployments** in Cloudflare
and roll back. The next run of the workflow deploys `main` again.

Web Analytics is switched on for the domain in Cloudflare, not in the code: the
**Enable** setting makes Cloudflare add its script to every page. To check, look
for `static.cloudflareinsights.com` in the live page in a browser; a plain `curl`
gets the page without it. If it is ever switched off or replaced, change
[PRIVACY.md](../PRIVACY.md) and [the German translation](../apps/web/src/pages/de/datenschutz.md) too.

Leave browser caching at Cloudflare's default. A long-lived `Cache-Control` for
`/assets/*` in a `_headers` file also covers files missing there, so a browser
could keep a 404 for a year.

### Adding a help article

Create `apps/web/src/pages/help/<slug>.md` for the route `/help/<slug>`.
Set `layout` to `../../layouts/Article.astro` in the frontmatter and add
`title` and `description`. Include the visible heading in the body. Put the
German page under `apps/web/src/pages/de/`, adjust the layout path and
add the route pair to `pages` in `links.ts`.

### Screenshots on the page

Use fixtures only. Build desktop, then run
`SHOT_OUT=<absolute-dir> E2E=1 pnpm exec vp test run apps/desktop/e2e/websiteShots.e2e.ts`.
It writes light and dark PNGs and `google.json` for the same week on iOS.

In a clean checkout, copy `google.json` to `apps/ios/build/`. Temporarily use
`export { default as googleFixture } from '../../build/google.json';` in
`apps/ios/e2e/fixtures/google.ts`. Start Metro with the [fixture flags](google-sync-and-testing.md#ios-e2e)
and `--clear --no-dev --minify`. Use Europe/Vienna and Monday of that week.
Record both appearances with `xcrun simctl io <udid> recordVideo --codec h264 <path>`.
Use the speech and model fixtures to dictate dinner with Jamie at Neni on
Friday at 19:00, open Form and save to Family. Restore the original fixtures.

The homepage uses a silent 12.5-second edit of each recording (H.264,
804 × 1748, 60 fps, fast start). The transcript, draft and form transitions
are edited for the website. Export the opening frame as the phone still.
In [site.css](../apps/web/src/site.css) the zoom starts at 0.75 seconds,
returns at 10.625 seconds and takes 625 ms each way. The Mac event appears
at 11 seconds. Keep both edits on the same timeline for theme changes.

Export the Mac week at 2400 × 1500 and both stills as WebP at quality 84
to `apps/web/src/screenshots/`. Capture the same week with the dinner added.
Save just the Friday event as `dinner-{light,dark}.webp` (186 × 86 at
1240,1176). If the layout changes, update the crop and `.hero-dinner` together.
