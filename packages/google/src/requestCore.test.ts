import type { GoogleApi } from '@calendar/core';
import { expect, it } from '@effect/vitest';
import { TokenSet } from '@calendar/core/types';
import { Deferred, Effect, Layer, Schema } from 'effect';
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http';
import { describe } from 'vite-plus/test';
import { GoogleOAuthConfig, TokenManager, type TokenManagerShape } from './oauth/tokenManager.ts';
import { TokenStore } from './oauth/tokenStore.ts';
import { GoogleRequestCounter, makeRequestCore } from './requestCore.ts';

const stubTokenManager: TokenManagerShape = {
  exchangeCode: () => Effect.die('not used'),
  getAccessToken: () => Effect.succeed('access-token'),
  invalidateAccessToken: () => Effect.void,
  removeTokens: () => Effect.void,
  storeTokens: () => Effect.void,
};

/** Answers with each status in turn; `'none'` is a request that got no answer. */
const wire = (answers: Array<number | 'none'>): Layer.Layer<HttpClient.HttpClient | TokenManager> =>
  Layer.mergeAll(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) => {
        const next = answers.shift() ?? 500;
        return next === 'none'
          ? Effect.die('offline')
          : Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response('{}', {
                  headers: { 'content-type': 'application/json' },
                  status: next,
                }),
              ),
            );
      }),
    ),
    Layer.succeed(TokenManager, stubTokenManager),
  );

/** What the counter was told while `api`'s core asked once and Google gave `answers`. */
const countedFor = (api: GoogleApi, answers: Array<number | 'none'>) =>
  Effect.gen(function* () {
    const counted: Array<GoogleApi> = [];
    const core = yield* makeRequestCore(api);
    yield* core
      .requestJson('acc', HttpClientRequest.get('https://example.com/thing'), Schema.Unknown)
      .pipe(
        Effect.provideService(GoogleRequestCounter, (told) =>
          Effect.sync(() => {
            counted.push(told);
          }),
        ),
        Effect.ignore,
      );
    return counted;
  }).pipe(Effect.provide(wire(answers)));

describe('the request counter', () => {
  it.effect('is told of one answer under the client that asked', () =>
    Effect.gen(function* () {
      expect(yield* countedFor('calendar', [200])).toEqual(['calendar']);
      expect(yield* countedFor('tasks', [200])).toEqual(['tasks']);
      expect(yield* countedFor('people', [200])).toEqual(['people']);
    }),
  );

  it.effect('is told of a refusal as of any other answer', () =>
    Effect.gen(function* () {
      expect(yield* countedFor('tasks', [429])).toEqual(['tasks']);
      expect(yield* countedFor('tasks', [404])).toEqual(['tasks']);
      expect(yield* countedFor('tasks', [503])).toEqual(['tasks']);
    }),
  );

  it.effect('is told twice when a stale token makes the client ask again', () =>
    Effect.gen(function* () {
      expect(yield* countedFor('calendar', [401, 200])).toEqual(['calendar', 'calendar']);
      expect(yield* countedFor('calendar', [401, 401])).toEqual(['calendar', 'calendar']);
    }),
  );

  it.effect('is not told of a request that got no answer', () =>
    Effect.gen(function* () {
      expect(yield* countedFor('people', ['none'])).toEqual([]);
    }),
  );

  it.effect('counts nothing, and asks all the same, when nobody provides one', () =>
    Effect.gen(function* () {
      const core = yield* makeRequestCore('calendar');
      const answer = yield* core.requestJson(
        'acc',
        HttpClientRequest.get('https://example.com/thing'),
        Schema.Unknown,
      );
      expect(answer).toEqual({});
    }).pipe(Effect.provide(wire([200]))),
  );
});

describe('an access token Google refuses', () => {
  const TOKEN_ENDPOINT = 'https://token.test/exchange';

  it.effect('is renewed once for two requests refused at the same time', () => {
    const renewals: Array<string> = [];
    const sent: Array<string> = [];
    return Effect.gen(function* () {
      // Both requests are on their way before Google answers either.
      const both = yield* Deferred.make<void>();
      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          const answer = (status: number, body: unknown) =>
            HttpClientResponse.fromWeb(request, Response.json(body, { status }));
          if (request.url === TOKEN_ENDPOINT) {
            renewals.push(`renewed-${String(renewals.length + 1)}`);
            return answer(200, { access_token: renewals.at(-1), expires_in: 3600 });
          }
          const token = request.headers['authorization'] ?? '';
          sent.push(token);
          if (token !== 'Bearer stale') {
            return answer(200, {});
          }
          yield* sent.length === 2 ? Deferred.succeed(both, undefined) : Deferred.await(both);
          return answer(401, {});
        }),
      );
      yield* Effect.gen(function* () {
        // Expired at Google, fresh by this device's clock (set back, say).
        yield* (yield* TokenStore).set(
          'acc',
          TokenSet.make({
            accessToken: 'stale',
            expiresAt: Number.MAX_SAFE_INTEGER,
            refreshToken: 'refresh-1',
            scopes: [],
          }),
        );
        const core = yield* makeRequestCore('calendar');
        const ask = core.requestJson(
          'acc',
          HttpClientRequest.get('https://example.com/thing'),
          Schema.Unknown,
        );
        yield* Effect.all([ask, ask], { concurrency: 2 });
        expect(renewals).toEqual(['renewed-1']);
        expect(sent).toEqual([
          'Bearer stale',
          'Bearer stale',
          'Bearer renewed-1',
          'Bearer renewed-1',
        ]);
      }).pipe(
        Effect.provide(
          TokenManager.layer.pipe(
            Layer.provideMerge(TokenStore.layerMemory),
            Layer.provideMerge(Layer.succeed(HttpClient.HttpClient, http)),
            Layer.provide(
              GoogleOAuthConfig.layer({ clientId: 'test-client', tokenEndpoint: TOKEN_ENDPOINT }),
            ),
          ),
        ),
      );
    });
  });
});
