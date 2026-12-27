import { failureText } from '@calendar/core';
import { type ReauthRequiredError, TokenManager, type TokenRefreshError } from '@calendar/google';
import { Context, Effect, Layer, Schema } from 'effect';
import { HttpClient, HttpClientRequest, HttpMethod } from 'effect/http';
import {
  createCalendar,
  createTaskList,
  deleteCalendar,
  deleteEvent,
  deleteTask,
  deleteTaskList,
  findEvents,
  getCalendarListEntry,
  getEvent,
  getTask,
  insertEvent,
  insertTask,
  listInstances,
  listSeries,
  listTasks,
  type LiveCalendarListEntry,
  type LiveEvent,
  type LiveTask,
  moveTask,
  patchEvent,
  patchTask,
  putEvent,
  type RestAccess,
  type RestFetch,
  subscribeCalendar,
  sweep,
  unsubscribeCalendar,
} from './liveScratchRest.ts';
import { LIVE_ACCOUNT_ID } from './liveWire.ts';

/**
 * Another client of the account the app is signed in to: what a test
 * does to Google behind the app's back — another device's edits, the
 * scratch calendars and lists a run makes, the sweep of what a crashed
 * run left.
 *
 * It speaks Google's REST API (`liveScratchRest.ts`) over the app's own
 * HttpClient, so one scenario reaches whichever Google the app does: the
 * in-process fake under `pnpm test`, the live test account under
 * `GOOGLE_LIVE=1`. `FakeGoogle`'s own methods (`putEvent`,
 * `patchEventServerSide`, `fault`, …) stay for what only a fake can do:
 * seed a state directly, drop a connection, freeze its clock.
 */

export class OtherDeviceError extends Schema.TaggedError<
  OtherDeviceError,
  { readonly brand: unique symbol }
>()('OtherDeviceError', {
  cause: Schema.Defect(),
  message: Schema.String,
}) {}

type OtherDeviceFailure = OtherDeviceError | ReauthRequiredError | TokenRefreshError;

export interface OtherDeviceShape {
  readonly createCalendar: (
    summary: string,
  ) => Effect.Effect<{ readonly id: string }, OtherDeviceFailure>;
  readonly createTaskList: (
    title: string,
  ) => Effect.Effect<{ readonly id: string }, OtherDeviceFailure>;
  readonly deleteCalendar: (calendarId: string) => Effect.Effect<void, OtherDeviceFailure>;
  readonly deleteEvent: (
    calendarId: string,
    eventId: string,
  ) => Effect.Effect<void, OtherDeviceFailure>;
  readonly deleteTask: (listId: string, taskId: string) => Effect.Effect<void, OtherDeviceFailure>;
  readonly deleteTaskList: (listId: string) => Effect.Effect<void, OtherDeviceFailure>;
  readonly findEvents: (
    calendarId: string,
    q: string,
  ) => Effect.Effect<ReadonlyArray<LiveEvent>, OtherDeviceFailure>;
  readonly getCalendarListEntry: (
    calendarId: string,
  ) => Effect.Effect<LiveCalendarListEntry, OtherDeviceFailure>;
  readonly getEvent: (
    calendarId: string,
    eventId: string,
  ) => Effect.Effect<LiveEvent, OtherDeviceFailure>;
  readonly getTask: (listId: string, taskId: string) => Effect.Effect<LiveTask, OtherDeviceFailure>;
  readonly insertEvent: (
    calendarId: string,
    event: Record<string, unknown>,
  ) => Effect.Effect<LiveEvent, OtherDeviceFailure>;
  readonly insertTask: (
    listId: string,
    task: Record<string, unknown>,
    parent?: string,
  ) => Effect.Effect<LiveTask, OtherDeviceFailure>;
  readonly listInstances: (
    calendarId: string,
    eventId: string,
  ) => Effect.Effect<ReadonlyArray<LiveEvent>, OtherDeviceFailure>;
  /** A series' master and every exception Google holds for it, cancelled ones too. */
  readonly listSeries: (
    calendarId: string,
    iCalUID: string,
  ) => Effect.Effect<ReadonlyArray<LiveEvent>, OtherDeviceFailure>;
  readonly listTasks: (
    listId: string,
  ) => Effect.Effect<ReadonlyArray<LiveTask>, OtherDeviceFailure>;
  /** `tasks.move`: to another list, or inside this one. */
  readonly moveTask: (
    listId: string,
    taskId: string,
    place: {
      readonly destination?: string;
      readonly parent?: string;
      readonly previous?: string;
    },
  ) => Effect.Effect<LiveTask, OtherDeviceFailure>;
  readonly patchEvent: (
    calendarId: string,
    eventId: string,
    changes: Record<string, unknown>,
  ) => Effect.Effect<LiveEvent, OtherDeviceFailure>;
  readonly patchTask: (
    listId: string,
    taskId: string,
    changes: Record<string, unknown>,
  ) => Effect.Effect<LiveTask, OtherDeviceFailure>;
  /** events.update: a full replace — a field the body leaves out is cleared. */
  readonly putEvent: (
    calendarId: string,
    eventId: string,
    event: Record<string, unknown>,
  ) => Effect.Effect<LiveEvent, OtherDeviceFailure>;
  /** Puts a calendar of someone else's, a public one say, in the account's list. */
  readonly subscribeCalendar: (calendarId: string) => Effect.Effect<void, OtherDeviceFailure>;
  /**
   * Removes scratch calendars/lists older than `maxAgeMs` (a crashed run's
   * leftovers), and fails unless the token signs in as `email`.
   */
  readonly sweep: (options: {
    readonly email: string;
    readonly maxAgeMs: number;
  }) => Effect.Effect<{ readonly calendars: number; readonly lists: number }, OtherDeviceFailure>;
  readonly unsubscribeCalendar: (calendarId: string) => Effect.Effect<void, OtherDeviceFailure>;
}

