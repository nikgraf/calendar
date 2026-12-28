import { Context, Effect, Layer } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';
import {
  GcalCalendar,
  GcalCalendarListEntry,
  GcalCalendarListPage,
  GcalColors,
  GcalEvent,
  GcalEventsPage,
  type GcalEventInput,
  type GcalEventPatch,
  type GcalEventReplace,
} from './apiTypes.ts';
import { NotFoundError } from './errors.ts';
import { TokenManager } from './oauth/tokenManager.ts';
import { definedParams, makeRequestCore, type GoogleRequestError } from './requestCore.ts';

const BASE_URL = 'https://www.googleapis.com/calendar/v3';

export type { GoogleRequestError } from './requestCore.ts';

/** Google's `sendUpdates`: whether guests get emailed about a change. */
export type GuestNotificationMode = 'all' | 'none';

/**
 * The `sendUpdates` policy for writes to events with guests. The app never
 * asks — guests are always told — so the default is 'all'; the live test
 * suites provide 'none' so their throwaway guests never get mail.
 */
export const GuestNotifications = Context.Reference<GuestNotificationMode>(
  'google/GuestNotifications',
  { defaultValue: () => 'all' },
);

export interface ListEventsParams {
  readonly maxResults?: number | undefined;
  readonly pageToken?: string | undefined;
  readonly syncToken?: string | undefined;
}

export interface GoogleCalendarClientShape {
  /**
   * calendars.delete: a secondary calendar with every event in it, for
   * everyone. Only its data owner may; the primary one never goes.
   */
  readonly deleteCalendar: (params: {
    readonly accountId: string;
    readonly calendarId: string;
  }) => Effect.Effect<void, GoogleRequestError>;
  readonly deleteEvent: (params: {
    readonly accountId: string;
    readonly baseEtag?: string | undefined;
    readonly calendarId: string;
    readonly eventId: string;
  }) => Effect.Effect<void, GoogleRequestError>;
  readonly getColors: (accountId: string) => Effect.Effect<GcalColors, GoogleRequestError>;
  /**
   * events.get: one event as Google has it now (a cancelled one comes back
   * with `status: 'cancelled'`). 404 and 410 both mean gone → NotFoundError.
   */
  readonly getEvent: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly eventId: string;
  }) => Effect.Effect<GcalEvent, GoogleRequestError>;
  /**
   * calendars.insert: a new secondary calendar the account owns. An
   * account that did not allow `CALENDAR_SCOPE` fails with
   * InsufficientScopeError until it signs in again.
   */
  readonly insertCalendar: (params: {
    readonly accountId: string;
    readonly summary: string;
    readonly timeZone?: string | undefined;
  }) => Effect.Effect<GcalCalendar, GoogleRequestError>;
  readonly insertEvent: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly event: GcalEventInput;
    /** Google emails guests about the change ('none' suppresses it); ignored without attendees. */
    readonly sendUpdates?: GuestNotificationMode | undefined;
  }) => Effect.Effect<GcalEvent, GoogleRequestError>;
  readonly listCalendars: (params: {
    readonly accountId: string;
    readonly pageToken?: string | undefined;
    readonly syncToken?: string | undefined;
  }) => Effect.Effect<GcalCalendarListPage, GoogleRequestError>;
  readonly listEvents: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly params: ListEventsParams;
  }) => Effect.Effect<GcalEventsPage, GoogleRequestError>;
  /**
   * events.move: re-homes an event (a whole series — instance ids are
   * refused) into another calendar of the same account, keeping its id,
   * guests, conference and exceptions. Organizer only.
   */
  readonly moveEvent: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly destination: string;
    readonly eventId: string;
    /** Google emails guests about the change ('none' suppresses it); ignored without attendees. */
    readonly sendUpdates?: GuestNotificationMode | undefined;
  }) => Effect.Effect<GcalEvent, GoogleRequestError>;
  /** calendars.patch: the calendar's name, for everyone who sees it. */
  readonly patchCalendar: (params: {
    readonly accountId: string;
    readonly calendarId: string;
    readonly summary: string;
  }) => Effect.Effect<GcalCalendar, GoogleRequestError>;
  readonly patchCalendarListEntry: (params: {
    readonly accountId: string;
    readonly backgroundColor: string;
    readonly calendarId: string;
    readonly foregroundColor: string;
  }) => Effect.Effect<GcalCalendarListEntry, GoogleRequestError>;
  readonly patchEvent: (params: {
    readonly accountId: string;
    readonly baseEtag?: string | undefined;
    readonly calendarId: string;
    readonly event: GcalEventPatch;
    readonly eventId: string;
    /** Google emails guests about the change ('none' suppresses it); ignored without attendees. */
    readonly sendUpdates?: GuestNotificationMode | undefined;
  }) => Effect.Effect<GcalEvent, GoogleRequestError>;
  /**
   * events.update: replaces the event with the body, clearing every field
   * the body leaves out. Only calendar mirrors use it — their copies must
   * lose a field the moment it is switched off; ordinary edits PATCH.
   */
  readonly replaceEvent: (params: {
    readonly accountId: string;
    readonly baseEtag?: string | undefined;
    readonly calendarId: string;
    readonly event: GcalEventReplace;
    readonly eventId: string;
    readonly sendUpdates?: GuestNotificationMode | undefined;
  }) => Effect.Effect<GcalEvent, GoogleRequestError>;
  /** calendarList.delete: the calendar leaves this account's list and stays for everyone else. */
  readonly unsubscribeCalendar: (params: {
    readonly accountId: string;
    readonly calendarId: string;
  }) => Effect.Effect<void, GoogleRequestError>;
}

