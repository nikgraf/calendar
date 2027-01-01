import { TokenSet } from '@calendar/core/types';
import { expect, it } from '@effect/vitest';
import { Clock, Deferred, Effect, Fiber, Layer, Schema } from 'effect';
import { HttpClient, HttpClientResponse, type HttpBody } from 'effect/http';
import { describe } from 'vite-plus/test';
import { GoogleOAuthConfig, TokenManager } from './tokenManager.ts';
import { TokenStore } from './tokenStore.ts';

interface RecordedRequest {
  readonly form: URLSearchParams;
  readonly url: string;
}

const requestBodyText = (body: HttpBody.HttpBody): string =>
  body._tag === 'Uint8Array' ? new TextDecoder().decode(body.body) : '';

/**
 * An HttpClient whose responses come from a queue; records each request.
 * Each answer waits for `beforeAnswer`, which lets a test hold a request
 * in flight.
 */
const stubHttp = (
  responses: Array<{ body: unknown; status?: number }>,
  recorded: Array<RecordedRequest>,
  beforeAnswer: Effect.Effect<void> = Effect.void,
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.gen(function* () {
        recorded.push({
          form: new URLSearchParams(requestBodyText(request.body)),
          url: request.url,
        });
        yield* beforeAnswer;
        const next = responses.shift() ?? { body: {}, status: 500 };
        const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(
          next.body,
        ).pipe(Effect.orDie);
        return HttpClientResponse.fromWeb(
          request,
          new Response(text, {
            headers: { 'content-type': 'application/json' },
            status: next.status ?? 200,
          }),
        );
      }),
    ),
  );

const configLayer = GoogleOAuthConfig.layer({
  clientId: 'test-client',
  tokenEndpoint: 'https://token.test/exchange',
});

const managerLayer = (
  responses: Array<{ body: unknown; status?: number }>,
  recorded: Array<RecordedRequest> = [],
  beforeAnswer?: Effect.Effect<void>,
): Layer.Layer<TokenManager | TokenStore> =>
  TokenManager.layer.pipe(
    Layer.provideMerge(TokenStore.layerMemory),
    Layer.provide(stubHttp(responses, recorded, beforeAnswer)),
    Layer.provide(configLayer),
  );

/** The memory store, whose next `get` waits for `resume` once `paused` is set. */
const pausingStoreLayer = (
  paused: Deferred.Deferred<void>,
  resume: Deferred.Deferred<void>,
): Layer.Layer<TokenStore> =>
  Layer.effect(TokenStore)(
    Effect.gen(function* () {
      const memory = yield* TokenStore;
      let armed = false;
      return {
        ...memory,
        get: (accountId: string) =>
          Effect.gen(function* () {
            const tokens = yield* memory.get(accountId);
            if (!armed) {
              armed = true;
              yield* Deferred.succeed(paused, undefined);
              yield* Deferred.await(resume);
            }
            return tokens;
          }),
      };
    }),
  ).pipe(Layer.provide(TokenStore.layerMemory));

const storedTokens = (expiresAt: number): TokenSet =>
  TokenSet.make({
    accessToken: 'old-access',
    expiresAt,
    refreshToken: 'refresh-1',
    scopes: ['calendar'],
  });

/** Base64url of the JSON's UTF-8 bytes, unpadded, as Google writes a JWT segment. */
const base64UrlJson = (value: unknown): string => {
  let binary = '';
  for (const byte of new TextEncoder().encode(JSON.stringify(value))) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};

const exchangeWithIdToken = (idToken: string) =>
  Effect.gen(function* () {
    const manager = yield* TokenManager;
    return yield* manager.exchangeCode({
      code: 'auth-code',
      codeVerifier: 'verifier-123',
      redirectUri: 'http://127.0.0.1:1234',
    });
  }).pipe(
    Effect.provide(
      managerLayer([
        {
          body: {
            access_token: 'access-new',
            expires_in: 3600,
            id_token: idToken,
            refresh_token: 'refresh-new',
          },
        },
      ]),
    ),
  );

