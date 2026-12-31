import { failureText } from '@calendar/core/failureText';
import { TokenSet } from '@calendar/core/types';
import { Clock, Context, Effect, Layer, Option, Result, Schema, Semaphore } from 'effect';
import { decodeString as decodeBase64Url } from 'effect/encoding/Base64Url';
import { HttpClient, HttpClientRequest } from 'effect/http';
import { ReauthRequiredError, TokenRefreshError } from '../errors.ts';
import { signInFailed, type SignInFailedError, signInRefused } from './signInFailure.ts';
import { TokenStore } from './tokenStore.ts';

export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

/** Refresh this long before the recorded expiry to absorb clock skew. */
const EXPIRY_SKEW_MS = 5 * 60 * 1000;

export class GoogleOAuthConfig extends Context.Service<
  GoogleOAuthConfig,
  {
    readonly clientId: string;
    /** Desktop-app client secret — non-confidential by design (RFC 8252). */
    readonly clientSecret?: string | undefined;
    /** Overridable for tests. */
    readonly tokenEndpoint: string;
  }
>()('@calendar/google/oauth/tokenManager/GoogleOAuthConfig') {
  static readonly layer = (config: {
    clientId: string;
    clientSecret?: string;
    tokenEndpoint?: string;
  }): Layer.Layer<GoogleOAuthConfig> =>
    Layer.succeed(GoogleOAuthConfig, {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      tokenEndpoint: config.tokenEndpoint ?? GOOGLE_TOKEN_ENDPOINT,
    });
}

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Finite,
  id_token: Schema.optional(Schema.String),
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
});
type TokenResponse = typeof TokenResponse.Type;

export interface GoogleProfile {
  readonly avatarUrl?: string | undefined;
  readonly displayName?: string | undefined;
  readonly email: string;
}

export interface CodeExchangeResult {
  readonly profile: GoogleProfile;
  readonly tokens: TokenSet;
}

/** Why the token endpoint gave no tokens: `refused` carries its own code or status. */
interface TokenFailure {
  readonly kind: 'incomplete' | 'refused' | 'unreachable';
  readonly message: string;
}

/** What a refresh that failed says to the user, whose change or calendar waits for it. */
const NO_ANSWER = {
  incomplete: "Google's answer was incomplete.",
  unreachable: "Maytide couldn't reach Google.",
} as const;
/** With Google's own code, as for a refused sign-in (`signInRefused`). */
const notRenewed = (code: string): string => `Google didn't renew the sign-in (${code}).`;

export interface TokenManagerShape {
  /**
   * Exchanges an authorization code (PKCE) for tokens and the account's
   * profile. The caller persists the tokens under a new account id.
   */
  readonly exchangeCode: (params: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
  }) => Effect.Effect<CodeExchangeResult, SignInFailedError>;
  /**
   * Returns a valid access token, refreshing (single-flight per account)
   * when it expires within the skew window.
   */
  readonly getAccessToken: (
    accountId: string,
  ) => Effect.Effect<string, ReauthRequiredError | TokenRefreshError>;
  /**
   * Drops the cached expiry so the next call refreshes, after Google
   * answered `accessToken` with 401. A token stored since (another
   * request's refresh, a sign-in) is kept: it is not the one refused.
   */
  readonly invalidateAccessToken: (accountId: string, accessToken: string) => Effect.Effect<void>;
  /**
   * Deletes the account's tokens (on account removal). Waits for a refresh
   * in flight, so its write cannot bring the tokens back afterwards.
   */
  readonly removeTokens: (accountId: string) => Effect.Effect<void>;
  /**
   * Stores the tokens of a sign-in. Waits for a refresh in flight, so its
   * write cannot replace them with the older ones.
   */
  readonly storeTokens: (accountId: string, tokens: TokenSet) => Effect.Effect<void>;
}

/** The id_token claims the profile reads. */
const IdTokenClaims = Schema.Struct({
  email: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  picture: Schema.optional(Schema.String),
});

/**
 * Decodes the payload of a Google id_token (already trusted: fetched over
 * TLS). The payload is unpadded base64url of UTF-8 JSON, so names outside
 * ASCII need the bytes decoded as UTF-8, not `atob`'s one char per byte.
 */
const parseIdToken = (idToken: string): GoogleProfile | null => {
  const payload = idToken.split('.')[1];
  if (!payload) {
    return null;
  }
  const json = decodeBase64Url(payload);
  if (Result.isFailure(json)) {
    return null;
  }
  const claims = Schema.decodeOption(Schema.fromJsonString(IdTokenClaims))(json.success);
  if (Option.isNone(claims) || !claims.value.email) {
    return null;
  }
  return {
    avatarUrl: claims.value.picture,
    displayName: claims.value.name,
    email: claims.value.email,
  };
};

const make: Effect.Effect<
  TokenManagerShape,
  never,
  GoogleOAuthConfig | HttpClient.HttpClient | TokenStore
