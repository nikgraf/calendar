import type { GoogleApi } from '@calendar/core';
import { Context, Effect, Schema } from 'effect';
import { HttpClient, HttpClientRequest, type HttpClientResponse } from 'effect/http';
import {
  ApiUnavailableError,
  ConflictError,
  GoogleApiError,
  InsufficientScopeError,
  NotFoundError,
  RateLimitedError,
  ReauthRequiredError,
  SyncTokenExpiredError,
  TokenRefreshError,
} from './errors.ts';
import { TokenManager } from './oauth/tokenManager.ts';

export type GoogleRequestError =
  | ApiUnavailableError
  | ConflictError
  | GoogleApiError
  | InsufficientScopeError
  | NotFoundError
  | RateLimitedError
  | ReauthRequiredError
  | SyncTokenExpiredError
  | TokenRefreshError;

/**
 * Told of every answer Google gave one of the clients, whatever its
 * status: a refusal is a request the install made, and may use up a limit
 * (docs/architecture.md → Sync engine says what Google states for which
 * API). A request that got no answer is not told. The default counts
 * nothing; the apps provide the one that keeps the day's numbers
 * (sync's `googleRequestCountsLayer`).
 */
export const GoogleRequestCounter = Context.Reference<(api: GoogleApi) => Effect.Effect<void>>(
  'google/RequestCounter',
  { defaultValue: () => () => Effect.void },
);

/**
 * Ids for error messages. Calendar calls fill them literally; the tasks
 * client maps its own pair onto the same slots (calendarId ← taskListId,
 * eventId ← taskId) — the errors that embed them (404/412) only echo them
 * back as identifiers.
 */
export interface RequestContext {
  readonly calendarId?: string;
  readonly eventId?: string;
}

export const definedParams = (
  params: Record<string, number | string | undefined>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(params)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );

const retryAfterMs = (response: HttpClientResponse.HttpClientResponse): number | undefined => {
  const header = (response.headers as Record<string, string | undefined>)['retry-after'];
  const seconds = header ? Number(header) : Number.NaN;
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
};

export interface RequestCore {
  readonly executeAuthed: (
    accountId: string,
    request: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<
    HttpClientResponse.HttpClientResponse,
    ApiUnavailableError | ReauthRequiredError | TokenRefreshError
  >;
  readonly failForStatus: (
    response: HttpClientResponse.HttpClientResponse,
    context: RequestContext,
  ) => Effect.Effect<never, GoogleRequestError>;
  readonly requestJson: <A, I>(
    accountId: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: Schema.Codec<A, I>,
    context?: RequestContext,
  ) => Effect.Effect<A, GoogleRequestError>;
}

/** A parsed response body back as JSON text; it came from JSON, so it always encodes. */
const jsonText = (body: unknown): Effect.Effect<string> =>
  Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(body).pipe(Effect.orDie);

/** Maps a failed Google response to its typed error. */
const failForStatus: RequestCore['failForStatus'] = (response, context) =>
  Effect.gen(function* () {
    const status = response.status;
    if (status === 410 || status === 404 || status === 412 || status === 429) {
      // These arms never read the body; drain it so the connection is
      // released instead of waiting on a stream nobody consumes.
      yield* Effect.ignore(response.text);
    }
    if (status === 410) {
      return yield* SyncTokenExpiredError.make({ calendarId: context.calendarId ?? '' });
    }
    if (status === 404) {
      return yield* NotFoundError.make({
        resource: context.eventId ?? context.calendarId ?? 'resource',
      });
    }
    if (status === 412) {
      return yield* ConflictError.make({
        calendarId: context.calendarId ?? '',
        eventId: context.eventId ?? '',
      });
    }
    if (status === 429) {
      return yield* RateLimitedError.make({ retryAfterMs: retryAfterMs(response) });
    }
    const body = yield* response.json.pipe(Effect.catchCause(() => Effect.succeed(null)));
    if (status === 403) {
      const text = yield* jsonText(body ?? '');
      if (text.includes('ateLimitExceeded')) {
        return yield* RateLimitedError.make({ retryAfterMs: retryAfterMs(response) });
      }
      // A token that never carried the needed scope: refreshing cannot
      // fix it, only re-consent can.
      if (
        text.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
        text.includes('insufficientPermissions')
      ) {
        return yield* InsufficientScopeError.make({ message: text });
      }
    }
    if (status >= 500) {
      return yield* ApiUnavailableError.make({ cause: `http ${status}`, status });
    }
    const message = yield* jsonText(body ?? 'unknown error');
    return yield* GoogleApiError.make({ message, status });
  });

/**
 * The auth + status-mapping + decode stack shared by every Google API
 * client (Calendar, Tasks, People), each naming its `api`. Extracted from
 * the calendar client verbatim, plus two additions: a 403 whose body
 * names an insufficient scope maps to `InsufficientScopeError` instead of
 * the generic `GoogleApiError` — the generic 4xx is treated as permanent
 * by the op queue and silently dropped, which is exactly wrong for
 * "re-consent needed" — and every answer is told to `GoogleRequestCounter`.
 */
export const makeRequestCore = (
  api: GoogleApi,
): Effect.Effect<RequestCore, never, HttpClient.HttpClient | TokenManager> =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    const tokens = yield* TokenManager;
    // Read at each answer, so the counter is whichever the caller runs with.
    const counted = Effect.gen(function* () {
      const count = yield* GoogleRequestCounter;
      yield* count(api);
    });

    const executeAuthed: RequestCore['executeAuthed'] = (accountId, request) => {
      const send = (token: string) =>
        http.execute(HttpClientRequest.setHeader(request, 'authorization', `Bearer ${token}`)).pipe(
          Effect.catchCause((cause) =>
            Effect.fail(ApiUnavailableError.make({ cause: String(cause) })),
          ),
          // An answer, a 401 included; the request that got none failed above.
          Effect.tap(() => counted),
        );

      return Effect.gen(function* () {
        const token = yield* tokens.getAccessToken(accountId);
        const response = yield* send(token);
        if (response.status !== 401) {
          return response;
        }
        // Stale access token: force a refresh and retry exactly once.
        yield* tokens.invalidateAccessToken(accountId, token);
        const freshToken = yield* tokens.getAccessToken(accountId);
        const retried = yield* send(freshToken);
        if (retried.status === 401) {
          return yield* ReauthRequiredError.make({ accountId });
        }
        return retried;
      });
    };

    const requestJson: RequestCore['requestJson'] = (accountId, request, schema, context = {}) =>
      Effect.gen(function* () {
        const response = yield* executeAuthed(accountId, request);
        if (response.status >= 400) {
          return yield* failForStatus(response, context);
        }
        const body = yield* response.json.pipe(
          Effect.catchCause(() =>
            Effect.fail(
              GoogleApiError.make({
                message: 'non-JSON response body',
                status: response.status,
              }),
            ),
          ),
        );
        return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
          Effect.catchCause((cause) =>
            Effect.fail(
              GoogleApiError.make({
                message: `unexpected payload: ${String(cause)}`,
                status: response.status,
              }),
            ),
          ),
        );
      });

    return { executeAuthed, failForStatus, requestJson };
  });