describe('TokenManager', () => {
  it.effect('returns the stored token while it is fresh', () => {
    const recorded: Array<RecordedRequest> = [];
    return Effect.gen(function* () {
      const manager = yield* TokenManager;
      const store = yield* TokenStore;
      const now = yield* Clock.currentTimeMillis;
      yield* store.set('acc-1', storedTokens(now + 60 * 60 * 1000));

      const token = yield* manager.getAccessToken('acc-1');
      expect(token).toBe('old-access');
      expect(recorded).toHaveLength(0);
    }).pipe(Effect.provide(managerLayer([], recorded)));
  });

  it.effect('refreshes an expired token with the right grant and persists', () => {
    const recorded: Array<RecordedRequest> = [];
    return Effect.gen(function* () {
      const manager = yield* TokenManager;
      const store = yield* TokenStore;
      yield* store.set('acc-1', storedTokens(0));

      const token = yield* manager.getAccessToken('acc-1');
      expect(token).toBe('new-access');

      expect(recorded).toHaveLength(1);
      expect(recorded[0]!.url).toBe('https://token.test/exchange');
      expect(recorded[0]!.form.get('grant_type')).toBe('refresh_token');
      expect(recorded[0]!.form.get('refresh_token')).toBe('refresh-1');
      expect(recorded[0]!.form.get('client_id')).toBe('test-client');

      const persisted = yield* store.get('acc-1');
      expect(persisted?.accessToken).toBe('new-access');
      expect(persisted?.refreshToken).toBe('refresh-1');
    }).pipe(
      Effect.provide(
        managerLayer([{ body: { access_token: 'new-access', expires_in: 3600 } }], recorded),
      ),
    );
  });

  it.effect('deduplicates concurrent refreshes (single flight)', () => {
    const recorded: Array<RecordedRequest> = [];
    return Effect.gen(function* () {
      const manager = yield* TokenManager;
      const store = yield* TokenStore;
      yield* store.set('acc-1', storedTokens(0));

      const [first, second] = yield* Effect.all(
        [manager.getAccessToken('acc-1'), manager.getAccessToken('acc-1')],
        { concurrency: 'unbounded' },
      );
      expect(first).toBe('new-access');
      expect(second).toBe('new-access');
      expect(recorded).toHaveLength(1);
    }).pipe(
      Effect.provide(
        managerLayer(
          [
            { body: { access_token: 'new-access', expires_in: 3600 } },
            { body: { access_token: 'should-not-happen', expires_in: 3600 } },
          ],
          recorded,
        ),
      ),
    );
  });

  it.effect('maps invalid_grant to ReauthRequiredError', () =>
    Effect.gen(function* () {
      const manager = yield* TokenManager;
      const store = yield* TokenStore;
      yield* store.set('acc-1', storedTokens(0));

      const error = yield* manager.getAccessToken('acc-1').pipe(Effect.flip);
      expect(error._tag).toBe('ReauthRequiredError');
    }).pipe(Effect.provide(managerLayer([{ body: { error: 'invalid_grant' }, status: 400 }]))),
  );

  describe('a refresh that fails says why in plain words, with the detail for the log', () => {
    const refused = Effect.gen(function* () {
      const store = yield* TokenStore;
      const manager = yield* TokenManager;
      yield* store.set('acc-1', storedTokens(-120_000));
      const error = yield* manager.getAccessToken('acc-1').pipe(Effect.flip);
      const detail = error._tag === 'TokenRefreshError' ? error.cause : undefined;
      return { detail, message: error.message };
    });

    it.effect('no connection', () =>
      Effect.gen(function* () {
        expect(yield* refused).toEqual({
          detail: 'token endpoint unreachable',
          message: "Maytide couldn't reach Google.",
        });
      }).pipe(Effect.provide(managerLayer([], [], Effect.die(new Error('offline'))))),
    );

    it.effect("Google's refusal, with its code", () =>
      Effect.gen(function* () {
        expect(yield* refused).toEqual({
          detail: 'invalid_client',
          message: "Google didn't renew the sign-in (invalid_client).",
        });
      }).pipe(Effect.provide(managerLayer([{ body: { error: 'invalid_client' }, status: 401 }]))),
    );

    it.effect('an answer without a token', () =>
      Effect.gen(function* () {
        expect(yield* refused).toEqual({
          detail: 'unexpected token endpoint payload',
          message: "Google's answer was incomplete.",
        });
      }).pipe(Effect.provide(managerLayer([{ body: {} }]))),
    );
  });

  it.effect('a refresh in flight when the tokens are removed does not restore them', () =>
    Effect.gen(function* () {
      const requested = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      const beforeAnswer = Effect.andThen(
        Deferred.succeed(requested, undefined),
        Deferred.await(answer),
      );
      yield* Effect.gen(function* () {
        const manager = yield* TokenManager;
        const store = yield* TokenStore;
        yield* store.set('acc-1', storedTokens(0));

        const refreshing = yield* Effect.forkChild(manager.getAccessToken('acc-1'));
        yield* Deferred.await(requested);
        // The account is removed while Google is still answering.
        const removing = yield* Effect.forkChild(manager.removeTokens('acc-1'), {
          startImmediately: true,
        });
        yield* Deferred.succeed(answer, undefined);
        yield* Fiber.join(refreshing);
        yield* Fiber.join(removing);

        expect(yield* store.get('acc-1')).toBeNull();
        const error = yield* manager.getAccessToken('acc-1').pipe(Effect.flip);
        expect(error._tag).toBe('ReauthRequiredError');
      }).pipe(
        Effect.provide(
          managerLayer(
            [{ body: { access_token: 'new-access', expires_in: 3600 } }],
            [],
            beforeAnswer,
          ),
        ),
      );
    }),
  );

  it.effect('a refresh in flight when a sign-in stores new tokens does not replace them', () =>
    Effect.gen(function* () {
      const requested = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      const beforeAnswer = Effect.andThen(
        Deferred.succeed(requested, undefined),
        Deferred.await(answer),
      );
      yield* Effect.gen(function* () {
        const manager = yield* TokenManager;
        const store = yield* TokenStore;
        yield* store.set('acc-1', storedTokens(0));

        const refreshing = yield* Effect.forkChild(manager.getAccessToken('acc-1'));
        yield* Deferred.await(requested);
        // Signed in again (a new scope) while Google is still answering.
        const signedIn = TokenSet.make({
          accessToken: 'signed-in-access',
          expiresAt: Number.MAX_SAFE_INTEGER,
          refreshToken: 'refresh-2',
          scopes: ['calendar', 'tasks'],
        });
        const storing = yield* Effect.forkChild(manager.storeTokens('acc-1', signedIn), {
          startImmediately: true,
        });
        yield* Deferred.succeed(answer, undefined);
        yield* Fiber.join(refreshing);
        yield* Fiber.join(storing);

        expect(yield* store.get('acc-1')).toEqual(signedIn);
      }).pipe(
        Effect.provide(
          managerLayer(
            [{ body: { access_token: 'new-access', expires_in: 3600 } }],
            [],
            beforeAnswer,
          ),
        ),
      );
    }),
  );

  it.effect('an invalidation racing the removal does not restore the tokens', () =>
    Effect.gen(function* () {
      const paused = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const manager = yield* TokenManager;
        const store = yield* TokenStore;
        yield* store.set('acc-1', storedTokens(Number.MAX_SAFE_INTEGER));

        // The invalidation has read the tokens but not yet written them back.
        const invalidating = yield* Effect.forkChild(
          manager.invalidateAccessToken('acc-1', 'old-access'),
        );
        yield* Deferred.await(paused);
        const removing = yield* Effect.forkChild(manager.removeTokens('acc-1'), {
          startImmediately: true,
        });
        yield* Deferred.succeed(resume, undefined);
        yield* Fiber.join(invalidating);
        yield* Fiber.join(removing);

        expect(yield* store.get('acc-1')).toBeNull();
      }).pipe(
        Effect.provide(
          TokenManager.layer.pipe(
            Layer.provideMerge(pausingStoreLayer(paused, resume)),
            Layer.provide(stubHttp([], [])),
            Layer.provide(configLayer),
          ),
        ),
      );
    }),
  );

  it.effect('an invalidation for a token replaced meanwhile keeps the newer one', () => {
    const recorded: Array<RecordedRequest> = [];
    return Effect.gen(function* () {
      const manager = yield* TokenManager;
      const store = yield* TokenStore;
      // Another request's refresh (or a sign-in) stored this since the 401.
      const newer = TokenSet.make({
        accessToken: 'newer-access',
        expiresAt: Number.MAX_SAFE_INTEGER,
        refreshToken: 'refresh-1',
        scopes: ['calendar'],
      });
      yield* store.set('acc-1', newer);
      yield* manager.invalidateAccessToken('acc-1', 'old-access');
      expect(yield* store.get('acc-1')).toEqual(newer);
      expect(yield* manager.getAccessToken('acc-1')).toBe('newer-access');
      expect(recorded).toHaveLength(0);
      // The refused token itself is still dropped.
      yield* manager.invalidateAccessToken('acc-1', 'newer-access');
      expect(yield* manager.getAccessToken('acc-1')).toBe('renewed-access');
      expect(recorded).toHaveLength(1);
    }).pipe(
      Effect.provide(
        managerLayer([{ body: { access_token: 'renewed-access', expires_in: 3600 } }], recorded),
      ),
    );
  });

  it.effect('fails with ReauthRequiredError when no tokens are stored', () =>
    Effect.gen(function* () {
      const manager = yield* TokenManager;
      const error = yield* manager.getAccessToken('unknown').pipe(Effect.flip);
      expect(error._tag).toBe('ReauthRequiredError');
    }).pipe(Effect.provide(managerLayer([]))),
  );

  it.effect('exchangeCode sends the PKCE grant and parses the profile', () => {
    const recorded: Array<RecordedRequest> = [];
    return Effect.gen(function* () {
      const manager = yield* TokenManager;
      const result = yield* manager.exchangeCode({
        code: 'auth-code',
        codeVerifier: 'verifier-123',
        redirectUri: 'http://127.0.0.1:1234',
      });

      expect(recorded[0]!.form.get('grant_type')).toBe('authorization_code');
      expect(recorded[0]!.form.get('code')).toBe('auth-code');
      expect(recorded[0]!.form.get('code_verifier')).toBe('verifier-123');
      expect(result.profile.email).toBe('nik@example.com');
      expect(result.profile.displayName).toBe('Nik');
      expect(result.tokens.refreshToken).toBe('refresh-new');
      expect(result.tokens.scopes).toEqual(['calendar', 'openid']);
    }).pipe(
      Effect.provide(
        managerLayer(
          [
            {
              body: {
                access_token: 'access-new',
                expires_in: 3600,
                id_token: `x.${base64UrlJson({
                  email: 'nik@example.com',
                  name: 'Nik',
                })}.y`,
                refresh_token: 'refresh-new',
                scope: 'calendar openid',
              },
            },
          ],
          recorded,
        ),
      ),
    );
  });

  it.effect('exchangeCode reads names outside ASCII from the id_token', () =>
    Effect.gen(function* () {
      // Google writes the claims as UTF-8 and drops the base64 padding.
      const claims = { email: 'jose@example.com', name: 'José Müller 李雷' };
      expect(base64UrlJson(claims).length % 4).not.toBe(0);

      const result = yield* exchangeWithIdToken(`x.${base64UrlJson(claims)}.y`);
      expect(result.profile.displayName).toBe('José Müller 李雷');
      expect(result.profile.email).toBe('jose@example.com');
    }),
  );

  describe('a code exchange that fails says what the user can do', () => {
    const exchange = Effect.flip(
      Effect.flatMap(TokenManager, (manager) =>
        manager.exchangeCode({ code: 'c', codeVerifier: 'v', redirectUri: 'http://127.0.0.1:1' }),
      ),
    );

    it.effect('no connection', () =>
      Effect.gen(function* () {
        const error = yield* exchange;
        expect(error.message).toBe(
          "Maytide couldn't reach Google. Check your internet connection, then try again.",
        );
        expect(error.detail).toBe('token endpoint unreachable');
      }).pipe(Effect.provide(managerLayer([], [], Effect.die(new Error('offline'))))),
    );

    it.effect("Google's refusal, with its code", () =>
      Effect.gen(function* () {
        expect((yield* exchange).message).toBe(
          "Google didn't accept the sign-in (invalid_client). Try again.",
        );
      }).pipe(Effect.provide(managerLayer([{ body: { error: 'invalid_client' }, status: 401 }]))),
    );

    it.effect('an answer without a refresh token', () =>
      Effect.gen(function* () {
        const error = yield* exchange;
        expect(error.message).toBe("Google's answer was incomplete. Try again.");
        expect(error.detail).toBe('no refresh_token in code exchange response');
      }).pipe(Effect.provide(managerLayer([{ body: { access_token: 'a', expires_in: 1 } }]))),
    );
  });

  it.effect('exchangeCode refuses an id_token whose payload is not base64url JSON', () =>
    Effect.gen(function* () {
      // Not base64url, and base64url of JSON that is not a claims object.
      for (const payload of ['%%%', base64UrlJson('not claims')]) {
        const error = yield* exchangeWithIdToken(`x.${payload}.y`).pipe(Effect.flip);
        expect(error.detail).toBe('missing or unparsable id_token');
      }
    }),
  );
});