> = Effect.gen(function* () {
  const store = yield* TokenStore;
  const config = yield* GoogleOAuthConfig;
  const client = yield* HttpClient.HttpClient;

  const locks = new Map<string, Semaphore.Semaphore>();
  const lockFor = (accountId: string): Semaphore.Semaphore => {
    let lock = locks.get(accountId);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(accountId, lock);
    }
    return lock;
  };

  const postToken = <E>(
    form: Record<string, string>,
    onError: (failure: TokenFailure) => E,
  ): Effect.Effect<TokenResponse, E> =>
    Effect.gen(function* () {
      const request = HttpClientRequest.post(config.tokenEndpoint).pipe(
        HttpClientRequest.bodyText(
          new URLSearchParams(form).toString(),
          'application/x-www-form-urlencoded',
        ),
      );
      const response = yield* client
        .execute(request)
        .pipe(
          Effect.catchCause(() =>
            Effect.fail(onError({ kind: 'unreachable', message: 'token endpoint unreachable' })),
          ),
        );
      const body = yield* response.json.pipe(
        Effect.catchCause(() =>
          Effect.fail(
            onError({ kind: 'incomplete', message: 'token endpoint returned a non-JSON body' }),
          ),
        ),
      );
      if (response.status >= 400) {
        const errorCode =
          typeof body === 'object' && body !== null && 'error' in body
            ? failureText(body.error)
            : `http ${response.status}`;
        return yield* Effect.fail(onError({ kind: 'refused', message: errorCode }));
      }
      return yield* Schema.decodeUnknownEffect(TokenResponse)(body).pipe(
        Effect.catchCause(() =>
          Effect.fail(
            onError({ kind: 'incomplete', message: 'unexpected token endpoint payload' }),
          ),
        ),
      );
    });

  const withSecret = (form: Record<string, string>): Record<string, string> =>
    config.clientSecret ? { ...form, client_secret: config.clientSecret } : form;

  const refresh = (
    accountId: string,
    tokens: TokenSet,
  ): Effect.Effect<TokenSet, ReauthRequiredError | TokenRefreshError> =>
    Effect.gen(function* () {
      const response = yield* postToken(
        withSecret({
          client_id: config.clientId,
          grant_type: 'refresh_token',
          refresh_token: tokens.refreshToken,
        }),
        ({ kind, message }) =>
          message === 'invalid_grant'
            ? ReauthRequiredError.make({ accountId })
            : TokenRefreshError.make({
                accountId,
                cause: message,
                message: kind === 'refused' ? notRenewed(message) : NO_ANSWER[kind],
              }),
      );
      const now = yield* Clock.currentTimeMillis;
      const updated = TokenSet.make({
        accessToken: response.access_token,
        expiresAt: now + response.expires_in * 1000,
        refreshToken: response.refresh_token ?? tokens.refreshToken,
        scopes: response.scope?.split(' ') ?? tokens.scopes,
      });
      yield* store.set(accountId, updated);
      return updated;
    });

  const shape: TokenManagerShape = {
    exchangeCode: ({ code, codeVerifier, redirectUri }) =>
      Effect.gen(function* () {
        const response = yield* postToken(
          withSecret({
            client_id: config.clientId,
            code,
            code_verifier: codeVerifier,
            grant_type: 'authorization_code',
            redirect_uri: redirectUri,
          }),
          ({ kind, message }) =>
            kind === 'refused' ? signInRefused(message) : signInFailed(kind, message),
        );
        if (!response.refresh_token) {
          return yield* signInFailed('incomplete', 'no refresh_token in code exchange response');
        }
        const profile = response.id_token ? parseIdToken(response.id_token) : null;
        if (!profile) {
          return yield* signInFailed('incomplete', 'missing or unparsable id_token');
        }
        const now = yield* Clock.currentTimeMillis;
        return {
          profile,
          tokens: TokenSet.make({
            accessToken: response.access_token,
            expiresAt: now + response.expires_in * 1000,
            refreshToken: response.refresh_token,
            scopes: response.scope?.split(' ') ?? [],
          }),
        };
      }),

    getAccessToken: (accountId) =>
      lockFor(accountId).withPermits(1)(
        Effect.gen(function* () {
          const tokens = yield* store.get(accountId);
          if (!tokens) {
            return yield* ReauthRequiredError.make({ accountId });
          }
          const now = yield* Clock.currentTimeMillis;
          if (tokens.expiresAt - EXPIRY_SKEW_MS > now) {
            return tokens.accessToken;
          }
          const refreshed = yield* refresh(accountId, tokens);
          return refreshed.accessToken;
        }),
      ),

    // Every read-then-write of an account's tokens holds its lock, as do
    // the removal and a sign-in's write: a write that read before them
    // would restore the removed or the older tokens.
    invalidateAccessToken: (accountId, accessToken) =>
      lockFor(accountId).withPermits(1)(
        Effect.gen(function* () {
          const tokens = yield* store.get(accountId);
          if (tokens?.accessToken === accessToken) {
            yield* store.set(accountId, TokenSet.make({ ...tokens, expiresAt: 0 }));
          }
        }),
      ),

    removeTokens: (accountId) => lockFor(accountId).withPermits(1)(store.remove(accountId)),

    storeTokens: (accountId, tokens) =>
      lockFor(accountId).withPermits(1)(store.set(accountId, tokens)),
  };

  return shape;
});

export class TokenManager extends Context.Service<TokenManager, TokenManagerShape>()(
  '@calendar/google/oauth/tokenManager',
) {
  static readonly layer: Layer.Layer<
    TokenManager,
    never,
    GoogleOAuthConfig | HttpClient.HttpClient | TokenStore
  > = Layer.effect(TokenManager)(make);
}
