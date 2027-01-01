/**
 * What Add a Google account says in a build without an OAuth client. CI
 * refuses to release one, so a packaged app without it was packaged by
 * hand: the person in front of it may not be who built it.
 */
export const oauthMissingText = ({
  appName,
  packaged,
}: {
  readonly appName: string;
  readonly packaged: boolean;
}): string =>
  packaged
    ? `This copy of ${appName} can't sign in to Google: it was built without the sign-in ` +
      'details. Download the current version from maytide.app and replace this copy with it. ' +
      'If you built it yourself, the README says how to set up Google sign-in.'
    : 'Google OAuth is not configured. Set GOOGLE_DESKTOP_CLIENT_ID ' +
      '(and optionally GOOGLE_DESKTOP_CLIENT_SECRET), or create ' +
      'apps/desktop/google-oauth.local.json with {"clientId": "..."}.';
