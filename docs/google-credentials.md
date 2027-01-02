# Google credentials for Maytide

Set up both environments **before merging #640**. The first signed Mac
build after the merge needs the production environment.

| GitHub environment | Google project                                                                                    | 1Password item                      | Used by                                          |
| ------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------ |
| `development`      | [maytide-dev](https://console.cloud.google.com/auth/clients?project=maytide-dev) · `689118880398` | `Maytide Google live — Development` | Local development, nightly runs and labelled PRs |
| `production`       | [maytide](https://console.cloud.google.com/auth/clients?project=maytide) · `426564754331`         | `Maytide Google live — Production`  | Signed Mac builds and manual release checks      |

Use the **Desktop app** client from each project. Both live UI suites
refresh that client's token, even in the iOS simulator. Normal iOS sign-in
uses the iOS client for its bundle ID. Never put a live token in a release.

## 1Password

1. Check the existing `Maytide Google live` item. If the ID matches the
   desktop client in `maytide` and the grant belongs to the dedicated test
   account, keep the four values together and rename the item to the
   production name above. If it belongs to another project, keep it aside
   and issue a new production grant using the instructions below.
2. Create the development item in the same vault. Use the same four field
   labels shown below. Copy the development **desktop** ID and its secret
   from the client creation dialog or its downloaded JSON. Store the secret
   and token in concealed fields. The two projects can use the same test
   email. Each needs its own refresh token.
3. Use a disposable Google account with an empty primary calendar. Open
   Calendar and Tasks once and unsubscribe from holiday calendars. Live
   tests create and delete real data. Never use your personal account.

| 1Password field and local variable | GitHub environment secret              |
| ---------------------------------- | -------------------------------------- |
| `GOOGLE_DESKTOP_CLIENT_ID`         | `MAYTIDE_GOOGLE_DESKTOP_CLIENT_ID`     |
| `GOOGLE_DESKTOP_CLIENT_SECRET`     | `MAYTIDE_GOOGLE_DESKTOP_CLIENT_SECRET` |
| `GOOGLE_LIVE_EMAIL`                | `MAYTIDE_GOOGLE_LIVE_EMAIL`            |
| `GOOGLE_LIVE_REFRESH_TOKEN`        | `MAYTIDE_GOOGLE_LIVE_REFRESH_TOKEN`    |

## Connect the test account

From the PR checkout, use Node 24 and the 1Password CLI signed in to the
vault. Set the first three fields in the item before running this. Use a
private terminal with shell tracing off. Replace the vault name.

```sh
export GOOGLE_LIVE_OP_VAULT='Your vault'
(
  set -e
  item='Maytide Google live — Development'
  field() {
    op item get "$item" --vault "$GOOGLE_LIVE_OP_VAULT" --fields "label=$1" --reveal
  }
  GOOGLE_DESKTOP_CLIENT_ID=$(field GOOGLE_DESKTOP_CLIENT_ID)
  GOOGLE_DESKTOP_CLIENT_SECRET=$(field GOOGLE_DESKTOP_CLIENT_SECRET)
  GOOGLE_LIVE_EMAIL=$(field GOOGLE_LIVE_EMAIL)
  export GOOGLE_DESKTOP_CLIENT_ID GOOGLE_DESKTOP_CLIENT_SECRET GOOGLE_LIVE_EMAIL
  node scripts/google-live-token.mjs --write
)
```

In the browser, choose the test account and grant all requested permissions.
Expect Google's unverified warning on the development project. Confirm the
address printed by the script. Copy `refreshToken` from the ignored
`google-live.local.json` into that item's `GOOGLE_LIVE_REFRESH_TOKEN` field.
Use a fresh development grant now that the project is In production.

To replace a production grant, change the item to
`Maytide Google live — Production` and append `--production` to the Node
command. Copy the token from `google-live.production.local.json`. Remove
the temporary grant files once the values are saved in 1Password.

## GitHub

1. Open [Settings → Environments](https://github.com/nikgraf/calendar/settings/environments)
   and create `development` and `production`. Under production deployment
   branches and tags, select **Selected branches and tags** and allow
   only the branch `main`. Development must allow trusted PR runs and main.
2. Add the four **environment secrets** from the table in each environment.
   The names are identical in both. Copy each set from its matching item.
   Keep the `MAYTIDE_` names exclusive to environments to prevent fallback
   to a repository or organization secret. No Actions variables are needed.
3. Keep the four old unprefixed repository secrets while the old workflows
   still run. Once the new workflows are on main, verify a development run,
   the production check and a signed build before retiring those old secrets.
   Leave unrelated publishing secrets alone.

## Local Mac development

For regular sign-in, set only the development desktop ID and secret in
the shell that starts Electron, or create the ignored
`apps/desktop/google-oauth.local.json` with `clientId` and `clientSecret`.
The app reads the environment first. A local package excludes this file
and uses [the packaging config](../README.md#set-up-google-sign-in).

For local [live tests](google-sync-and-testing.md#live-google-suite),
use `GOOGLE_LIVE_OP_CLI=op` with the signed-in CLI and set
`GOOGLE_LIVE_OP_VAULT` as above. Clear stale shell overrides first.
The default item is Development. Set `GOOGLE_LIVE_TARGET=production` only
for an intentional production check. `GOOGLE_LIVE_OP_ITEM` overrides the
item name. Production ignores both development files.

## Before a release

1. Open [Actions → Google live](https://github.com/nikgraf/calendar/actions/workflows/google-live.yml)
   and choose **Run workflow** on `main` with target `production` before
   bumping the version. Check the engine, desktop and iOS results. This
   uses the release desktop grant on the test account. Nightlies and the
   `google-live` PR label always use development.
2. Sign in from a signed Mac build and TestFlight with a dedicated test
   account. Check the consent screen, the return to each app and sync.
   Check Calendar, Tasks, guest suggestions and reconnecting. The automated
   runs start signed in and cannot catch a broken native callback.