/** `fetch` over an Effect HttpClient: the REST calls take the app's own wire. */
const fetchOver =
  (client: HttpClient.HttpClient): RestFetch =>
  (url, init) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const method = init.method ?? 'GET';
        if (!HttpMethod.isHttpMethod(method)) {
          return yield* Effect.die(new Error(`not an HTTP method: ${method}`));
        }
        const headers = new Headers(init.headers);
        const request = HttpClientRequest.make(method)(url, {
          headers: Object.fromEntries(headers),
        });
        const response = yield* client.execute(
          typeof init.body === 'string'
            ? HttpClientRequest.bodyText(
                request,
                init.body,
                headers.get('content-type') ?? undefined,
              )
            : request,
        );
        const text = yield* response.text;
        // A 204 (and any empty answer) has no body, which `Response` insists on.
        return new Response(text === '' ? null : text, {
          headers: response.headers,
          status: response.status,
        });
      }),
    );

const makeOtherDevice = (
  accountId: string,
): Effect.Effect<OtherDeviceShape, never, HttpClient.HttpClient | TokenManager> =>
  Effect.gen(function* () {
    const tokenManager = yield* TokenManager;
    const client = yield* HttpClient.HttpClient;
    const fetch = fetchOver(client);
    const call = <A>(
      run: (access: RestAccess) => Promise<A>,
    ): Effect.Effect<A, OtherDeviceFailure> =>
      Effect.gen(function* () {
        const token = yield* tokenManager.getAccessToken(accountId);
        return yield* Effect.tryPromise({
          catch: (cause) =>
            OtherDeviceError.make({
              cause,
              message: cause instanceof Error ? cause.message : failureText(cause),
            }),
          try: () => run({ fetch, token }),
        });
      });
    return {
      createCalendar: (summary) => call((access) => createCalendar(access, summary)),
      createTaskList: (title) => call((access) => createTaskList(access, title)),
      deleteCalendar: (calendarId) => call((access) => deleteCalendar(access, calendarId)),
      deleteEvent: (calendarId, eventId) =>
        call((access) => deleteEvent(access, calendarId, eventId)),
      deleteTask: (listId, taskId) => call((access) => deleteTask(access, listId, taskId)),
      deleteTaskList: (listId) => call((access) => deleteTaskList(access, listId)),
      findEvents: (calendarId, q) => call((access) => findEvents(access, calendarId, q)),
      getCalendarListEntry: (calendarId) =>
        call((access) => getCalendarListEntry(access, calendarId)),
      getEvent: (calendarId, eventId) => call((access) => getEvent(access, calendarId, eventId)),
      getTask: (listId, taskId) => call((access) => getTask(access, listId, taskId)),
      insertEvent: (calendarId, event) => call((access) => insertEvent(access, calendarId, event)),
      insertTask: (listId, task, parent) =>
        call((access) => insertTask(access, listId, task, parent)),
      listInstances: (calendarId, eventId) =>
        call((access) => listInstances(access, calendarId, eventId)),
      listSeries: (calendarId, iCalUID) =>
        call((access) => listSeries(access, calendarId, iCalUID)),
      listTasks: (listId) => call((access) => listTasks(access, listId)),
      moveTask: (listId, taskId, place) =>
        call((access) => moveTask(access, listId, taskId, place)),
      patchEvent: (calendarId, eventId, changes) =>
        call((access) => patchEvent(access, calendarId, eventId, changes)),
      patchTask: (listId, taskId, changes) =>
        call((access) => patchTask(access, listId, taskId, changes)),
      putEvent: (calendarId, eventId, event) =>
        call((access) => putEvent(access, calendarId, eventId, event)),
      subscribeCalendar: (calendarId) => call((access) => subscribeCalendar(access, calendarId)),
      sweep: (options) => call((access) => sweep(access, options)),
      unsubscribeCalendar: (calendarId) =>
        call((access) => unsubscribeCalendar(access, calendarId)),
    };
  });

export class OtherDevice extends Context.Service<OtherDevice, OtherDeviceShape>()(
  '@calendar/sync/testing/otherDevice',
) {
  /** Signed in as the app's live account, over the HttpClient and TokenManager it is given. */
  static readonly layer: Layer.Layer<OtherDevice, never, HttpClient.HttpClient | TokenManager> =
    Layer.effect(OtherDevice)(makeOtherDevice(LIVE_ACCOUNT_ID));
}