const eventsUrl = (calendarId: string, suffix = ''): string =>
  `${BASE_URL}/calendars/${encodeURIComponent(calendarId)}/events${suffix}`;

const make: Effect.Effect<GoogleCalendarClientShape, never, HttpClient.HttpClient | TokenManager> =
  Effect.gen(function* () {
    const { executeAuthed, failForStatus, requestJson } = yield* makeRequestCore('calendar');

    const removeAt = (
      url: string,
      { accountId, calendarId }: { readonly accountId: string; readonly calendarId: string },
    ) =>
      Effect.gen(function* () {
        const response = yield* executeAuthed(
          accountId,
          HttpClientRequest.delete(`${BASE_URL}${url}/${encodeURIComponent(calendarId)}`),
        );
        if (response.status >= 400) {
          return yield* failForStatus(response, { calendarId });
        }
      });

    const shape: GoogleCalendarClientShape = {
      deleteCalendar: (params) => removeAt('/calendars', params),

      deleteEvent: ({ accountId, baseEtag, calendarId, eventId }) =>
        Effect.gen(function* () {
          let request = HttpClientRequest.delete(
            eventsUrl(calendarId, `/${encodeURIComponent(eventId)}`),
          );
          if (baseEtag) {
            request = HttpClientRequest.setHeader(request, 'if-match', baseEtag);
          }
          const response = yield* executeAuthed(accountId, request);
          if (response.status >= 400) {
            return yield* failForStatus(response, { calendarId, eventId });
          }
        }),

      getColors: (accountId) =>
        requestJson(accountId, HttpClientRequest.get(`${BASE_URL}/colors`), GcalColors),

      getEvent: ({ accountId, calendarId, eventId }) =>
        requestJson(
          accountId,
          HttpClientRequest.get(eventsUrl(calendarId, `/${encodeURIComponent(eventId)}`)),
          GcalEvent,
          { calendarId, eventId },
        ).pipe(
          // failForStatus reads 410 as an expired sync token — for a single
          // event it means deleted.
          Effect.catchTag('SyncTokenExpiredError', () =>
            Effect.fail(NotFoundError.make({ resource: eventId })),
          ),
        ),

      insertCalendar: ({ accountId, summary, timeZone }) =>
        requestJson(
          accountId,
          HttpClientRequest.post(`${BASE_URL}/calendars`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ summary, ...(timeZone ? { timeZone } : {}) }),
          ),
          GcalCalendar,
        ),

      insertEvent: ({ accountId, calendarId, event, sendUpdates }) =>
        requestJson(
          accountId,
          HttpClientRequest.post(eventsUrl(calendarId)).pipe(
            HttpClientRequest.setUrlParams(definedParams({ sendUpdates })),
            HttpClientRequest.bodyJsonUnsafe(event),
          ),
          GcalEvent,
          { calendarId },
        ),

      listCalendars: ({ accountId, pageToken, syncToken }) =>
        requestJson(
          accountId,
          HttpClientRequest.get(`${BASE_URL}/users/me/calendarList`).pipe(
            HttpClientRequest.setUrlParams(
              definedParams({
                maxResults: 250,
                pageToken,
                showDeleted: 'true',
                syncToken,
              }),
            ),
          ),
          GcalCalendarListPage,
        ),

      listEvents: ({ accountId, calendarId, params }) =>
        requestJson(
          accountId,
          HttpClientRequest.get(eventsUrl(calendarId)).pipe(
            HttpClientRequest.setUrlParams(
              definedParams({
                maxResults: params.maxResults ?? 2500,
                pageToken: params.pageToken,
                showDeleted: 'true',
                // Sync tokens encode the original filters; incremental calls
                // must send the token alone.
                ...(params.syncToken ? { syncToken: params.syncToken } : { singleEvents: 'false' }),
              }),
            ),
          ),
          GcalEventsPage,
          { calendarId },
        ),

      moveEvent: ({ accountId, calendarId, destination, eventId, sendUpdates }) =>
        requestJson(
          accountId,
          HttpClientRequest.post(
            eventsUrl(calendarId, `/${encodeURIComponent(eventId)}/move`),
          ).pipe(HttpClientRequest.setUrlParams(definedParams({ destination, sendUpdates }))),
          GcalEvent,
          { calendarId, eventId },
        ),

      patchCalendar: ({ accountId, calendarId, summary }) =>
        requestJson(
          accountId,
          HttpClientRequest.patch(`${BASE_URL}/calendars/${encodeURIComponent(calendarId)}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ summary }),
          ),
          GcalCalendar,
          { calendarId },
        ),

      patchCalendarListEntry: ({ accountId, backgroundColor, calendarId, foregroundColor }) =>
        requestJson(
          accountId,
          HttpClientRequest.patch(
            `${BASE_URL}/users/me/calendarList/${encodeURIComponent(calendarId)}`,
          ).pipe(
            HttpClientRequest.setUrlParam('colorRgbFormat', 'true'),
            HttpClientRequest.bodyJsonUnsafe({ backgroundColor, foregroundColor }),
          ),
          GcalCalendarListEntry,
          { calendarId },
        ),

      patchEvent: ({ accountId, baseEtag, calendarId, event, eventId, sendUpdates }) => {
        let request = HttpClientRequest.patch(
          eventsUrl(calendarId, `/${encodeURIComponent(eventId)}`),
        ).pipe(
          HttpClientRequest.setUrlParams(definedParams({ sendUpdates })),
          HttpClientRequest.bodyJsonUnsafe(event),
        );
        if (baseEtag) {
          request = HttpClientRequest.setHeader(request, 'if-match', baseEtag);
        }
        return requestJson(accountId, request, GcalEvent, {
          calendarId,
          eventId,
        });
      },

      replaceEvent: ({ accountId, baseEtag, calendarId, event, eventId, sendUpdates }) => {
        let request = HttpClientRequest.put(
          eventsUrl(calendarId, `/${encodeURIComponent(eventId)}`),
        ).pipe(
          HttpClientRequest.setUrlParams(definedParams({ sendUpdates })),
          HttpClientRequest.bodyJsonUnsafe(event),
        );
        if (baseEtag) {
          request = HttpClientRequest.setHeader(request, 'if-match', baseEtag);
        }
        return requestJson(accountId, request, GcalEvent, {
          calendarId,
          eventId,
        });
      },

      unsubscribeCalendar: (params) => removeAt('/users/me/calendarList', params),
    };

    return shape;
  });

export class GoogleCalendarClient extends Context.Service<
  GoogleCalendarClient,
  GoogleCalendarClientShape
>()('@calendar/google/client/GoogleCalendarClient') {
  static readonly layer: Layer.Layer<
    GoogleCalendarClient,
    never,
    HttpClient.HttpClient | TokenManager
  > = Layer.effect(GoogleCalendarClient)(make);
}
