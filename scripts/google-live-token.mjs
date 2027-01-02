#!/usr/bin/env node
/**
 * Mints the live Google suite's refresh token — once, by hand, signed in
 * as the dedicated test account. RFC 8252 loopback flow like the desktop
 * app's (apps/desktop/electron/auth/loopbackFlow.ts), against the same
 * desktop OAuth client, asking for exactly the app's scopes: a call the
 * app may not make has to fail in the suite too.
 *
 *   node scripts/google-live-token.mjs --write [--production]
 *
 * Use the desktop client from the environment, or the local developer
 * config for development. Keep the two grants in distinct ignored files.
 * See docs/google-sync-and-testing.md for 1Password and GitHub setup.
 *
 * The OAuth consent screen must be "In production": in "Testing" status
 * Google expires refresh tokens after seven days and the nightly would go
 * red every week. Use a dedicated account with an empty primary calendar
 * and no subscribed holiday calendars — every pass lists every calendar.
 * Dependency-free on purpose; Node 24 loads the scopes module via type
 * stripping so the list cannot drift from the app's.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { requireLiveScopes } from '../packages/google/src/oauth/liveScopes.ts';
import { GOOGLE_SCOPES } from '../packages/google/src/oauth/scopes.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const FLOW_TIMEOUT_MS = 5 * 60 * 1000;
const args = process.argv.slice(2);
if (!args.includes('--write') || args.some((arg) => !['--write', '--production'].includes(arg))) {
  console.error('Usage: node scripts/google-live-token.mjs --write [--production]');
  process.exit(2);
}
const production = args.includes('--production');
const path = join(
  ROOT,
  production ? 'google-live.production.local.json' : 'google-live.local.json',
);
const local = join(ROOT, 'apps/desktop/google-oauth.local.json');
const { GOOGLE_DESKTOP_CLIENT_ID, GOOGLE_DESKTOP_CLIENT_SECRET } = process.env;
const { clientId, clientSecret } =
  !production && !GOOGLE_DESKTOP_CLIENT_ID && !GOOGLE_DESKTOP_CLIENT_SECRET && existsSync(local)
    ? JSON.parse(readFileSync(local, 'utf8'))
    : { clientId: GOOGLE_DESKTOP_CLIENT_ID, clientSecret: GOOGLE_DESKTOP_CLIENT_SECRET };
if (!clientId || !clientSecret || clientId.startsWith('426564754331-') !== production) {
  console.error(
    'Check the desktop client ID and secret for the selected project. See docs/google-sync-and-testing.md.',
  );
  process.exit(2);
}

const base64url = (buffer) => buffer.toString('base64url');
const verifier = base64url(randomBytes(32));
const challenge = base64url(createHash('sha256').update(verifier).digest());
const state = base64url(randomBytes(16));

const CLOSING_PAGE = `<!doctype html><meta charset="utf-8"><title>Maytide live token</title>
<body style="font-family: system-ui; display: grid; place-items: center; height: 90vh">
  <p>Signed in — you can close this tab and return to the terminal.</p>
</body>`;

/** One-shot loopback server: resolves with the code Google redirects back with. */
const waitForCode = () =>
  new Promise((resolve, reject) => {
    let port = 0;
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
      if (url.pathname !== '/callback') {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(CLOSING_PAGE);
      server.close();
      clearTimeout(timeout);
      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      if (error) {
        reject(new Error(`Google returned: ${error}`));
      } else if (url.searchParams.get('state') !== state) {
        reject(new Error('state mismatch'));
      } else if (!code) {
        reject(new Error('missing authorization code'));
      } else {
        resolve({ code, redirectUri: `http://127.0.0.1:${port}/callback` });
      }
    });
    const timeout = setTimeout(() => {
      server.close();
      reject(new Error('sign-in timed out'));
    }, FLOW_TIMEOUT_MS);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      const authUrl = new URL(AUTH_ENDPOINT);
      authUrl.search = new URLSearchParams({
        access_type: 'offline',
        client_id: clientId,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'consent select_account',
        redirect_uri: `http://127.0.0.1:${port}/callback`,
        response_type: 'code',
        scope: GOOGLE_SCOPES.join(' '),
        state,
      }).toString();
      console.error('Sign in as the live test account in the browser:\n');
      console.error(authUrl.toString());
      console.error('');
      if (process.platform === 'darwin') {
        spawn('open', [authUrl.toString()], { stdio: 'ignore' }).unref();
      }
    });
  });

const decodeIdToken = (idToken) => {
  const payload = idToken?.split('.')[1];
  if (!payload) {
    return {};
  }
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
};

const { code, redirectUri } = await waitForCode();
const response = await fetch(TOKEN_ENDPOINT, {
  body: new URLSearchParams({
    client_id: clientId,
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
  }).toString(),
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  method: 'POST',
});
const tokens = await response.json();
if (!response.ok || !tokens.refresh_token) {
  console.error('Code exchange failed or no refresh token was returned.');
  process.exit(1);
}
requireLiveScopes(tokens.scope);
const email = decodeIdToken(tokens.id_token).email;
if (
  !email ||
  (process.env.GOOGLE_LIVE_EMAIL &&
    email.toLowerCase() !== process.env.GOOGLE_LIVE_EMAIL.toLowerCase())
) {
  console.error('Missing or unexpected test account email. No credentials were written.');
  process.exit(1);
}

writeFileSync(path, `${JSON.stringify({ email, refreshToken: tokens.refresh_token }, null, 2)}\n`, {
  mode: 0o600,
});
console.log(
  `Wrote ${path} for ${email}. Check this address before copying the grant to 1Password.`,
);
