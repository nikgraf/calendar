import { GoogleOAuthConfig, GuestNotifications, TokenManager, TokenStore } from '@calendar/google';
import { Layer, ManagedRuntime } from 'effect';
import type { HttpClient } from 'effect/http';
import { liveCredentials } from './liveCredentials.ts';
import { checkedRunTag, scratchName as scratchNameFor } from './liveScratchRest.ts';
import { liveWireLayer } from './liveWire.ts';
import { OtherDevice } from './otherDevice.ts';

export {
  LIVE_ACCOUNT_ID,
  type LiveAccountSeed,
  liveWireLayer,
  seedLiveAccount,
} from './liveWire.ts';
export { type LiveEvent } from './liveScratchRest.ts';

/**
 * The live test account: its config, and the wire and tokens that sign
 * the app's real clients in to it (`liveGoogleLayer`). The Google
 * scenarios (`live/*.live.ts`) run on it under `GOOGLE_LIVE=1` and on the
 * fake otherwise (`live/support.ts`). Only the token store is pre-filled —
 * with a refresh token, so the first request goes through the
 * TokenManager's refresh like a real sign-in that aged.
 *
 * Config comes from the environment (CI secrets), then the 1Password
 * item, then the gitignored `google-live.local.json` written by
 * `scripts/google-live-token.mjs` (`liveCredentials.ts`). See
 * docs/google-sync-and-testing.md.
 */

export interface LiveGoogleConfig {
  readonly clientId: string;
  readonly clientSecret?: string | undefined;
  readonly email: string;
  /** IANA-reserved domain: never delivered, never folded into the organizer. */
  readonly guestEmail: string;
  readonly refreshToken: string;
  /** Distinguishes this run's scratch resources: `gh-<run>-<attempt>` or `local-<pid>`. */
  readonly runTag: string;
}

const SETUP_HINT =
  'the live Google suite needs GOOGLE_LIVE_REFRESH_TOKEN, GOOGLE_LIVE_EMAIL and ' +
  'GOOGLE_DESKTOP_CLIENT_ID (or the 1Password item, or google-live.local.json + ' +
  'apps/desktop/google-oauth.local.json): ' +
  'run `node scripts/google-live-token.mjs --write` once — see docs/google-sync-and-testing.md';

/**
 * Environment first, then 1Password, then the two gitignored local files. Throws with the
 * setup hint when anything is missing: a live file that silently skipped
 * would report green while testing nothing.
 */
export const liveGoogleConfigFromEnv = (): LiveGoogleConfig => {
  const { clientId, clientSecret, email, refreshToken } = liveCredentials();
  if (!refreshToken || !email || !clientId) {
    throw new Error(SETUP_HINT);
  }
  const runTag = checkedRunTag(process.env['GOOGLE_LIVE_RUN_TAG'] || `local-${process.pid}`);
  return {
    clientId,
    clientSecret: clientSecret || undefined,
    email,
    guestEmail: `guest-${runTag}@example.com`,
    refreshToken,
    runTag,
  };
};

/** The wire, the OAuth client and a TokenManager, with guest mail muted. */
export const liveGoogleLayer = (
  config: LiveGoogleConfig,
): Layer.Layer<GoogleOAuthConfig | HttpClient.HttpClient | TokenManager | TokenStore> =>
  Layer.mergeAll(TokenManager.layer, Layer.succeed(GuestNotifications, 'none')).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        liveWireLayer(config),
        GoogleOAuthConfig.layer({
          clientId: config.clientId,
          ...(config.clientSecret ? { clientSecret: config.clientSecret } : {}),
        }),
      ),
    ),
  );

export const scratchName = (config: Pick<LiveGoogleConfig, 'runTag'>, suffix?: string): string =>
  scratchNameFor(config.runTag, suffix);

/** A runtime for beforeAll/afterAll: the other device over the live wire, no database. */
export const makeScratchRuntime = (
  config: LiveGoogleConfig,
): ManagedRuntime.ManagedRuntime<OtherDevice | TokenManager, never> =>
  ManagedRuntime.make(OtherDevice.layer.pipe(Layer.provideMerge(liveGoogleLayer(config))));
