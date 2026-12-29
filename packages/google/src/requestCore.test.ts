import type { GoogleApi } from '@calendar/core';
import { expect, it } from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http';
import { describe } from 'vite-plus/test';
import { TokenManager, type TokenManagerShape } from './oauth/tokenManager.ts';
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
